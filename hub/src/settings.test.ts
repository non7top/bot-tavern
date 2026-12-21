import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_HUB_SETTINGS, loadHubSettings, saveHubSettings } from "./settings.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-settings-"));
  file = path.join(dir, "state", "settings.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("hub settings file", () => {
  it("gives the defaults when there is no file", () => {
    expect(loadHubSettings(file)).toEqual(DEFAULT_HUB_SETTINGS);
  });

  it("keeps a saved change, in a private file", () => {
    saveHubSettings(file, { batchUnaddressed: true });
    expect(loadHubSettings(file)).toEqual({ batchUnaddressed: true });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("fills in an option the file does not mention", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    expect(loadHubSettings(file)).toEqual(DEFAULT_HUB_SETTINGS);
  });

  it("fails on a file that is damaged or has the wrong shape", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");
    expect(() => loadHubSettings(file)).toThrow("cannot read");
    fs.writeFileSync(file, "[]");
    expect(() => loadHubSettings(file)).toThrow("JSON object");
    fs.writeFileSync(file, '{"batchUnaddressed":"yes"}');
    expect(() => loadHubSettings(file)).toThrow("true or false");
  });
});
