import { describe, expect, it, vi } from "vitest";
import { ERR_INVALID, ERR_METHOD, ERR_NOT_FOUND, ERR_UNAVAILABLE } from "./errors.js";
import { buildHostCommand, createDefaultHostRunner, type HostCommand, HostRunner } from "./hostRunner.js";

describe("buildHostCommand", () => {
  it("keeps arguments direct on local and positional on WSL, and quotes on SSH", () => {
    const local = buildHostCommand({ kind: "local" }, "agent-session-grep", ["--robot", "search", "it's $(here)"]);
    expect(local).toEqual({
      command: "agent-session-grep",
      args: ["--robot", "search", "it's $(here)"],
    });

    const wsl = buildHostCommand({ kind: "wsl", distro: "dev" }, "agent-session-grep", ["--robot", "search", "it's $(here)"]);
    expect(wsl.command).toBe("wsl.exe");
    expect(wsl.args).toEqual(["-d", "dev", "-e", "bash", "-lc", `exec 'agent-session-grep' "$@"`, "_", "--robot", "search", "it's $(here)"]);

    const ssh = buildHostCommand({ kind: "ssh", host: "box", port: 2222 }, "agent-session-grep", ["--robot", "search", "it's $(here)"]);
    expect(ssh).toEqual({
      command: "ssh",
      args: ["-T", "-o", "BatchMode=yes", "-p", "2222", "box", `'agent-session-grep' '--robot' 'search' 'it'\\''s $(here)'`],
    });
  });

  it("rejects shell metacharacters in the allow-listed program name", () => {
    expect(() => buildHostCommand({ kind: "local" }, "bad;cmd", [])).toThrow();
  });
});

describe("HostRunner", () => {
  it("executes allow-listed asg ops over wsl or ssh with no chat daemon needed", async () => {
    const seen: HostCommand[] = [];
    const runner = createDefaultHostRunner({
      targets: { wsl: { kind: "wsl", distro: "ubuntu" } },
      exec: async (cmd) => {
        seen.push(cmd);
        return {
          stdout: '{"ok":true,"data":{"hits":[]},"page":{"next_cursor":"c2"},"warnings":[]}',
          stderr: "",
          code: 0,
        };
      },
    });

    const reply = await runner.invoke({ pluginId: "asg", op: "search", payload: { query: "widget" } });
    expect(reply).toEqual({ ok: true, data: { hits: [] }, nextCursor: "c2", warnings: [] });
    expect(seen[0]?.command).toBe("wsl.exe");
  });

  it("rejects un-allow-listed plugins and operations fail-closed", async () => {
    const exec = vi.fn();
    const runner = createDefaultHostRunner({
      targets: { local: { kind: "local" } },
      exec,
    });

    await expect(runner.invoke({ pluginId: "shell", op: "exec" })).rejects.toMatchObject({ code: ERR_METHOD });
    await expect(runner.invoke({ pluginId: "asg", op: "rm" })).rejects.toMatchObject({ code: ERR_METHOD });
    expect(exec).not.toHaveBeenCalled();
  });

  it("requires machine disambiguation when multiple targets exist and routes remote targets", async () => {
    const remoteInvoke = vi.fn(async () => ({ ok: true }));
    const runner = new HostRunner({
      targets: {
        local: { kind: "local" },
        encrypted: { kind: "remote", invoke: remoteInvoke },
      },
    });
    runner.register("launcher", ["spawn"], async (_op, payload, ctx) => ({ payload, machine: ctx.machine }));

    await expect(runner.invoke({ pluginId: "launcher", op: "spawn" })).rejects.toMatchObject({ code: ERR_INVALID });
    await expect(runner.invoke({ pluginId: "launcher", op: "spawn", machine: "missing" })).rejects.toMatchObject({
      code: ERR_NOT_FOUND,
    });

    const res = await runner.invoke({ pluginId: "launcher", op: "spawn", machine: "encrypted", payload: { cwd: "/a" } });
    expect(res).toEqual({ ok: true });
    expect(remoteInvoke).toHaveBeenCalledWith({
      pluginId: "launcher",
      op: "spawn",
      machine: "encrypted",
      payload: { cwd: "/a" },
    });
  });

  it("fails with unavailable when no target is configured and validates asg inputs", async () => {
    const empty = createDefaultHostRunner();
    await expect(empty.invoke({ pluginId: "asg", op: "sync" })).rejects.toMatchObject({ code: ERR_UNAVAILABLE });

    const runner = createDefaultHostRunner({
      targets: { sshbox: { kind: "ssh", host: "box" } },
      exec: vi.fn(async () => ({ stdout: "", stderr: "", code: "ENOENT" })),
    });
    expect(await runner.invoke({ pluginId: "asg", op: "search", payload: { query: "--db" } })).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(await runner.invoke({ pluginId: "asg", op: "context", payload: { sessionId: "../x" } })).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(await runner.invoke({ pluginId: "asg", op: "sync" })).toMatchObject({
      ok: false,
      code: "not_installed",
    });
  });
});
