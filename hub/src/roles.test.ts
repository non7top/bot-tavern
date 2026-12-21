import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AGENT_ROLES, loadAgentRoles, saveAgentRoles } from "./roles.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-roles-"));
  file = path.join(dir, "state", "roles.json");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("agent roles file", () => {
  it("starts from the built-in roles when there is no file", () => {
    expect(loadAgentRoles(file)).toEqual(DEFAULT_AGENT_ROLES);
  });

  it("keeps a saved change, including an empty text that switches a default off", () => {
    saveAgentRoles(file, { ...DEFAULT_AGENT_ROLES, claude: "", other: "Reviews." });
    const loaded = loadAgentRoles(file);
    expect(loaded.claude).toBe("");
    expect(loaded.other).toBe("Reviews.");
    expect(loaded.opencode).toBe(DEFAULT_AGENT_ROLES.opencode);
  });

  it("writes the file private to the user", () => {
    saveAgentRoles(file, DEFAULT_AGENT_ROLES);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("refuses a file that is not an object of strings instead of ignoring it", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "[]");
    expect(() => loadAgentRoles(file)).toThrow("JSON object");
    fs.writeFileSync(file, '{"claude": 3}');
    expect(() => loadAgentRoles(file)).toThrow("must be a string");
    fs.writeFileSync(file, "{not json");
    expect(() => loadAgentRoles(file)).toThrow("cannot read");
  });
});
