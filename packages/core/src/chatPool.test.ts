import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Journal, type Transport } from "@bot-tavern/hub-core";
import { Hub, HubServer } from "@bot-tavern/hub";
import { PROTOCOL_VERSION, type PeerInfo, type Room } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ChatPool, type ChatClientLike, type ChatTarget } from "./chatPool.js";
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
  setState: (state: "connecting" | "connected" | "disconnected" | "stopped") => void;
  setRooms: (rooms: Room[]) => void;
  addMessage: (roomId: string, text: string, createdAt: number) => void;
  calls: Array<{ method: string; params: unknown }>;
} {
  let state: "connecting" | "connected" | "disconnected" | "stopped" = "disconnected";
  let rooms = initialRooms.map((r) => ({ ...r }));
  const messages = new Map<string, Array<Record<string, unknown>>>();
  const events = new Map<string, Set<(params: unknown) => void>>();
  const stateHandlers = new Set<(s: "connecting" | "connected" | "disconnected" | "stopped") => void>();
  const calls: Array<{ method: string; params: unknown }> = [];
  let seq = 1;

  const setState = (next: "connecting" | "connected" | "disconnected" | "stopped") => {
    state = next;
    for (const h of stateHandlers) {
      h(next);
    }
  };
  const emit = (name: string, params: unknown) => {
    for (const h of events.get(name) ?? []) {
      h(params);
    }
  };

  return {
    calls,
    emit,
    setState,
    setRooms: (next) => {
      rooms = next.map((r) => ({ ...r }));
    },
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
  it("loads non-archived projects, connects to a real HubServer via @bot-tavern/client, and catches up after reconnect", async () => {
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
    // Pre-register an archived project so discovery keeps it archived, and one standalone non-archived project.
    const kept = core.projects.add({ path: path.join(dir, "preloaded"), title: "Preloaded", machine: "linux" }, 10);
    const arch = core.projects.add({ path: realArchivedDir, title: "ArchivedRepo", machine: "linux" }, 11);
    core.projects.archive(arch.id);

    const pool = new ChatPool(core, { roomProjectsPath: path.join(dir, "room-projects.json") });
    await pool.start([{ machine: "linux", endpoint: { kind: "socket", path: sock } }]);
    cleanups.push(() => pool.stop());

    const appClient = new CoreInProcessClient(core);
    cleanups.push(() => appClient.stop());
    const receivedEvents: Array<{ id: string; content: string; machine?: string }> = [];
    appClient.on("message_created", ({ message }) => {
      receivedEvents.push({ id: message.id, content: message.content, machine: message.machine });
    });
    await appClient.start();
    expect(appClient.capabilities?.chat).toBe(true);

    // Wait briefly for initial syncOnConnect list_rooms to discover repo-a while keeping ArchivedRepo archived.
    await new Promise((resolve) => setTimeout(resolve, 40));
    const { projects } = await appClient.call("list_projects", {});
    expect(projects.map((p) => p.id)).toContain(kept.id);
    expect(projects.some((p) => p.path === realRepoDir && !p.archived)).toBe(true);
    expect(projects.some((p) => p.path === realArchivedDir)).toBe(false);

    // Forward send_message and list_messages through Core, keeping machine tags intact.
    const { rooms } = await appClient.call("list_rooms", {});
    const repoRoom = rooms.find((r) => r.id === realRepoDir);
    expect(repoRoom?.machine).toBe("linux");
    expect(repoRoom?.projectId).toBe(projects.find((p) => p.path === realRepoDir)?.id);

    await appClient.call("send_message", { roomId: realRepoDir, text: "hello from core" });
    const firstList = await appClient.call("list_messages", { roomId: realRepoDir });
    expect(firstList.messages.some((m) => m.content === "hello from core" && m.machine === "linux")).toBe(true);

    // Simulate chat integration restart (socket drop + message logged directly to journal during downtime) and verify reconnect catch-up.
    await server.close();
    const journal2 = new Journal(path.join(dir, "journal.db"));
    journal2.close();
    await hub.sendUserMessage(realRepoDir, "missed while disconnected");
    const server2 = new HubServer(hub);
    await server2.listen(sock);
    cleanups.push(() => server2.close());

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for reconnect catch-up")), 4000);
      const check = setInterval(() => {
        if (receivedEvents.some((e) => e.content === "missed while disconnected" && e.machine === "linux")) {
          clearInterval(check);
          clearTimeout(timer);
          resolve();
        }
      }, 25);
    });
  });

  it("disambiguates colliding roomIds across machines, keeps room renames in chat, and persists custom room projectId", async () => {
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

    // Project rename updates project.title only; chat room rename stays on the integration.
    const { projects } = await appClient.call("list_projects", {});
    const wslProj = projects.find((p) => p.machine === "wsl" && p.path === "/work/app");
    if (!wslProj) {
      throw new Error("missing wsl project");
    }
    await appClient.call("rename_project", { projectId: wslProj.id, title: "WSL App" });
    await appClient.call("rename_room", { roomId: "/work/app", title: "Room Custom Name", machine: "wsl" });
    expect((await appClient.call("list_projects", {})).projects.find((p) => p.id === wslProj.id)?.title).toBe("WSL App");

    // create_room with projectId strips projectId from chat integration call and persists mapping.
    const created = await appClient.call("create_room", { title: "Task 1", projectId: wslProj.id, machine: "wsl" });
    expect(fakeWsl.calls.at(-1)).toEqual({ method: "create_room", params: { title: "Task 1" } });
    expect(created.room.projectId).toBe(wslProj.id);
    expect(created.room.machine).toBe("wsl");

    // Catch-up on reconnect for fake client.
    fakeWsl.setState("disconnected");
    fakeWsl.addMessage("/work/app", "caught up", 500);
    const replayed: string[] = [];
    appClient.on("message_created", ({ message }) => replayed.push(`${message.machine}:${message.content}`));
    fakeWsl.setState("connected");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(replayed).toContain("wsl:caught up");

    // Validate PROTOCOL_VERSION export stays referenced cleanly.
    expect(PROTOCOL_VERSION).toBe(1);
  });
});
