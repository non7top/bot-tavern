import {
  type CommandMap,
  type CommandName,
  type EventMap,
  type EventName,
  PROTOCOL_VERSION,
  type ServerCapabilities,
} from "@bot-tavern/protocol";
import { type Connection, type Endpoint, openConnection } from "./connection.js";

export type ConnectionState = "connecting" | "connected" | "disconnected" | "stopped";

/** The hub answered a request with an error. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** The connection dropped (or never came up) before a reply arrived. */
export class ConnectionLost extends Error {}

export interface ClientOptions {
  endpoint: Endpoint;
  requestTimeoutMs?: number;
  /** Delay between reconnect attempts doubles from `minMs` up to `maxMs`. `false` makes the first failure final. */
  reconnect?: { minMs: number; maxMs: number } | false;
  /** A link that stays silent for `intervalMs` is pinged; no reply within `timeoutMs` drops it so the reconnect loop takes over. `false` turns it off. */
  heartbeat?: { intervalMs: number; timeoutMs: number } | false;
  onLog?: (text: string) => void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface SessionEnd {
  authenticated: boolean;
  error: Error;
}

const DEFAULT_RECONNECT = { minMs: 500, maxMs: 10000 };
const DEFAULT_HEARTBEAT = { intervalMs: 10000, timeoutMs: 10000 };

export class HubClient {
  state: ConnectionState = "disconnected";
  hubName: string | null = null;
  /** The hub's own version and build, as it reported them; null from a hub that does not report one. */
  hubVersion: string | null = null;
  capabilities: ServerCapabilities | null = null;

  private connection: Connection | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly eventHandlers = new Map<string, Set<(params: never) => void>>();
  private readonly stateHandlers = new Set<(state: ConnectionState, detail?: string) => void>();
  private running = false;
  private fatal: Error | null = null;
  private first: { resolve(): void; reject(error: Error): void } | null = null;
  private loopDone: Promise<void> = Promise.resolve();
  private wake: (() => void) | null = null;
  private wakeTimer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private lastRx = 0;
  private dropReason: string | null = null;

  constructor(private readonly options: ClientOptions) {}

  /** Resolves once connected and authenticated. With reconnect on, a hub that is not up yet is retried until it is. */
  start(): Promise<void> {
    if (this.running) {
      throw new Error("client already started");
    }
    this.running = true;
    this.fatal = null;
    const ready = new Promise<void>((resolve, reject) => {
      this.first = { resolve, reject };
    });
    this.loopDone = this.loop();
    return ready;
  }

  async stop(): Promise<void> {
    this.running = false;
    this.first?.reject(new ConnectionLost("client stopped"));
    this.first = null;
    this.wakeTimer && clearTimeout(this.wakeTimer);
    this.stopHeartbeat();
    this.wake?.();
    this.connection?.close();
    await this.loopDone;
    this.setState("stopped");
  }

  call<K extends CommandName>(method: K, params: CommandMap[K]["params"]): Promise<CommandMap[K]["result"]> {
    if (this.state !== "connected") {
      return Promise.reject(new ConnectionLost(`not connected (${this.state})`));
    }
    return this.request(method, params) as Promise<CommandMap[K]["result"]>;
  }

  on<K extends EventName>(name: K, handler: (params: EventMap[K]) => void): () => void {
    const handlers = this.eventHandlers.get(name) ?? new Set();
    handlers.add(handler as (params: never) => void);
    this.eventHandlers.set(name, handlers);
    return () => handlers.delete(handler as (params: never) => void);
  }

  onState(handler: (state: ConnectionState, detail?: string) => void): () => void {
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }

  private async loop(): Promise<void> {
    const policy = this.options.reconnect === false ? null : (this.options.reconnect ?? DEFAULT_RECONNECT);
    let delay = policy?.minMs ?? 0;
    while (this.running) {
      this.setState("connecting");
      const end = await this.session();
      if (!this.running) {
        return;
      }
      this.setState("disconnected", end.error.message);
      if (!policy || this.fatal) {
        this.first?.reject(this.fatal ?? end.error);
        this.first = null;
        this.running = false;
        return;
      }
      delay = end.authenticated ? policy.minMs : Math.min(delay * 2, policy.maxMs);
      await this.sleep(delay);
    }
  }

  private session(): Promise<SessionEnd> {
    return new Promise((resolve) => {
      let authenticated = false;
      let ended = false;
      const end = (reason: string) => {
        if (ended) {
          return;
        }
        ended = true;
        this.connection = null;
        this.stopHeartbeat();
        const why = this.dropReason ?? reason;
        this.dropReason = null;
        this.capabilities = null;
        this.failPending(new ConnectionLost(why));
        resolve({ authenticated, error: new ConnectionLost(why) });
      };
      openConnection(this.options.endpoint, {
        onLine: (line) => this.onLine(line),
        onClose: end,
        onLog: this.options.onLog,
      }).then(
        async (connection) => {
          this.connection = connection;
          try {
            const hello = await this.request("authenticate", { token: "", protocol: PROTOCOL_VERSION });
            const reply = hello as CommandMap["authenticate"]["result"];
            this.hubName = reply.hubName;
            this.hubVersion = reply.hubVersion ?? null;
            this.capabilities = reply.capabilities ?? null;
            authenticated = true;
            this.startHeartbeat(connection);
            this.setState("connected");
            this.first?.resolve();
            this.first = null;
          } catch (error) {
            if (error instanceof RpcError) {
              this.fatal = error;
            }
            connection.close();
          }
        },
        (error: Error) => end(error.message),
      );
    });
  }

  /** Any frame from the hub, an error reply included, proves the link is alive; only silence drops it. */
  private startHeartbeat(connection: Connection): void {
    const policy = this.options.heartbeat === false ? null : (this.options.heartbeat ?? DEFAULT_HEARTBEAT);
    this.stopHeartbeat();
    if (!policy) {
      return;
    }
    this.lastRx = Date.now();
    this.heartbeat = setInterval(() => {
      if (this.connection !== connection || Date.now() - this.lastRx < policy.intervalMs) {
        return;
      }
      this.request("ping", {}, policy.timeoutMs).catch((error: unknown) => {
        if (this.connection === connection && error instanceof ConnectionLost) {
          this.dropReason = "the hub did not answer a ping";
          this.options.onLog?.("the hub did not answer a ping, reconnecting");
          connection.close();
        }
      });
    }, Math.max(1, Math.floor(policy.intervalMs / 2)));
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private request(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    const connection = this.connection;
    if (!connection) {
      return Promise.reject(new ConnectionLost("not connected"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ConnectionLost(`${method} timed out`));
      }, timeoutMs ?? this.options.requestTimeoutMs ?? 15000);
      this.pending.set(id, { resolve, reject, timer });
      connection.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  private onLine(line: string): void {
    this.lastRx = Date.now();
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
      clearTimeout(pending.timer);
      if (frame.error) {
        pending.reject(new RpcError(frame.error.code ?? -32603, frame.error.message ?? "error"));
      } else {
        pending.resolve(frame.result);
      }
    } else if (typeof frame.method === "string") {
      for (const handler of this.eventHandlers.get(frame.method) ?? []) {
        handler(frame.params as never);
      }
    }
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.wakeTimer = setTimeout(resolve, ms);
    });
  }

  private setState(state: ConnectionState, detail?: string): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    for (const handler of this.stateHandlers) {
      handler(state, detail);
    }
  }
}
