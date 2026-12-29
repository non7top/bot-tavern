import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LauncherReply, type Room, worktreeParent } from "@bot-tavern/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Core } from "./core.js";
import { ERR_INVALID, ERR_METHOD, ERR_NOT_FOUND } from "./errors.js";
import { createDefaultHostRunner, execHostCommand, type HostCommand } from "./hostRunner.js";
import { parseProcesses } from "./launcher.js";
import { CoreInProcessClient } from "./server.js";

const local = { targets: { local: { kind: "local" as const } } };
const ok = async () => ({ stdout: "", stderr: "", code: 0 });

const spawnRequest = (projectId: string) => ({ pluginId: "launcher", op: "spawn_agent", payload: { projectId, preset: "claude" } });

describe("launcher gating", () => {
  it("is off by default and local-only unless the network is allowed too", async () => {
    const exec = vi.fn(ok);
    for (const [spawn, isLocal] of [
      [undefined, true],
      ["local", false],
    ] as const) {
      const core = new Core({ spawn, hostRunner: createDefaultHostRunner({ ...local, exec }) });
      const { id } = core.addProject({ path: "/srv/app" });
      expect(core.capabilities(isLocal).launcher).toBe(false);
      expect(() => core.invokeHost(spawnRequest(id), isLocal)).toThrowError(expect.objectContaining({ code: ERR_METHOD }));
    }
    expect(exec).not.toHaveBeenCalled();

    const open = new Core({ spawn: "network", hostRunner: createDefaultHostRunner(local) });
    expect(open.capabilities(false).launcher).toBe(true);

    const client = new CoreInProcessClient(new Core({ spawn: "local", hostRunner: createDefaultHostRunner(local) }));
    await client.start();
    expect(client.capabilities?.launcher).toBe(true);
    await client.stop();
  });

  it("takes the directory from a non-archived project, never from the client", async () => {
    const seen: HostCommand[] = [];
    const exec = async (cmd: HostCommand) => {
      seen.push(cmd);
      return ok();
    };
    const core = new Core({ spawn: "local", hostRunner: createDefaultHostRunner({ ...local, exec }) });
    const { id } = core.addProject({ path: "/srv/#(touch x)" });

    await core.invokeHost({ ...spawnRequest(id), payload: { projectId: id, preset: "claude", cwd: "/etc" } }, true);
    const tmux = seen.find((cmd) => cmd.command === "tmux");
    expect(tmux?.args).toContain("/srv/##(touch x)");
    expect(tmux?.args).not.toContain("/etc");

    core.removeProject(id);
    await expect(core.invokeHost(spawnRequest(id), true)).rejects.toMatchObject({ code: ERR_NOT_FOUND });
  });

  it("invites a worktree agent into the chosen room once it joins", async () => {
    const core = new Core({ spawn: "local", hostRunner: createDefaultHostRunner({ ...local, exec: ok }) });
    const { id } = core.addProject({ path: "/srv/app" });
    const room = { id: "room:1", custom: true, machine: "local", projectId: id, peers: [] } as unknown as Room;
    const call = vi.fn(async () => ({ room }));
    core.setChatBridge({ listRooms: () => [room], call: call as never });
    const start = (payload: object) =>
      core.invokeHost({ ...spawnRequest(id), payload: { projectId: id, preset: "claude", ...payload } }, true);

    await expect(start({ worktree: true, roomId: "room:9" })).rejects.toMatchObject({ code: ERR_NOT_FOUND });
    await expect(start({ roomId: "room:1" })).rejects.toMatchObject({ code: ERR_INVALID });
    const reply = (await start({ worktree: true, roomId: "room:1" })) as LauncherReply<"spawn_agent">;
    if (!reply.ok) {
      throw new Error(reply.message);
    }
    const peer = { sessionId: "s-1", cwd: `/srv/app.worktrees/${reply.data.name}` };
    const joined = { id: peer.cwd, machine: "local", peers: [peer] } as unknown as Room;
    core.emit("rooms_snapshot", { rooms: [room, joined] });
    core.emit("rooms_snapshot", { rooms: [room, joined] });
    expect(call.mock.calls).toEqual([["invite_peer", { roomId: "room:1", machine: "local", sessionId: "s-1" }]]);
  });

  it("sends a first message to the agent once it joins, retrying a failed send", async () => {
    const core = new Core({ spawn: "local", hostRunner: createDefaultHostRunner({ ...local, exec: ok }) });
    const { id } = core.addProject({ path: "/srv/app" });
    const call = vi.fn().mockRejectedValueOnce(new Error("disconnected")).mockResolvedValue({ messageId: "m1" });
    core.setChatBridge({ listRooms: () => [], call: call as never });
    const start = (payload: object) =>
      core.invokeHost({ ...spawnRequest(id), payload: { projectId: id, preset: "claude", ...payload } }, true);

    await expect(start({ text: "do it" })).rejects.toMatchObject({ code: ERR_INVALID });
    const reply = (await start({ worktree: true, text: "do it" })) as LauncherReply<"spawn_agent">;
    if (!reply.ok) {
      throw new Error(reply.message);
    }
    const peer = { sessionId: "s-1", handle: "beta", cwd: `/srv/app.worktrees/${reply.data.name}` };
    const rooms = [{ id: peer.cwd, machine: "local", peers: [peer] } as unknown as Room];
    for (let n = 0; n < 3; n++) {
      core.emit("rooms_snapshot", { rooms });
      await new Promise((resolve) => setImmediate(resolve));
    }
    const sent = ["send_message", { roomId: peer.cwd, text: "@beta do it", machine: "local" }];
    expect(call.mock.calls).toEqual([sent, sent]);
  });

  it("refuses other presets and process names it did not make", async () => {
    const exec = vi.fn(ok);
    const runner = createDefaultHostRunner({ ...local, exec });
    await expect(runner.invoke({ pluginId: "launcher", op: "spawn_agent", payload: { preset: "bash", cwd: "/srv" } })).rejects.toThrow();
    for (const op of ["stop_agent", "read_output"]) {
      expect(await runner.invoke({ pluginId: "launcher", op, payload: { name: "mywork" } })).toMatchObject({ ok: false });
    }
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("parseProcesses", () => {
  it("reads the exit status, and marks one tmux did not record", () => {
    const line = (id: string, dead: string, status: string) => `bt_claude_${id}|${dead}|${status}|1|/srv\t/srv`;
    const lines = [line("00000001", "0", ""), line("00000002", "1", "3"), line("00000003", "1", "")];
    expect(parseProcesses(lines.join("\n")).map((p) => p.exitCode)).toEqual([null, 3, -1]);
  });
});

describe("launcher with a real tmux", () => {
  // Not always 3: tmux can lose the status of a pane that exits at once.
  const ended = expect.any(Number);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-launch-"));
  const project = path.join(dir, "pro|ject #1");
  const bin = path.join(dir, "bin");

  beforeAll(() => {
    fs.mkdirSync(project);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude"), '#!/bin/sh\necho "started in $(pwd)"\necho boom >&2\nexit 3\n', { mode: 0o755 });
    // The preset runs a login shell, which rebuilds PATH from the profile.
    fs.writeFileSync(path.join(dir, ".profile"), `PATH="${bin}:$PATH"\n`);
    vi.stubEnv("HOME", dir);
    vi.stubEnv("TMUX_TMPDIR", dir);
    vi.stubEnv("TMUX", "");
  });

  afterAll(() => {
    try {
      execFileSync("tmux", ["kill-server"], { stdio: "ignore" });
    } catch {
      // the last kill-session already ended the server
    }
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("starts, lists, reads and stops an agent, keeping its startup errors", async () => {
    const runner = createDefaultHostRunner({ ...local, exec: (cmd) => execHostCommand(cmd) });
    const call = async <K extends Parameters<typeof runner.invoke>[0]["op"]>(op: K, payload?: unknown) =>
      (await runner.invoke({ pluginId: "launcher", op, payload })) as LauncherReply;

    expect(await call("list_processes")).toEqual({ ok: true, data: { processes: [] } });
    const spawned = (await call("spawn_agent", { preset: "claude", cwd: project })) as LauncherReply<"spawn_agent">;
    if (!spawned.ok) {
      throw new Error(spawned.message);
    }
    const { name } = spawned.data;

    await vi.waitFor(async () => {
      expect(await call("list_processes")).toMatchObject({
        data: { processes: [{ name, preset: "claude", cwd: project, exitCode: ended }] },
      });
    });
    const read = (await call("read_output", { name })) as LauncherReply<"read_output">;
    expect(read.ok && read.data.output).toContain(`started in ${project}`);
    expect(read.ok && read.data.output).toContain("boom");

    expect(await call("restart_agent", { name, cwd: `${dir}/other` })).toMatchObject({ ok: false, code: "not_found" });
    expect(await call("restart_agent", { name, cwd: project })).toEqual({ ok: true, data: { name } });
    await vi.waitFor(async () => {
      expect(await call("list_processes")).toMatchObject({ data: { processes: [{ name, cwd: project, exitCode: ended }] } });
    });
    expect(await call("stop_agent", { name })).toEqual({ ok: true, data: {} });
    expect(await call("stop_agent", { name })).toMatchObject({ ok: false, code: "not_found" });
    expect(await call("spawn_agent", { preset: "claude", cwd: `${dir}/missing` })).toMatchObject({ ok: false, code: "not_found" });
  });

  it("runs an agent in a new worktree and keeps it, also across restart and stop", async () => {
    const runner = createDefaultHostRunner({ ...local, exec: (cmd) => execHostCommand(cmd) });
    const call = async (op: string, payload?: unknown) => (await runner.invoke({ pluginId: "launcher", op, payload })) as LauncherReply;
    const repo = path.join(dir, "re|po #2");
    fs.mkdirSync(path.join(repo, "sub"), { recursive: true });
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "init");

    for (const cwd of [project, path.join(repo, "sub")]) {
      expect(await call("spawn_agent", { preset: "claude", cwd, worktree: true })).toMatchObject({ ok: false, code: "not_a_repository" });
    }
    const spawned = (await call("spawn_agent", { preset: "claude", cwd: repo, worktree: true })) as LauncherReply<"spawn_agent">;
    if (!spawned.ok) {
      throw new Error(spawned.message);
    }
    const { name } = spawned.data;
    const worktree = `${repo}.worktrees/${name}`;
    expect(worktreeParent(worktree)).toBe(repo);
    const listed = { data: { processes: [{ name, cwd: worktree, projectPath: repo, exitCode: ended }] } };
    await vi.waitFor(async () => expect(await call("list_processes")).toMatchObject(listed));
    fs.writeFileSync(path.join(worktree, "work.txt"), "kept");

    expect(await call("restart_agent", { name, cwd: repo })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await call("list_processes")).toMatchObject(listed));
    const read = (await call("read_output", { name })) as LauncherReply<"read_output">;
    expect(read.ok && read.data.output).toContain(`started in ${worktree}`);
    await call("stop_agent", { name });
    expect(fs.readFileSync(path.join(worktree, "work.txt"), "utf-8")).toBe("kept");
  });
});
