import type { Endpoint } from "@bot-tavern/client";

export type EndpointSetting =
  | { kind: "direct" }
  | { kind: "local" }
  | { kind: "wsl"; distro?: string }
  | { kind: "ssh"; host: string }
  | { kind: "socket"; path: string };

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
        endpoint: endpoint.distro === undefined ? { kind: "wsl" } : { kind: "wsl", distro: safeName(endpoint.distro, "the distro") },
      };
    case "ssh":
      return { endpoint: { kind: "ssh", host: safeName(endpoint.host, "the host") } };
    case "socket":
      if (typeof endpoint.path !== "string" || !endpoint.path.startsWith("/")) {
        throw new SettingsError("the socket path must be absolute");
      }
      return { endpoint: { kind: "socket", path: endpoint.path } };
    default:
      throw new SettingsError("unknown endpoint kind");
  }
}

/** The hub runs where the endpoint says; `attach` starts it there when it is not running. `directSocket` is where the app's own hub listens. */
export function toEndpoint(setting: EndpointSetting, directSocket: string): Endpoint {
  switch (setting.kind) {
    case "direct":
      return { kind: "socket", path: directSocket };
    case "local":
      return { kind: "spawn", command: "npx", args: HUB_COMMAND.slice(1) };
    case "wsl":
      return {
        kind: "spawn",
        command: "wsl.exe",
        args: [...(setting.distro ? ["-d", setting.distro] : []), "-e", ...HUB_COMMAND],
      };
    case "ssh":
      return { kind: "spawn", command: "ssh", args: ["-T", "-o", "BatchMode=yes", setting.host, ...HUB_COMMAND] };
    case "socket":
      return { kind: "socket", path: setting.path };
  }
}
