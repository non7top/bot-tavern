import type { ChatMessage, PluginDataEntry, Project, Room, ServerCapabilities } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_CAPABILITIES, initialState, isChatConnected, reduce, totalUnread, UNASSIGNED } from "./state.js";

const project = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  title: id,
  path: `/${id}`,
  machine: "local",
  archived: false,
  createdAt: 0,
  ...over,
});

const room = (id: string, over: Partial<Room> = {}): Room => ({
  id,
  title: id,
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers: [],
  updatedAt: 0,
  ...over,
});

const message = (id: string, roomId: string, createdAt: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  roomId,
  sender: { handle: "alpha", name: "alpha", sessionId: "s1", trust: "verified" },
  target: "all",
  content: id,
  rawText: id,
  state: "routed",
  consensus: false,
  deliveries: [],
  createdAt,
  ...over,
});

const snapshot = (...rooms: Room[]) => ({ type: "event", name: "rooms_snapshot", params: { rooms } }) as const;

describe("rooms", () => {
  it("takes the room list from a snapshot and selects the first room", () => {
    const state = reduce(initialState, snapshot(room("/a"), room("/b")));
    expect(state.rooms.map((r) => r.id)).toEqual(["/a", "/b"]);
    expect(state.selected).toBe("/a");
  });

  it("keeps the selection while it still exists, falls back when it is gone", () => {
    let state = reduce(initialState, snapshot(room("/a"), room("/b")));
    state = reduce(state, { type: "select", roomId: "/b" });
    expect(reduce(state, snapshot(room("/a"), room("/b"))).selected).toBe("/b");
    expect(reduce(state, snapshot(room("/a"))).selected).toBe("/a");
  });

  it("keeps the unassigned view selected across snapshots", () => {
    let state = reduce(initialState, snapshot(room("/a")));
    state = reduce(state, { type: "select", roomId: UNASSIGNED });
    expect(reduce(state, snapshot(room("/a"))).selected).toBe(UNASSIGNED);
  });

  it("marks a room paused and updates a peer's status", () => {
    const peer = { handle: "alpha", name: "alpha", sessionId: "s", pid: 1, cwd: "/a", agent: "claude", status: "idle", muted: false, rolePrompt: "", invited: false, project: "a" } as const;
    let state = reduce(initialState, snapshot(room("/a", { peers: [peer] })));
    state = reduce(state, { type: "event", name: "peer_status_changed", params: { roomId: "/a", handle: "alpha", status: "thinking" } });
    expect(state.rooms[0]?.peers[0]?.status).toBe("thinking");
    state = reduce(state, { type: "event", name: "room_paused", params: { roomId: "/a" } });
    expect(state.rooms[0]).toMatchObject({ paused: true, remainingTurns: 0 });
  });
});

describe("messages", () => {
  it("files messages by room, ordered by time, and replaces an updated one", () => {
    let state = reduce(initialState, { type: "event", name: "message_created", params: { message: message("m2", "/a", 20) } });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m1", "/a", 10) } });
    state = reduce(state, { type: "event", name: "message_updated", params: { message: message("m2", "/a", 20, { state: "failed" }) } });
    expect(state.messages["/a"]?.map((m) => [m.id, m.state])).toEqual([
      ["m1", "routed"],
      ["m2", "failed"],
    ]);
  });

  it("puts a message without a room under unassigned and moves it when released", () => {
    let state = reduce(initialState, {
      type: "event",
      name: "message_created",
      params: { message: message("m1", "", 10, { state: "quarantined" }) },
    });
    expect(state.messages[UNASSIGNED]).toHaveLength(1);
    state = reduce(state, { type: "event", name: "message_updated", params: { message: message("m1", "/a", 10) } });
    expect(state.messages[UNASSIGNED]).toEqual([]);
    expect(state.messages["/a"]).toHaveLength(1);
  });

  it("merges loaded history without duplicating live messages", () => {
    let state = reduce(initialState, { type: "event", name: "message_created", params: { message: message("m2", "/a", 20) } });
    state = reduce(state, { type: "history", roomId: "/a", messages: [message("m1", "/a", 10), message("m2", "/a", 20)] });
    expect(state.messages["/a"]?.map((m) => m.id)).toEqual(["m1", "m2"]);
  });
});

describe("status", () => {
  it("tracks the connection and the last error", () => {
    let state = reduce(initialState, { type: "connection", status: { state: "connected" } });
    expect(state.connection.state).toBe("connected");
    state = reduce(state, { type: "error", message: "boom" });
    expect(state.error).toBe("boom");
    expect(reduce(state, { type: "error", message: null }).error).toBeNull();
  });
});

describe("unread", () => {
  const userSender = { handle: "user", name: "user", sessionId: null, trust: "verified" as const };

  it("counts new messages in other rooms and clears when selected", () => {
    let state = reduce(initialState, snapshot(room("/a"), room("/b")));
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m1", "/b", 10) } });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m2", "/b", 20) } });
    expect(state.unread).toEqual({ "/b": 2 });
    expect(totalUnread(state.unread)).toBe(2);

    state = reduce(state, { type: "select", roomId: "/b" });
    expect(state.unread).toEqual({});
    expect(totalUnread(state.unread)).toBe(0);
  });

  it("counts new messages in the active room while unfocused and clears on focus", () => {
    let state = reduce(initialState, snapshot(room("/a"), room("/b")));
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m1", "/a", 10) } });
    expect(state.unread).toEqual({});

    state = reduce(state, { type: "focus", focused: false });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m2", "/a", 20) } });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m3", "/b", 30) } });
    expect(state.unread).toEqual({ "/a": 1, "/b": 1 });

    state = reduce(state, { type: "focus", focused: true });
    expect(state.unread).toEqual({ "/b": 1 });
  });

  it("ignores user messages, history loads, and delivery updates", () => {
    let state = reduce(initialState, snapshot(room("/a"), room("/b")));
    state = reduce(state, { type: "history", roomId: "/b", messages: [message("h1", "/b", 5)] });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("u1", "/b", 10, { sender: userSender }) } });
    state = reduce(state, { type: "event", name: "message_created", params: { message: message("m1", "/b", 20) } });
    state = reduce(state, { type: "event", name: "message_updated", params: { message: message("m1", "/b", 20, { state: "routed" }) } });
    expect(state.unread).toEqual({ "/b": 1 });
  });
});

describe("projects, pluginData, and capabilities", () => {
  const caps: ServerCapabilities = { projects: true, pluginData: true, chat: true, hostRunner: false, launcher: false };
  const entry = (pluginId: string, projectId: string, revision: number, data: unknown): PluginDataEntry => ({
    pluginId,
    projectId,
    revision,
    data,
    updatedAt: revision * 10,
  });

  it("takes active projects from a snapshot and maintains selectedProjectId", () => {
    let state = reduce(initialState, {
      type: "event",
      name: "projects_snapshot",
      params: { projects: [project("p1"), project("p2"), project("p3", { archived: true })] },
    });
    expect(state.projects.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(state.selectedProjectId).toBe("p1");

    state = reduce(state, { type: "select_project", projectId: "p2" });
    state = reduce(state, { type: "project", project: project("p2", { title: "Renamed" }) });
    expect(state.selectedProjectId).toBe("p2");
    expect(state.projects.find((p) => p.id === "p2")?.title).toBe("Renamed");

    state = reduce(state, { type: "project", project: project("p2", { archived: true }) });
    expect(state.projects.map((p) => p.id)).toEqual(["p1"]);
    expect(state.selectedProjectId).toBe("p1");
  });

  it("stores pluginData by plugin and project and ignores stale revisions", () => {
    let state = reduce(initialState, {
      type: "event",
      name: "plugin_data_updated",
      params: { entry: entry("kanban", "p1", 3, { cols: ["todo"] }) },
    });
    expect(state.pluginData.kanban?.p1?.revision).toBe(3);

    state = reduce(state, { type: "plugin_data", entry: entry("kanban", "p1", 2, { cols: ["stale"] }) });
    expect(state.pluginData.kanban?.p1).toMatchObject({ revision: 3, data: { cols: ["todo"] } });

    state = reduce(state, { type: "plugin_data", entry: entry("kanban", "p1", 4, { cols: ["doing"] }) });
    expect(state.pluginData.kanban?.p1).toMatchObject({ revision: 4, data: { cols: ["doing"] } });
  });

  it("updates capabilities from connection status and resets on disconnect", () => {
    let state = reduce(initialState, { type: "connection", status: { state: "connected", capabilities: caps } });
    expect(state.capabilities).toEqual(caps);

    state = reduce(state, { type: "connection", status: { state: "disconnected" } });
    expect(state.capabilities).toEqual(DEFAULT_CAPABILITIES);

    state = reduce(state, { type: "connection", status: { state: "connected" } });
    expect(state.capabilities).toEqual({ ...DEFAULT_CAPABILITIES, chat: true });

    state = reduce(state, { type: "capabilities", capabilities: caps });
    expect(state.capabilities).toEqual(caps);
  });

  it("tracks downstream chat link states and clears them on disconnect", () => {
    let state = reduce(initialState, { type: "connection", status: { state: "connected", capabilities: caps } });
    expect(isChatConnected(state)).toBe(true);

    state = reduce(state, {
      type: "event",
      name: "chat_state_changed",
      params: { machine: "wsl", state: "connecting", detail: "starting" },
    });
    expect(isChatConnected(state)).toBe(false);

    state = reduce(state, {
      type: "event",
      name: "chat_state_changed",
      params: { machine: "wsl", state: "connected" },
    });
    expect(isChatConnected(state)).toBe(true);

    state = reduce(state, { type: "connection", status: { state: "disconnected" } });
    expect(state.chatStates).toEqual({});
    expect(isChatConnected(state)).toBe(false);
  });
});
