import { describe, expect, it } from "vitest";
import { assignHandles, toHandle } from "./handle.js";

describe("toHandle", () => {
  it("makes a session name typeable after @", () => {
    expect(toHandle("Fix the login flow retry logic")).toBe("fix-the-login-flow-retry-logic");
    expect(toHandle("  --Agy--  ")).toBe("agy");
    expect(toHandle("my.agent_2")).toBe("my.agent_2");
  });

  it("falls back for names with no usable characters", () => {
    expect(toHandle("###")).toBe("peer");
    expect(toHandle("")).toBe("peer");
  });
});

describe("assignHandles", () => {
  it("keeps a unique name as is", () => {
    const handles = assignHandles([
      { sessionId: "s1", name: "claude" },
      { sessionId: "s2", name: "agy" },
    ]);
    expect(handles.get("s1")).toBe("claude");
    expect(handles.get("s2")).toBe("agy");
  });

  it("suffixes every session that shares a name", () => {
    const handles = assignHandles([
      { sessionId: "ab12-1", name: "worker" },
      { sessionId: "cd34-2", name: "worker" },
    ]);
    expect(handles.get("ab12-1")).toBe("worker-ab12");
    expect(handles.get("cd34-2")).toBe("worker-cd34");
  });

  it("does not hand out reserved words", () => {
    const handles = assignHandles([{ sessionId: "ab12", name: "User" }]);
    expect(handles.get("ab12")).toBe("user-ab12");
  });

  it("keeps handles unique even when suffixes clash", () => {
    const handles = assignHandles([
      { sessionId: "ab12-1", name: "w" },
      { sessionId: "ab12-2", name: "w" },
    ]);
    expect(new Set(handles.values()).size).toBe(2);
  });

  it("does not depend on input order", () => {
    const peers = [
      { sessionId: "ab12", name: "w" },
      { sessionId: "cd34", name: "w" },
    ];
    expect([...assignHandles(peers)]).toEqual([...assignHandles([...peers].reverse())]);
  });
});
