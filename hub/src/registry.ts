import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type AgentRoles, assignHandles, type PeerInfo, type PeerStatus } from "@bot-tavern/protocol";
import { RoomState } from "@bot-tavern/hub-core";
import type { CustomRoom } from "./rooms.js";

export interface ScannedSession {
  name: string;
  pid: number;
  sessionId: string;
  cwd: string;
  /** Set by agents whose process cwd differs from the project they work in. */
  projectPath: string | null;
  /** The descriptor's agent label; `unknown` when it has none. */
  agent: string;
  status: string;
}

export type RegistryChange =
  | { kind: "joined"; roomId: string; peer: PeerInfo }
  | { kind: "left"; roomId: string; peer: PeerInfo }
  | { kind: "status"; roomId: string; peer: PeerInfo }
  /** The session was renamed, or a namesake came or went, so its handle is no longer `was`. */
  | { kind: "renamed"; roomId: string; peer: PeerInfo; was: string };

export interface RegistryOptions {
  selfPid: number;
  maxAutoTurns?: number;
  realpath?: (p: string) => string;
  /** Role text a session gets when none was set for it, by agent label. */
  agentRoles?: AgentRoles;
  customRooms?: readonly CustomRoom[];
}

interface Prefs {
  muted: boolean;
  rolePrompt: string;
}

type Keyed = ScannedSession & { key: string };

// A directory room's id is an absolute path, so the prefix cannot clash with one.
const CUSTOM_PREFIX = "room:";
const isCustomId = (id: string) => id.startsWith(CUSTOM_PREFIX);

function lenientRealpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

function statusOf(raw: string): PeerStatus {
  return raw === "idle" ? "idle" : "thinking";
}

/** Rooms and their peers, rebuilt from session scans. Mute and role prompt survive a peer's handle changing. */
export class Registry {
  readonly rooms = new Map<string, RoomState>();
  private readonly prefs = new Map<string, Prefs>();
  private readonly responders = new Map<string, string>();
  private readonly realpath: (p: string) => string;
  private roles: AgentRoles;
  /** By room id: the user's own rooms, and directory rooms that have guests or a given name. */
  private readonly custom = new Map<string, CustomRoom>();
  private readonly homes = new Map<string, string>();

  constructor(private readonly options: RegistryOptions) {
    this.realpath = options.realpath ?? lenientRealpath;
    this.roles = { ...options.agentRoles };
    for (const saved of options.customRooms ?? []) {
      this.custom.set(saved.id, { ...saved, members: [...saved.members] });
      if (!saved.closed && isCustomId(saved.id)) {
        this.addCustom(saved.id, saved.title);
      }
    }
  }

  customRooms(): CustomRoom[] {
    return [...this.custom.values()].map((room) => ({ ...room, members: [...room.members] }));
  }

  createRoom(title: string): RoomState {
    const id = `${CUSTOM_PREFIX}${randomUUID()}`;
    this.custom.set(id, { id, title, members: [], closed: false });
    return this.addCustom(id, title);
  }

  rename(room: RoomState, title: string): void {
    room.title = title;
    const entry = this.custom.get(room.id) ?? { id: room.id, title, members: [], closed: false };
    this.custom.set(room.id, { ...entry, title });
  }

  resolve(dir: string): string {
    return this.realpath(dir);
  }

  /** Moves a directory room's saved name and guests to another id and forgets the old, empty room. */
  move(from: string, to: string): void {
    const old = this.custom.get(from);
    if (old) {
      const target = this.custom.get(to);
      const members = [...new Set([...(target?.members ?? []), ...old.members])];
      this.custom.set(to, { id: to, title: target?.title ?? old.title, members, closed: false });
      this.custom.delete(from);
      const room = this.rooms.get(to);
      if (room && !target) {
        room.title = old.title;
      }
    }
    this.rooms.delete(from);
    this.responders.delete(from);
  }

  /** Takes effect at the next sync. */
  invite(roomId: string, sessionId: string): void {
    this.dismiss(sessionId);
    if (this.homes.get(sessionId) === roomId) {
      return;
    }
    const entry = this.custom.get(roomId) ?? { id: roomId, title: this.rooms.get(roomId)?.title ?? roomId, members: [], closed: false };
    entry.members.push(sessionId);
    this.custom.set(roomId, entry);
  }

  /** Takes the session out of whatever custom room holds it; the next sync puts it back by directory. */
  dismiss(sessionId: string): void {
    for (const room of this.custom.values()) {
      room.members = room.members.filter((member) => member !== sessionId);
    }
  }

  /** The room stays on file as closed; its members must have been dismissed and synced out first. */
  closeRoom(roomId: string): void {
    const saved = this.custom.get(roomId);
    if (saved) {
      saved.closed = true;
      this.rooms.delete(roomId);
      this.responders.delete(roomId);
    }
  }

  findBySessionId(sessionId: string): { room: RoomState; peer: PeerInfo } | null {
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        if (peer.sessionId === sessionId) {
          return { room, peer };
        }
      }
    }
    return null;
  }

  private addCustom(id: string, title: string): RoomState {
    const room = new RoomState(id, title, this.options.maxAutoTurns, true);
    this.rooms.set(id, room);
    return room;
  }

  agentRoles(): AgentRoles {
    return { ...this.roles };
  }

  /** Changes the default role for an agent label and refreshes every live peer that has no role of its own. */
  setAgentRole(agent: string, rolePrompt: string): PeerInfo[] {
    this.roles[agent] = rolePrompt;
    const changed: PeerInfo[] = [];
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        if (peer.agent === agent && !this.prefsOf(peer.sessionId).rolePrompt) {
          peer.rolePrompt = rolePrompt;
          changed.push(peer);
        }
      }
    }
    return changed;
  }

  /** The peer's own role if one was set for it, else the default for its agent. */
  private roleOf(sessionId: string, agent: string): string {
    return this.prefsOf(sessionId).rolePrompt || this.roles[agent] || "";
  }

  sync(scanned: readonly ScannedSession[]): RegistryChange[] {
    const live = scanned.filter((s) => s.pid !== this.options.selfPid);
    // Clients running without message storage share one per-directory sessionId, so it identifies a peer only when unique.
    const uses = new Map<string, number>();
    for (const s of live) {
      uses.set(s.sessionId, (uses.get(s.sessionId) ?? 0) + 1);
    }
    const groups = new Map<string, Keyed[]>();
    const invited = new Map<string, string>();
    for (const room of this.custom.values()) {
      for (const member of room.closed ? [] : room.members) {
        invited.set(member, room.id);
      }
    }
    for (const session of live) {
      const unique = session.sessionId !== "" && uses.get(session.sessionId) === 1;
      const key = unique ? session.sessionId : `${session.pid}-${session.sessionId || "x"}`;
      const home = this.realpath(session.projectPath || session.cwd);
      this.homes.set(key, home);
      const roomId = invited.get(key) ?? home;
      if (!roomId) {
        continue;
      }
      const group = groups.get(roomId) ?? [];
      group.push({ ...session, key });
      groups.set(roomId, group);
    }

    const changes: RegistryChange[] = [];
    for (const roomId of groups.keys()) {
      if (!this.rooms.has(roomId)) {
        this.rooms.set(roomId, new RoomState(roomId, this.custom.get(roomId)?.title ?? (path.basename(roomId) || roomId), this.options.maxAutoTurns));
      }
    }
    for (const [roomId, room] of this.rooms) {
      this.syncRoom(room, groups.get(roomId) ?? [], changes);
    }
    return changes;
  }

  findByPid(pid: number): { room: RoomState; peer: PeerInfo } | null {
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        if (peer.pid === pid) {
          return { room, peer };
        }
      }
    }
    return null;
  }

  /** Live peers across every room whose session name equals `name`; the caller decides what a clash means. */
  findByName(name: string): { room: RoomState; peer: PeerInfo }[] {
    const found: { room: RoomState; peer: PeerInfo }[] = [];
    for (const room of this.rooms.values()) {
      for (const peer of room.peers.values()) {
        if (peer.name === name) {
          found.push({ room, peer });
        }
      }
    }
    return found;
  }

  setMuted(room: RoomState, handle: string, muted: boolean): PeerInfo {
    const peer = this.mustPeer(room, handle);
    peer.muted = muted;
    this.prefsOf(peer.sessionId).muted = muted;
    return peer;
  }

  setRolePrompt(room: RoomState, handle: string, rolePrompt: string): PeerInfo {
    const peer = this.mustPeer(room, handle);
    this.prefsOf(peer.sessionId).rolePrompt = rolePrompt;
    peer.rolePrompt = this.roleOf(peer.sessionId, peer.agent);
    return peer;
  }

  /** The peer that answers user messages with no @mention; null means such a message goes to everyone. */
  setDefaultResponder(room: RoomState, handle: string | null): void {
    if (handle === null) {
      this.responders.delete(room.id);
      room.defaultResponder = null;
      return;
    }
    const peer = this.mustPeer(room, handle);
    this.responders.set(room.id, peer.sessionId);
    room.defaultResponder = peer.handle;
  }

  private syncRoom(room: RoomState, sessions: readonly Keyed[], changes: RegistryChange[]): void {
    const handles = assignHandles(sessions.map((s) => ({ sessionId: s.key, name: s.name })));
    const before = new Map([...room.peers.values()].map((p) => [p.sessionId, p]));
    const next = new Map<string, PeerInfo>();

    for (const session of sessions) {
      const handle = handles.get(session.key) as string;
      const prefs = this.prefsOf(session.key);
      const home = this.homes.get(session.key) as string;
      const peer: PeerInfo = {
        handle,
        name: session.name,
        sessionId: session.key,
        pid: session.pid,
        cwd: session.cwd,
        project: path.basename(home) || home,
        agent: session.agent,
        status: statusOf(session.status),
        muted: prefs.muted,
        rolePrompt: this.roleOf(session.key, session.agent),
        invited: home !== room.id,
      };
      next.set(handle, peer);
      const old = before.get(session.key);
      if (!old) {
        changes.push({ kind: "joined", roomId: room.id, peer });
      } else if (old.handle !== peer.handle) {
        changes.push({ kind: "renamed", roomId: room.id, peer, was: old.handle });
      } else if (old.status !== peer.status) {
        changes.push({ kind: "status", roomId: room.id, peer });
      }
    }
    for (const [key, peer] of before) {
      if (!sessions.some((s) => s.key === key)) {
        changes.push({ kind: "left", roomId: room.id, peer: { ...peer, status: "offline" } });
      }
    }
    room.peers.clear();
    for (const [handle, peer] of next) {
      room.peers.set(handle, peer);
    }
    const responderKey = this.responders.get(room.id);
    room.defaultResponder = [...next.values()].find((p) => p.sessionId === responderKey)?.handle ?? null;
  }

  private prefsOf(sessionId: string): Prefs {
    let prefs = this.prefs.get(sessionId);
    if (!prefs) {
      prefs = { muted: false, rolePrompt: "" };
      this.prefs.set(sessionId, prefs);
    }
    return prefs;
  }

  private mustPeer(room: RoomState, handle: string): PeerInfo {
    const peer = room.peers.get(handle);
    if (!peer) {
      throw new Error(`no peer @${handle} in room ${room.id}`);
    }
    return peer;
  }
}
