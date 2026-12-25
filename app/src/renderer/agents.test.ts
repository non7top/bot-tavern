import type { PeerInfo } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { agentLook, peerDetails } from "./agents.js";

const peer: PeerInfo = {
  handle: "alpha",
  name: "alpha-session",
  sessionId: "s1",
  pid: 42,
  cwd: "/work",
  agent: "opencode",
  status: "idle",
  muted: false,
  rolePrompt: "  Review security.  ",
  invited: false,
  project: "a",
};

describe("agentLook", () => {
  it("knows the agent apps by label and falls back for anything else", () => {
    expect(agentLook("claude").name).toBe("Claude Code");
    expect(agentLook("agy").name).toBe("Antigravity");
    expect(agentLook("unknown").glyph).toBe("?");
    expect(agentLook(undefined).glyph).toBe("?");
    expect(agentLook("something-new").glyph).toBe("?");
  });
});

describe("peerDetails", () => {
  it("lists the app, state, process and role", () => {
    expect(peerDetails(peer)).toBe("opencode - idle\nsession alpha-session, pid 42\nRole: Review security.");
  });

  it("says muted and leaves out an empty role", () => {
    expect(peerDetails({ ...peer, muted: true, rolePrompt: " " })).toBe("opencode - muted\nsession alpha-session, pid 42");
  });
});
