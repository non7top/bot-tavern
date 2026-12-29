import path from "node:path";
import {
  AGENT_FRAMES,
  mixedProjects,
  type AgentRoles,
  type ChatMessage,
  type ChatEventMap,
  type CardUpdate,
  type ChatEventName,
  DEFAULT_HUB_SETTINGS,
  type HubSettings,
  isEmoji,
  joinPayload,
  MAX_ROOM_TITLE_LENGTH,
  MAX_RULES_LENGTH,
  type MessageAction,
  type PeerInfo,
  type PayloadFrame,
  type Room,
  type RulesInfo,
  type Sender,
  splitPayload,
  USER_HANDLE,
} from "@bot-tavern/protocol";
import { Journal, type RoomState, Router, stripForgedHeader, type Transport } from "@bot-tavern/hub-core";
import { FileRefused, keepFile, readKept, saveFile } from "./files.js";
import { DEFAULT_RULES, FILE_RULE, PreludeTransport, PROTOCOL_RULE } from "./prelude.js";
import { Registry, type RegistryChange, type ScannedSession } from "./registry.js";
import type { CustomRoom } from "./rooms.js";
import { type InboundFacts, procParent, type Resolution, resolveSender } from "./sender.js";
import { HUB_VERSION } from "./version.js";

export type HubEvent = { [K in ChatEventName]: { name: K; params: ChatEventMap[K] } }[ChatEventName];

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
  customRooms?: CustomRoom[];
  saveCustomRooms?: (rooms: CustomRoom[]) => void;
  /** Where dropped files are kept; without it the hub refuses them. */
  filesDir?: string;
  /** A verified sender missing from the registry is usually a session that registered a moment ago. */
  resolveRetry?: { attempts: number; delayMs: number };
}

export interface InboundFrame extends InboundFacts {
  text: string;
}

const user: Sender = { handle: USER_HANDLE, name: USER_HANDLE, sessionId: null, trust: "verified" };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function roomName(title: string): string {
  const name = title.trim();
  if (name === "" || name.length > MAX_ROOM_TITLE_LENGTH) {
    throw new HubError(ERR_INVALID, `a room name needs 1 to ${MAX_ROOM_TITLE_LENGTH} characters`);
  }
  return name;
}

export class Hub {
  readonly journal: Journal;
  readonly registry: Registry;
  readonly version: string;
  private readonly router: Router;
  private readonly transport: PreludeTransport;
  private readonly listeners = new Set<(event: HubEvent) => void>();
  /** Set by the client on connect and never saved here: the hub forwards, the user's own config decides. */
  private customRules: string | null = null;
  private settings: HubSettings = { ...DEFAULT_HUB_SETTINGS };

  constructor(private readonly options: HubOptions) {
    this.version = options.version ?? HUB_VERSION;
    this.journal = new Journal(options.journalPath);
    this.registry = new Registry({
      selfPid: options.selfPid,
      maxAutoTurns: options.maxAutoTurns,
      agentRoles: options.agentRoles,
      customRooms: options.customRooms,
    });
    this.transport = new PreludeTransport(
      options.transport,
      (peer) => this.registry.findByPid(peer.pid)?.room.snapshot().peers ?? [],
      () => this.customRules ?? DEFAULT_RULES,
      [PROTOCOL_RULE, ...(options.filesDir ? [FILE_RULE] : [])].join("\n"),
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
    const handled = this.handlePayload(stripForgedHeader(frame.text), resolution);
    const message = await this.router.handle(resolution.room, {
      sender: resolution.sender,
      peerPid: frame.peerPid,
      text: frame.text,
      ...handled,
    });
    if (message.state === "quarantined" && resolution.sender.trust === "claimed" && resolution.room) {
      await this.noticeClaimedSender(resolution.room, resolution.sender.handle);
    }
    return message;
  }

  listRooms(): Room[] {
    return [...this.registry.rooms.values()].map((room) => room.snapshot());
  }

  listCardUpdates(after: number): { journal: string; updates: CardUpdate[] } {
    return { journal: this.journal.id(), updates: this.journal.cardUpdates(after) };
  }

  listMessages(roomId: string, before?: number, limit = 200): ChatMessage[] {
    this.mustRoom(roomId);
    return this.journal.room(roomId, limit, before);
  }

  /**
   * The id of the user's message once it is journaled. Delivery goes on without the caller, which would
   * otherwise keep showing its own copy next to the announced one until the last agent has it.
   */
  postUserMessage(roomId: string, text: string): Promise<string> {
    return new Promise((accepted, refused) => {
      let journaled = false;
      this.sendUserMessage(roomId, text, (id) => {
        journaled = true;
        accepted(id);
      }).catch((error: unknown) => {
        if (journaled) {
          console.error(`delivery of a user message failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        refused(error);
      });
    });
  }

  async sendUserMessage(roomId: string, text: string, journaled?: (id: string) => void): Promise<ChatMessage> {
    const room = this.mustRoom(roomId);
    // The user speaking restores the budget, so what the guard was holding goes out first, in order.
    room.noteUserMessage();
    await this.releaseHeld(room, "held");
    return this.router.handle(room, { sender: user, peerPid: null, text, journaled });
  }

  /** The user's reaction goes on, or comes off if it is there already. */
  react(messageId: string, emoji: string): ChatMessage {
    const message = this.journal.get(messageId);
    if (!message) {
      throw new HubError(ERR_NOT_FOUND, `no message ${messageId}`);
    }
    if (!isEmoji(emoji)) {
      throw new HubError(ERR_INVALID, "a reaction is a single emoji");
    }
    const had = message.reactions?.some((r) => r.emoji === emoji && r.by.includes(USER_HANDLE)) ?? false;
    return this.setReaction(message, USER_HANDLE, emoji, !had);
  }

  private setReaction(message: ChatMessage, by: string, emoji: string, active: boolean): ChatMessage {
    this.journal.setReaction(message.id, by, emoji, active);
    const { sessionId } = message.sender;
    if (active && sessionId) {
      this.transport.remark(sessionId, { type: "reaction", id: message.ref ?? 0, by, emoji });
    }
    const updated = this.journal.get(message.id) ?? message;
    this.emit({ name: "message_updated", params: { message: updated } });
    return updated;
  }

  /**
   * Acts on the payload block of a verified agent's message: acks, reactions and attached files. A message
   * that is only acks and reactions is silent; one the hub could not act on stays visible.
   */
  private handlePayload(content: string, { sender, room }: Resolution): { content: string; silent?: "reaction" | "receipt" | "card" } {
    if (!room || sender.trust !== "verified") {
      return { content };
    }
    const { body, frames } = splitPayload(content);
    const kept: PayloadFrame[] = [];
    const acked: number[] = [];
    let visible = body !== "";
    let cards = 0;
    for (const frame of frames) {
      // The hub's own frames mean nothing coming from an agent.
      if (!AGENT_FRAMES.has(frame.type)) {
        continue;
      }
      if (frame.type === "file" || frame.type === "consensus") {
        kept.push(frame.type === "file" ? this.attach(room.id, frame.path) : frame);
        visible = true;
        continue;
      }
      kept.push(frame);
      if (frame.type === "card") {
        const { type: _, card, title, notes, column } = frame;
        this.journal.addCardUpdate(room.id, sender.handle, { card, title, notes, column });
        cards++;
        continue;
      }
      if (frame.type === "ack") {
        acked.push(...frame.ids);
        continue;
      }
      if (frame.type !== "react") {
        continue;
      }
      const target = this.journal.byRef(room.id, frame.id);
      if (target && target.sender.handle !== sender.handle && isEmoji(frame.emoji)) {
        this.setReaction(target, sender.handle, frame.emoji, true);
      } else {
        visible = true;
      }
    }
    // A reply confirms everything that reached its writer; a bare payload only what it names.
    const confirmed = visible ? this.journal.confirm(room.id, sender.handle) : acked.length > 0 ? this.journal.confirm(room.id, sender.handle, acked) : [];
    for (const id of confirmed) {
      const message = this.journal.get(id);
      if (message) {
        this.emit({ name: "message_updated", params: { message } });
      }
    }
    if (cards > 0) {
      this.emit({ name: "cards_changed", params: {} });
    }
    const routed = frames.length > 0 ? joinPayload(body, kept) : content;
    if (visible || kept.length === 0) {
      return { content: routed };
    }
    return { content: routed, silent: cards > 0 ? "card" : acked.length > 0 ? "receipt" : "reaction" };
  }

  private attach(roomId: string, source: string): PayloadFrame {
    try {
      return { type: "file", path: this.files((dir) => keepFile(dir, roomId, source)) };
    } catch (error) {
      return { type: "file", path: source, error: error instanceof Error ? error.message : "it could not be read" };
    }
  }

  putFile(roomId: string, name: string, data: string): string {
    this.mustRoom(roomId);
    return this.files((dir) => saveFile(dir, roomId, name, data));
  }

  getFile(file: string): string {
    return this.files((dir) => readKept(dir, file));
  }

  private files<T>(work: (dir: string) => T): T {
    const dir = this.options.filesDir;
    if (!dir) {
      throw new HubError(ERR_INVALID, "this hub does not keep files");
    }
    try {
      return work(dir);
    } catch (error) {
      throw error instanceof FileRefused ? new HubError(ERR_INVALID, error.message) : error;
    }
  }

  createRoom(title: string): Room {
    const room = this.registry.createRoom(roomName(title));
    this.saveRooms();
    this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
    return room.snapshot();
  }

  /** For a directory that was moved: what was said in it follows to the new path. */
  moveRoom(from: string, to: string): string {
    if (!path.isAbsolute(from) || !path.isAbsolute(to)) {
      throw new HubError(ERR_INVALID, "a directory room needs an absolute path");
    }
    const target = this.registry.resolve(to);
    if (target === from) {
      return from;
    }
    if ((this.registry.rooms.get(from)?.peers.size ?? 0) > 0) {
      throw new HubError(ERR_INVALID, "stop the agents in the old directory first");
    }
    this.journal.moveRoom(from, target);
    this.registry.move(from, target);
    this.saveRooms();
    this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
    return target;
  }

  renameRoom(roomId: string, title: string): Room {
    const room = this.mustRoom(roomId);
    this.registry.rename(room, roomName(title));
    this.saveRooms();
    this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
    return room.snapshot();
  }

  async invitePeer(roomId: string, sessionId: string): Promise<Room> {
    const room = this.mustRoom(roomId);
    const found = this.registry.findBySessionId(sessionId);
    if (!found) {
      throw new HubError(ERR_NOT_FOUND, "that agent is not running");
    }
    if (found.room !== room) {
      await this.transport.flush(found.peer);
      this.registry.invite(roomId, sessionId);
      await this.moved(sessionId);
    }
    return room.snapshot();
  }

  async removePeer(roomId: string, handle: string): Promise<Room> {
    const room = this.mustRoom(roomId);
    const peer = this.peerFor(room, handle);
    if (!peer.invited) {
      throw new HubError(ERR_INVALID, `@${handle} belongs to this directory's room`);
    }
    await this.transport.flush(peer);
    this.registry.dismiss(peer.sessionId);
    await this.moved(peer.sessionId);
    return room.snapshot();
  }

  /** Members go back to their directory rooms; what was still waiting in the room is archived. */
  async closeRoom(roomId: string): Promise<void> {
    const room = this.mustCustomRoom(roomId);
    for (const peer of [...room.peers.values()]) {
      await this.removePeer(roomId, peer.handle);
    }
    for (const state of ["held", "failed", "quarantined"] as const) {
      for (const message of this.journal.byState(state).filter((m) => m.roomId === roomId)) {
        this.router.archive(message.id);
      }
    }
    this.registry.closeRoom(roomId);
    this.saveRooms();
    this.emit({ name: "rooms_snapshot", params: { rooms: this.listRooms() } });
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

  /** Only the options given change. */
  setSettings(change: Partial<HubSettings>): HubSettings {
    if (change.batchUnaddressed !== undefined && typeof change.batchUnaddressed !== "boolean") {
      throw new HubError(ERR_INVALID, "batchUnaddressed must be true or false");
    }
    if (change.batchUnaddressed !== undefined) {
      this.settings = { ...this.settings, batchUnaddressed: change.batchUnaddressed };
    }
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

  /** Every session hears the new rules with its next delivery. */
  private changeRules(rules: string | null): RulesInfo {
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

  /** The session hears the rules and the new roster with its next delivery. */
  private async moved(sessionId: string): Promise<void> {
    this.saveRooms();
    this.transport.forget(sessionId);
    await this.refresh();
  }

  private saveRooms(): void {
    this.options.saveCustomRooms?.(this.registry.customRooms());
  }

  private mustCustomRoom(roomId: string): RoomState {
    const room = this.mustRoom(roomId);
    if (!room.custom) {
      throw new HubError(ERR_INVALID, "only a custom room can be closed");
    }
    return room;
  }

  private noteMembership(change: RegistryChange): void {
    if (change.kind === "status") {
      return;
    }
    const room = this.registry.rooms.get(change.roomId);
    const { peer } = change;
    if (change.kind === "renamed") {
      for (const member of room?.peers.values() ?? []) {
        this.transport.note(member.sessionId, { type: "room", event: "renamed", who: peer.handle, was: change.was });
      }
      return;
    }
    const frame: PayloadFrame =
      change.kind === "joined"
        ? {
            type: "room",
            event: "joined",
            who: peer.handle,
            agent: peer.agent,
            ...(mixedProjects([peer, ...(room?.peers.values() ?? [])]) && { project: peer.project }),
            ...(peer.rolePrompt && { role: peer.rolePrompt }),
          }
        : { type: "room", event: "left", who: peer.handle };
    for (const other of room?.peers.values() ?? []) {
      if (other.sessionId !== peer.sessionId) {
        this.transport.note(other.sessionId, frame);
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
    const text = joinPayload("", [{ type: "notice", text: "your last message could not be verified and is waiting for the user to review it." }]);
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
