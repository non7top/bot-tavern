import {
  type ChatClientLike,
  ChatPool,
  type ChatTarget,
  Core,
  CoreInProcessClient,
  createDefaultHostRunner,
  type HostTarget,
  resolveCorePaths,
} from "@bot-tavern/core";
import { type EndpointSetting, type NetworkLookup, type Settings, toCoreEndpoint, toEndpoint } from "../../shared/settings.js";
import type { DirectHost } from "./direct.js";
import type { HubClientLike, HubService } from "./hubService.js";

export interface CoreRuntimePaths {
  stateDir: string;
  directSocket: string;
  version: string;
}

export interface CoreManagerOptions {
  directHost: DirectHost;
  service: HubService;
  paths: CoreRuntimePaths;
  networkFor?: NetworkLookup;
  makeChatClient?: (target: ChatTarget) => ChatClientLike;
  onChatError?: (machine: string, error: unknown) => void;
}

export function machineForSetting(setting: EndpointSetting): string {
  switch (setting.kind) {
    case "direct":
    case "local":
    case "socket":
      return "local";
    case "wsl":
      return setting.distro || "wsl";
    case "ssh":
      return setting.host;
    case "network":
      return `${setting.host}:${setting.port}`;
  }
}

export function hostTargetForSetting(setting: EndpointSetting): HostTarget | null {
  switch (setting.kind) {
    case "direct":
    case "local":
    case "socket":
      return { kind: "local" };
    case "wsl":
      return { kind: "wsl", distro: setting.distro, user: setting.user };
    case "ssh":
      return { kind: "ssh", host: setting.host };
    case "network":
      return null;
  }
}

/** Coordinates the app's connection to Core (local in-process Core by default, or an external Core endpoint). */
export class CoreManager {
  private core: Core | null = null;
  private chatPool: ChatPool | null = null;

  constructor(private readonly options: CoreManagerOptions) {}

  getCore(): Core | null {
    return this.core;
  }

  async connect(settings: Settings): Promise<void> {
    if (settings.core) {
      const endpoint = toCoreEndpoint(settings.core, this.options.networkFor);
      await this.stopLocalCore();
      await this.options.directHost.release();
      this.options.service.connect(endpoint);
      return;
    }

    // Resolve and validate downstream endpoint (including trusted network keys) before changing live state.
    const chatEndpoint = toEndpoint(settings.endpoint, this.options.paths.directSocket, this.options.networkFor);
    if (settings.endpoint.kind === "direct") {
      await this.options.directHost.ensure();
    } else {
      await this.options.directHost.release();
    }

    await this.stopLocalCore();

    const machine = machineForSetting(settings.endpoint);
    const hostTarget = hostTargetForSetting(settings.endpoint);
    const hostRunner = hostTarget ? createDefaultHostRunner({ targets: { [machine]: hostTarget } }) : undefined;
    const corePaths = resolveCorePaths({ ...process.env, BOT_TAVERN_CORE_STATE_DIR: this.options.paths.stateDir });
    const core = new Core({
      projectsPath: corePaths.projectsPath,
      pluginDataDir: corePaths.pluginDataDir,
      version: this.options.paths.version,
      hostRunner,
      defaultMachine: machine,
      spawn: settings.allowSpawn ? "local" : "off",
    });
    const chatPool = new ChatPool(core, {
      roomProjectsPath: corePaths.roomProjectsPath,
      makeClient: this.options.makeChatClient,
      onError: this.options.onChatError,
    });

    this.core = core;
    this.chatPool = chatPool;
    this.options.service.connectWith(() => new CoreInProcessClient(core) as unknown as HubClientLike);
    void chatPool.add({ machine, endpoint: chatEndpoint }).catch((error: unknown) => {
      this.options.onChatError?.(machine, error);
    });
  }

  async stop(): Promise<void> {
    await this.stopLocalCore();
    await this.options.service.stop();
    await this.options.directHost.release();
  }

  private async stopLocalCore(): Promise<void> {
    const pool = this.chatPool;
    this.chatPool = null;
    this.core = null;
    await pool?.stop().catch(() => undefined);
  }
}
