import {
  BOARD_PLUGIN_ID,
  type CardUpdate,
  type ChatCommandName,
  type CommandMap,
  type EventMap,
  type EventName,
  LAUNCHER_PLUGIN_ID,
  type PeerInfo,
  type PluginDataEntry,
  type Project,
  type Room,
  type ServerCapabilities,
  type LauncherReply,
} from "@bot-tavern/protocol";
import path from "node:path";
import { applyCardUpdates } from "./board.js";
import { CoreError, ERR_INVALID, ERR_METHOD, ERR_NOT_FOUND, ERR_UNAVAILABLE } from "./errors.js";
import type { HostInvokeRequest, HostRunner } from "./hostRunner.js";
import { PluginDataStore } from "./pluginData.js";
import { normalizeProjectPath, ProjectStore } from "./projects.js";

interface Welcome {
  machine: string;
  roomId?: string;
  text?: string;
}

export type CoreEvent = { [K in EventName]: { name: K; params: EventMap[K] } }[EventName];

export interface ChatBridge {
  listRooms(): Room[];
  listChatStates?(): EventMap["chat_state_changed"][];
  call<K extends Exclude<ChatCommandName, "authenticate" | "ping">>(
    method: K,
    params: CommandMap[K]["params"],
  ): Promise<CommandMap[K]["result"]>;
}

export interface CoreOptions {
  projectsPath?: string;
  pluginDataDir?: string;
  version?: string;
  capabilities?: Partial<ServerCapabilities>;
  hostRunner?: HostRunner;
  /** Machine of a project added without one; defaults to "local". */
  defaultMachine?: string;
  /** Who may launch agents: nobody (default), local peers, or network peers as well. */
  spawn?: "off" | "local" | "network";
  now?: () => number;
}

/** Platform-neutral core server holding projects, plugin data, capabilities, and optional downstream bridges. */
export class Core {
  readonly projects: ProjectStore;
  readonly pluginData: PluginDataStore;
  readonly version: string;
  private readonly listeners = new Set<(event: CoreEvent) => void>();
  private readonly now: () => number;
  private baseCapabilities: ServerCapabilities;
  private chatBridge: ChatBridge | null = null;
  private hostRunner: HostRunner | null;
  private readonly spawn: NonNullable<CoreOptions["spawn"]>;
  private readonly defaultMachine: string | undefined;
  /** What a started agent is still owed once it joins, by its worktree directory name. */
  private readonly welcomes = new Map<string, Welcome>();

  constructor(options: CoreOptions = {}) {
    this.projects = new ProjectStore(options.projectsPath);
    this.pluginData = new PluginDataStore(options.pluginDataDir);
    this.version = options.version ?? "0.0.0";
    this.now = options.now ?? Date.now;
    this.hostRunner = options.hostRunner ?? null;
    this.spawn = options.spawn ?? "off";
    this.defaultMachine = options.defaultMachine;
    this.baseCapabilities = {
      projects: true,
      pluginData: true,
      chat: false,
      hostRunner: false,
      launcher: false,
      ...options.capabilities,
    };
  }

  private maySpawn(local: boolean): boolean {
    return this.spawn === "network" || (local && this.spawn === "local");
  }

  /** `local` is false for a peer on the network port. */
  capabilities(local = false): ServerCapabilities {
    return {
      ...this.baseCapabilities,
      chat: this.chatBridge !== null || this.baseCapabilities.chat,
      hostRunner: this.hostRunner !== null || this.baseCapabilities.hostRunner,
      launcher: this.hostRunner !== null && this.maySpawn(local),
    };
  }

  setChatBridge(bridge: ChatBridge | null): void {
    this.chatBridge = bridge;
  }

  setHostRunner(runner: HostRunner | null): void {
    this.hostRunner = runner;
  }

  subscribe(listener: (event: CoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit<K extends EventName>(name: K, params: EventMap[K]): void {
    if (name === "rooms_snapshot" && this.welcomes.size > 0) {
      this.welcomeStarted((params as EventMap["rooms_snapshot"]).rooms);
    }
    const event = { name, params } as CoreEvent;
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  listProjects(): Project[] {
    return this.projects.list(false);
  }

  listRooms(): Room[] {
    return this.chatBridge?.listRooms() ?? [];
  }

  listChatStates(): EventMap["chat_state_changed"][] {
    return this.chatBridge?.listChatStates?.() ?? [];
  }

  addProject(input: { path: string; title?: string; machine?: string }): Project {
    const project = this.projects.add({ ...input, machine: input.machine ?? this.defaultMachine }, this.now());
    this.emit("projects_snapshot", { projects: this.listProjects() });
    if (this.chatBridge) {
      this.emit("rooms_snapshot", { rooms: this.listRooms() });
    }
    return project;
  }

  renameProject(projectId: string, title: string): Project {
    const project = this.projects.rename(projectId, title);
    this.emit("projects_snapshot", { projects: this.listProjects() });
    return project;
  }

  /** The history moves first: if that fails the project stays where it was, and trying again is safe. */
  async moveProject(projectId: string, rawPath: string): Promise<Project> {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new CoreError(ERR_NOT_FOUND, `no project ${projectId}`);
    }
    let to = normalizeProjectPath(rawPath);
    if (!path.posix.isAbsolute(to) && !path.win32.isAbsolute(to)) {
      throw new CoreError(ERR_INVALID, "a project needs an absolute path");
    }
    if (to === project.path) {
      return project;
    }
    this.mustBeFree(to, project);
    if (this.chatBridge) {
      // The hub resolves links, and rooms are matched to projects by what it answers.
      const moved = await this.forwardChat("move_room", { from: project.path, to, machine: project.machine });
      to = moved.roomId;
      this.mustBeFree(to, project);
    }
    const result = this.projects.move(projectId, to);
    this.emit("projects_snapshot", { projects: this.listProjects() });
    if (this.chatBridge) {
      this.emit("rooms_snapshot", { rooms: this.listRooms() });
    }
    return result;
  }

  /** A project found at the new path by a scan gives way; one with data or rooms of its own does not. */
  private mustBeFree(to: string, moving: Project): void {
    const other = this.projects.findByLocation(to, moving.machine);
    if (!other || other.id === moving.id) {
      return;
    }
    if (this.pluginData.has(other.id) || this.listRooms().some((r) => r.custom && r.projectId === other.id)) {
      throw new CoreError(ERR_INVALID, `the project ${other.title} already uses that directory`);
    }
  }

  removeProject(projectId: string): Project {
    const project = this.projects.archive(projectId);
    this.emit("projects_snapshot", { projects: this.listProjects() });
    if (this.chatBridge) {
      this.emit("rooms_snapshot", { rooms: this.listRooms() });
    }
    return project;
  }

  getPluginData(pluginId: string, projectId: string): PluginDataEntry | null {
    return this.pluginData.get(pluginId, projectId);
  }

  setPluginData(pluginId: string, projectId: string, data: unknown, expectedRevision: number): PluginDataEntry {
    const entry = this.pluginData.set(pluginId, projectId, data, expectedRevision, this.now());
    this.emit("plugin_data_updated", { entry });
    return entry;
  }

  /** Puts agents' card changes on their projects' boards; applying the same ones again changes nothing. */
  applyCards(journal: string, updates: readonly CardUpdate[], projectOf: (roomId: string) => string | null): void {
    const byProject = new Map<string, CardUpdate[]>();
    for (const update of updates) {
      const projectId = projectOf(update.roomId);
      if (projectId) {
        byProject.set(projectId, [...(byProject.get(projectId) ?? []), update]);
      }
    }
    for (const [projectId, changes] of byProject) {
      const entry = this.getPluginData(BOARD_PLUGIN_ID, projectId);
      const data = applyCardUpdates(entry?.data, journal, changes);
      if (data) {
        this.setPluginData(BOARD_PLUGIN_ID, projectId, data, entry?.revision ?? 0);
      }
    }
  }

  forwardChat<K extends Exclude<ChatCommandName, "authenticate" | "ping">>(
    method: K,
    params: CommandMap[K]["params"],
  ): Promise<CommandMap[K]["result"]> {
    if (!this.chatBridge) {
      throw new CoreError(ERR_UNAVAILABLE, "no chat integration connected");
    }
    return this.chatBridge.call(method, params);
  }

  invokeHost(request: HostInvokeRequest, local = false): Promise<unknown> {
    if (!this.hostRunner) {
      throw new CoreError(ERR_UNAVAILABLE, "no host runner configured");
    }
    if (request.pluginId !== LAUNCHER_PLUGIN_ID) {
      return this.hostRunner.invoke(request);
    }
    if (!this.maySpawn(local)) {
      throw new CoreError(ERR_METHOD, "launching agents is not enabled for this connection");
    }
    if (request.op === "spawn_agent") {
      return this.spawnInProject(request);
    }
    return this.hostRunner.invoke(request.op === "restart_agent" ? this.inProject(request) : request);
  }

  private async spawnInProject(request: HostInvokeRequest): Promise<unknown> {
    const resolved = this.inProject(request);
    const { roomId, text } = (request.payload ?? {}) as { roomId?: unknown; text?: unknown };
    let welcome: Welcome | null = null;
    if (roomId !== undefined || text !== undefined) {
      const { projectId } = request.payload as { projectId: string };
      const machine = resolved.machine as string;
      // Only a worktree gives the agent a directory of its own to be recognized by.
      if ((resolved.payload as { worktree?: unknown }).worktree !== true) {
        throw new CoreError(ERR_INVALID, "a room or a first message needs a worktree");
      }
      welcome = { machine };
      if (roomId !== undefined) {
        const room = this.listRooms().find((r) => r.id === roomId && r.machine === machine);
        if (!room?.custom || room.projectId !== projectId) {
          throw new CoreError(ERR_NOT_FOUND, "no such room in this project");
        }
        welcome.roomId = room.id;
      }
      if (text !== undefined) {
        if (typeof text !== "string" || !text.trim()) {
          throw new CoreError(ERR_INVALID, "text must be a non-empty string");
        }
        if (!this.chatBridge) {
          throw new CoreError(ERR_UNAVAILABLE, "no chat integration connected");
        }
        welcome.text = text;
      }
    }
    const reply = (await this.hostRunner?.invoke(resolved)) as LauncherReply<"spawn_agent">;
    if (welcome && reply.ok) {
      this.welcomes.set(reply.data.name, welcome);
    }
    return reply;
  }

  private welcomeStarted(rooms: readonly Room[]): void {
    for (const room of rooms) {
      for (const peer of room.peers) {
        const name = path.posix.basename(peer.cwd);
        const welcome = this.welcomes.get(name);
        if (welcome && room.machine === welcome.machine) {
          this.welcomes.delete(name);
          void this.welcome(name, welcome, room.id, peer);
        }
      }
    }
  }

  private async welcome(name: string, { machine, roomId, text }: Welcome, joined: string, peer: PeerInfo): Promise<void> {
    let room = joined;
    let handle = peer.handle;
    if (roomId && roomId !== joined) {
      try {
        const reply = await this.forwardChat("invite_peer", { roomId, sessionId: peer.sessionId, machine });
        room = roomId;
        // A namesake in that room changes the handle.
        handle = reply.room.peers.find((p) => p.sessionId === peer.sessionId)?.handle ?? handle;
      } catch {
        // The agent stays in its worktree's room, still listed under the project.
      }
    }
    if (text) {
      try {
        await this.forwardChat("send_message", { roomId: room, text: `@${handle} ${text}`, machine });
      } catch {
        // Kept for the next snapshot, so a lost connection does not lose the message.
        this.welcomes.set(name, { machine, roomId: room, text });
      }
    }
  }

  /** Swaps the client's projectId for that project's machine and path. */
  private inProject(request: HostInvokeRequest): HostInvokeRequest {
    const { projectId, preset, name, worktree } = (request.payload ?? {}) as Record<"projectId" | "preset" | "name" | "worktree", unknown>;
    if (typeof projectId !== "string") {
      throw new CoreError(ERR_INVALID, "projectId must be a string");
    }
    const project = this.projects.get(projectId);
    if (!project || project.archived) {
      throw new CoreError(ERR_NOT_FOUND, `no active project ${projectId}`);
    }
    return { ...request, machine: project.machine, payload: { preset, name, worktree, cwd: project.path } };
  }
}
