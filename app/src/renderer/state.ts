import type { ChatMessage, EventMap, EventName, Room } from "@bot-tavern/protocol";
import type { ConnectionStatus } from "../shared/ipc.js";

/** Messages the hub could not place in a room (sender unresolved) live under this key. */
export const UNASSIGNED = "";

export interface AppState {
  connection: ConnectionStatus;
  rooms: Room[];
  messages: Record<string, ChatMessage[]>;
  selected: string | null;
  error: string | null;
}

export const initialState: AppState = {
  connection: { state: "disconnected" },
  rooms: [],
  messages: {},
  selected: null,
  error: null,
};

export type Action =
  | { type: "connection"; status: ConnectionStatus }
  | { type: "event"; name: EventName; params: unknown }
  | { type: "history"; roomId: string; messages: ChatMessage[] }
  | { type: "room"; room: Room }
  | { type: "select"; roomId: string | null }
  | { type: "error"; message: string | null };

function upsert(list: ChatMessage[] | undefined, incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map((list ?? []).map((m) => [m.id, m]));
  for (const message of incoming) {
    byId.set(message.id, message);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

function withMessage(state: AppState, message: ChatMessage): AppState {
  const key = message.roomId || UNASSIGNED;
  const messages: Record<string, ChatMessage[]> = {};
  // A released message moves from the unassigned list to its room.
  for (const [room, list] of Object.entries(state.messages)) {
    messages[room] = room === key ? list : list.filter((m) => m.id !== message.id);
  }
  messages[key] = upsert(messages[key], [message]);
  return { ...state, messages };
}

function replaceRoom(rooms: Room[], room: Room): Room[] {
  return rooms.some((r) => r.id === room.id) ? rooms.map((r) => (r.id === room.id ? room : r)) : [...rooms, room];
}

function applyEvent(state: AppState, name: EventName, params: unknown): AppState {
  switch (name) {
    case "rooms_snapshot": {
      const { rooms } = params as EventMap["rooms_snapshot"];
      const selected = state.selected !== null && (state.selected === UNASSIGNED || rooms.some((r) => r.id === state.selected));
      return { ...state, rooms, selected: selected ? state.selected : (rooms[0]?.id ?? null) };
    }
    case "message_created":
    case "message_updated":
      return withMessage(state, (params as EventMap["message_created"]).message);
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
  }
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "connection":
      return { ...state, connection: action.status };
    case "event":
      return applyEvent(state, action.name, action.params);
    case "history":
      return { ...state, messages: { ...state.messages, [action.roomId]: upsert(state.messages[action.roomId], action.messages) } };
    case "room":
      return { ...state, rooms: replaceRoom(state.rooms, action.room) };
    case "select":
      return { ...state, selected: action.roomId };
    case "error":
      return { ...state, error: action.message };
  }
}
