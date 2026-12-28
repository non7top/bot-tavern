import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LauncherReply } from "@bot-tavern/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Core } from "./core.js";
import { ERR_METHOD, ERR_NOT_FOUND } from "./errors.js";
import { createDefaultHostRunner, execHostCommand, type HostCommand } from "./hostRunner.js";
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
    expect(() => core.invokeHost(spawnRequest(id), true)).toThrowError(expect.objectContaining({ code: ERR_NOT_FOUND }));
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

describe("launcher with a real tmux", () => {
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
        data: { processes: [{ name, preset: "claude", cwd: project, exitCode: 3 }] },
      });
    });
    const read = (await call("read_output", { name })) as LauncherReply<"read_output">;
    expect(read.ok && read.data.output).toContain(`started in ${project}`);
    expect(read.ok && read.data.output).toContain("boom");

    expect(await call("stop_agent", { name })).toEqual({ ok: true, data: {} });
    expect(await call("stop_agent", { name })).toMatchObject({ ok: false, code: "not_found" });
    expect(await call("spawn_agent", { preset: "claude", cwd: `${dir}/missing` })).toMatchObject({ ok: false, code: "not_found" });
  });
});
