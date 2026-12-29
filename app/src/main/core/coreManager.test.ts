import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatClientLike } from "@bot-tavern/core";
import { createIdentity } from "@bot-tavern/client";
import type { ChatEventName, Room } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { EndpointSetting } from "../../shared/settings.js";
import { CoreManager } from "./coreManager.js";
import { DirectHost } from "./direct.js";
import { HubService } from "./hubService.js";

const cleanups: Array<() => Promise<void> | void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-mgr-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

class FakeChatClient implements ChatClientLike {
  state: ChatClientLike["state"] = "disconnected";
  stopped = false;
  private readonly events = new Map<string, Array<(params: never) => void>>();
  private readonly states: Array<(state: ChatClientLike["state"], detail?: string) => void> = [];

  constructor(private readonly rooms: Room[]) {}

  async start(): Promise<void> {
    this.state = "connected";
    for (const handler of this.states) {
      handler("connected");
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.state = "stopped";
  }

  async call(method: string): Promise<never> {
    if (method === "list_rooms") {
      return { rooms: this.rooms } as never;
    }
    return {} as never;
  }

  on(name: ChatEventName, handler: (params: never) => void): () => void {
    this.events.set(name, [...(this.events.get(name) ?? []), handler]);
    return () => undefined;
  }

  onState(handler: (state: ChatClientLike["state"], detail?: string) => void): () => void {
    this.states.push(handler);
    return () => undefined;
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("CoreManager", () => {
  it("runs local Core in-process for legacy endpoint settings and forwards downstream rooms", async () => {
    const dir = tempDir();
    const states: Array<{ state: string; projects?: boolean; hostRunner?: boolean }> = [];
    const events: Array<{ name: string; params: unknown }> = [];
    const fakeRoom: Room = {
      id: "/work/demo",
      title: "demo",
      custom: false,
      maxAutoTurns: 6,
      remainingTurns: 6,
      paused: false,
      defaultResponder: null,
      peers: [],
      updatedAt: 0,
    };
    const fakeChat = new FakeChatClient([fakeRoom]);
    const service = new HubService(
      () => {
        throw new Error("should not call external HubClient for in-process core");
      },
      {
        event: (name, params) => events.push({ name, params }),
        state: (state, _detail, _v, capabilities) =>
          states.push({ state, projects: capabilities?.projects, hostRunner: capabilities?.hostRunner }),
      },
    );
    const directHost = new DirectHost(async () => ({ stop: async () => undefined }));
    const manager = new CoreManager({
      directHost,
      service,
      paths: { stateDir: dir, directSocket: path.join(dir, "direct.sock"), version: "0.20.0" },
      makeChatClient: () => fakeChat,
    });
    cleanups.push(() => manager.stop());

    await manager.connect({ endpoint: { kind: "wsl", distro: "Ubuntu" } });
    await flush();

    expect(states).toContainEqual({ state: "connected", projects: true, hostRunner: true });
    expect(events.some((e) => e.name === "projects_snapshot")).toBe(true);
    expect(events.some((e) => e.name === "rooms_snapshot")).toBe(true);
    expect(events.some((e) => e.name === "chat_state_changed")).toBe(true);
    expect(events.some((e) => e.name === "chat_resync")).toBe(true);

    const { projects } = (await service.call("list_projects", {})) as { projects: Array<{ path: string; machine: string }> };
    expect(projects).toEqual([expect.objectContaining({ path: "/work/demo", machine: "Ubuntu" })]);
    const added = (await service.call("add_project", { path: "/work/typed" })) as { project: { machine: string } };
    expect(added.project.machine).toBe("Ubuntu");

    expect(manager.getCore()?.capabilities(true).launcher).toBe(false);
    await manager.connect({ endpoint: { kind: "wsl", distro: "Ubuntu" }, allowSpawn: true });
    expect(manager.getCore()?.capabilities(true).launcher).toBe(true);
  });

  it("keeps the active Core connection when a network setting lacks a pinned key", async () => {
    const dir = tempDir();
    const externalConnects: string[] = [];
    const service = new HubService(
      (endpoint) => {
        externalConnects.push(endpoint.kind);
        throw new Error("stop test");
      },
      { event: () => undefined, state: () => undefined },
    );
    const directHost = new DirectHost(async () => ({ stop: async () => undefined }));
    const manager = new CoreManager({
      directHost,
      service,
      paths: { stateDir: dir, directSocket: path.join(dir, "direct.sock"), version: "0.20.0" },
      makeChatClient: () => new FakeChatClient([]),
      networkFor: () => undefined,
    });
    cleanups.push(() => manager.stop());

    await manager.connect({ endpoint: { kind: "local" } });
    await flush();
    const activeCore = manager.getCore();
    expect(activeCore).not.toBeNull();

    const network: EndpointSetting = { kind: "network", host: "192.0.2.10", port: 7777, client: "app" };
    await expect(manager.connect({ endpoint: network })).rejects.toThrow("not trusted yet");
    expect(manager.getCore()).toBe(activeCore);
    expect(externalConnects).toEqual([]);
  });

  it("connects to an external Core socket and exposes trusted network pins to local Core", async () => {
    const dir = tempDir();
    const seenEndpoints: string[] = [];
    const identity = createIdentity().identity;
    const service = new HubService(
      (endpoint) => {
        seenEndpoints.push(endpoint.kind);
        return new FakeChatClient([]) as unknown as ReturnType<ConstructorParameters<typeof HubService>[0]>;
      },
      { event: () => undefined, state: () => undefined },
    );
    const directHost = new DirectHost(async () => ({ stop: async () => undefined }));
    const manager = new CoreManager({
      directHost,
      service,
      paths: { stateDir: dir, directSocket: path.join(dir, "direct.sock"), version: "0.20.0" },
      networkFor: () => ({ hubKey: "a2V5", identity }),
      makeChatClient: (target) => {
        seenEndpoints.push(`chatPool:${target.endpoint.kind}`);
        return new FakeChatClient([]);
      },
    });
    cleanups.push(() => manager.stop());

    await manager.connect({ endpoint: { kind: "network", host: "192.0.2.10", port: 7777, client: "app" } });
    expect(seenEndpoints).toEqual(["chatPool:noise"]);
    expect(manager.getCore()?.capabilities().hostRunner).toBe(false);

    await manager.connect({ endpoint: { kind: "local" }, core: { kind: "socket", path: "/run/core.sock" } });
    expect(manager.getCore()).toBeNull();
    expect(seenEndpoints).toEqual(["chatPool:noise", "socket"]);
  });
});
