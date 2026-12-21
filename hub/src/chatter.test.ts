import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { descriptorFacts } from "./chatter.js";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-descriptor-"));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function descriptor(content: object | string): string {
  const file = path.join(dir, "session.json");
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  return file;
}

describe("descriptorFacts", () => {
  it("takes the agent label as written", () => {
    expect(descriptorFacts(descriptor({ agent: "opencode", kind: "bg", projectPath: "/work/project" }))).toEqual({
      projectPath: "/work/project",
      agent: "opencode",
    });
  });

  it("calls an interactive session without a label claude", () => {
    expect(descriptorFacts(descriptor({ kind: "interactive", version: "2.1.0", peerProtocol: 1 })).agent).toBe("claude");
  });

  it("does not call a bridge claude just because it carries Claude Code's version fields", () => {
    expect(descriptorFacts(descriptor({ kind: "bg", version: "2.1.0", peerProtocol: 1 })).agent).toBe("unknown");
  });

  it("falls back to unknown for a missing or unreadable descriptor", () => {
    expect(descriptorFacts(undefined)).toEqual({ projectPath: null, agent: "unknown" });
    expect(descriptorFacts(path.join(dir, "absent.json"))).toEqual({ projectPath: null, agent: "unknown" });
    expect(descriptorFacts(descriptor("{not json"))).toEqual({ projectPath: null, agent: "unknown" });
  });
});
