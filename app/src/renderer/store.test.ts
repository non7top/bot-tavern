import type { ChatMessage, EventName, PluginDataEntry, Project, Room, ServerCapabilities } from "@bot-tavern/protocol";
import { describe, expect, it, vi } from "vitest";
import type { ConnectionStatus, TavernApi } from "../shared/ipc.js";
import { DEFAULT_PREFS } from "../shared/prefs.js";
import { createStore, OUTBOX_KEY } from "./store.js";

const project = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  title: id,
  path: `/${id}`,
  machine: "local",
  archived: false,
  createdAt: 0,
  ...over,
});

const room = (id: string): Room => ({
  id,
  title: id,
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 0,
});

function fakeApi(initialState: ConnectionStatus, rooms: Room[] = []) {
  let stateHandler: ((status: ConnectionStatus) => void) | null = null;
  let eventHandler: ((name: EventName, params: unknown) => void) | null = null;
  const call = vi.fn(async (method: string, _params?: unknown) => {
    if (method === "list_rooms") {
      return { rooms };
    }
    return {};
  });
  const api: TavernApi = {
    call,
    onEvent(handler) {
      eventHandler = handler;
      return () => undefined;
    },
    onState(handler) {
      stateHandler = handler;
      return () => undefined;
    },
    getState: async () => initialState,
    getSettings: async () => ({ settings: { endpoint: { kind: "local" } }, problem: null }),
    setSettings: async (settings) => settings,
    trustHub: async () => ({ endpoint: { kind: "local" } }),
    getAppKey: async () => ({ id: null, problem: null }),
    getInfo: async () => ({ version: "0.0.0", build: "test", electron: "0" }),
    getPrefs: async () => ({ prefs: DEFAULT_PREFS, problem: null }),
    setPrefs: async (prefs) => ({ prefs, problem: null }),
    pluginInvoke: async () => ({ ok: true, data: {}, nextCursor: null, warnings: [] }),
  };
  return {
    api,
    call,
    emitState: (status: ConnectionStatus) => stateHandler?.(status),
    emitEvent: (name: EventName, params: unknown) => eventHandler?.(name, params),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createStore", () => {
  it("fetches list_rooms when getState reports already connected (missed startup rooms_snapshot)", async () => {
    const { api, call } = fakeApi({ state: "connected" }, [room("/proj")]);
    const store = createStore(api);
    await flush();
    expect(call).toHaveBeenCalledWith("list_rooms", {});
    expect(store.getState().rooms.map((r) => r.id)).toEqual(["/proj"]);
    expect(store.getState().selected).toBe("/proj");
  });

  it("ignores stale list_rooms result when a newer rooms_snapshot already arrived", async () => {
    let resolveList!: (value: { rooms: Room[] }) => void;
    const { api, emitEvent } = fakeApi({ state: "connected" });
    api.call = vi.fn(() => new Promise((resolve) => {
      resolveList = resolve;
    }));
    const store = createStore(api);
    await flush();
    emitEvent("rooms_snapshot", { rooms: [room("/fresh")] });
    resolveList({ rooms: [room("/stale")] });
    await flush();
    expect(store.getState().rooms.map((r) => r.id)).toEqual(["/fresh"]);
  });

  it("refetches list_rooms on reconnect after disconnect", async () => {
    const { api, call, emitState } = fakeApi({ state: "connecting" }, [room("/a")]);
    createStore(api);
    await flush();
    expect(call).not.toHaveBeenCalled();

    const listRooms = () => call.mock.calls.filter(([method]) => method === "list_rooms").length;
    emitState({ state: "connected" });
    await flush();
    expect(listRooms()).toBe(1);

    emitState({ state: "disconnected" });
    emitState({ state: "connected" });
    await flush();
    expect(listRooms()).toBe(2);
  });
});

const chat = (id: string, roomId: string, createdAt: number): ChatMessage => ({
  id,
  roomId,
  sender: { handle: "alpha", name: "alpha", sessionId: "s", trust: "verified" },
  target: "all",
  content: id,
  rawText: id,
  state: "routed",
  consensus: false,
  deliveries: [],
  createdAt,
});

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
};

const sends = (call: ReturnType<typeof fakeApi>["call"]) =>
  call.mock.calls.filter(([method]) => method === "send_message").map(([, params]) => (params as { text: string }).text);

describe("outbox", () => {
  it("queues messages while disconnected and sends them in order once connected", async () => {
    const { api, call, emitState } = fakeApi({ state: "disconnected" });
    const store = createStore(api);
    await store.send("/a", "first");
    await store.send("/a", "second");
    expect(store.getState().outbox.map((e) => e.text)).toEqual(["first", "second"]);
    expect(sends(call)).toEqual([]);

    emitState({ state: "connected" });
    await flush();
    expect(sends(call)).toEqual(["first", "second"]);
    expect(store.getState().outbox).toEqual([]);
  });

  it("sends at once when connected and leaves nothing queued", async () => {
    const { api, call } = fakeApi({ state: "connected" });
    const store = createStore(api);
    await flush();
    await store.send("/a", "hello");
    expect(sends(call)).toEqual(["hello"]);
    expect(store.getState().outbox).toEqual([]);
  });

  it("keeps a message queued when the link drops before it leaves", async () => {
    const { api, emitState } = fakeApi({ state: "connected" });
    api.call = vi.fn(async (method: string) => {
      if (method === "send_message") {
        throw new Error("Error invoking remote method 'hub:call': Error: not connected (disconnected)");
      }
      return { rooms: [] };
    });
    const store = createStore(api);
    await flush();
    await store.send("/a", "hello");
    expect(store.getState().outbox).toMatchObject([{ text: "hello", error: null }]);
    emitState({ state: "disconnected" });
  });

  it("marks a send the hub did not confirm and resends it only when asked", async () => {
    const { api, call } = fakeApi({ state: "connected" });
    let fail = true;
    api.call = vi.fn(async (method: string, params: unknown) => {
      call(method, params);
      if (method === "send_message" && fail) {
        throw new Error("Error invoking remote method 'hub:call': Error: send_message timed out");
      }
      return { rooms: [] };
    }) as TavernApi["call"];
    const store = createStore(api);
    await flush();
    await store.send("/a", "hello");
    const [entry] = store.getState().outbox;
    expect(entry?.error).toBe("not confirmed (send_message timed out); check the feed before sending it again");
    expect(sends(call)).toEqual(["hello"]);

    fail = false;
    await store.retry(entry?.id ?? "");
    expect(sends(call)).toEqual(["hello", "hello"]);
    expect(store.getState().outbox).toEqual([]);
  });

  it("discards a queued message", async () => {
    const { api } = fakeApi({ state: "disconnected" });
    const store = createStore(api);
    await store.send("/a", "hello");
    store.discard(store.getState().outbox[0]?.id ?? "");
    expect(store.getState().outbox).toEqual([]);
  });

  it("keeps the queue across a restart", async () => {
    const storage = memory();
    const first = createStore(fakeApi({ state: "disconnected" }).api, storage);
    await first.send("/a", "hello");

    const { api, call, emitState } = fakeApi({ state: "disconnected" });
    const second = createStore(api, storage);
    expect(second.getState().outbox.map((e) => e.text)).toEqual(["hello"]);
    emitState({ state: "connected" });
    await flush();
    expect(sends(call)).toEqual(["hello"]);
    expect(JSON.parse(storage.getItem(OUTBOX_KEY) ?? "null")).toEqual([]);
  });

  it("ignores a damaged saved queue", () => {
    const storage = memory();
    storage.setItem(OUTBOX_KEY, "{not json");
    expect(createStore(fakeApi({ state: "disconnected" }).api, storage).getState().outbox).toEqual([]);
  });
});

describe("catch-up after a reconnect", () => {
  it("loads what the dropped link missed and counts it as unread", async () => {
    const { api, emitEvent, emitState } = fakeApi({ state: "connected" });
    const missed = chat("m2", "/a", 2);
    api.call = vi.fn(async (method: string) =>
      method === "list_messages" ? { messages: [chat("m1", "/a", 1), missed] } : { rooms: [room("/a"), room("/b")] },
    ) as TavernApi["call"];
    const store = createStore(api);
    await flush();
    store.select("/b");
    emitEvent("message_created", { message: chat("m1", "/a", 1) });
    expect(store.getState().unread["/a"]).toBe(1);

    emitState({ state: "disconnected" });
    emitState({ state: "connected" });
    await flush();
    expect(store.getState().messages["/a"]?.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(store.getState().unread["/a"]).toBe(2);
  });
});

describe("projects, pluginData, and chat_resync", () => {
  const coreCaps: ServerCapabilities = { projects: true, pluginData: true, chat: true, hostRunner: false, launcher: false };

  it("syncs list_projects on connect when supported and ignores stale responses", async () => {
    let resolveProjects!: (value: { projects: Project[] }) => void;
    const { api, emitEvent } = fakeApi({ state: "connected", capabilities: coreCaps });
    api.call = vi.fn((method: string) => {
      if (method === "list_projects") {
        return new Promise((resolve) => {
          resolveProjects = resolve;
        });
      }
      return Promise.resolve({ rooms: [] });
    });
    const store = createStore(api);
    await flush();
    emitEvent("projects_snapshot", { projects: [project("fresh")] });
    resolveProjects({ projects: [project("stale")] });
    await flush();
    expect(store.getState().projects.map((p) => p.id)).toEqual(["fresh"]);
  });

  it("resyncs rooms and catches up messages on chat_resync", async () => {
    const { api, call, emitEvent } = fakeApi({ state: "connected", capabilities: coreCaps }, [room("/a")]);
    api.call = vi.fn(async (method: string, params: unknown) => {
      call(method, params);
      if (method === "list_projects") {
        return { projects: [] };
      }
      if (method === "list_messages") {
        return { messages: [chat("m1", "/a", 1), chat("m2", "/a", 2)] };
      }
      return { rooms: [room("/a")] };
    }) as TavernApi["call"];

    const store = createStore(api);
    await flush();
    emitEvent("message_created", { message: chat("m1", "/a", 1) });
    emitEvent("chat_resync", { machine: "wsl" });
    await flush();

    expect(call).toHaveBeenCalledWith("list_rooms", {});
    expect(store.getState().messages["/a"]?.map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("adds, renames, removes projects and tracks pluginData CAS revisions", async () => {
    const { api } = fakeApi({ state: "connected", capabilities: coreCaps });
    let savedRevision = 0;
    api.call = vi.fn(async (method: string, params: unknown) => {
      if (method === "add_project") {
        const p = params as { path: string; title?: string };
        return { project: project("p1", { path: p.path, title: p.title ?? "p1" }) };
      }
      if (method === "rename_project") {
        const p = params as { projectId: string; title: string };
        return { project: project(p.projectId, { title: p.title }) };
      }
      if (method === "remove_project") {
        const p = params as { projectId: string };
        return { project: project(p.projectId, { archived: true }) };
      }
      if (method === "get_plugin_data") {
        const p = params as { pluginId: string; projectId: string };
        const entry: PluginDataEntry = { pluginId: p.pluginId, projectId: p.projectId, revision: 1, data: { v: 1 }, updatedAt: 10 };
        return { entry };
      }
      if (method === "set_plugin_data") {
        const p = params as { pluginId: string; projectId: string; data: unknown; expectedRevision: number };
        savedRevision = p.expectedRevision;
        const entry: PluginDataEntry = {
          pluginId: p.pluginId,
          projectId: p.projectId,
          revision: p.expectedRevision + 1,
          data: p.data,
          updatedAt: 20,
        };
        return { entry };
      }
      if (method === "list_projects") {
        return { projects: [] };
      }
      return { rooms: [] };
    }) as TavernApi["call"];

    const store = createStore(api);
    await flush();

    await store.addProject("/work/app", "App");
    expect(store.getState().selectedProjectId).toBe("p1");
    await store.renameProject("p1", "Renamed");
    expect(store.getState().projects[0]?.title).toBe("Renamed");

    await store.loadPluginData("kanban", "p1");
    expect(store.getState().pluginData.kanban?.p1?.revision).toBe(1);
    await store.savePluginData("kanban", "p1", { v: 2 });
    expect(savedRevision).toBe(1);
    expect(store.getState().pluginData.kanban?.p1).toMatchObject({ revision: 2, data: { v: 2 } });

    await store.removeProject("p1");
    expect(store.getState().projects).toEqual([]);
    expect(store.getState().selectedProjectId).toBeNull();
  });

  it("keeps outbox queued on Core chat-link unavailability and flushes when chat connects or resyncs", async () => {
    const { api, call, emitEvent } = fakeApi({ state: "connected", capabilities: coreCaps }, [room("/a")]);
    let failMode: "none" | "unavail" | "connecting" = "none";
    api.call = vi.fn(async (method: string, params: unknown) => {
      call(method, params);
      if (method === "send_message") {
        if (failMode === "unavail") {
          throw new Error("Error invoking remote method 'hub:call': Error: no chat integration connected");
        }
        if (failMode === "connecting") {
          throw new Error("Error invoking remote method 'hub:call': Error: chat integration local is connecting");
        }
      }
      if (method === "list_projects") {
        return { projects: [] };
      }
      if (method === "list_messages") {
        return { messages: [] };
      }
      return { rooms: [room("/a")] };
    }) as TavernApi["call"];

    const store = createStore(api);
    await flush();

    // Downstream hub still connecting -> message stays queued without error, not marked failed.
    emitEvent("chat_state_changed", { machine: "local", state: "connecting" });
    await store.send("/a", "queued while connecting");
    expect(store.getState().outbox).toMatchObject([{ text: "queued while connecting", error: null }]);

    // Even if a transient call leaks through before chat_state_changed lands, offline Core errors stay queued.
    emitEvent("chat_state_changed", { machine: "local", state: "connected" });
    await flush();
    expect(sends(call)).toEqual(["queued while connecting"]);
    expect(store.getState().outbox).toEqual([]);

    failMode = "connecting";
    await store.send("/a", "race while dropping");
    expect(store.getState().outbox).toMatchObject([{ text: "race while dropping", error: null }]);

    failMode = "none";
    emitEvent("chat_resync", { machine: "local" });
    await flush();
    expect(sends(call)).toEqual(["queued while connecting", "race while dropping", "race while dropping"]);
    expect(store.getState().outbox).toEqual([]);
  });
});
