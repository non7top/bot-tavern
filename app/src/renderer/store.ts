import type { ChatMessage, CommandMap, CommandName, EventMap, PluginDataEntry, Project, Room } from "@bot-tavern/protocol";
import type { ConnectionStatus, TavernApi } from "../shared/ipc.js";
import { type Action, type AppState, initialState, isChatConnected, type QueuedMessage, reduce, UNASSIGNED } from "./state.js";

export type Store = ReturnType<typeof createStore>;

export const PAGE = 200;

export const OUTBOX_KEY = "bot-tavern.outbox";

export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function loadOutbox(storage: OutboxStorage | undefined): QueuedMessage[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(OUTBOX_KEY) ?? "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (e): e is QueuedMessage =>
        typeof e?.id === "string" &&
        typeof e.roomId === "string" &&
        typeof e.text === "string" &&
        typeof e.createdAt === "number" &&
        (e.error === null || typeof e.error === "string"),
    );
  } catch {
    return [];
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The request left but no success came back, so the hub may still have taken it: resending on its own could post it twice. */
function unconfirmed(error: unknown): string {
  const text = errorText(error).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
  return `not confirmed (${text}); check the feed before sending it again`;
}

/** `storage` keeps queued messages across a restart of the app. */
export function createStore(api: TavernApi, storage?: OutboxStorage) {
  let state: AppState = { ...initialState, outbox: loadOutbox(storage) };
  const listeners = new Set<() => void>();

  const dispatch = (action: Action) => {
    const next = reduce(state, action);
    if (next !== state) {
      const outboxChanged = next.outbox !== state.outbox;
      state = next;
      if (outboxChanged) {
        try {
          storage?.setItem(OUTBOX_KEY, JSON.stringify(state.outbox));
        } catch {
          // a full or blocked storage must not stop the send
        }
      }
      for (const listener of listeners) {
        listener();
      }
    }
  };

  const setOutbox = (entries: QueuedMessage[]) => dispatch({ type: "outbox", entries });
  const patchEntry = (id: string, error: string | null) =>
    setOutbox(state.outbox.map((e) => (e.id === id ? { ...e, error } : e)));

const OFFLINE_ERROR = /not connected|no chat integration connected|chat integration .+ is (connecting|disconnected|stopped)/;
  let flushing = false;
  /** Sends queued messages one at a time, in order. A refusal or an unconfirmed send stops that one for the user to decide. */
  const flushOutbox = async () => {
    if (flushing) {
      return;
    }
    flushing = true;
    try {
      while (isChatConnected(state)) {
        const entry = state.outbox.find((e) => e.error === null);
        if (!entry) {
          return;
        }
        try {
          await api.call("send_message", { roomId: entry.roomId, text: entry.text });
          setOutbox(state.outbox.filter((e) => e.id !== entry.id));
        } catch (error) {
          if (OFFLINE_ERROR.test(errorText(error))) {
            return;
          }
          patchEntry(entry.id, unconfirmed(error));
        }
      }
    } finally {
      flushing = false;
    }
  };

  /** After a reconnect the hub's journal holds what the dropped link never delivered. */
  const catchUp = () => {
    const rooms = new Set(Object.keys(state.messages).filter((id) => id !== UNASSIGNED));
    if (state.selected !== null && state.selected !== UNASSIGNED) {
      rooms.add(state.selected);
    }
    for (const roomId of rooms) {
      api
        .call("list_messages", { roomId, limit: PAGE })
        .then((result) => {
          const { messages } = result as { messages: ChatMessage[] };
          dispatch({ type: "history", roomId, messages, catchUp: true });
        })
        .catch(() => undefined);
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

  let syncToken = 0;
  let projectsSyncToken = 0;
  let sawStateEvent = false;

  const syncRooms = () => {
    const token = ++syncToken;
    void api
      .call("list_rooms", {})
      .then((result) => {
        if (token !== syncToken || state.connection.state !== "connected") {
          return;
        }
        const { rooms } = result as { rooms: Room[] };
        dispatch({ type: "event", name: "rooms_snapshot", params: { rooms } });
      })
      .catch(() => undefined);
  };

  const syncProjects = () => {
    const token = ++projectsSyncToken;
    void api
      .call("list_projects", {})
      .then((result) => {
        if (token !== projectsSyncToken || state.connection.state !== "connected") {
          return;
        }
        const { projects } = result as { projects: Project[] };
        dispatch({ type: "event", name: "projects_snapshot", params: { projects } });
      })
      .catch(() => undefined);
  };

  const applyConnection = (status: ConnectionStatus) => {
    const wasConnected = state.connection.state === "connected";
    dispatch({ type: "connection", status });
    if (status.state !== "connected") {
      syncToken++;
      projectsSyncToken++;
      return;
    }
    if (!wasConnected) {
      if (state.capabilities.projects) {
        syncProjects();
      }
      if (state.capabilities.chat) {
        syncRooms();
        catchUp();
        void flushOutbox();
      }
    }
  };

  api.onState((status) => {
    sawStateEvent = true;
    applyConnection(status);
  });
  api.onEvent((name, params) => {
    if (name === "rooms_snapshot") {
      syncToken++;
    } else if (name === "projects_snapshot") {
      projectsSyncToken++;
    } else if (name === "chat_state_changed") {
      dispatch({ type: "event", name, params });
      if ((params as EventMap["chat_state_changed"]).state === "connected") {
        syncRooms();
        catchUp();
        void flushOutbox();
      }
      return;
    } else if (name === "chat_resync") {
      syncRooms();
      catchUp();
      void flushOutbox();
      return;
    }
    dispatch({ type: "event", name, params });
  });
  void api.getState().then((status) => {
    if (!sawStateEvent) {
      applyConnection(status);
    }
  });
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
    selectProject: (projectId: string | null) => dispatch({ type: "select_project", projectId }),
    call: <M extends CommandName>(method: M, params: CommandMap[M]["params"]) => call<CommandMap[M]["result"]>(method, params),
    async addProject(path: string, title?: string) {
      const { project } = await call<{ project: Project }>("add_project", title ? { path, title } : { path });
      dispatch({ type: "project", project });
      dispatch({ type: "select_project", projectId: project.id });
      return project;
    },
    async renameProject(projectId: string, title: string) {
      const { project } = await call<{ project: Project }>("rename_project", { projectId, title });
      dispatch({ type: "project", project });
      return project;
    },
    async moveProject(projectId: string, path: string) {
      const { project } = await call<{ project: Project }>("move_project", { projectId, path });
      dispatch({ type: "project", project });
      return project;
    },
    async removeProject(projectId: string) {
      const { project } = await call<{ project: Project }>("remove_project", { projectId });
      dispatch({ type: "project", project });
      return project;
    },
    async loadPluginData(pluginId: string, projectId: string) {
      const { entry } = await call<{ entry: PluginDataEntry | null }>("get_plugin_data", { pluginId, projectId });
      if (entry) {
        dispatch({ type: "plugin_data", entry });
      }
      return entry;
    },
    async savePluginData(pluginId: string, projectId: string, data: unknown, expectedRevision?: number) {
      const revision = expectedRevision ?? state.pluginData[pluginId]?.[projectId]?.revision ?? 0;
      const { entry } = await call<{ entry: PluginDataEntry }>("set_plugin_data", {
        pluginId,
        projectId,
        data,
        expectedRevision: revision,
      });
      dispatch({ type: "plugin_data", entry });
      return entry;
    },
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
    /** Queues the message and sends it as soon as the hub is connected; it stays in the outbox until the hub accepts it. */
    async send(roomId: string, text: string) {
      setOutbox([...state.outbox, { id: crypto.randomUUID(), roomId, text, createdAt: Date.now(), error: null }]);
      await flushOutbox();
    },
    retry(id: string) {
      patchEntry(id, null);
      return flushOutbox();
    },
    discard: (id: string) => setOutbox(state.outbox.filter((e) => e.id !== id)),
    async createRoom(title: string, projectId?: string) {
      const { room } = await call<{ room: Room }>("create_room", projectId ? { title, projectId } : { title });
      dispatch({ type: "room", room });
      dispatch({ type: "select", roomId: room.id });
    },
    renameRoom: (roomId: string, title: string) => roomCall("rename_room", { roomId, title }),
    invite: (roomId: string, sessionId: string) => roomCall("invite_peer", { roomId, sessionId }),
    removePeer: (roomId: string, handle: string) => roomCall("remove_peer", { roomId, handle }),
    closeRoom: (roomId: string) => call("close_room", { roomId }),
    resume: (roomId: string, turns?: number) => roomCall("resume_room", { roomId, turns }),
    setAutoTurns: (roomId: string, max: number) => roomCall("set_auto_turns", { roomId, max }),
    mute: (roomId: string, handle: string, muted: boolean) => roomCall("mute_peer", { roomId, handle, muted }),
    setDefaultResponder: (roomId: string, handle: string | null) => roomCall("set_default_responder", { roomId, handle }),
    async react(messageId: string, emoji: string) {
      const { message } = await call<{ message: ChatMessage }>("react", { messageId, emoji });
      dispatch({ type: "event", name: "message_updated", params: { message } });
    },
    async resolve(messageId: string, action: "release" | "archive", roomId?: string, handle?: string) {
      const { message } = await call<{ message: ChatMessage }>("resolve_message", { messageId, action, roomId, handle });
      dispatch({ type: "event", name: "message_updated", params: { message } });
    },
    dismissError: () => dispatch({ type: "error", message: null }),
  };
}
