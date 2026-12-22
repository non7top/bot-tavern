import type { EventName, Room } from "@bot-tavern/protocol";
import { describe, expect, it, vi } from "vitest";
import type { ConnectionStatus, TavernApi } from "../shared/ipc.js";
import { DEFAULT_PREFS } from "../shared/prefs.js";
import { createStore } from "./store.js";

const room = (id: string): Room => ({
  id,
  title: id,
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
  const call = vi.fn(async (method: string) => {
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

    emitState({ state: "connected" });
    await flush();
    expect(call).toHaveBeenCalledTimes(1);

    emitState({ state: "disconnected" });
    emitState({ state: "connected" });
    await flush();
    expect(call).toHaveBeenCalledTimes(2);
  });
});
