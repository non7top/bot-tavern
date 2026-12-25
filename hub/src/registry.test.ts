import { describe, expect, it } from "vitest";
import { Registry, type ScannedSession } from "./registry.js";

const session = (name: string, pid: number, over: Partial<ScannedSession> = {}): ScannedSession => ({
  name,
  pid,
  sessionId: `id-${pid}`,
  cwd: "/work/project",
  projectPath: null,
  agent: "claude",
  status: "idle",
  ...over,
});

const registry = () => new Registry({ selfPid: 1, realpath: (p) => p });

describe("rooms", () => {
  it("groups sessions by project path, falling back to the working directory", () => {
    const reg = registry();
    reg.sync([
      session("alpha", 10),
      session("beta", 11, { cwd: "/home/someone", projectPath: "/work/project" }),
      session("gamma", 12, { cwd: "/work/other" }),
    ]);
    expect([...reg.rooms.keys()].sort()).toEqual(["/work/other", "/work/project"]);
    expect([...(reg.rooms.get("/work/project")?.peers.keys() ?? [])].sort()).toEqual(["alpha", "beta"]);
  });

  it("never lists the hub's own session", () => {
    const reg = new Registry({ selfPid: 10, realpath: (p) => p });
    reg.sync([session("operator", 10), session("alpha", 11)]);
    expect([...(reg.rooms.get("/work/project")?.peers.keys() ?? [])]).toEqual(["alpha"]);
  });

  it("keeps a room and its loop-guard state when its last peer leaves", () => {
    const reg = registry();
    reg.sync([session("alpha", 10)]);
    const room = reg.rooms.get("/work/project");
    room?.consumeTurn();
    reg.sync([]);
    expect(reg.rooms.get("/work/project")).toBe(room);
    expect(room?.peers.size).toBe(0);
    expect(room?.remainingTurns).toBe(5);
  });

  it("gives clashing session names distinct handles", () => {
    const reg = registry();
    reg.sync([session("worker", 10), session("worker", 11)]);
    const handles = [...(reg.rooms.get("/work/project")?.peers.keys() ?? [])];
    expect(new Set(handles).size).toBe(2);
    expect(handles.every((h) => h.startsWith("worker-"))).toBe(true);
  });
});

describe("shared session ids", () => {
  it("keeps sessions that share one sessionId as separate peers", () => {
    const reg = registry();
    reg.sync([session("alpha", 10, { sessionId: "same" }), session("beta", 11, { sessionId: "same" })]);
    const peers = [...(reg.rooms.get("/work/project")?.peers.values() ?? [])];
    expect(peers.map((p) => p.pid).sort()).toEqual([10, 11]);
    expect(new Set(peers.map((p) => p.sessionId)).size).toBe(2);
  });
});

describe("default responder", () => {
  it("follows the designated session across a handle change and clears when it leaves", () => {
    const reg = registry();
    reg.sync([session("worker", 10)]);
    const room = reg.rooms.get("/work/project");
    if (!room) {
      throw new Error("room missing");
    }
    reg.setDefaultResponder(room, "worker");
    expect(room.defaultResponder).toBe("worker");
    reg.sync([session("worker", 10), session("worker", 11)]);
    expect(room.peers.get(room.defaultResponder ?? "")?.pid).toBe(10);
    reg.sync([session("worker", 11)]);
    expect(room.defaultResponder).toBeNull();
    reg.sync([session("worker", 10), session("worker", 11)]);
    expect(room.peers.get(room.defaultResponder ?? "")?.pid).toBe(10);
  });
});

describe("changes", () => {
  it("reports joins, status changes and leaves", () => {
    const reg = registry();
    expect(reg.sync([session("alpha", 10)]).map((c) => c.kind)).toEqual(["joined"]);
    expect(reg.sync([session("alpha", 10)])).toEqual([]);
    const busy = reg.sync([session("alpha", 10, { status: "busy" })]);
    expect(busy.map((c) => [c.kind, c.peer.status])).toEqual([["status", "thinking"]]);
    const gone = reg.sync([]);
    expect(gone.map((c) => [c.kind, c.peer.status])).toEqual([["left", "offline"]]);
  });
});

describe("renames", () => {
  it("reports a new handle so clients are told", () => {
    const reg = registry();
    reg.sync([session("worker", 10)]);
    const changes = reg.sync([session("worker", 10, { name: "iris" })]);
    expect(changes).toMatchObject([{ kind: "renamed", was: "worker", peer: { handle: "iris" } }]);
  });
});

describe("peer settings", () => {
  it("keeps mute and role prompt when the handle changes", () => {
    const reg = registry();
    reg.sync([session("worker", 10)]);
    const room = reg.rooms.get("/work/project");
    if (!room) {
      throw new Error("room missing");
    }
    reg.setMuted(room, "worker", true);
    reg.setRolePrompt(room, "worker", "review only");
    reg.sync([session("worker", 10), session("worker", 11)]);
    const mine = [...room.peers.values()].find((p) => p.pid === 10);
    expect(mine?.handle).not.toBe("worker");
    expect(mine?.muted).toBe(true);
    expect(mine?.rolePrompt).toBe("review only");
  });

  it("rejects an unknown handle", () => {
    const reg = registry();
    reg.sync([session("alpha", 10)]);
    const room = reg.rooms.get("/work/project");
    if (!room) {
      throw new Error("room missing");
    }
    expect(() => reg.setMuted(room, "nobody", true)).toThrow("no peer @nobody");
  });
});

describe("roles", () => {
  const withRoles = () => new Registry({ selfPid: 1, realpath: (p) => p, agentRoles: { claude: "Code.", opencode: "Security." } });
  const peerOf = (reg: Registry, handle: string) => reg.rooms.get("/work/project")?.peers.get(handle);

  it("gives a peer the default role of its agent label and none to an unlabelled one", () => {
    const reg = withRoles();
    reg.sync([session("alpha", 10), session("beta", 11, { agent: "opencode" }), session("gamma", 12, { agent: "unknown" })]);
    expect(peerOf(reg, "alpha")).toMatchObject({ agent: "claude", rolePrompt: "Code." });
    expect(peerOf(reg, "beta")).toMatchObject({ agent: "opencode", rolePrompt: "Security." });
    expect(peerOf(reg, "gamma")).toMatchObject({ agent: "unknown", rolePrompt: "" });
  });

  it("lets a role set for one session win, and falls back to the default when it is cleared", () => {
    const reg = withRoles();
    reg.sync([session("alpha", 10)]);
    const room = reg.rooms.get("/work/project");
    if (!room) {
      throw new Error("room missing");
    }
    expect(reg.setRolePrompt(room, "alpha", "Only reviews.").rolePrompt).toBe("Only reviews.");
    reg.sync([session("alpha", 10)]);
    expect(peerOf(reg, "alpha")?.rolePrompt).toBe("Only reviews.");
    expect(reg.setRolePrompt(room, "alpha", "").rolePrompt).toBe("Code.");
  });

  it("applies a changed agent default to live peers that have no role of their own", () => {
    const reg = withRoles();
    reg.sync([session("alpha", 10), session("beta", 11)]);
    const room = reg.rooms.get("/work/project");
    if (!room) {
      throw new Error("room missing");
    }
    reg.setRolePrompt(room, "beta", "Mine.");
    const changed = reg.setAgentRole("claude", "Architecture.");
    expect(changed.map((p) => p.handle)).toEqual(["alpha"]);
    expect(peerOf(reg, "alpha")?.rolePrompt).toBe("Architecture.");
    expect(peerOf(reg, "beta")?.rolePrompt).toBe("Mine.");
    reg.sync([session("alpha", 10), session("beta", 11)]);
    expect(peerOf(reg, "alpha")?.rolePrompt).toBe("Architecture.");
  });
});
