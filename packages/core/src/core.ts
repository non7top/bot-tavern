import {
  type ChatCommandName,
  type CommandMap,
  type EventMap,
  type EventName,
  LAUNCHER_PLUGIN_ID,
  type PluginDataEntry,
  type Project,
  type Room,
  type ServerCapabilities,
} from "@bot-tavern/protocol";
import { CoreError, ERR_INVALID, ERR_METHOD, ERR_NOT_FOUND, ERR_UNAVAILABLE } from "./errors.js";
import type { HostInvokeRequest, HostRunner } from "./hostRunner.js";
import { PluginDataStore } from "./pluginData.js";
import { ProjectStore } from "./projects.js";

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
    return this.hostRunner.invoke(request.op === "spawn_agent" ? this.inProject(request) : request);
  }

  /** Swaps the client's projectId for that project's machine and path. */
  private inProject(request: HostInvokeRequest): HostInvokeRequest {
    const { projectId, preset } = (request.payload ?? {}) as { projectId?: unknown; preset?: unknown };
    if (typeof projectId !== "string") {
      throw new CoreError(ERR_INVALID, "projectId must be a string");
    }
    const project = this.projects.get(projectId);
    if (!project || project.archived) {
      throw new CoreError(ERR_NOT_FOUND, `no active project ${projectId}`);
    }
    return { ...request, machine: project.machine, payload: { preset, cwd: project.path } };
  }
}
