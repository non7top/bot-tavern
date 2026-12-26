import type { ConnectionState } from "@bot-tavern/client";
import type { CommandName, EventName } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { type HubClientLike, HubService, isCommand, type Sink } from "./hubService.js";

class StubClient implements HubClientLike {
  started = false;
  stopped = false;
  calls: [string, unknown][] = [];
  failStart: Error | null = null;
  private stateHandlers: ((state: ConnectionState, detail?: string) => void)[] = [];
  private eventHandlers = new Map<string, ((params: never) => void)[]>();

  async start() {
    this.started = true;
    if (this.failStart) {
      throw this.failStart;
    }
  }
  async stop() {
    this.stopped = true;
  }
  async call(method: CommandName, params: never) {
    this.calls.push([method, params]);
    return { ok: true };
  }
  on(name: EventName, handler: (params: never) => void) {
    this.eventHandlers.set(name, [...(this.eventHandlers.get(name) ?? []), handler]);
    return () => undefined;
  }
  onState(handler: (state: ConnectionState, detail?: string) => void) {
    this.stateHandlers.push(handler);
    return () => undefined;
  }
  emit(name: EventName, params: unknown) {
    for (const handler of this.eventHandlers.get(name) ?? []) {
      handler(params as never);
    }
  }
  setState(state: ConnectionState, detail?: string) {
    for (const handler of this.stateHandlers) {
      handler(state, detail);
    }
  }
}

function setup() {
  const clients: StubClient[] = [];
  const events: [string, unknown][] = [];
  const states: [string, string | undefined][] = [];
  const sink: Sink = { event: (name, params) => events.push([name, params]), state: (state, detail) => states.push([state, detail]) };
  const service = new HubService(() => {
    const client = new StubClient();
    clients.push(client);
    return client;
  }, sink);
  return { service, clients, events, states };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const endpoint = { kind: "socket", path: "/tmp/x" } as const;

describe("isCommand", () => {
  it("accepts only protocol commands", () => {
    expect(isCommand("list_rooms")).toBe(true);
    expect(isCommand("constructor")).toBe(false);
    expect(isCommand("__proto__")).toBe(false);
    expect(isCommand(5)).toBe(false);
  });
});

describe("HubService", () => {
  it("forwards events and state from the live client", async () => {
    const { service, clients, events, states } = setup();
    service.connect(endpoint);
    await flush();
    clients[0]?.emit("room_paused", { roomId: "/a" });
    clients[0]?.setState("connected");
    expect(events).toEqual([["room_paused", { roomId: "/a" }]]);
    expect(states).toEqual([["connected", undefined]]);
  });

  it("supports connecting with an in-process or custom client factory", async () => {
    const { service, states } = setup();
    const custom = new StubClient();
    service.connectWith(() => custom);
    await flush();
    custom.setState("connected");
    expect(states).toEqual([["connected", undefined]]);
  });

  it("calls through only for known commands", async () => {
    const { service, clients } = setup();
    await expect(service.call("list_rooms", {})).rejects.toThrow("not connected");
    service.connect(endpoint);
    await flush();
    await expect(service.call("rm_rf", {})).rejects.toThrow("unknown command");
    await expect(service.call("send_message", { roomId: "/a", text: "hi" })).resolves.toEqual({ ok: true });
    expect(clients[0]?.calls).toEqual([["send_message", { roomId: "/a", text: "hi" }]]);
  });

  it("stops the old client on reconnect and ignores its late events", async () => {
    const { service, clients, events } = setup();
    service.connect(endpoint);
    service.connect(endpoint);
    await flush();
    expect(clients[0]?.stopped).toBe(true);
    clients[0]?.emit("room_paused", { roomId: "/old" });
    clients[1]?.emit("room_paused", { roomId: "/new" });
    expect(events).toEqual([["room_paused", { roomId: "/new" }]]);
  });

  it("reports a failed start as a disconnected state", async () => {
    const { service, states } = setup();
    service.connect(endpoint);
    const failing = new StubClient();
    failing.failStart = new Error("spawn failed");
    const bad = new HubService(() => failing, { event: () => undefined, state: (s, d) => states.push([s, d]) });
    bad.connect(endpoint);
    await flush();
    expect(states).toContainEqual(["disconnected", "spawn failed"]);
  });

  it("stops the client and refuses calls afterwards", async () => {
    const { service, clients } = setup();
    service.connect(endpoint);
    await flush();
    await service.stop();
    expect(clients[0]?.stopped).toBe(true);
    await expect(service.call("list_rooms", {})).rejects.toThrow("not connected");
  });
});
