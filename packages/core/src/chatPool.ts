import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type ConnectionState, type Endpoint, HubClient } from "@bot-tavern/client";
import type {
  ChatCommandMap,
  ChatCommandName,
  ChatEventMap,
  ChatEventName,
  ChatMessage,
  CommandMap,
  Room,
} from "@bot-tavern/protocol";
import { worktreeParent } from "@bot-tavern/protocol";
import type { ChatBridge, Core } from "./core.js";
import { CoreError, ERR_INVALID, ERR_UNAVAILABLE } from "./errors.js";

export interface ChatTarget {
  machine: string;
  endpoint: Endpoint;
}

export interface ChatClientLike {
  readonly state: ConnectionState;
  start(): Promise<void>;
  stop(): Promise<void>;
  call<K extends ChatCommandName>(method: K, params: ChatCommandMap[K]["params"]): Promise<ChatCommandMap[K]["result"]>;
  on<K extends ChatEventName>(name: K, handler: (params: ChatEventMap[K]) => void): () => void;
  onState(handler: (state: ConnectionState, detail?: string) => void): () => void;
}

export interface ChatPoolOptions {
  targets?: readonly ChatTarget[];
  roomProjectsPath?: string;
  makeClient?: (target: ChatTarget) => ChatClientLike;
  onError?: (machine: string, error: unknown) => void;
  /** Whether a directory an agent runs in is registered as a project by itself. */
  discoverable?: (dir: string) => boolean;
}

// A home itself, or anything temporary: agents start there without it being a project.
const NOT_A_PROJECT = /^(\/root|\/(home|Users)\/[^/]+|(\/private)?(\/var)?\/tmp(\/.*)?)\/?$/;

export const isProjectDir = (dir: string): boolean => !NOT_A_PROJECT.test(dir);

interface Integration {
  readonly machine: string;
  readonly client: ChatClientLike;
  rooms: Room[];
  state: ConnectionState;
  detail?: string;
  /** The last card update taken from this connection. */
  cardSeq: number;
}

type ForwardedMethod = Exclude<ChatCommandName, "authenticate" | "ping">;

const ROOM_SCOPED: ReadonlySet<string> = new Set([
  "list_messages",
  "send_message",
  "put_file",
  "rename_room",
  "invite_peer",
  "remove_peer",
  "close_room",
  "set_auto_turns",
  "resume_room",
  "mute_peer",
  "set_default_responder",
  "set_role_prompt",
]);

const BROADCAST_PREFS: ReadonlySet<string> = new Set(["set_rules", "reset_rules", "set_hub_settings", "set_agent_role"]);

// Enough of a room to find its project, also for one the hub no longer lists.
const roomOf = (id: string) => ({ id, custom: id.startsWith("room:") }) as Room;

function keyFor(machine: string, roomId: string): string {
  return `${machine}\0${roomId}`;
}

function stripMachine(params: Record<string, unknown>): { machine?: string; rest: Record<string, unknown> } {
  const { machine, ...rest } = params;
  return { machine: typeof machine === "string" ? machine : undefined, rest };
}

function loadRoomProjects(filePath?: string): Map<string, string> {
  if (!filePath) {
    return new Map();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return new Map();
    }
    const entries = Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string");
    return new Map(entries);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new Map();
    }
    throw new Error(`cannot read ${filePath}: ${(error as Error).message}`);
  }
}

function saveRoomProjects(filePath: string | undefined, map: ReadonlyMap<string, string>): void {
  if (!filePath) {
    return;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(Object.fromEntries(map), null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, filePath);
}

/** Connects `Core` to one or more chat integrations via `@bot-tavern/client` and bridges rooms, commands, and resyncs. */
export class ChatPool implements ChatBridge {
  private readonly integrations = new Map<string, Integration>();
  private readonly roomProjects: Map<string, string>;
  private readonly messageMachines = new Map<string, string>();
  private readonly makeClient: (target: ChatTarget) => ChatClientLike;
  private readonly onError: (machine: string, error: unknown) => void;
  private readonly unsubs: Array<() => void> = [];

  constructor(
    private readonly core: Core,
    private readonly options: ChatPoolOptions = {},
  ) {
    this.roomProjects = loadRoomProjects(options.roomProjectsPath);
    this.makeClient =
      options.makeClient ?? ((target) => new HubClient({ endpoint: target.endpoint, requestTimeoutMs: 30000 }) as unknown as ChatClientLike);
    this.onError = options.onError ?? (() => undefined);
    this.core.setChatBridge(this);
  }

  async start(targets: readonly ChatTarget[] = this.options.targets ?? []): Promise<void> {
    await Promise.all(targets.map((target) => this.add(target)));
  }

  async add(target: ChatTarget): Promise<void> {
    const machine = target.machine.trim();
    if (!machine) {
      throw new CoreError(ERR_INVALID, "chat integration machine name must not be empty");
    }
    if (this.integrations.has(machine)) {
      throw new CoreError(ERR_INVALID, `chat integration already exists for ${machine}`);
    }
    const client = this.makeClient({ ...target, machine });
    const entry: Integration = {
      machine,
      client,
      rooms: [],
      state: client.state,
      cardSeq: 0,
    };
    this.integrations.set(machine, entry);
    this.wire(entry);
    this.emitState(entry);
    await client.start();
  }

  async stop(): Promise<void> {
    while (this.unsubs.length > 0) {
      this.unsubs.pop()?.();
    }
    await Promise.all([...this.integrations.values()].map((entry) => entry.client.stop().catch(() => undefined)));
    this.integrations.clear();
  }

  listRooms(): Room[] {
    const merged: Room[] = [];
    for (const entry of this.integrations.values()) {
      for (const room of entry.rooms) {
        merged.push(this.decorateRoom(entry.machine, room));
      }
    }
    return merged;
  }

  listChatStates() {
    return [...this.integrations.values()].map((entry) => ({
      machine: entry.machine,
      state: entry.state,
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
    }));
  }

  async call<K extends ForwardedMethod>(method: K, rawParams: CommandMap[K]["params"]): Promise<CommandMap[K]["result"]> {
    const { machine, rest } = stripMachine((rawParams ?? {}) as Record<string, unknown>);
    if (method === "list_rooms") {
      if (machine) {
        const target = this.mustIntegration(machine);
        const { rooms } = await target.client.call("list_rooms", {});
        this.applyRooms(target, rooms);
        return { rooms: target.rooms.map((r) => this.decorateRoom(target.machine, r)) } as CommandMap[K]["result"];
      }
      const connected = this.connectedIntegrations();
      if (connected.length === 0) {
        throw new CoreError(ERR_UNAVAILABLE, "no chat integration connected");
      }
      await Promise.all(
        connected.map(async (target) => {
          const { rooms } = await target.client.call("list_rooms", {});
          this.applyRooms(target, rooms);
        }),
      );
      return { rooms: this.listRooms() } as CommandMap[K]["result"];
    }

    if (method === "create_room") {
      const { projectId, ...createRest } = rest as { title: string; projectId?: string };
      if (projectId !== undefined && !this.core.projects.get(projectId)) {
        throw new CoreError(ERR_INVALID, `unknown project ${projectId}`);
      }
      const targetMachine = machine ?? this.projectMachine(projectId);
      const target = this.pickTarget(targetMachine);
      const result = await target.client.call("create_room", createRest as ChatCommandMap["create_room"]["params"]);
      if (projectId) {
        this.roomProjects.set(keyFor(target.machine, result.room.id), projectId);
        saveRoomProjects(this.options.roomProjectsPath, this.roomProjects);
      }
      this.upsertRoom(target, result.room);
      return { room: this.decorateRoom(target.machine, result.room) } as CommandMap[K]["result"];
    }

    if (!machine && BROADCAST_PREFS.has(method)) {
      const connected = this.connectedIntegrations();
      if (connected.length === 0) {
        throw new CoreError(ERR_UNAVAILABLE, "no chat integration connected");
      }
      const results = await Promise.all(
        connected.map((entry) => entry.client.call(method, rest as ChatCommandMap[K]["params"])),
      );
      return results[0] as CommandMap[K]["result"];
    }

    const target = this.resolveTarget(method, rest, machine);
    const result = await target.client.call(method, rest as ChatCommandMap[K]["params"]);
    return this.decorateResult(target, method, rest, result);
  }

  private wire(entry: Integration): void {
    this.unsubs.push(
      entry.client.on("rooms_snapshot", ({ rooms }) => {
        this.applyRooms(entry, rooms);
        this.core.emit("rooms_snapshot", { rooms: this.listRooms() });
      }),
      entry.client.on("message_created", ({ message }) => {
        this.messageMachines.set(message.id, entry.machine);
        this.core.emit("message_created", { message: this.decorateMessage(entry.machine, message) });
      }),
      entry.client.on("message_updated", ({ message }) => {
        this.messageMachines.set(message.id, entry.machine);
        this.core.emit("message_updated", { message: this.decorateMessage(entry.machine, message) });
      }),
      entry.client.on("peer_status_changed", (params) => {
        entry.rooms = entry.rooms.map((room) =>
          room.id === params.roomId
            ? { ...room, peers: room.peers.map((p) => (p.handle === params.handle ? { ...p, status: params.status } : p)) }
            : room,
        );
        this.core.emit("peer_status_changed", { ...params, machine: entry.machine });
      }),
      entry.client.on("room_paused", (params) => {
        entry.rooms = entry.rooms.map((room) =>
          room.id === params.roomId ? { ...room, paused: true, remainingTurns: 0 } : room,
        );
        this.core.emit("room_paused", { ...params, machine: entry.machine });
      }),
      entry.client.on("cards_changed", () => {
        void this.syncCards(entry).catch((error) => this.onError(entry.machine, error));
      }),
      entry.client.onState((state, detail) => {
        entry.state = state;
        entry.detail = detail;
        this.emitState(entry);
        if (state === "connected") {
          void this.syncOnConnect(entry).catch((error) => this.onError(entry.machine, error));
        }
      }),
    );
  }

  private emitState(entry: Integration): void {
    this.core.emit("chat_state_changed", {
      machine: entry.machine,
      state: entry.state,
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
    });
  }

  private async syncOnConnect(entry: Integration): Promise<void> {
    const { rooms } = await entry.client.call("list_rooms", {});
    this.applyRooms(entry, rooms);
    this.core.emit("rooms_snapshot", { rooms: this.listRooms() });
    this.core.emit("chat_resync", { machine: entry.machine });
    // From the start, for whatever arrived while this core was away.
    entry.cardSeq = 0;
    await this.syncCards(entry);
  }

  private async syncCards(entry: Integration): Promise<void> {
    for (;;) {
      const { journal, updates } = await entry.client.call("list_card_updates", { after: entry.cardSeq });
      const last = updates.at(-1);
      if (!last) {
        return;
      }
      this.core.applyCards(journal, updates, (roomId) => this.decorateRoom(entry.machine, roomOf(roomId)).projectId ?? null);
      entry.cardSeq = Math.max(entry.cardSeq, last.seq);
    }
  }

  private applyRooms(entry: Integration, rooms: readonly Room[]): void {
    entry.rooms = rooms.map((r) => ({ ...r }));
    let discovered = false;
    for (const room of rooms) {
      // A launcher worktree belongs to the project it came from, not to one of its own.
      if (!room.custom && !worktreeParent(room.id) && (this.options.discoverable ?? isProjectDir)(room.id)) {
        const result = this.core.projects.registerDiscovered(room.id, entry.machine);
        if (result.changed && !result.project.archived) {
          discovered = true;
        }
      }
    }
    if (discovered) {
      this.core.emit("projects_snapshot", { projects: this.core.listProjects() });
    }
  }

  private upsertRoom(entry: Integration, room: Room): void {
    const exists = entry.rooms.some((r) => r.id === room.id);
    entry.rooms = exists ? entry.rooms.map((r) => (r.id === room.id ? room : r)) : [...entry.rooms, room];
  }

  private decorateRoom(machine: string, room: Room): Room {
    let projectId: string | null = null;
    if (room.custom) {
      const mapped = this.roomProjects.get(keyFor(machine, room.id));
      const project = mapped ? this.core.projects.get(mapped) : null;
      projectId = project && !project.archived ? project.id : null;
    } else {
      const project = this.core.projects.findByLocation(worktreeParent(room.id) ?? room.id, machine);
      projectId = project && !project.archived ? project.id : null;
    }
    return { ...room, machine, projectId };
  }

  private decorateMessage(machine: string, message: ChatMessage): ChatMessage {
    return { ...message, machine };
  }

  private decorateResult<K extends ForwardedMethod>(
    entry: Integration,
    method: K,
    rest: Record<string, unknown>,
    result: ChatCommandMap[K]["result"],
  ): CommandMap[K]["result"] {
    if (method === "list_messages") {
      const { messages } = result as ChatCommandMap["list_messages"]["result"];
      for (const m of messages) {
        this.messageMachines.set(m.id, entry.machine);
      }
      return { messages: messages.map((m) => this.decorateMessage(entry.machine, m)) } as CommandMap[K]["result"];
    }
    if (method === "react" || method === "resolve_message") {
      const { message } = result as ChatCommandMap["react"]["result"];
      this.messageMachines.set(message.id, entry.machine);
      return { message: this.decorateMessage(entry.machine, message) } as CommandMap[K]["result"];
    }
    if (typeof result === "object" && result !== null && "room" in result) {
      const room = (result as { room: Room }).room;
      this.upsertRoom(entry, room);
      return { room: this.decorateRoom(entry.machine, room) } as CommandMap[K]["result"];
    }
    if (method === "close_room" && typeof rest.roomId === "string") {
      const roomId = rest.roomId;
      entry.rooms = entry.rooms.filter((r) => r.id !== roomId);
      if (this.roomProjects.delete(keyFor(entry.machine, roomId))) {
        saveRoomProjects(this.options.roomProjectsPath, this.roomProjects);
      }
      this.core.emit("rooms_snapshot", { rooms: this.listRooms() });
    }
    return result as CommandMap[K]["result"];
  }

  private connectedIntegrations(): Integration[] {
    return [...this.integrations.values()].filter((i) => i.client.state === "connected");
  }

  private projectMachine(projectId?: string): string | undefined {
    return projectId ? this.core.projects.get(projectId)?.machine : undefined;
  }

  private mustIntegration(machine: string): Integration {
    const entry = this.integrations.get(machine);
    if (!entry) {
      throw new CoreError(ERR_UNAVAILABLE, `unknown chat integration ${machine}`);
    }
    if (entry.client.state !== "connected") {
      throw new CoreError(ERR_UNAVAILABLE, `chat integration ${machine} is ${entry.client.state}`);
    }
    return entry;
  }

  private pickTarget(machine?: string): Integration {
    if (machine) {
      return this.mustIntegration(machine);
    }
    const connected = this.connectedIntegrations();
    if (connected.length === 0) {
      throw new CoreError(ERR_UNAVAILABLE, "no chat integration connected");
    }
    if (connected.length > 1) {
      throw new CoreError(ERR_INVALID, "multiple chat integrations connected; specify machine");
    }
    return connected[0] as Integration;
  }

  private resolveTarget(method: ForwardedMethod, rest: Record<string, unknown>, machine?: string): Integration {
    if (machine) {
      return this.mustIntegration(machine);
    }
    if (ROOM_SCOPED.has(method) && typeof rest.roomId === "string") {
      const matches = [...this.integrations.values()].filter((i) => i.rooms.some((r) => r.id === rest.roomId));
      if (matches.length === 1) {
        return this.mustIntegration((matches[0] as Integration).machine);
      }
      if (matches.length > 1) {
        throw new CoreError(ERR_INVALID, `multiple chat integrations have room ${rest.roomId}; specify machine`);
      }
    }
    if ((method === "react" || method === "resolve_message") && typeof rest.messageId === "string") {
      const known = this.messageMachines.get(rest.messageId);
      if (known) {
        return this.mustIntegration(known);
      }
    }
    return this.pickTarget();
  }
}
