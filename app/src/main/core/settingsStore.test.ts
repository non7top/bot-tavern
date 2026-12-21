import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../shared/settings.js";
import { loadSettings, saveSettings } from "./settingsStore.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-settings-"));
  file = path.join(dir, "nested", "settings.json");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("settings file", () => {
  it("uses the defaults when there is no file", () => {
    expect(loadSettings(file)).toEqual({ settings: DEFAULT_SETTINGS, problem: null });
  });

  it("uses the defaults it is given, for a first start on Windows", () => {
    const windows = { endpoint: { kind: "wsl" } } as const;
    expect(loadSettings(file, windows)).toEqual({ settings: windows, problem: null });
  });

  it("round-trips a saved value with owner-only permissions", () => {
    saveSettings(file, { endpoint: { kind: "ssh", host: "build-host" } });
    expect(loadSettings(file).settings.endpoint).toEqual({ kind: "ssh", host: "build-host" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("reports a broken file, uses the defaults and leaves the file alone", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");
    const loaded = loadSettings(file);
    expect(loaded.settings).toEqual(DEFAULT_SETTINGS);
    expect(loaded.problem).toContain("settings.json");
    expect(fs.readFileSync(file, "utf-8")).toBe("{not json");
  });

  it("reports a file with an unsafe value", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ endpoint: { kind: "ssh", host: "-oProxyCommand=x" } }));
    expect(loadSettings(file).problem).toContain("dash");
  });
});
