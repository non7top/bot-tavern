import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hub, HubServer } from "@bot-tavern/hub";
import { Journal, type Transport } from "@bot-tavern/hub-core";
import { type CardUpdate, type PeerInfo, PROTOCOL_VERSION, type Room } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPool, isProjectDir, type ChatClientLike, type ChatTarget } from "./chatPool.js";
import { Core } from "./core.js";
import { ERR_INVALID } from "./errors.js";
import { CoreInProcessClient, type InProcessRpcError } from "./server.js";

const cleanups: Array<() => Promise<void> | void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-chat-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

class MemoryTransport implements Transport {
  async send(_peer: PeerInfo, _text: string): Promise<void> {}
}

function makeFakeChatClient(initialRooms: Room[]): {
  client: ChatClientLike;
  emit: (name: string, params: unknown) => void;
  setState: (state: "connecting" | "connected" | "disconnected" | "stopped", detail?: string) => void;
  addMessage: (roomId: string, text: string, createdAt: number) => void;
  calls: Array<{ method: string; params: unknown }>;
  cards: CardUpdate[];
} {
  const cards: CardUpdate[] = [];
  let state: "connecting" | "connected" | "disconnected" | "stopped" = "disconnected";
  let rooms = initialRooms.map((r) => ({ ...r }));
  const messages = new Map<string, Array<Record<string, unknown>>>();
  const events = new Map<string, Set<(params: unknown) => void>>();
  const stateHandlers = new Set<(s: "connecting" | "connected" | "disconnected" | "stopped", detail?: string) => void>();
  const calls: Array<{ method: string; params: unknown }> = [];
  let seq = 1;

  const setState = (next: "connecting" | "connected" | "disconnected" | "stopped", detail?: string) => {
    state = next;
    for (const h of stateHandlers) {
      h(next, detail);
    }
  };
  const emit = (name: string, params: unknown) => {
    for (const h of events.get(name) ?? []) {
      h(params);
    }
  };

  return {
    calls,
    cards,
    emit,
    setState,
    addMessage: (roomId, text, createdAt) => {
      const list = messages.get(roomId) ?? [];
      list.push({
        id: `m-${seq++}`,
        roomId,
        sender: { handle: "alpha", name: "alpha", sessionId: "s1", trust: "verified" },
        target: "user",
        content: text,
        rawText: text,
        state: "routed",
        consensus: false,
        deliveries: [],
        createdAt,
      });
      messages.set(roomId, list);
    },
    client: {
      get state() {
        return state;
      },
      async start() {
        setState("connected");
      },
      async stop() {
        setState("stopped");
      },
      async call(method, params) {
        calls.push({ method, params });
        if (method === "list_rooms") {
          return { rooms: rooms.map((r) => ({ ...r })) } as never;
        }
        if (method === "list_card_updates") {
          const { after } = params as { after: number };
          return { journal: "j1", updates: cards.filter((c) => c.seq > after) } as never;
        }
        if (method === "list_messages") {
          const { roomId } = params as { roomId: string };
          return { messages: [...(messages.get(roomId) ?? [])] } as never;
        }
        if (method === "create_room") {
          const { title } = params as { title: string };
          const room: Room = {
            id: `room:${seq++}`,
            title,
            custom: true,
            maxAutoTurns: 6,
            remainingTurns: 6,
            paused: false,
            defaultResponder: null,
            peers: [],
            updatedAt: Date.now(),
          };
          rooms.push(room);
          return { room } as never;
        }
        if (method === "close_room") {
          const { roomId } = params as { roomId: string };
          rooms = rooms.filter((r) => r.id !== roomId);
          return {} as never;
        }
        if (method === "rename_room") {
          const { roomId, title } = params as { roomId: string; title: string };
          const room = rooms.find((r) => r.id === roomId);
          if (!room) {
            throw new Error("no room");
          }
          room.title = title;
          return { room: { ...room } } as never;
        }
        if (method === "send_message") {
          return { messageId: `m-${seq++}` } as never;
        }
        if (method === "set_rules") {
          const { rules } = params as { rules: string };
          return { rules, defaultRules: "default", custom: true } as never;
        }
        if (method === "set_hub_settings") {
          return { batchUnaddressed: true } as never;
        }
        throw new Error(`unexpected method ${method}`);
      },
      on(name, handler) {
        const set = events.get(name) ?? new Set();
        set.add(handler as (p: unknown) => void);
        events.set(name, set);
        return () => set.delete(handler as (p: unknown) => void);
      },
      onState(handler) {
        stateHandlers.add(handler);
        return () => stateHandlers.delete(handler);
      },
    },
  };
}

const emptyRoom = (id: string, title = path.basename(id) || id): Room => ({
  id,
  title,
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 100,
});

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

describe("ChatPool integration", () => {
  it("loads non-archived projects, connects to a real HubServer via @bot-tavern/client, and signals resync after reconnect", async () => {
    const dir = tempDir();
    const repoDir = path.join(dir, "repo-a");
    const archivedDir = path.join(dir, "repo-archived");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(archivedDir, { recursive: true });
    const realRepoDir = fs.realpathSync(repoDir);
    const realArchivedDir = fs.realpathSync(archivedDir);

    const hub = new Hub({
      journalPath: path.join(dir, "journal.db"),
      selfPid: 999999,
      scan: () => [
        { name: "alpha", pid: 101, sessionId: "s-1", cwd: realRepoDir, projectPath: null, agent: "claude", status: "idle" },
        { name: "beta", pid: 102, sessionId: "s-2", cwd: realArchivedDir, projectPath: null, agent: "claude", status: "idle" },
      ],
      transport: new MemoryTransport(),
    });
    await hub.refresh();
    const server = new HubServer(hub);
    const sock = path.join(dir, "hub.sock");
    await server.listen(sock);
    cleanups.push(async () => {
      await server.close();
      hub.close();
    });

    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
    });
    const kept = core.projects.add({ path: path.join(dir, "preloaded"), title: "Preloaded", machine: "linux" }, 10);
    const arch = core.projects.add({ path: realArchivedDir, title: "ArchivedRepo", machine: "linux" }, 11);
    core.projects.archive(arch.id);

    // The repositories here are temporary directories, which are not registered by default.
    const pool = new ChatPool(core, { roomProjectsPath: path.join(dir, "room-projects.json"), discoverable: () => true });
    await pool.start([{ machine: "linux", endpoint: { kind: "socket", path: sock } }]);
    cleanups.push(() => pool.stop());

    const appClient = new CoreInProcessClient(core);
    cleanups.push(() => appClient.stop());
    const replayedEvents: string[] = [];
    const resyncs: string[] = [];
    appClient.on("message_created", ({ message }) => replayedEvents.push(message.content));
    appClient.on("chat_resync", ({ machine }) => resyncs.push(machine));
    await appClient.start();
    expect(appClient.capabilities?.chat).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 40));
    const { projects } = await appClient.call("list_projects", {});
    expect(projects.map((p) => p.id)).toContain(kept.id);
    expect(projects.some((p) => p.path === realRepoDir && !p.archived)).toBe(true);
    expect(projects.some((p) => p.path === realArchivedDir)).toBe(false);

    const { rooms } = await appClient.call("list_rooms", {});
    const repoRoom = rooms.find((r) => r.id === realRepoDir);
    expect(repoRoom?.machine).toBe("linux");
    expect(repoRoom?.projectId).toBe(projects.find((p) => p.path === realRepoDir)?.id);

    await appClient.call("send_message", { roomId: realRepoDir, text: "hello from core" });
    const firstList = await appClient.call("list_messages", { roomId: realRepoDir });
    expect(firstList.messages.some((m) => m.content === "hello from core" && m.machine === "linux")).toBe(true);

    // Simulate chat integration restart + message written during downtime -> emits chat_resync (not flooded message_created).
    expect(resyncs).toContain("linux");
    replayedEvents.length = 0;
    resyncs.length = 0;
    await server.close();
    const journal2 = new Journal(path.join(dir, "journal.db"));
    journal2.close();
    await hub.sendUserMessage(realRepoDir, "missed while disconnected");
    const server2 = new HubServer(hub);
    await server2.listen(sock);
    cleanups.push(() => server2.close());

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for chat_resync")), 4000);
      const check = setInterval(() => {
        if (resyncs.includes("linux")) {
          clearInterval(check);
          clearTimeout(timer);
          resolve();
        }
      }, 25);
    });
    expect(replayedEvents).toEqual([]);
    const caughtUp = await appClient.call("list_messages", { roomId: realRepoDir });
    expect(caughtUp.messages.some((m) => m.content === "missed while disconnected" && m.machine === "linux")).toBe(true);
  });

  it("disambiguates roomIds across machines, prunes closed rooms, and fans out prefs", async () => {
    const dir = tempDir();
    const fakeWsl = makeFakeChatClient([emptyRoom("/work/app", "app")]);
    const fakeRemote = makeFakeChatClient([emptyRoom("/work/app", "app")]);
    const targets: ChatTarget[] = [
      { machine: "wsl", endpoint: { kind: "socket", path: "/unused-1" } },
      { machine: "remote", endpoint: { kind: "socket", path: "/unused-2" } },
    ];

    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
    });
    const pool = new ChatPool(core, {
      roomProjectsPath: path.join(dir, "room-projects.json"),
      makeClient: (t) => (t.machine === "wsl" ? fakeWsl.client : fakeRemote.client),
    });
    await pool.start(targets);
    cleanups.push(() => pool.stop());

    const appClient = new CoreInProcessClient(core);
    cleanups.push(() => appClient.stop());
    await appClient.start();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Both machines share /work/app; sending without machine must fail rather than guess.
    try {
      await appClient.call("send_message", { roomId: "/work/app", text: "ambiguous" });
      throw new Error("expected ambiguity error");
    } catch (error) {
      expect((error as InProcessRpcError).code).toBe(ERR_INVALID);
    }

    // Sending with machine strips `machine` before calling the integration.
    await appClient.call("send_message", { roomId: "/work/app", text: "to wsl", machine: "wsl" });
    expect(fakeWsl.calls.at(-1)).toEqual({ method: "send_message", params: { roomId: "/work/app", text: "to wsl" } });

    // Broadcast prefs fan out to all connected integrations when machine is omitted.
    await appClient.call("set_rules", { rules: "custom rules" });
    expect(fakeWsl.calls.some((c) => c.method === "set_rules")).toBe(true);
    expect(fakeRemote.calls.some((c) => c.method === "set_rules")).toBe(true);

    // Project rename updates project.title only; chat room rename stays on the integration.
    const { projects } = await appClient.call("list_projects", {});
    const wslProj = projects.find((p) => p.machine === "wsl" && p.path === "/work/app");
    if (!wslProj) {
      throw new Error("missing wsl project");
    }
    await appClient.call("rename_project", { projectId: wslProj.id, title: "WSL App" });
    await appClient.call("rename_room", { roomId: "/work/app", title: "Room Custom Name", machine: "wsl" });
    expect((await appClient.call("list_projects", {})).projects.find((p) => p.id === wslProj.id)?.title).toBe("WSL App");

    // create_room with projectId strips projectId and persists mapping; close_room prunes it immediately.
    const created = await appClient.call("create_room", { title: "Task 1", projectId: wslProj.id, machine: "wsl" });
    expect(fakeWsl.calls.at(-1)).toEqual({ method: "create_room", params: { title: "Task 1" } });
    expect(created.room.projectId).toBe(wslProj.id);
    expect(created.room.machine).toBe("wsl");

    const snapshots: Room[][] = [];
    appClient.on("rooms_snapshot", ({ rooms }) => snapshots.push(rooms));
    await appClient.call("close_room", { roomId: created.room.id, machine: "wsl" });
    expect(snapshots.at(-1)?.some((r) => r.id === created.room.id)).toBe(false);

    // Fake reconnect emits chat_resync without flooding message_created.
    fakeWsl.setState("disconnected");
    fakeWsl.addMessage("/work/app", "caught up", 500);
    const resyncs: string[] = [];
    const createdEvents: string[] = [];
    appClient.on("chat_resync", ({ machine }) => resyncs.push(machine));
    appClient.on("message_created", ({ message }) => createdEvents.push(message.content));
    fakeWsl.setState("connected");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(resyncs).toEqual(["wsl"]);
    expect(createdEvents).toEqual([]);

    expect(PROTOCOL_VERSION).toBe(1);
  });

  it("emits initial and live chat_state_changed events and chat_resync on async first connect", async () => {
    const dir = tempDir();
    const fake = makeFakeChatClient([emptyRoom("/work/first", "first")]);
    let resolveConnect!: () => void;
    const origStart = fake.client.start.bind(fake.client);
    fake.client.start = () =>
      new Promise<void>((resolve) => {
        resolveConnect = async () => {
          await origStart();
          resolve();
        };
      });

    const core = new Core({
      projectsPath: path.join(dir, "projects.json"),
      pluginDataDir: path.join(dir, "plugin-data"),
    });
    const pool = new ChatPool(core, { makeClient: () => fake.client });
    cleanups.push(() => pool.stop());
    const pendingAdd = pool.add({ machine: "local", endpoint: { kind: "socket", path: "/unused" } });

    const states: Array<{ machine: string; state: string; detail?: string }> = [];
    const resyncs: string[] = [];
    const appClient = new CoreInProcessClient(core);
    cleanups.push(() => appClient.stop());
    appClient.on("chat_state_changed", (s) => states.push(s));
    appClient.on("chat_resync", (r) => resyncs.push(r.machine));
    await appClient.start();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(states).toContainEqual({ machine: "local", state: "disconnected" });
    fake.setState("disconnected", "ssh refused");
    expect(states.at(-1)).toEqual({ machine: "local", state: "disconnected", detail: "ssh refused" });

    resolveConnect();
    await pendingAdd;
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(states.at(-1)).toEqual({ machine: "local", state: "connected", detail: undefined });
    expect(resyncs).toContain("local");
  });
});

describe("ChatPool card updates", () => {
  it("catches up on connect and takes new ones when told, without a room being open", async () => {
    const core = new Core();
    const { id } = core.addProject({ path: "/srv/app", machine: "local" });
    const fake = makeFakeChatClient([]);
    const pool = new ChatPool(core, { makeClient: () => fake.client });
    cleanups.push(() => pool.stop());
    const titles = () => (core.getPluginData("kanban", id)?.data as { cards: { title: string }[] } | undefined)?.cards.map((c) => c.title);

    fake.cards.push({ seq: 1, roomId: "/srv/app", by: "alpha", title: "while away" });
    await pool.add({ machine: "local", endpoint: { kind: "stdio", command: "unused" } as never });
    await vi.waitFor(() => expect(titles()).toEqual(["while away"]));

    fake.cards.push({ seq: 2, roomId: "/srv/app.worktrees/bt_claude_0000000a", by: "beta", title: "from a worktree" });
    fake.emit("cards_changed", {});
    await vi.waitFor(() => expect(titles()).toEqual(["while away", "from a worktree"]));
    expect(fake.calls.filter((c) => c.method === "list_card_updates").at(-2)?.params).toEqual({ after: 1 });
  });
});

describe("isProjectDir", () => {
  it("leaves out homes and temporary directories, not what is inside a home", () => {
    for (const dir of ["/root", "/home/someone", "/Users/someone/", "/tmp", "/tmp/a/b", "/var/tmp/x", "/private/tmp/x"]) {
      expect(isProjectDir(dir), dir).toBe(false);
    }
    for (const dir of ["/home/someone/work", "/srv/app", "/home", "/tmpfiles"]) {
      expect(isProjectDir(dir), dir).toBe(true);
    }
  });
});
