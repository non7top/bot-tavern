import type {
  ChatCommandName,
  CommandMap,
  EventMap,
  EventName,
  PluginDataEntry,
  Project,
  Room,
  ServerCapabilities,
} from "@bot-tavern/protocol";
import { CoreError, ERR_UNAVAILABLE } from "./errors.js";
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

  constructor(options: CoreOptions = {}) {
    this.projects = new ProjectStore(options.projectsPath);
    this.pluginData = new PluginDataStore(options.pluginDataDir);
    this.version = options.version ?? "0.0.0";
    this.now = options.now ?? Date.now;
    this.hostRunner = options.hostRunner ?? null;
    this.baseCapabilities = {
      projects: true,
      pluginData: true,
      chat: false,
      hostRunner: false,
      launcher: false,
      ...options.capabilities,
    };
  }

  capabilities(): ServerCapabilities {
    return {
      ...this.baseCapabilities,
      chat: this.chatBridge !== null || this.baseCapabilities.chat,
      hostRunner: this.hostRunner !== null || this.baseCapabilities.hostRunner,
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
    const project = this.projects.add(input, this.now());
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

  invokeHost(request: HostInvokeRequest): Promise<unknown> {
    if (!this.hostRunner) {
      throw new CoreError(ERR_UNAVAILABLE, "no host runner configured");
    }
    return this.hostRunner.invoke(request);
  }
}
