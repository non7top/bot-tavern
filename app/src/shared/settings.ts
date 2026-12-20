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
      return { kind: "spawn", command: "bot-tavern-hub", args: ["attach"] };
    case "wsl":
      return {
        kind: "spawn",
        command: "wsl.exe",
        args: [...(setting.distro ? ["-d", setting.distro] : []), "-e", "bot-tavern-hub", "attach"],
      };
    case "ssh":
      return { kind: "spawn", command: "ssh", args: ["-T", "-o", "BatchMode=yes", setting.host, "bot-tavern-hub", "attach"] };
    case "socket":
      return { kind: "socket", path: setting.path };
  }
}
