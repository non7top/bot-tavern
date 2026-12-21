import fs from "node:fs";
import path from "node:path";
import { type AgentRoles, assignHandles, type PeerInfo, type PeerStatus } from "@bot-tavern/protocol";
import { RoomState } from "@bot-tavern/hub-core";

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
  | { kind: "status"; roomId: string; peer: PeerInfo };

export interface RegistryOptions {
  selfPid: number;
  maxAutoTurns?: number;
  realpath?: (p: string) => string;
  /** Role text a session gets when none was set for it, by agent label. */
  agentRoles?: AgentRoles;
}

interface Prefs {
  muted: boolean;
  rolePrompt: string;
}

type Keyed = ScannedSession & { key: string };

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

  constructor(private readonly options: RegistryOptions) {
    this.realpath = options.realpath ?? lenientRealpath;
    this.roles = { ...options.agentRoles };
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
    for (const session of live) {
      const roomId = this.realpath(session.projectPath || session.cwd);
      if (!roomId) {
        continue;
      }
      const unique = session.sessionId !== "" && uses.get(session.sessionId) === 1;
      const key = unique ? session.sessionId : `${session.pid}-${session.sessionId || "x"}`;
      const group = groups.get(roomId) ?? [];
      group.push({ ...session, key });
      groups.set(roomId, group);
    }

    const changes: RegistryChange[] = [];
    for (const roomId of groups.keys()) {
      if (!this.rooms.has(roomId)) {
        this.rooms.set(roomId, new RoomState(roomId, path.basename(roomId) || roomId, this.options.maxAutoTurns));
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
      const peer: PeerInfo = {
        handle,
        name: session.name,
        sessionId: session.key,
        pid: session.pid,
        cwd: session.cwd,
        agent: session.agent,
        status: statusOf(session.status),
        muted: prefs.muted,
        rolePrompt: this.roleOf(session.key, session.agent),
      };
      next.set(handle, peer);
      const old = before.get(session.key);
      if (!old) {
        changes.push({ kind: "joined", roomId: room.id, peer });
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
