import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { FrameTooLarge, LineSplitter } from "@bot-tavern/protocol";
import { dispatch, ERR_INTERNAL, ERR_PARSE, ERR_REQUEST } from "./dispatch.js";
import { ERR_INVALID, type Hub, HubError } from "./hub.js";

type Id = number | string | null;

const isId = (value: unknown): value is number | string => typeof value === "number" || typeof value === "string";

const errorFrame = (id: Id, code: number, message: string) => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });

/** Where a hub is already accepting connections: leaves no file behind and tells a live socket from a stale one. */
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

/** Methods only the local socket may call: they allow and revoke network clients, so a network client must never reach them. */
export type AdminHandlers = Record<string, (params: Record<string, unknown>) => unknown | Promise<unknown>>;

interface Peer {
  write(line: string): void;
  readonly admin: boolean;
}

export interface Attached {
  onLine(line: string): void;
  onClose(): void;
}

/**
 * JSON-RPC 2.0, one line per message. The local UNIX socket is 0600 in a 0700 directory, so only the same OS user
 * connects; that is why it needs no token and no encryption, like stdio. Network channels join through `attach`.
 */
export class HubServer {
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly peers = new Set<Peer>();
  private unsubscribe: (() => void) | null = null;
  private admin: AdminHandlers = {};

  constructor(private readonly hub: Hub) {}

  get clientCount(): number {
    return this.peers.size;
  }

  setAdmin(handlers: AdminHandlers): void {
    this.admin = handlers;
  }

  async listen(socketPath: string): Promise<void> {
    const dir = path.dirname(socketPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    if (fs.existsSync(socketPath)) {
      if (await isLive(socketPath)) {
        throw new Error(`a hub is already listening on ${socketPath}`);
      }
      fs.unlinkSync(socketPath);
    }
    const server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    fs.chmodSync(socketPath, 0o600);
    this.server = server;
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const socket of this.sockets) {
      socket.destroy();
    }
    const server = this.server;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  /** Joins a peer: it gets the room snapshot and every later event, and its lines are answered through `write`. */
  attach(write: (line: string) => void, admin: boolean): Attached {
    this.subscribe();
    const peer: Peer = { write, admin };
    this.peers.add(peer);
    write(JSON.stringify({ jsonrpc: "2.0", method: "rooms_snapshot", params: { rooms: this.hub.listRooms() } }));
    return {
      onLine: (line) => void this.handleLine(peer, line),
      onClose: () => void this.peers.delete(peer),
    };
  }

  private subscribe(): void {
    this.unsubscribe ??= this.hub.subscribe((event) => {
      const line = JSON.stringify({ jsonrpc: "2.0", method: event.name, params: event.params });
      for (const peer of this.peers) {
        peer.write(line);
      }
    });
  }

  private accept(socket: net.Socket): void {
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
      if (error instanceof HubError) {
        peer.write(errorFrame(id, error.code, error.message));
      } else {
        peer.write(errorFrame(id, ERR_INTERNAL, "internal error"));
      }
    }
  }

  /** An admin method is looked up only for an admin peer; for anyone else it does not exist. */
  private async run(peer: Peer, method: string, params: unknown): Promise<unknown> {
    if (peer.admin && Object.hasOwn(this.admin, method)) {
      if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
        throw new HubError(ERR_INVALID, "params must be an object");
      }
      return this.admin[method]?.((params ?? {}) as Record<string, unknown>);
    }
    return dispatch(this.hub, method, params);
  }
}
