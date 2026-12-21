import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, defaultSettings, parseSettings, SettingsError, toEndpoint } from "./settings.js";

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
    expect(toEndpoint({ kind: "wsl", distro: "Debian" }, SOCK)).toEqual({
      kind: "spawn",
      command: "wsl.exe",
      args: ["-d", "Debian", "-e", "npx", "--yes", "bot-tavern-hub", "attach"],
    });
    expect(toEndpoint({ kind: "wsl" }, SOCK)).toMatchObject({ args: ["-e", "npx", "--yes", "bot-tavern-hub", "attach"] });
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
