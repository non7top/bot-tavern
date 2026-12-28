import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import {
  type CommandMap,
  type CommandName,
  type EventMap,
  type EventName,
  FrameTooLarge,
  LineSplitter,
  PROTOCOL_VERSION,
  type ServerCapabilities,
} from "@bot-tavern/protocol";
import { AllowedKeys, keyId, loadOrCreateKeyPair, SecureListener } from "@bot-tavern/secure";
import type { Core } from "./core.js";
import { dispatch } from "./dispatch.js";
import { CoreError, ERR_INTERNAL, ERR_INVALID, ERR_NOT_FOUND, ERR_PARSE, ERR_REQUEST } from "./errors.js";

type Id = number | string | null;

const isId = (value: unknown): value is number | string => typeof value === "number" || typeof value === "string";

const errorFrame = (id: Id, code: number, message: string) => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });

const isPipePath = (socketPath: string) => socketPath.startsWith("\\\\.\\pipe\\");

function isLive(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socketPath);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}

export type AdminHandlers = Record<string, (params: Record<string, unknown>) => unknown | Promise<unknown>>;

export interface CoreNetworkOptions {
  host: string;
  port: number;
  keyPath: string;
  clientsPath: string;
  onUnknownClient?(id: string, name: string | undefined, address: string): void;
}

interface Peer {
  write(line: string): void;
  readonly admin: boolean;
}

export interface Attached {
  onLine(line: string): void;
  onClose(): void;
}

/** Serves JSON-RPC 2.0 lines over local sockets/pipes, stdio streams, encrypted Noise NK TCP, or in-memory. */
export class CoreServer {
  private socketServer: net.Server | null = null;
  private networkListener: SecureListener | null = null;
  private networkKeys: AllowedKeys | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly peers = new Set<Peer>();
  private readonly idleWaiters = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private admin: AdminHandlers = {};
  networkPort = 0;
  networkKeyId: string | null = null;

  constructor(private readonly core: Core) {}

  get clientCount(): number {
    return this.peers.size;
  }

  setAdmin(handlers: AdminHandlers): void {
    this.admin = handlers;
  }

  async listenSocket(socketPath: string): Promise<void> {
    if (!isPipePath(socketPath)) {
      const dir = path.dirname(socketPath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (process.platform !== "win32") {
        fs.chmodSync(dir, 0o700);
      }
      if (fs.existsSync(socketPath)) {
        if (await isLive(socketPath)) {
          throw new Error(`core is already listening on ${socketPath}`);
        }
        fs.unlinkSync(socketPath);
      }
    }
    const server = net.createServer((socket) => this.acceptSocket(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    if (!isPipePath(socketPath) && process.platform !== "win32") {
      fs.chmodSync(socketPath, 0o600);
    }
    this.socketServer = server;
  }

  async listenNetwork(options: CoreNetworkOptions): Promise<{ port: number; keyId: string }> {
    const staticKey = loadOrCreateKeyPair(options.keyPath);
    const id = keyId(staticKey.publicKey);
    const keys = new AllowedKeys(options.clientsPath);
    const listener = new SecureListener({
      staticKey,
      auth: { keys, onUnknownKey: options.onUnknownClient },
      onChannel: (channel) => {
        const session = this.attach((line) => channel.write(line), false);
        return { onLine: session.onLine, onClose: () => session.onClose() };
      },
    });
    const port = await listener.listen(options.port, options.host);
    this.networkListener = listener;
    this.networkKeys = keys;
    this.networkPort = port;
    this.networkKeyId = id;
    this.setAdmin({
      allow_client: ({ id: key, name }) => {
        if (typeof key !== "string" || (name !== undefined && typeof name !== "string")) {
          throw new CoreError(ERR_INVALID, "allow_client needs a key id and optionally a name");
        }
        try {
          return { id: keys.allow(key, name) };
        } catch (error) {
          throw new CoreError(ERR_INVALID, error instanceof Error ? error.message : String(error));
        }
      },
      list_clients: () => ({ clients: keys.list() }),
      revoke_client: ({ id: key }) => {
        const revoked = typeof key === "string" ? keys.revoke(key) : null;
        if (!revoked) {
          throw new CoreError(ERR_NOT_FOUND, "no such allowed key");
        }
        listener.disconnectClient(revoked);
        return { revoked };
      },
    });
    return { port, keyId: id };
  }

  /** Bridges newline-delimited JSON-RPC over stdio streams (for sidecar or `attach`). */
  attachStreams(input: Readable, output: Writable, admin = true): () => void {
    const splitter = new LineSplitter();
    const session = this.attach((line) => {
      if (!output.destroyed && output.writable) {
        output.write(`${line}\n`);
      }
    }, admin);
    const onData = (chunk: Buffer) => {
      try {
        for (const line of splitter.push(chunk)) {
          session.onLine(line);
        }
      } catch (error) {
        if (error instanceof FrameTooLarge) {
          output.write(`${errorFrame(null, ERR_REQUEST, error.message)}\n`);
        }
        cleanup();
      }
    };
    const cleanup = () => {
      input.off("data", onData);
      input.off("end", cleanup);
      input.off("close", cleanup);
      session.onClose();
    };
    input.on("data", onData);
    input.once("end", cleanup);
    input.once("close", cleanup);
    return cleanup;
  }

  attach(write: (line: string) => void, admin: boolean): Attached {
    this.ensureSubscribed();
    const peer: Peer = { write, admin };
    this.peers.add(peer);
    write(JSON.stringify({ jsonrpc: "2.0", method: "projects_snapshot", params: { projects: this.core.listProjects() } }));
    const rooms = this.core.listRooms();
    if (rooms.length > 0 || this.core.capabilities().chat) {
      write(JSON.stringify({ jsonrpc: "2.0", method: "rooms_snapshot", params: { rooms } }));
    }
    for (const chatState of this.core.listChatStates()) {
      write(JSON.stringify({ jsonrpc: "2.0", method: "chat_state_changed", params: chatState }));
    }
    return {
      onLine: (line) => void this.handleLine(peer, line),
      onClose: () => {
        if (!this.peers.delete(peer) || this.peers.size > 0) {
          return;
        }
        this.notifyIdle();
      },
    };
  }

  /** Resolves once no connected or attached peers remain on this server. */
  async waitIdle(): Promise<void> {
    if (this.peers.size === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  private notifyIdle(): void {
    for (const resolve of this.idleWaiters) {
      resolve();
    }
    this.idleWaiters.clear();
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.notifyIdle();
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
    if (this.networkListener) {
      await this.networkListener.close();
      this.networkListener = null;
    }
    this.networkKeys = null;
    if (this.socketServer) {
      const server = this.socketServer;
      this.socketServer = null;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  get allowedKeys(): AllowedKeys | null {
    return this.networkKeys;
  }

  private ensureSubscribed(): void {
    this.unsubscribe ??= this.core.subscribe((event) => {
      const line = JSON.stringify({ jsonrpc: "2.0", method: event.name, params: event.params });
      for (const peer of this.peers) {
        peer.write(line);
      }
    });
  }

  private acceptSocket(socket: net.Socket): void {
    this.sockets.add(socket);
    const splitter = new LineSplitter();
    const session = this.attach((line) => {
      if (!socket.destroyed) {
        socket.write(`${line}\n`);
      }
    }, true);
    socket.on("close", () => {
      this.sockets.delete(socket);
      session.onClose();
    });
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const line of splitter.push(chunk)) {
          session.onLine(line);
        }
      } catch (error) {
        if (error instanceof FrameTooLarge) {
          socket.write(`${errorFrame(null, ERR_REQUEST, error.message)}\n`);
          socket.end();
        }
      }
    });
  }

  private async handleLine(peer: Peer, line: string): Promise<void> {
    if (!line.trim()) {
      return;
    }
    let request: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    try {
      request = JSON.parse(line);
    } catch {
      peer.write(errorFrame(null, ERR_PARSE, "invalid JSON"));
      return;
    }
    if (typeof request !== "object" || request === null || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      peer.write(errorFrame(isId(request?.id) ? request.id : null, ERR_REQUEST, "not a JSON-RPC 2.0 request"));
      return;
    }
    if (!isId(request.id)) {
      return;
    }
    const id = request.id;
    try {
      const result = await this.run(peer, request.method, request.params);
      peer.write(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch (error) {
      if (error instanceof CoreError) {
        peer.write(errorFrame(id, error.code, error.message));
      } else {
        peer.write(errorFrame(id, ERR_INTERNAL, "internal error"));
      }
    }
  }

  private async run(peer: Peer, method: string, params: unknown): Promise<unknown> {
    if (peer.admin && Object.hasOwn(this.admin, method)) {
      if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
        throw new CoreError(ERR_INVALID, "params must be an object");
      }
      return this.admin[method]?.((params ?? {}) as Record<string, unknown>);
    }
    return dispatch(this.core, method, params, peer.admin);
  }
}

export type InProcessConnectionState = "connecting" | "connected" | "disconnected" | "stopped";

export class InProcessRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Runs `CoreServer.attach` in-process over JSON-RPC lines, matching the remote client contract. */
export class CoreInProcessClient {
  state: InProcessConnectionState = "disconnected";
  hubVersion: string | null = null;
  capabilities: ServerCapabilities | null = null;

  private readonly server: CoreServer;
  private attached: Attached | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private readonly eventHandlers = new Map<string, Set<(params: never) => void>>();
  private readonly stateHandlers = new Set<(state: InProcessConnectionState, detail?: string) => void>();

  private ready = false;
  private readonly queuedEvents: string[] = [];

  constructor(core: Core) {
    this.server = new CoreServer(core);
  }

  async start(): Promise<void> {
    if (this.attached) {
      return;
    }
    this.ready = false;
    this.queuedEvents.length = 0;
    this.setState("connecting");
    this.attached = this.server.attach((line) => this.onLine(line), true);
    const hello = (await this.request("authenticate", {
      token: "",
      protocol: PROTOCOL_VERSION,
    })) as CommandMap["authenticate"]["result"];
    this.hubVersion = hello.hubVersion ?? null;
    this.capabilities = hello.capabilities ?? null;
    this.ready = true;
    this.setState("connected");
    for (const line of this.queuedEvents.splice(0)) {
      this.onLine(line);
    }
  }

  async stop(): Promise<void> {
    this.attached?.onClose();
    this.attached = null;
    await this.server.close();
    for (const pending of this.pending.values()) {
      pending.reject(new Error("client stopped"));
    }
    this.pending.clear();
    this.setState("stopped");
  }

  call<K extends CommandName>(method: K, params: CommandMap[K]["params"]): Promise<CommandMap[K]["result"]> {
    if (this.state !== "connected") {
      return Promise.reject(new Error(`not connected (${this.state})`));
    }
    return this.request(method, params) as Promise<CommandMap[K]["result"]>;
  }

  on<K extends EventName>(name: K, handler: (params: EventMap[K]) => void): () => void {
    const handlers = this.eventHandlers.get(name) ?? new Set();
    handlers.add(handler as (params: never) => void);
    this.eventHandlers.set(name, handlers);
    return () => handlers.delete(handler as (params: never) => void);
  }

  onState(handler: (state: InProcessConnectionState, detail?: string) => void): () => void {
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const session = this.attached;
    if (!session) {
      return Promise.reject(new Error("not connected"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      session.onLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  private onLine(line: string): void {
    let frame: { id?: unknown; result?: unknown; error?: { code?: number; message?: string }; method?: unknown; params?: unknown };
    try {
      frame = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof frame.id === "number") {
      const pending = this.pending.get(frame.id);
      if (!pending) {
        return;
      }
      this.pending.delete(frame.id);
      if (frame.error) {
        pending.reject(new InProcessRpcError(frame.error.code ?? ERR_INTERNAL, frame.error.message ?? "error"));
      } else {
        pending.resolve(frame.result);
      }
    } else if (typeof frame.method === "string") {
      if (!this.ready) {
        this.queuedEvents.push(line);
        return;
      }
      for (const handler of this.eventHandlers.get(frame.method) ?? []) {
        handler(frame.params as never);
      }
    }
  }

  private setState(state: InProcessConnectionState, detail?: string): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    for (const handler of this.stateHandlers) {
      handler(state, detail);
    }
  }
}
