import type { Room } from "@bot-tavern/protocol";
import { describe, expect, it, vi } from "vitest";
import type { TavernApi } from "../shared/ipc.js";
import { DEFAULT_PREFS } from "../shared/prefs.js";
import { aboutLines, connectionView, loadSelectedHistory, windowTitle } from "./about.js";
import { DEFAULT_CAPABILITIES, UNASSIGNED } from "./state.js";
import { createStore } from "./store.js";

const info = { version: "0.4.0", build: "abc12345", electron: "45.8.2" };

describe("connectionView", () => {
  it("surfaces downstream hub state and detail even while Core is connected", () => {
    expect(connectionView({ connection: { state: "disconnected", detail: "no core" }, chatStates: {} })).toEqual({
      tone: "disconnected",
      label: "disconnected",
      detail: "no core",
    });
    expect(
      connectionView({
        connection: { state: "connected" },
        chatStates: { wsl: { machine: "wsl", state: "disconnected", detail: "ssh exited" } },
      }),
    ).toEqual({
      tone: "disconnected",
      label: "hub disconnected",
      detail: "ssh exited",
    });
    expect(
      connectionView({
        connection: { state: "connected" },
        chatStates: { wsl: { machine: "wsl", state: "connected" } },
      }),
    ).toEqual({ tone: "connected", label: "connected", detail: undefined });
  });
});

describe("aboutLines", () => {
  it("shows the app build and the connected hub's version", () => {
    expect(aboutLines(info, "0.4.0 (abc12345)", true)).toEqual({ app: "app 0.4.0 (abc12345)", hub: "hub 0.4.0 (abc12345)" });
  });

  it("says so when the hub is not connected or reports no version", () => {
    expect(aboutLines(info, undefined, false).hub).toBe("hub not connected");
    expect(aboutLines(info, undefined, true).hub).toBe("hub version not reported");
  });

  it("still renders before the app info has arrived", () => {
    expect(aboutLines(null, undefined, false).app).toBe("app");
  });
});

describe("windowTitle", () => {
  it("formats the base title and prefixes unread counts", () => {
    expect(windowTitle(info, 0)).toBe("bot-tavern 0.4.0 (abc12345)");
    expect(windowTitle(info, 3)).toBe("(3) bot-tavern 0.4.0 (abc12345)");
    expect(windowTitle(null, 0)).toBe("bot-tavern");
    expect(windowTitle(null, 2)).toBe("(2) bot-tavern");
  });
});

describe("loadSelectedHistory", () => {
  it("still fetches history when selecting a room that already received live message_created events", async () => {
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
    const sender = { handle: "alpha", name: "alpha", sessionId: "s1", trust: "verified" as const };
    let emitEvent!: (name: "rooms_snapshot" | "message_created", params: unknown) => void;
    const call = vi.fn(async (method: string, params?: unknown) => {
      if (method === "list_rooms") {
        return { rooms: [room("/a"), room("/b")] };
      }
      if (method === "list_messages" && (params as { roomId: string }).roomId === "/b") {
        return {
          messages: [
            { id: "old", roomId: "/b", sender, target: "all", content: "old", rawText: "old", state: "routed", consensus: false, deliveries: [], createdAt: 10 },
          ],
        };
      }
      return { projects: [], messages: [] };
    });
    const api: TavernApi = {
      call,
      onEvent(handler) {
        emitEvent = handler as typeof emitEvent;
        return () => undefined;
      },
      onState: () => () => undefined,
      getState: async () => ({
        state: "connected",
        capabilities: { ...DEFAULT_CAPABILITIES, projects: true, pluginData: true, chat: true },
      }),
      getSettings: async () => ({ settings: { endpoint: { kind: "local" } }, problem: null }),
      setSettings: async (s) => s,
      trustHub: async () => ({ endpoint: { kind: "local" } }),
      getAppKey: async () => ({ id: null, problem: null }),
      getInfo: async () => ({ version: "0.0.0", build: "test", electron: "0" }),
      getPrefs: async () => ({ prefs: DEFAULT_PREFS, problem: null }),
      setPrefs: async (prefs) => ({ prefs, problem: null }),
      pluginInvoke: async () => ({}),
    };

    const store = createStore(api);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Live message arrives in /b before /b is selected (so state.messages["/b"] already exists).
    emitEvent("message_created", {
      message: { id: "live", roomId: "/b", sender, target: "all", content: "live", rawText: "live", state: "routed", consensus: false, deliveries: [], createdAt: 20 },
    });
    expect(store.getState().messages["/b"]?.map((m) => m.id)).toEqual(["live"]);

    store.select("/b");
    loadSelectedHistory(store.getState(), store.loadHistory);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(call).toHaveBeenCalledWith("list_messages", { roomId: "/b", limit: 200 });
    expect(store.getState().messages["/b"]?.map((m) => m.id)).toEqual(["old", "live"]);

    // Ignored for Unassigned view.
    store.select(UNASSIGNED);
    loadSelectedHistory(store.getState(), store.loadHistory);
    expect(call.mock.calls.filter(([m, p]) => m === "list_messages" && (p as { roomId: string }).roomId === UNASSIGNED)).toEqual([]);
  });
});
