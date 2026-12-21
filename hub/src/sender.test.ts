import { describe, expect, it } from "vitest";
import { Registry, type ScannedSession } from "./registry.js";
import { resolveSender } from "./sender.js";

const session = (name: string, pid: number): ScannedSession => ({
  name,
  pid,
  sessionId: `id-${pid}`,
  cwd: "/work/project",
  projectPath: null,
  agent: "claude",
  status: "idle",
});

const SELF = 999;
let parents = new Map<number, number>();
const parentOf = (pid: number) => parents.get(pid) ?? null;

function setup(...sessions: ScannedSession[]): Registry {
  parents = new Map();
  const reg = new Registry({ selfPid: SELF, realpath: (p) => p });
  reg.sync(sessions);
  return reg;
}

describe("resolveSender", () => {
  it("verifies a frame whose socket credentials are a live session", () => {
    const reg = setup(session("alpha", 10));
    const { sender, room } = resolveSender({ claimedSender: "someone-else", peerPid: 10 }, reg, SELF, parentOf);
    expect(sender).toMatchObject({ handle: "alpha", sessionId: "id-10", trust: "verified" });
    expect(room?.id).toBe("/work/project");
  });

  it("verifies a tool process spawned by an agent through its ancestors", () => {
    const reg = setup(session("alpha", 10));
    parents.set(500, 400);
    parents.set(400, 10);
    const { sender } = resolveSender({ claimedSender: null, peerPid: 500 }, reg, SELF, parentOf);
    expect(sender).toMatchObject({ handle: "alpha", trust: "verified" });
  });

  it("does not attribute the hub's own children to an agent", () => {
    const reg = setup(session("alpha", 10));
    parents.set(500, SELF);
    parents.set(SELF, 10);
    const { sender } = resolveSender({ claimedSender: null, peerPid: 500 }, reg, SELF, parentOf);
    expect(sender.trust).toBe("unresolved");
  });

  it("ends on a parent loop", () => {
    const reg = setup(session("alpha", 10));
    parents.set(500, 501);
    parents.set(501, 500);
    const { sender } = resolveSender({ claimedSender: null, peerPid: 500 }, reg, SELF, parentOf);
    expect(sender.trust).toBe("unresolved");
  });

  it("marks a matching name without credentials as claimed, never verified", () => {
    const reg = setup(session("alpha", 10));
    const { sender, room } = resolveSender({ claimedSender: "alpha", peerPid: 777 }, reg, SELF, parentOf);
    expect(sender).toMatchObject({ handle: "alpha", trust: "claimed" });
    expect(room).not.toBeNull();
  });

  it("does not guess between sessions that share a name", () => {
    const reg = setup(session("worker", 10), session("worker", 11));
    const { sender, room } = resolveSender({ claimedSender: "worker", peerPid: null }, reg, SELF, parentOf);
    expect(sender).toMatchObject({ trust: "unresolved", name: "worker" });
    expect(room).toBeNull();
  });

  it("leaves a stranger unresolved", () => {
    const reg = setup(session("alpha", 10));
    const { sender } = resolveSender({ claimedSender: null, peerPid: null }, reg, SELF, parentOf);
    expect(sender).toMatchObject({ handle: "unresolved", trust: "unresolved" });
  });
});
