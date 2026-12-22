import type { ChatMessage, CommandName, Room } from "@bot-tavern/protocol";
import type { TavernApi } from "../shared/ipc.js";
import { type Action, type AppState, initialState, reduce } from "./state.js";

export type Store = ReturnType<typeof createStore>;

export const PAGE = 200;

export function createStore(api: TavernApi) {
  let state: AppState = initialState;
  const listeners = new Set<() => void>();

  const dispatch = (action: Action) => {
    const next = reduce(state, action);
    if (next !== state) {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    }
  };

  async function call<T>(method: CommandName, params: unknown): Promise<T> {
    try {
      dispatch({ type: "error", message: null });
      return (await api.call(method, params)) as T;
    } catch (error) {
      dispatch({ type: "error", message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  const roomCall = async (method: CommandName, params: unknown) => {
    const { room } = await call<{ room: Room }>(method, params);
    dispatch({ type: "room", room });
  };

  api.onState((status) => dispatch({ type: "connection", status }));
  api.onEvent((name, params) => dispatch({ type: "event", name, params }));
  void api.getState().then((status) => dispatch({ type: "connection", status }));
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const syncFocus = () => dispatch({ type: "focus", focused: document.hasFocus() && document.visibilityState !== "hidden" });
    syncFocus();
    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", syncFocus);
    document.addEventListener("visibilitychange", syncFocus);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    select: (roomId: string | null) => dispatch({ type: "select", roomId }),
    async loadHistory(roomId: string) {
      const { messages } = await call<{ messages: ChatMessage[] }>("list_messages", { roomId, limit: PAGE });
      dispatch({ type: "history", roomId, messages });
    },
    /** Fetches the page of messages before the oldest one shown; returns how many came back. */
    async loadOlder(roomId: string, limit = PAGE) {
      const oldest = state.messages[roomId]?.[0]?.createdAt;
      const { messages } = await call<{ messages: ChatMessage[] }>("list_messages", { roomId, before: oldest, limit });
      dispatch({ type: "history", roomId, messages });
      return messages.length;
    },
    send: (roomId: string, text: string) => call("send_message", { roomId, text }),
    resume: (roomId: string, turns?: number) => roomCall("resume_room", { roomId, turns }),
    setAutoTurns: (roomId: string, max: number) => roomCall("set_auto_turns", { roomId, max }),
    mute: (roomId: string, handle: string, muted: boolean) => roomCall("mute_peer", { roomId, handle, muted }),
    setDefaultResponder: (roomId: string, handle: string | null) => roomCall("set_default_responder", { roomId, handle }),
    async resolve(messageId: string, action: "release" | "archive", roomId?: string, handle?: string) {
      const { message } = await call<{ message: ChatMessage }>("resolve_message", { messageId, action, roomId, handle });
      dispatch({ type: "event", name: "message_updated", params: { message } });
    },
    dismissError: () => dispatch({ type: "error", message: null }),
  };
}
