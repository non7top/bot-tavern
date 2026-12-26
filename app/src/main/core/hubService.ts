import type { ConnectionState, Endpoint } from "@bot-tavern/client";
import { COMMAND_NAMES, type CommandName, EVENT_NAMES, type EventName, type ServerCapabilities } from "@bot-tavern/protocol";

export interface HubClientLike {
  start(): Promise<void>;
  stop(): Promise<void>;
  call(method: CommandName, params: never): Promise<unknown>;
  on(name: EventName, handler: (params: never) => void): () => void;
  onState(handler: (state: ConnectionState, detail?: string) => void): () => void;
  readonly hubVersion?: string | null;
  readonly capabilities?: ServerCapabilities | null;
}

export interface Sink {
  event(name: EventName, params: unknown): void;
  state(state: ConnectionState, detail?: string, hubVersion?: string, capabilities?: ServerCapabilities): void;
}

const allowed: ReadonlySet<string> = new Set(COMMAND_NAMES);

export function isCommand(method: unknown): method is CommandName {
  return typeof method === "string" && allowed.has(method);
}

/** Owns the one live hub connection of the app and forwards its events and state to the windows. */
export class HubService {
  private client: HubClientLike | null = null;
  private generation = 0;

  constructor(
    private readonly makeClient: (endpoint: Endpoint) => HubClientLike,
    private readonly sink: Sink,
  ) {}

  /** Replaces the connection. Returns at once; progress arrives as state events. */
  connect(endpoint: Endpoint): void {
    this.connectWith(() => this.makeClient(endpoint));
  }

  /** Connects using a custom client factory (for example an in-process Core client). */
  connectWith(createClient: () => HubClientLike): void {
    const previous = this.client;
    const generation = ++this.generation;
    const client = createClient();
    this.client = client;
    // Late events from a replaced client must not reach the windows.
    const current = () => generation === this.generation;
    client.onState(
      (state, detail) => current() && this.sink.state(state, detail, client.hubVersion ?? undefined, client.capabilities ?? undefined),
    );
    for (const name of EVENT_NAMES) {
      client.on(name, (params) => current() && this.sink.event(name, params));
    }
    void (async () => {
      await previous?.stop().catch(() => undefined);
      await client.start().catch((error: Error) => current() && this.sink.state("disconnected", error.message));
    })();
  }

  call(method: unknown, params: unknown): Promise<unknown> {
    if (!isCommand(method)) {
      return Promise.reject(new Error(`unknown command ${String(method)}`));
    }
    if (!this.client) {
      return Promise.reject(new Error("not connected"));
    }
    return this.client.call(method, (params ?? {}) as never);
  }

  async stop(): Promise<void> {
    this.generation++;
    const client = this.client;
    this.client = null;
    await client?.stop().catch(() => undefined);
  }
}
