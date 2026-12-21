import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadRules, saveRules } from "./rules.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-rules-"));
  file = path.join(dir, "state", "rules.txt");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("rules file", () => {
  it("has no custom rules when there is no file", () => {
    expect(loadRules(file)).toBeNull();
  });

  it("keeps the saved text, in a private file, and gives it back trimmed", () => {
    saveRules(file, "Be brief.\nAnswer the human first.");
    expect(loadRules(file)).toBe("Be brief.\nAnswer the human first.");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("removes the file to go back to the built-in rules, also when there is none", () => {
    saveRules(file, "Be brief.");
    saveRules(file, null);
    expect(fs.existsSync(file)).toBe(false);
    expect(loadRules(file)).toBeNull();
    expect(() => saveRules(file, null)).not.toThrow();
  });

  it("reads a blank file as no custom rules", () => {
    saveRules(file, "x");
    fs.writeFileSync(file, " \n\n");
    expect(loadRules(file)).toBeNull();
  });

  it("fails on a file it cannot read instead of falling back", () => {
    fs.mkdirSync(file, { recursive: true });
    expect(() => loadRules(file)).toThrow("cannot read");
  });
});
