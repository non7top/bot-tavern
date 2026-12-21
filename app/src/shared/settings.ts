import type { Endpoint, Pairing } from "@bot-tavern/client";

/** The hub key and token live in the keystore, never in these settings. */
export type NetworkSetting = { kind: "network"; host: string; port: number; client: string };

export type EndpointSetting =
  | { kind: "direct" }
  | { kind: "local" }
  | { kind: "wsl"; distro?: string; user?: string }
  | { kind: "ssh"; host: string }
  | { kind: "socket"; path: string }
  | NetworkSetting;

export type PairingLookup = (setting: NetworkSetting) => Pairing | undefined;

/** What the user types to pair with a hub's encrypted port. */
export interface PairInput {
  host: string;
  port: number;
  keyId: string;
  client: string;
  code: string;
}

export interface Settings {
  endpoint: EndpointSetting;
}

export const DEFAULT_SETTINGS: Settings = { endpoint: { kind: "local" } };

/** The hub only runs on Linux and macOS, so a Windows app starts out pointed at WSL. */
export function defaultSettings(platform: string): Settings {
  return platform === "win32" ? { endpoint: { kind: "wsl" } } : DEFAULT_SETTINGS;
}

const HUB_COMMAND = ["npx", "--yes", "bot-tavern-hub", "attach"];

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

export function parsePairInput(raw: unknown): PairInput {
  if (typeof raw !== "object" || raw === null) {
    throw new SettingsError("pairing input must be an object");
  }
  const input = raw as Record<string, unknown>;
  if (typeof input.keyId !== "string" || !/^[A-Za-z0-9-]{4,32}$/.test(input.keyId)) {
    throw new SettingsError("type the hub key id exactly as the hub prints it");
  }
  if (typeof input.code !== "string" || !/^[A-Za-z0-9-]{4,64}$/.test(input.code)) {
    throw new SettingsError("type the pairing code exactly as `bot-tavern-hub pair` prints it");
  }
  return {
    host: safeName(input.host, "the host"),
    port: portNumber(input.port),
    keyId: input.keyId,
    client: clientName(input.client),
    code: input.code,
  };
}

export function parseSettings(raw: unknown): Settings {
  if (typeof raw !== "object" || raw === null) {
    throw new SettingsError("settings must be an object");
  }
  const endpoint = (raw as { endpoint?: unknown }).endpoint as Record<string, unknown> | undefined;
  if (typeof endpoint !== "object" || endpoint === null) {
    throw new SettingsError("settings.endpoint is missing");
  }
  switch (endpoint.kind) {
    case "direct":
      return { endpoint: { kind: "direct" } };
    case "local":
      return { endpoint: { kind: "local" } };
    case "wsl":
      return {
        endpoint: {
          kind: "wsl",
          ...(endpoint.distro === undefined ? {} : { distro: safeName(endpoint.distro, "the distro") }),
          ...(endpoint.user === undefined ? {} : { user: safeName(endpoint.user, "the user") }),
        },
      };
    case "ssh":
      return { endpoint: { kind: "ssh", host: safeName(endpoint.host, "the host") } };
    case "socket":
      if (typeof endpoint.path !== "string" || !endpoint.path.startsWith("/")) {
        throw new SettingsError("the socket path must be absolute");
      }
      return { endpoint: { kind: "socket", path: endpoint.path } };
    case "network":
      return {
        endpoint: {
          kind: "network",
          host: safeName(endpoint.host, "the host"),
          port: portNumber(endpoint.port),
          client: clientName(endpoint.client),
        },
      };
    default:
      throw new SettingsError("unknown endpoint kind");
  }
}

/** The hub runs where the endpoint says; `attach` starts it there when it is not running. `directSocket` is where the app's own hub listens. */
export function toEndpoint(setting: EndpointSetting, directSocket: string, pairingFor?: PairingLookup): Endpoint {
  switch (setting.kind) {
    case "direct":
      return { kind: "socket", path: directSocket };
    case "local":
      return { kind: "spawn", command: "npx", args: HUB_COMMAND.slice(1) };
    case "wsl":
      return {
        kind: "spawn",
        command: "wsl.exe",
        // wsl.exe -e runs no shell, so a node installed through a version manager is not on PATH; a login shell finds it.
        args: [...(setting.distro ? ["-d", setting.distro] : []), ...(setting.user ? ["-u", setting.user] : []), "-e", "bash", "-lc", `exec ${HUB_COMMAND.join(" ")}`],
      };
    case "ssh":
      return { kind: "spawn", command: "ssh", args: ["-T", "-o", "BatchMode=yes", setting.host, ...HUB_COMMAND] };
    case "socket":
      return { kind: "socket", path: setting.path };
    case "network": {
      const pairing = pairingFor?.(setting);
      if (!pairing) {
        throw new SettingsError(`not paired with ${setting.host}:${setting.port}: enter the hub key id and a pairing code`);
      }
      return { kind: "noise", host: setting.host, port: setting.port, hubKey: pairing.hubKey, client: setting.client, token: pairing.token };
    }
  }
}
