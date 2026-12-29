import type { CardUpdate } from "./board.js";
import type { PluginDataEntry } from "./pluginData.js";
import type { AgentRoles, ChatMessage, HubSettings, PeerStatus, Project, Room, RulesInfo, ServerCapabilities } from "./types.js";

/** One file has to fit, base64 encoded, in a single protocol line. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export type MessageAction = "release" | "archive" | "assign";

/** Commands implemented by the chat integration (`hub/`), also forwarded unchanged through the core server. */
export interface ChatCommandMap {
  authenticate: {
    params: { token: string; protocol: number };
    result: { hubName: string; hubVersion?: string; capabilities?: ServerCapabilities };
  };
  ping: { params: Record<string, never>; result: Record<string, never> };
  list_rooms: { params: Record<string, never>; result: { rooms: Room[] } };
  list_messages: { params: { roomId: string; before?: number; limit?: number }; result: { messages: ChatMessage[] } };
  send_message: { params: { roomId: string; text: string }; result: { messageId: string } };
  /** Saves a file on the hub's machine, where the agents run; `data` is base64. */
  put_file: { params: { roomId: string; name: string; data: string }; result: { path: string } };
  /** A file the hub keeps, dropped by the user or attached by an agent; `data` is base64. */
  get_file: { params: { path: string }; result: { data: string } };
  create_room: { params: { title: string }; result: { room: Room } };
  /** Any room; a directory room keeps the new name too. */
  rename_room: { params: { roomId: string; title: string }; result: { room: Room } };
  /** Moves a live session into any room; a session is in one room at a time. */
  invite_peer: { params: { roomId: string; sessionId: string }; result: { room: Room } };
  /** Sends an invited member back to its directory's room. */
  remove_peer: { params: { roomId: string; handle: string }; result: { room: Room } };
  close_room: { params: { roomId: string }; result: Record<string, never> };
  /** Files a directory room's history under another path; refused while agents run in the old one. */
  move_room: { params: { from: string; to: string }; result: { roomId: string } };
  set_auto_turns: { params: { roomId: string; max: number }; result: { room: Room } };
  resume_room: { params: { roomId: string; turns?: number }; result: { room: Room } };
  mute_peer: { params: { roomId: string; handle: string; muted: boolean }; result: { room: Room } };
  set_default_responder: { params: { roomId: string; handle: string | null }; result: { room: Room } };
  set_role_prompt: { params: { roomId: string; handle: string; rolePrompt: string }; result: { room: Room } };
  list_agent_roles: { params: Record<string, never>; result: { roles: AgentRoles } };
  set_agent_role: { params: { agent: string; rolePrompt: string }; result: { roles: AgentRoles } };
  get_rules: { params: Record<string, never>; result: RulesInfo };
  set_rules: { params: { rules: string }; result: RulesInfo };
  reset_rules: { params: Record<string, never>; result: RulesInfo };
  get_hub_settings: { params: Record<string, never>; result: HubSettings };
  set_hub_settings: { params: Partial<HubSettings>; result: HubSettings };
  /** Adds the user's reaction to a message, or takes it back if it is already there. */
  react: { params: { messageId: string; emoji: string }; result: { message: ChatMessage } };
  /** Board changes agents asked for after `after`; `journal` changes when the hub's history is a new one. */
  list_card_updates: { params: { after: number }; result: { journal: string; updates: CardUpdate[] } };
  resolve_message: {
    params: { messageId: string; action: MessageAction; roomId?: string; handle?: string };
    result: { message: ChatMessage };
  };
}

export type ChatCommandName = keyof ChatCommandMap;

export const CHAT_COMMAND_NAMES = [
  "authenticate",
  "ping",
  "list_rooms",
  "list_messages",
  "send_message",
  "put_file",
  "get_file",
  "create_room",
  "rename_room",
  "invite_peer",
  "remove_peer",
  "close_room",
  "move_room",
  "set_auto_turns",
  "resume_room",
  "mute_peer",
  "set_default_responder",
  "set_role_prompt",
  "list_agent_roles",
  "set_agent_role",
  "get_rules",
  "set_rules",
  "reset_rules",
  "get_hub_settings",
  "set_hub_settings",
  "react",
  "resolve_message",
  "list_card_updates",
] as const satisfies readonly ChatCommandName[];

const _allChatCommandsListed: Exclude<ChatCommandName, (typeof CHAT_COMMAND_NAMES)[number]> extends never ? true : never = true;
void _allChatCommandsListed;

type ForwardedChatCommands = {
  [K in Exclude<ChatCommandName, "authenticate" | "ping" | "create_room">]: {
    params: ChatCommandMap[K]["params"] & { machine?: string };
    result: ChatCommandMap[K]["result"];
  };
};

/** Commands owned by the core server for projects, plugin data storage, and project-scoped room creation. */
export interface CoreOnlyCommandMap {
  list_projects: { params: Record<string, never>; result: { projects: Project[] } };
  /** Adds a project or un-archives an archived one at the same path and machine. */
  add_project: { params: { title?: string; path: string; machine?: string }; result: { project: Project } };
  rename_project: { params: { projectId: string; title: string }; result: { project: Project } };
  remove_project: { params: { projectId: string }; result: { project: Project } };
  /** Repoints a project at a new directory, taking its chat history along. */
  move_project: { params: { projectId: string; path: string }; result: { project: Project } };
  create_room: { params: { title: string; projectId?: string; machine?: string }; result: { room: Room } };
  get_plugin_data: { params: { pluginId: string; projectId: string }; result: { entry: PluginDataEntry | null } };
  /** `expectedRevision: 0` creates a new entry; any mismatch rejects with conflict. */
  set_plugin_data: {
    params: { pluginId: string; projectId: string; data: unknown; expectedRevision: number };
    result: { entry: PluginDataEntry };
  };
  host_invoke: {
    params: { pluginId: string; op: string; payload?: unknown; machine?: string };
    result: { result: unknown };
  };
}

export type CommandMap = Pick<ChatCommandMap, "authenticate" | "ping"> & ForwardedChatCommands & CoreOnlyCommandMap;

export type CommandName = keyof CommandMap;

/** Every command, for allowlists. The `satisfies` and the check below fail to compile when one is added to CommandMap alone. */
export const COMMAND_NAMES = [
  ...CHAT_COMMAND_NAMES,
  "list_projects",
  "add_project",
  "rename_project",
  "remove_project",
  "move_project",
  "get_plugin_data",
  "set_plugin_data",
  "host_invoke",
] as const satisfies readonly CommandName[];

const _allCommandsListed: Exclude<CommandName, (typeof COMMAND_NAMES)[number]> extends never ? true : never = true;
void _allCommandsListed;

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

export interface ChatEventMap {
  rooms_snapshot: { rooms: Room[] };
  message_created: { message: ChatMessage };
  message_updated: { message: ChatMessage };
  peer_status_changed: { roomId: string; handle: string; status: PeerStatus };
  room_paused: { roomId: string };
  cards_changed: Record<string, never>;
}

export type ChatEventName = keyof ChatEventMap;

export const CHAT_EVENT_NAMES = [
  "rooms_snapshot",
  "message_created",
  "message_updated",
  "peer_status_changed",
  "room_paused",
  "cards_changed",
] as const satisfies readonly ChatEventName[];

const _allChatEventsListed: Exclude<ChatEventName, (typeof CHAT_EVENT_NAMES)[number]> extends never ? true : never = true;
void _allChatEventsListed;

export interface CoreOnlyEventMap {
  projects_snapshot: { projects: Project[] };
  plugin_data_updated: { entry: PluginDataEntry };
  /** Emitted when a downstream chat integration connects or reconnects so apps reload rooms, history, and outbox. */
  chat_resync: { machine: string };
  chat_state_changed: { machine: string; state: "connecting" | "connected" | "disconnected" | "stopped"; detail?: string };
  peer_status_changed: ChatEventMap["peer_status_changed"] & { machine?: string };
  room_paused: ChatEventMap["room_paused"] & { machine?: string };
}

export type EventMap = Omit<ChatEventMap, "peer_status_changed" | "room_paused"> & CoreOnlyEventMap;

export type EventName = keyof EventMap;

export const EVENT_NAMES = [
  ...CHAT_EVENT_NAMES,
  "projects_snapshot",
  "plugin_data_updated",
  "chat_resync",
  "chat_state_changed",
] as const satisfies readonly EventName[];

const _allEventsListed: Exclude<EventName, (typeof EVENT_NAMES)[number]> extends never ? true : never = true;
void _allEventsListed;

export interface RpcNotification<K extends EventName = EventName> {
  jsonrpc: "2.0";
  method: K;
  params: EventMap[K];
}
