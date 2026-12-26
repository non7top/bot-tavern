import { type ChatMessage, type EventMap, type EventName, type Room, USER_HANDLE } from "@bot-tavern/protocol";
import type { ConnectionStatus } from "../shared/ipc.js";

/** Messages the hub could not place in a room (sender unresolved) live under this key. */
export const UNASSIGNED = "";

/** A message the user wrote that the hub has not confirmed yet. `error` is set once it needs the user's decision. */
export interface QueuedMessage {
  id: string;
  roomId: string;
  text: string;
  createdAt: number;
  error: string | null;
}

export interface AppState {
  connection: ConnectionStatus;
  rooms: Room[];
  messages: Record<string, ChatMessage[]>;
  outbox: QueuedMessage[];
  unread: Record<string, number>;
  focused: boolean;
  selected: string | null;
  error: string | null;
}

export const initialState: AppState = {
  connection: { state: "disconnected" },
  rooms: [],
  messages: {},
  outbox: [],
  unread: {},
  focused: true,
  selected: null,
  error: null,
};

export type Action =
  | { type: "connection"; status: ConnectionStatus }
  | { type: "event"; name: EventName; params: unknown }
  /** `catchUp`: the page was fetched after a reconnect, so messages not seen before count as unread. */
  | { type: "history"; roomId: string; messages: ChatMessage[]; catchUp?: boolean }
  | { type: "outbox"; entries: QueuedMessage[] }
  | { type: "room"; room: Room }
  | { type: "select"; roomId: string | null }
  | { type: "focus"; focused: boolean }
  | { type: "error"; message: string | null };

export function totalUnread(unread: Record<string, number>): number {
  return Object.values(unread).reduce((sum, count) => sum + count, 0);
}

function clearUnread(unread: Record<string, number>, roomId: string | null): Record<string, number> {
  if (roomId === null || !(roomId in unread)) {
    return unread;
  }
  const next = { ...unread };
  delete next[roomId];
  return next;
}

function hasMessage(messages: Record<string, ChatMessage[]>, id: string): boolean {
  return Object.values(messages).some((list) => list.some((m) => m.id === id));
}

function upsert(list: ChatMessage[] | undefined, incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map((list ?? []).map((m) => [m.id, m]));
  for (const message of incoming) {
    byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

const isFromUser = (message: ChatMessage) => message.sender.handle === USER_HANDLE && message.sender.trust === "verified";

function withMessage(state: AppState, name: "message_created" | "message_updated", message: ChatMessage): AppState {
  const key = message.roomId || UNASSIGNED;
  const known = hasMessage(state.messages, message.id);
  const messages: Record<string, ChatMessage[]> = {};
  // A released message moves from the unassigned list to its room.
  for (const [room, list] of Object.entries(state.messages)) {
    messages[room] = room === key ? list : list.filter((m) => m.id !== message.id);
  }
  messages[key] = upsert(messages[key], [message]);
  const countUnread = name === "message_created" && !known && !isFromUser(message) && (key !== state.selected || !state.focused);
  const unread = countUnread ? { ...state.unread, [key]: (state.unread[key] ?? 0) + 1 } : state.unread;
  return { ...state, messages, unread };
}

function replaceRoom(rooms: Room[], room: Room): Room[] {
  return rooms.some((r) => r.id === room.id) ? rooms.map((r) => (r.id === room.id ? room : r)) : [...rooms, room];
}

function applyEvent(state: AppState, name: EventName, params: unknown): AppState {
  switch (name) {
    case "rooms_snapshot": {
      const { rooms } = params as EventMap["rooms_snapshot"];
      const keep = state.selected !== null && (state.selected === UNASSIGNED || rooms.some((r) => r.id === state.selected));
      const selected = keep ? state.selected : (rooms[0]?.id ?? null);
      const roomIds = new Set(rooms.map((r) => r.id));
      const unread: Record<string, number> = {};
      for (const [id, count] of Object.entries(state.unread)) {
        if ((id === UNASSIGNED || roomIds.has(id)) && !(state.focused && id === selected)) {
          unread[id] = count;
        }
      }
      return { ...state, rooms, selected, unread };
    }
    case "message_created":
    case "message_updated":
      return withMessage(state, name, (params as EventMap["message_created"]).message);
    case "peer_status_changed": {
      const { roomId, handle, status } = params as EventMap["peer_status_changed"];
      return {
        ...state,
        rooms: state.rooms.map((room) =>
          room.id === roomId
            ? { ...room, peers: room.peers.map((p) => (p.handle === handle ? { ...p, status } : p)) }
            : room,
        ),
      };
    }
    case "room_paused": {
      const { roomId } = params as EventMap["room_paused"];
      return {
        ...state,
        rooms: state.rooms.map((room) => (room.id === roomId ? { ...room, paused: true, remainingTurns: 0 } : room)),
      };
    }
    default:
      return state;
  }
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "connection":
      return { ...state, connection: action.status };
    case "event":
      return applyEvent(state, action.name, action.params);
    case "history": {
      const messages = { ...state.messages, [action.roomId]: upsert(state.messages[action.roomId], action.messages) };
      const fresh = action.catchUp ? action.messages.filter((m) => !hasMessage(state.messages, m.id) && !isFromUser(m)).length : 0;
      const countUnread = fresh > 0 && (action.roomId !== state.selected || !state.focused);
      const unread = countUnread ? { ...state.unread, [action.roomId]: (state.unread[action.roomId] ?? 0) + fresh } : state.unread;
      return { ...state, messages, unread };
    }
    case "outbox":
      return { ...state, outbox: action.entries };
    case "room":
      return { ...state, rooms: replaceRoom(state.rooms, action.room) };
    case "select":
      return { ...state, selected: action.roomId, unread: state.focused ? clearUnread(state.unread, action.roomId) : state.unread };
    case "focus":
      if (action.focused === state.focused) {
        return state;
      }
      return { ...state, focused: action.focused, unread: action.focused ? clearUnread(state.unread, state.selected) : state.unread };
    case "error":
      return { ...state, error: action.message };
  }
}
