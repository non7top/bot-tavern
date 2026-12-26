import { createIdentity } from "@bot-tavern/client";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  defaultSettings,
  parseSettings,
  parseTrustInput,
  SettingsError,
  toCoreEndpoint,
  toEndpoint,
} from "./settings.js";

const SOCK = "/run/user/1000/bot-tavern/hub.sock";

describe("parseSettings", () => {
  it("accepts each endpoint kind", () => {
    expect(parseSettings({ endpoint: { kind: "direct" } }).endpoint).toEqual({ kind: "direct" });
    expect(parseSettings({ endpoint: { kind: "local" } })).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ endpoint: { kind: "wsl" } }).endpoint).toEqual({ kind: "wsl" });
    expect(parseSettings({ endpoint: { kind: "wsl", distro: "Ubuntu-24.04" } }).endpoint).toEqual({ kind: "wsl", distro: "Ubuntu-24.04" });
    expect(parseSettings({ endpoint: { kind: "ssh", host: "user@build-host" } }).endpoint).toEqual({ kind: "ssh", host: "user@build-host" });
    expect(parseSettings({ endpoint: { kind: "socket", path: "/run/user/1000/bot-tavern/hub.sock" } }).endpoint.kind).toBe("socket");
  });

  it("drops unknown fields instead of passing them on", () => {
    const parsed = parseSettings({ endpoint: { kind: "local", command: "rm" }, extra: 1 });
    expect(parsed).toEqual({ endpoint: { kind: "local" } });
  });

  it("refuses a host or distro that could be read as an option", () => {
    expect(() => parseSettings({ endpoint: { kind: "ssh", host: "-oProxyCommand=x" } })).toThrow(SettingsError);
    expect(() => parseSettings({ endpoint: { kind: "wsl", distro: "-u" } })).toThrow(SettingsError);
    expect(() => parseSettings({ endpoint: { kind: "ssh", host: "a b" } })).toThrow(SettingsError);
    expect(() => parseSettings({ endpoint: { kind: "ssh" } })).toThrow(SettingsError);
  });

  it("refuses a relative socket path, an unknown kind and a missing endpoint", () => {
    expect(() => parseSettings({ endpoint: { kind: "socket", path: "hub.sock" } })).toThrow("absolute");
    expect(() => parseSettings({ endpoint: { kind: "tcp" } })).toThrow("unknown endpoint kind");
    expect(() => parseSettings({})).toThrow("endpoint is missing");
    expect(() => parseSettings(null)).toThrow(SettingsError);
  });

  it("parses optional external core endpoints while keeping legacy settings valid", () => {
    expect(parseSettings({ endpoint: { kind: "local" }, core: { kind: "socket", path: "/run/core.sock" } })).toEqual({
      endpoint: { kind: "local" },
      core: { kind: "socket", path: "/run/core.sock" },
    });
    expect(() => parseSettings({ endpoint: { kind: "local" }, core: { kind: "direct" } })).toThrow("direct");
    expect(toCoreEndpoint({ kind: "wsl", distro: "Ubuntu" })).toMatchObject({
      kind: "spawn",
      command: "wsl.exe",
    });
  });
});

describe("network endpoint", () => {
  const network = { kind: "network", host: "192.0.2.10", port: 7777, client: "bot-tavern-app" } as const;

  it("accepts a host, a port and a client name, and keeps no key in the settings", () => {
    expect(parseSettings({ endpoint: { ...network, privateKey: "t", hubKey: "k" } })).toEqual({ endpoint: network });
  });

  it("refuses a bad port, a host that looks like an option and a client name with odd characters", () => {
    expect(() => parseSettings({ endpoint: { ...network, port: 0 } })).toThrow("port");
    expect(() => parseSettings({ endpoint: { ...network, port: 70000 } })).toThrow("port");
    expect(() => parseSettings({ endpoint: { ...network, port: "7777" } })).toThrow("port");
    expect(() => parseSettings({ endpoint: { ...network, host: "-x" } })).toThrow(SettingsError);
    expect(() => parseSettings({ endpoint: { ...network, client: "a b" } })).toThrow("client name");
  });

  it("connects with the pinned hub key and the app's own key, and refuses to connect without a pinned hub", () => {
    const identity = createIdentity().identity;
    expect(toEndpoint(network, SOCK, () => ({ hubKey: "a2V5", identity }))).toEqual({
      kind: "noise",
      host: "192.0.2.10",
      port: 7777,
      hubKey: "a2V5",
      identity,
      name: "bot-tavern-app",
    });
    expect(() => toEndpoint(network, SOCK, () => undefined)).toThrow("not trusted yet");
    expect(() => toEndpoint(network, SOCK)).toThrow("not trusted yet");
  });
});

describe("parseTrustInput", () => {
  const input = { host: "192.0.2.10", port: 7777, keyId: "VMDY-RZHX-61RA", client: "bot-tavern-app" };

  it("accepts what the hub prints", () => {
    expect(parseTrustInput(input)).toEqual(input);
  });

  it("refuses a missing key id and drops unknown fields", () => {
    expect(() => parseTrustInput({ ...input, keyId: "" })).toThrow("key id");
    expect(() => parseTrustInput({ ...input, host: "-x" })).toThrow(SettingsError);
    expect(parseTrustInput({ ...input, code: "ignored" })).toEqual(input);
  });
});

describe("defaultSettings", () => {
  it("points a Windows app at WSL, because the hub does not run on Windows", () => {
    expect(defaultSettings("win32")).toEqual({ endpoint: { kind: "wsl" } });
    expect(defaultSettings("linux")).toEqual(DEFAULT_SETTINGS);
    expect(defaultSettings("darwin")).toEqual(DEFAULT_SETTINGS);
  });
});

describe("toEndpoint", () => {
  it("spawns attach where the hub runs, fetching the hub with npx", () => {
    expect(toEndpoint({ kind: "local" }, SOCK)).toEqual({ kind: "spawn", command: "npx", args: ["--yes", "bot-tavern-hub", "attach"] });
  });

  it("runs attach in WSL through a login shell, because wsl.exe -e has no shell and so no version manager on PATH", () => {
    expect(toEndpoint({ kind: "wsl", distro: "Debian" }, SOCK)).toEqual({
      kind: "spawn",
      command: "wsl.exe",
      args: ["-d", "Debian", "-e", "bash", "-lc", "exec npx --yes bot-tavern-hub attach"],
    });
    expect(toEndpoint({ kind: "wsl" }, SOCK)).toMatchObject({ args: ["-e", "bash", "-lc", "exec npx --yes bot-tavern-hub attach"] });
  });

  it("starts WSL as the chosen user, because wsl.exe otherwise logs in as the distribution's default user", () => {
    expect(toEndpoint({ kind: "wsl", distro: "Debian", user: "alice" }, SOCK)).toMatchObject({
      args: ["-d", "Debian", "-u", "alice", "-e", "bash", "-lc", "exec npx --yes bot-tavern-hub attach"],
    });
    expect(toEndpoint({ kind: "wsl", user: "alice" }, SOCK)).toMatchObject({ args: ["-u", "alice", "-e", "bash", "-lc", "exec npx --yes bot-tavern-hub attach"] });
    expect(parseSettings({ endpoint: { kind: "wsl", distro: "Debian", user: "alice" } }).endpoint).toEqual({ kind: "wsl", distro: "Debian", user: "alice" });
    expect(() => parseSettings({ endpoint: { kind: "wsl", user: "-u" } })).toThrow(SettingsError);
  });

  it("runs ssh without a terminal or a password prompt", () => {
    expect(toEndpoint({ kind: "ssh", host: "build-host" }, SOCK)).toEqual({
      kind: "spawn",
      command: "ssh",
      args: ["-T", "-o", "BatchMode=yes", "build-host", "npx", "--yes", "bot-tavern-hub", "attach"],
    });
  });

  it("points the direct kind at the socket of the app's own hub", () => {
    expect(toEndpoint({ kind: "direct" }, SOCK)).toEqual({ kind: "socket", path: SOCK });
  });

  it("connects straight to a socket path", () => {
    expect(toEndpoint({ kind: "socket", path: "/tmp/hub.sock" }, SOCK)).toEqual({ kind: "socket", path: "/tmp/hub.sock" });
  });
});
