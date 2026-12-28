import type { Endpoint, Identity } from "@bot-tavern/client";

/** `client` is only a label the hub shows next to this app's key id. Keys are kept elsewhere, never in these settings. */
export type NetworkSetting = { kind: "network"; host: string; port: number; client: string };

export type EndpointSetting =
  | { kind: "direct" }
  | { kind: "local" }
  | { kind: "wsl"; distro?: string; user?: string }
  | { kind: "ssh"; host: string }
  | { kind: "socket"; path: string }
  | NetworkSetting;

/** The pinned hub key for an address (undefined when the user has not trusted one) and this app's own key. */
export type NetworkLookup = (setting: NetworkSetting) => { hubKey: string; identity: Identity } | undefined;

/** What the user types to trust a hub's encrypted port: its address and the key id the hub printed. */
export interface TrustInput {
  host: string;
  port: number;
  keyId: string;
  client: string;
}

/** This app's own key id for the network endpoint, or why there is none. */
export interface AppKey {
  id: string | null;
  problem: string | null;
}

export type CoreEndpointSetting = Exclude<EndpointSetting, { kind: "direct" }>;

export interface Settings {
  endpoint: EndpointSetting;
  core?: CoreEndpointSetting;
  /** Lets the app's own Core start agents; a separate Core goes by its --allow-spawn flag. */
  allowSpawn?: boolean;
}

export const DEFAULT_SETTINGS: Settings = { endpoint: { kind: "local" } };

/** The hub only runs on Linux and macOS, so a Windows app starts out pointed at WSL. */
export function defaultSettings(platform: string): Settings {
  return platform === "win32" ? { endpoint: { kind: "wsl" } } : DEFAULT_SETTINGS;
}

const CORE_COMMAND = ["npx", "--yes", "bot-tavern-core", "stdio"];

export class SettingsError extends Error {}

// No leading dash, so a value can never be read as an option by ssh or wsl.exe.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._@:-]*$/;

function safeName(value: unknown, what: string): string {
  if (typeof value !== "string" || !SAFE_NAME.test(value)) {
    throw new SettingsError(`${what} must be letters, digits and . _ @ : - and may not start with a dash`);
  }
  return value;
}

// Same rule as the hub's client names.
const CLIENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;

function portNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw new SettingsError("the port must be a whole number from 1 to 65535");
  }
  return value;
}

function clientName(value: unknown): string {
  if (typeof value !== "string" || !CLIENT_NAME.test(value)) {
    throw new SettingsError("the client name must be 1 to 64 letters, digits and . _ -");
  }
  return value;
}

export function parseTrustInput(raw: unknown): TrustInput {
  if (typeof raw !== "object" || raw === null) {
    throw new SettingsError("the hub details must be an object");
  }
  const input = raw as Record<string, unknown>;
  if (typeof input.keyId !== "string" || !/^[A-Za-z0-9-]{4,32}$/.test(input.keyId)) {
    throw new SettingsError("type the hub key id exactly as the hub prints it");
  }
  return {
    host: safeName(input.host, "the host"),
    port: portNumber(input.port),
    keyId: input.keyId,
    client: clientName(input.client),
  };
}

function parseEndpoint(raw: unknown, allowDirect: boolean): EndpointSetting {
  if (typeof raw !== "object" || raw === null) {
    throw new SettingsError("settings.endpoint is missing");
  }
  const endpoint = raw as Record<string, unknown>;
  switch (endpoint.kind) {
    case "direct":
      if (!allowDirect) {
        throw new SettingsError("core endpoint cannot be direct");
      }
      return { kind: "direct" };
    case "local":
      return { kind: "local" };
    case "wsl":
      return {
        kind: "wsl",
        ...(endpoint.distro === undefined ? {} : { distro: safeName(endpoint.distro, "the distro") }),
        ...(endpoint.user === undefined ? {} : { user: safeName(endpoint.user, "the user") }),
      };
    case "ssh":
      return { kind: "ssh", host: safeName(endpoint.host, "the host") };
    case "socket":
      if (typeof endpoint.path !== "string" || !endpoint.path.startsWith("/")) {
        throw new SettingsError("the socket path must be absolute");
      }
      return { kind: "socket", path: endpoint.path };
    case "network":
      return {
        kind: "network",
        host: safeName(endpoint.host, "the host"),
        port: portNumber(endpoint.port),
        client: clientName(endpoint.client),
      };
    default:
      throw new SettingsError("unknown endpoint kind");
  }
}

export function parseSettings(raw: unknown): Settings {
  if (typeof raw !== "object" || raw === null) {
    throw new SettingsError("settings must be an object");
  }
  const obj = raw as { endpoint?: unknown; core?: unknown; allowSpawn?: unknown };
  const endpoint = parseEndpoint(obj.endpoint, true);
  if (obj.allowSpawn !== undefined && typeof obj.allowSpawn !== "boolean") {
    throw new SettingsError("allowSpawn must be true or false");
  }
  return {
    endpoint,
    ...(obj.core === undefined ? {} : { core: parseEndpoint(obj.core, false) as CoreEndpointSetting }),
    ...(obj.allowSpawn ? { allowSpawn: true } : {}),
  };
}

function commandEndpoint(
  setting: EndpointSetting,
  directSocket: string,
  networkFor: NetworkLookup | undefined,
  command: readonly string[],
): Endpoint {
  switch (setting.kind) {
    case "direct":
      return { kind: "socket", path: directSocket };
    case "local":
      return { kind: "spawn", command: command[0] ?? "npx", args: command.slice(1) };
    case "wsl":
      return {
        kind: "spawn",
        command: "wsl.exe",
        // wsl.exe -e runs no shell, so a node installed through a version manager is not on PATH; a login shell finds it.
        args: [...(setting.distro ? ["-d", setting.distro] : []), ...(setting.user ? ["-u", setting.user] : []), "-e", "bash", "-lc", `exec ${command.join(" ")}`],
      };
    case "ssh":
      return { kind: "spawn", command: "ssh", args: ["-T", "-o", "BatchMode=yes", setting.host, ...command] };
    case "socket":
      return { kind: "socket", path: setting.path };
    case "network": {
      const trusted = networkFor?.(setting);
      if (!trusted) {
        throw new SettingsError(`${setting.host}:${setting.port} is not trusted yet: enter the hub key id`);
      }
      return { kind: "noise", host: setting.host, port: setting.port, hubKey: trusted.hubKey, identity: trusted.identity, name: setting.client };
    }
  }
}

const HUB_COMMAND = ["npx", "--yes", "bot-tavern-hub", "attach"];

/** The hub runs where the endpoint says; `attach` starts it there when it is not running. `directSocket` is where the app's own hub listens. */
export function toEndpoint(setting: EndpointSetting, directSocket: string, networkFor?: NetworkLookup): Endpoint {
  return commandEndpoint(setting, directSocket, networkFor, HUB_COMMAND);
}

/** Builds a client endpoint targeting a standalone Core server instead of a chat daemon. */
export function toCoreEndpoint(setting: CoreEndpointSetting, networkFor?: NetworkLookup): Endpoint {
  return commandEndpoint(setting, "", networkFor, CORE_COMMAND);
}
