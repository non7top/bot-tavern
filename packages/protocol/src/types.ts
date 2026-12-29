export const PROTOCOL_VERSION = 1;
export const DEFAULT_HUB_PORT = 8765;
export const HUB_PEER_NAME = "operator";
export const USER_HANDLE = "user";
export const ALL_HANDLE = "all";
export const MAX_ROOM_TITLE_LENGTH = 80;
export const MAX_PROJECT_TITLE_LENGTH = 80;

/** Capabilities advertised by the connected server on `authenticate`. */
export interface ServerCapabilities {
  projects: boolean;
  pluginData: boolean;
  chat: boolean;
  hostRunner: boolean;
  launcher: boolean;
}

export interface Project {
  id: string;
  title: string;
  path: string;
  /** Identifies the machine or integration hosting this project (e.g. "local", "wsl", "ssh:host"). */
  machine: string;
  archived: boolean;
  createdAt: number;
}

export type PeerStatus = "idle" | "thinking" | "offline";

/** verified: socket credentials matched a live session. claimed: only the name in the frame matched. unresolved: nothing matched. */
export type SenderTrust = "verified" | "claimed" | "unresolved";

export interface Sender {
  handle: string;
  name: string;
  sessionId: string | null;
  trust: SenderTrust;
}

/** Every received message ends in exactly one settled state; none is deleted. "received" is the journaled-but-not-yet-routed state. */
export type MessageState = "received" | "routed" | "held" | "failed" | "quarantined" | "archived" | "reaction" | "receipt" | "card";

export interface PeerInfo {
  handle: string;
  name: string;
  sessionId: string;
  pid: number;
  cwd: string;
  /** Name of the directory the session works in, whatever room it is in. */
  project: string;
  /** The label the session's descriptor carries (for example `claude`, `opencode`); `unknown` when it has none. */
  agent: string;
  status: PeerStatus;
  muted: boolean;
  /** The role set for this session, else the default for its agent, else empty. */
  rolePrompt: string;
  /** Moved here by the user from its directory's room. */
  invited: boolean;
}

/** Default role text per agent label. */
export type AgentRoles = Record<string, string>;

/** Hub-wide delivery options. The client holds them and sends them on every connect; the hub keeps them in memory only. */
export interface HubSettings {
  /** A message aimed at someone else rides with a peer's next message instead of waking it. */
  batchUnaddressed: boolean;
}

export const DEFAULT_HUB_SETTINGS: HubSettings = { batchUnaddressed: false };

export const MAX_RULES_LENGTH = 8000;

/** The room rules every agent is given before its first message; `custom` is false while the built-in text is in use. */
export interface RulesInfo {
  rules: string;
  defaultRules: string;
  custom: boolean;
}

export interface Room {
  id: string;
  title: string;
  /** Project this room belongs to, when assigned by the core. */
  projectId?: string | null;
  /** Chat integration / machine hosting this room, when forwarded by the core. */
  machine?: string;
  /** Made by the user; its members are invited, not grouped by directory. */
  custom: boolean;
  maxAutoTurns: number;
  remainingTurns: number;
  paused: boolean;
  defaultResponder: string | null;
  peers: PeerInfo[];
  updatedAt: number;
}

/** `queued`: kept for the peer's next delivery, because the message was not for it and batching is on. */
export type DeliveryStatus = "pending" | "queued" | "delivered" | "confirmed" | "failed";

export interface Delivery {
  handle: string;
  status: DeliveryStatus;
  attempts: number;
  error: string | null;
}

export interface Reaction {
  emoji: string;
  /** Handles, in the order they reacted. */
  by: string[];
}

export interface ChatMessage {
  id: string;
  /** The short number agents name it by. */
  ref?: number;
  roomId: string;
  /** Chat integration / machine hosting this room, when forwarded by the core. */
  machine?: string;
  sender: Sender;
  target: string;
  content: string;
  rawText: string;
  state: MessageState;
  consensus: boolean;
  deliveries: Delivery[];
  reactions?: Reaction[];
  createdAt: number;
}
