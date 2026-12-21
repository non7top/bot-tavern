import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "../../shared/prefs.js";
import { loadPrefs, savePrefs } from "./prefsStore.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-prefs-"));
  file = path.join(dir, "nested", "prefs.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("prefs file", () => {
  it("gives the defaults when there is no file", () => {
    expect(loadPrefs(file)).toEqual({ prefs: DEFAULT_PREFS, problem: null });
  });

  it("keeps what was saved, in a private file", () => {
    savePrefs(file, { rules: "Be brief.", batchUnaddressed: true });
    expect(loadPrefs(file)).toEqual({ prefs: { rules: "Be brief.", batchUnaddressed: true }, problem: null });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("uses the defaults and says why when the file is damaged, and leaves the file alone", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"batchUnaddressed":"yes"}');
    const loaded = loadPrefs(file);
    expect(loaded.prefs).toEqual(DEFAULT_PREFS);
    expect(loaded.problem).toContain("prefs.json");
    expect(fs.readFileSync(file, "utf-8")).toBe('{"batchUnaddressed":"yes"}');
  });
});
