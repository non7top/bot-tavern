import { GLOBAL_PROJECT_ID, type Project, type Room, type ServerCapabilities } from "@bot-tavern/protocol";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CAPABILITIES, initialState } from "../renderer/state.js";
import type { Store } from "../renderer/store.js";
import { type ContextPeer, createPluginContext, loadEnabled, saveEnabled } from "./index.js";

const peer = (sessionId: string, handle: string): ContextPeer => ({
  handle,
  name: handle,
  sessionId,
  pid: 1,
  cwd: "/p1",
  agent: "claude",
  status: "idle",
  muted: false,
  rolePrompt: "",
  invited: false,
  project: "p1",
});

const project = (id: string): Project => ({
  id,
  title: id,
  path: `/${id}`,
  machine: "local",
  archived: false,
  createdAt: 0,
});

const room = (id: string, projectId: string, peers: ContextPeer[] = []): Room => ({
  id,
  title: id,
  projectId,
  custom: false,
  maxAutoTurns: 6,
  remainingTurns: 6,
  paused: false,
  defaultResponder: null,
  peers,
  updatedAt: 0,
});

describe("plugins contract", () => {
  it("scopes rooms, peers, and pluginData to the selected project for project plugins", async () => {
    const caps: ServerCapabilities = { ...DEFAULT_CAPABILITIES, projects: true, pluginData: true, chat: true };
    const sharedPeer = peer("s1", "alpha");
    const store = {
      getState: () => ({
        ...initialState,
        capabilities: caps,
        projects: [project("p1"), project("p2")],
        selectedProjectId: "p1",
        rooms: [
          room("r1", "p1", [sharedPeer]),
          room("r2", "p1", [sharedPeer, peer("s2", "beta")]),
          room("r3", "p2", [peer("s3", "gamma")]),
        ],
        pluginData: {
          kanban: {
            p1: { pluginId: "kanban", projectId: "p1", revision: 2, data: { cols: 3 }, updatedAt: 1 },
          },
        },
      }),
      loadPluginData: vi.fn(async () => null),
      savePluginData: vi.fn(async (_id, _proj, data) => ({
        pluginId: "kanban",
        projectId: "p1",
        revision: 3,
        data,
        updatedAt: 2,
      })),
      call: vi.fn(async () => ({ projects: [] })),
    } as unknown as Store;

    const invokeHost = vi.fn(async () => ({ ok: true, data: {}, nextCursor: null, warnings: [] }));
    const openPlugin = vi.fn();

    const ctx = createPluginContext({
      plugin: { id: "kanban", scope: "project" },
      store,
      invokeHost,
      openPlugin,
    });

    expect(ctx.project?.id).toBe("p1");
    expect(ctx.rooms.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(ctx.peers.map((p) => p.handle)).toEqual(["alpha", "beta"]);
    expect(ctx.pluginData.get()?.revision).toBe(2);

    await ctx.pluginData.load();
    expect(store.loadPluginData).toHaveBeenCalledWith("kanban", "p1");
    await ctx.pluginData.save({ cols: 4 }, 2);
    expect(store.savePluginData).toHaveBeenCalledWith("kanban", "p1", { cols: 4 }, 2);
    await ctx.invokeHost("scan", { cwd: "/p1" });
    expect(invokeHost).toHaveBeenCalledWith("kanban", "scan", { cwd: "/p1" });
    ctx.openPlugin("asg");
    expect(openPlugin).toHaveBeenCalledWith("asg");
  });

  it("uses global scope for global plugins", async () => {
    const store = {
      getState: () => ({
        ...initialState,
        projects: [project("p1")],
        selectedProjectId: "p1",
        rooms: [room("r1", "p1"), room("r2", "p2")],
      }),
      loadPluginData: vi.fn(async () => null),
      savePluginData: vi.fn(async () => ({
        pluginId: "history",
        projectId: GLOBAL_PROJECT_ID,
        revision: 1,
        data: {},
        updatedAt: 1,
      })),
      call: vi.fn(async () => ({})),
    } as unknown as Store;

    const ctx = createPluginContext({
      plugin: { id: "history", scope: "global" },
      store,
      invokeHost: vi.fn(),
      openPlugin: vi.fn(),
    });

    expect(ctx.project).toBeNull();
    expect(ctx.rooms.map((r) => r.id)).toEqual(["r1", "r2"]);
    await ctx.pluginData.load();
    expect(store.loadPluginData).toHaveBeenCalledWith("history", GLOBAL_PROJECT_ID);
  });

  it("loads defaultEnabled plugins on fresh, upgraded, or damaged storage and respects explicit saves", () => {
    expect(loadEnabled({ getItem: () => null })).toEqual(["chats"]);
    expect(loadEnabled({ getItem: () => "{bad" })).toEqual(["chats"]);
    // Upgrade from before defaultEnabled plugins existed adds chats automatically.
    expect(loadEnabled({ getItem: (k) => (k === "bot-tavern.plugins" ? "[]" : null) })).toEqual(["chats"]);
    expect(loadEnabled({ getItem: (k) => (k === "bot-tavern.plugins" ? '["asg"]' : null) })).toEqual(["chats", "asg"]);

    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveEnabled(storage, ["asg"]);
    expect(loadEnabled(storage)).toEqual(["asg"]);
  });
});
