import type { ChatMessage, PeerStatus, Room } from "./types.js";

export type MessageAction = "release" | "archive" | "assign";

export interface CommandMap {
  authenticate: { params: { token: string; protocol: number }; result: { hubName: string } };
  list_rooms: { params: Record<string, never>; result: { rooms: Room[] } };
  list_messages: { params: { roomId: string; before?: number; limit?: number }; result: { messages: ChatMessage[] } };
  send_message: { params: { roomId: string; text: string }; result: { messageId: string } };
  set_auto_turns: { params: { roomId: string; max: number }; result: { room: Room } };
  resume_room: { params: { roomId: string; turns?: number }; result: { room: Room } };
  mute_peer: { params: { roomId: string; handle: string; muted: boolean }; result: { room: Room } };
  set_default_responder: { params: { roomId: string; handle: string | null }; result: { room: Room } };
  set_role_prompt: { params: { roomId: string; handle: string; rolePrompt: string }; result: { room: Room } };
  resolve_message: {
    params: { messageId: string; action: MessageAction; roomId?: string; handle?: string };
    result: { message: ChatMessage };
  };
}

export type CommandName = keyof CommandMap;

export interface RpcRequest<K extends CommandName = CommandName> {
  jsonrpc: "2.0";
  id: number;
  method: K;
  params: CommandMap[K]["params"];
}

export interface RpcError {
  code: number;
  message: string;
}

export type RpcResponse =
  | { jsonrpc: "2.0"; id: number; result: unknown }
  | { jsonrpc: "2.0"; id: number | null; error: RpcError };

export interface EventMap {
  rooms_snapshot: { rooms: Room[] };
  message_created: { message: ChatMessage };
  message_updated: { message: ChatMessage };
  peer_status_changed: { roomId: string; handle: string; status: PeerStatus };
  room_paused: { roomId: string };
}

export type EventName = keyof EventMap;

export interface RpcNotification<K extends EventName = EventName> {
  jsonrpc: "2.0";
  method: K;
  params: EventMap[K];
}
