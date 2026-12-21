import {
  type AgentRoles,
  type ChatMessage,
  type EventMap,
  type EventName,
  HUB_PEER_NAME,
  type HubSettings,
  type MessageAction,
  type PeerInfo,
  type Room,
  type RulesInfo,
  type Sender,
  USER_HANDLE,
} from "@bot-tavern/protocol";
import { Journal, type RoomState, Router, type Transport } from "@bot-tavern/hub-core";
import { DEFAULT_RULES, PreludeTransport } from "./prelude.js";
import { MAX_RULES_LENGTH } from "./rules.js";
import { DEFAULT_HUB_SETTINGS } from "./settings.js";
import { Registry, type RegistryChange, type ScannedSession } from "./registry.js";
import { type InboundFacts, procParent, resolveSender } from "./sender.js";
import { HUB_VERSION } from "./version.js";

export type HubEvent = { [K in EventName]: { name: K; params: EventMap[K] } }[EventName];

export class HubError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export const ERR_INVALID = -32602;
export const ERR_NOT_FOUND = -32001;

export interface HubOptions {
  journalPath: string;
  selfPid: number;
  scan: () => ScannedSession[];
  transport: Transport;
  parentOf?: (pid: number) => number | null;
  maxAutoTurns?: number;
  /** What the hub reports as its version; the packed hub's own stamp when omitted. */
  version?: string;
  /** The default role per agent label, and where to keep a change. */
  agentRoles?: AgentRoles;
  saveAgentRoles?: (roles: AgentRoles) => void;
  /** The user's own room rules, when there are any, and where to keep a change (null puts the built-in rules back). */
  rules?: string | null;
  saveRules?: (rules: string | null) => void;
  /** Hub-wide delivery options and where to keep a change; every option is off when omitted. */
  settings?: HubSettings;
  saveSettings?: (settings: HubSettings) => void;
  /** A verified sender missing from the registry is usually a session that registered a moment ago. */
  resolveRetry?: { attempts: number; delayMs: number };
}

export interface InboundFrame extends InboundFacts {
  text: string;
}

const user: Sender = { handle: USER_HANDLE, name: USER_HANDLE, sessionId: null, trust: "verified" };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class Hub {
  readonly journal: Journal;
  readonly registry: Registry;
  readonly version: string;
  private readonly router: Router;
  private readonly transport: PreludeTransport;
  private readonly listeners = new Set<(event: HubEvent) => void>();
  private customRules: string | null;
  private settings: HubSettings;

  constructor(private readonly options: HubOptions) {
    this.version = options.version ?? HUB_VERSION;
    this.customRules = options.rules ?? null;
    this.settings = { ...DEFAULT_HUB_SETTINGS, ...options.settings };
    this.journal = new Journal(options.journalPath);
    this.registry = new Registry({ selfPid: options.selfPid, maxAutoTurns: options.maxAutoTurns, agentRoles: options.agentRoles });
    this.transport = new PreludeTransport(
      options.transport,
      (peer) => this.registry.findByPid(peer.pid)?.room.snapshot().peers ?? [],
      () => this.customRules ?? DEFAULT_RULES,
    );
    this.router = new Router(
      this.journal,
      this.transport,
      {
        created: (message) => this.emit({ name: "message_created", params: { message } }),
        updated: (message) => this.emit({ name: "message_updated", params: { message } }),
        paused: (roomId) => this.emit({ name: "room_paused", params: { roomId } }),
      },
      Date.now,
      () => this.settings.batchUnaddressed,
    );
  }

  subscribe(listener: (event: HubEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Rescans sessions, announces joins, leaves and status changes, and retries what was waiting on a peer. */
  async refresh(): Promise<RegistryChange[]> {
    const changes = this.registry.sync(this.options.scan());
    for (const change of changes) {
      this.noteMembership(change);
      this.emit({
        name: "peer_status_changed",
        params: { roomId: change.roomId, handle: change.peer.handle, status: change.peer.status },
      });
    }
    if (changes.some((c) => c.kind !== "status")) {
      this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
    }
    const rejoined = new Set(changes.filter((c) => c.kind === "joined").map((c) => c.roomId));
    for (const roomId of rejoined) {
      const room = this.registry.rooms.get(roomId);
      if (room) {
        await this.releaseHeld(room, "failed");
      }
    }
    return changes;
  }

  /** An agent's message arriving at the hub's socket. It is journaled before anything else happens. */
  async onInbound(frame: InboundFrame): Promise<ChatMessage> {
    const { attempts, delayMs } = this.options.resolveRetry ?? { attempts: 3, delayMs: 300 };
    const parentOf = this.options.parentOf ?? procParent;
    let resolution = resolveSender(frame, this.registry, this.options.selfPid, parentOf);
    for (let n = 0; n < attempts && frame.peerPid !== null && resolution.sender.trust !== "verified"; n++) {
      await sleep(delayMs);
      await this.refresh();
      resolution = resolveSender(frame, this.registry, this.options.selfPid, parentOf);
    }
    const message = await this.router.handle(resolution.room, {
      sender: resolution.sender,
      peerPid: frame.peerPid,
      text: frame.text,
    });
    if (message.state === "quarantined" && resolution.sender.trust === "claimed" && resolution.room) {
      await this.noticeClaimedSender(resolution.room, resolution.sender.handle);
    }
    return message;
  }

  listRooms(): Room[] {
    return [...this.registry.rooms.values()].map((room) => room.snapshot());
  }

  listMessages(roomId: string, before?: number, limit = 200): ChatMessage[] {
    this.mustRoom(roomId);
    return this.journal.room(roomId, limit, before);
  }

  async sendUserMessage(roomId: string, text: string): Promise<ChatMessage> {
    const room = this.mustRoom(roomId);
    return this.router.handle(room, { sender: user, peerPid: null, text });
  }

  setAutoTurns(roomId: string, max: number): Room {
    if (!Number.isInteger(max) || max < 0) {
      throw new HubError(ERR_INVALID, "max must be a non-negative integer");
    }
    const room = this.mustRoom(roomId);
    room.setMaxAutoTurns(max);
    return room.snapshot();
  }

  async resumeRoom(roomId: string, turns?: number): Promise<Room> {
    const room = this.mustRoom(roomId);
    room.resume(turns);
    await this.releaseHeld(room, "held");
    return room.snapshot();
  }

  async mutePeer(roomId: string, handle: string, muted: boolean): Promise<Room> {
    const room = this.mustRoom(roomId);
    this.registry.setMuted(room, handle, muted);
    if (!muted) {
      await this.releaseHeld(room, "held");
    }
    return room.snapshot();
  }

  setDefaultResponder(roomId: string, handle: string | null): Room {
    const room = this.mustRoom(roomId);
    if (handle !== null) {
      this.peerFor(room, handle);
    }
    this.registry.setDefaultResponder(room, handle);
    return room.snapshot();
  }

  setRolePrompt(roomId: string, handle: string, rolePrompt: string): Room {
    const room = this.mustRoom(roomId);
    const peer = this.registry.setRolePrompt(room, handle, rolePrompt);
    this.transport.forget(peer.sessionId);
    return room.snapshot();
  }

  listAgentRoles(): AgentRoles {
    return this.registry.agentRoles();
  }

  /** The new text reaches a session in its next rules prelude; one already introduced gets it once, on its next delivery. */
  setAgentRole(agent: string, rolePrompt: string): AgentRoles {
    if (agent.trim() === "") {
      throw new HubError(ERR_INVALID, "agent must not be empty");
    }
    for (const peer of this.registry.setAgentRole(agent, rolePrompt)) {
      this.transport.forget(peer.sessionId);
    }
    const roles = this.registry.agentRoles();
    this.options.saveAgentRoles?.(roles);
    this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
    return roles;
  }

  getSettings(): HubSettings {
    return { ...this.settings };
  }

  /** Only the options given change. Saved first, so a failed write leaves them as they were. */
  setSettings(change: Partial<HubSettings>): HubSettings {
    if (change.batchUnaddressed !== undefined && typeof change.batchUnaddressed !== "boolean") {
      throw new HubError(ERR_INVALID, "batchUnaddressed must be true or false");
    }
    const next = { ...this.settings, ...(change.batchUnaddressed === undefined ? {} : { batchUnaddressed: change.batchUnaddressed }) };
    this.options.saveSettings?.(next);
    this.settings = next;
    return this.getSettings();
  }

  getRules(): RulesInfo {
    return { rules: this.customRules ?? DEFAULT_RULES, defaultRules: DEFAULT_RULES, custom: this.customRules !== null };
  }

  /** Text equal to the built-in rules counts as no custom rules, so it keeps following the built-in text. */
  setRules(text: string): RulesInfo {
    const rules = text.trim();
    if (rules === "") {
      throw new HubError(ERR_INVALID, "the rules must not be empty; reset them to go back to the built-in text");
    }
    if (rules.length > MAX_RULES_LENGTH) {
      throw new HubError(ERR_INVALID, `the rules are limited to ${MAX_RULES_LENGTH} characters`);
    }
    return this.changeRules(rules === DEFAULT_RULES ? null : rules);
  }

  resetRules(): RulesInfo {
    return this.changeRules(null);
  }

  /** Saved first, so a failed write leaves the rules as they were. Every session hears the new rules with its next delivery. */
  private changeRules(rules: string | null): RulesInfo {
    this.options.saveRules?.(rules);
    this.customRules = rules;
    this.transport.forgetAll();
    return this.getRules();
  }

  async resolveMessage(messageId: string, action: MessageAction, roomId?: string, handle?: string): Promise<ChatMessage> {
    const message = this.journal.get(messageId);
    if (!message) {
      throw new HubError(ERR_NOT_FOUND, `no message ${messageId}`);
    }
    if (action === "archive") {
      return this.router.archive(messageId);
    }
    const room = this.mustRoom(roomId ?? message.roomId);
    const peer = this.peerFor(room, handle ?? message.sender.handle);
    const sender: Sender = { handle: peer.handle, name: peer.name, sessionId: peer.sessionId, trust: "verified" };
    return this.router.release(messageId, room, sender);
  }

  close(): void {
    this.listeners.clear();
    this.journal.close();
  }

  private noteMembership(change: RegistryChange): void {
    if (change.kind === "status") {
      return;
    }
    const room = this.registry.rooms.get(change.roomId);
    const { peer } = change;
    const line =
      change.kind === "joined"
        ? `[Room update] @${peer.handle} joined the room (${peer.agent}${peer.rolePrompt ? `: ${peer.rolePrompt}` : ""}).`
        : `[Room update] @${peer.handle} left the room.`;
    for (const other of room?.peers.values() ?? []) {
      if (other.sessionId !== peer.sessionId) {
        this.transport.note(other.sessionId, line);
      }
    }
  }

  private async releaseHeld(room: RoomState, state: "held" | "failed"): Promise<void> {
    const waiting = this.journal.byState(state).filter((m) => m.roomId === room.id);
    for (const message of waiting) {
      await this.router.redeliver(message.id, room);
    }
  }

  private async noticeClaimedSender(room: RoomState, handle: string): Promise<void> {
    const peer = room.peers.get(handle);
    if (!peer) {
      return;
    }
    const text = `[From: ${HUB_PEER_NAME} -> @${handle}] your last message could not be verified and is waiting for the user to review it.`;
    try {
      await this.transport.send(peer, text);
    } catch {
      // The notice is a courtesy; the message itself is already journaled.
    }
  }

  private emit(event: HubEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private mustRoom(roomId: string): RoomState {
    const room = this.registry.rooms.get(roomId);
    if (!room) {
      throw new HubError(ERR_NOT_FOUND, `no room ${roomId}`);
    }
    return room;
  }

  private peerFor(room: RoomState, handle: string): PeerInfo {
    const peer = room.peers.get(handle);
    if (!peer) {
      throw new HubError(ERR_NOT_FOUND, `no peer @${handle} in room ${room.id}`);
    }
    return peer;
  }
}
