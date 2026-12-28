import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hub, HubServer } from "@bot-tavern/hub";
import type { Transport } from "@bot-tavern/hub-core";
import { LineSplitter, type PeerInfo, PROTOCOL_VERSION } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it } from "vitest";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const cleanups: Array<() => Promise<void> | void> = [];

class MemoryTransport implements Transport {
  async send(_peer: PeerInfo, _text: string): Promise<void> {}
}

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-cli-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function spawnRpc(args: string[]) {
  const child = spawn(process.execPath, [CLI, ...args], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  cleanups.push(() => {
    if (!child.killed) {
      child.kill();
    }
  });
  const splitter = new LineSplitter();
  let nextId = 1;
  const pending = new Map<number, (msg: { id?: number; result?: unknown; error?: { code?: number; message?: string } }) => void>();
  const events: Array<{ method: string; params: unknown }> = [];
  child.stdout.on("data", (chunk: Buffer) => {
    for (const line of splitter.push(chunk)) {
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string } };
      if (typeof msg.id === "number") {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve?.(msg);
      } else if (typeof msg.method === "string") {
        events.push({ method: msg.method, params: msg.params });
      }
    }
  });
  return {
    child,
    events,
    call: (method: string, params: unknown = {}) =>
      new Promise<{ id?: number; result?: unknown; error?: { code?: number; message?: string } }>((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

describe("bot-tavern-core CLI", () => {
  it("prints version and generates an encrypted identity key id", () => {
    const stateDir = tempDir();
    const version = spawnSync(process.execPath, [CLI, "version"], { encoding: "utf-8" });
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toMatch(/^bot-tavern-core .+/);

    const id = spawnSync(process.execPath, [CLI, "id", "--state-dir", stateDir], { encoding: "utf-8" });
    expect(id.status).toBe(0);
    expect(id.stdout.trim()).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  });

  it("advertises the launcher only with --allow-spawn, and refuses the network flag alone", async () => {
    const dir = tempDir();
    const args = ["--state-dir", path.join(dir, "state"), "--socket", path.join(dir, "core.sock"), "--no-chat"];
    const alone = spawnSync(process.execPath, [CLI, "run", ...args, "--allow-network-spawn"], { encoding: "utf-8" });
    expect(alone.status).toBe(1);
    expect(alone.stderr).toContain("needs --allow-spawn");

    const client = spawnRpc(["stdio", ...args, "--allow-spawn"]);
    const auth = await client.call("authenticate", { token: "", protocol: PROTOCOL_VERSION });
    expect(auth.result).toMatchObject({ capabilities: { launcher: true } });
    client.child.stdin.end();
  });

  it("bridges chat integrations via ChatPool when --chat-socket is configured", async () => {
    const dir = tempDir();
    const repoDir = path.join(dir, "repo");
    fs.mkdirSync(repoDir, { recursive: true });
    const realRepoDir = fs.realpathSync(repoDir);

    const hub = new Hub({
      journalPath: path.join(dir, "journal.db"),
      selfPid: 999999,
      scan: () => [{ name: "alpha", pid: 101, sessionId: "s-1", cwd: realRepoDir, projectPath: null, agent: "claude", status: "idle" }],
      transport: new MemoryTransport(),
    });
    await hub.refresh();
    const hubServer = new HubServer(hub);
    const chatSock = path.join(dir, "hub.sock");
    await hubServer.listen(chatSock);
    cleanups.push(async () => {
      await hubServer.close();
      hub.close();
    });

    const coreStateDir = path.join(dir, "core-state");
    const coreSock = path.join(dir, "core.sock");
    const client = spawnRpc(["stdio", "--state-dir", coreStateDir, "--socket", coreSock, "--chat-socket", chatSock]);
    const auth = await client.call("authenticate", { token: "", protocol: PROTOCOL_VERSION });
    expect((auth.result as { capabilities: { chat: boolean; projects: boolean } }).capabilities).toMatchObject({
      chat: true,
      projects: true,
    });

    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("timed out waiting for ChatPool projects")), 4000);
      const timer = setInterval(async () => {
        const res = await client.call("list_projects", {});
        const projects = (res.result as { projects: Array<{ path: string }> }).projects;
        if (projects.some((p) => p.path === realRepoDir)) {
          clearInterval(timer);
          clearTimeout(deadline);
          resolve();
        }
      }, 25);
    });

    const roomsRes = await client.call("list_rooms", {});
    expect((roomsRes.result as { rooms: Array<{ id: string }> }).rooms.some((r) => r.id === realRepoDir)).toBe(true);
    client.child.stdin.end();
  });

  it("attaches stdio to the already-running Core daemon instead of starting a second instance", async () => {
    const dir = tempDir();
    const coreStateDir = path.join(dir, "core-state");
    const coreSock = path.join(dir, "core.sock");

    const daemon = spawn(process.execPath, [CLI, "run", "--state-dir", coreStateDir, "--socket", coreSock, "--no-chat"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    cleanups.push(() => {
      if (!daemon.killed) {
        daemon.kill();
      }
    });

    await new Promise<void>((resolve, reject) => {
      let buf = "";
      daemon.once("error", reject);
      daemon.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf-8");
        if (buf.includes(`core listening on ${coreSock}`)) {
          resolve();
        }
      });
    });

    // Two sequential stdio clients talk to the same live daemon and share in-memory/live state.
    const first = spawnRpc(["stdio", "--state-dir", coreStateDir, "--socket", coreSock, "--no-chat"]);
    await first.call("add_project", { path: "/work/shared", title: "Shared" });
    first.child.stdin.end();

    const second = spawnRpc(["stdio", "--state-dir", coreStateDir, "--socket", coreSock, "--no-chat"]);
    const listed = await second.call("list_projects", {});
    expect((listed.result as { projects: Array<{ title: string }> }).projects.map((p) => p.title)).toEqual(["Shared"]);
    second.child.stdin.end();
  });

  it("keeps serving attached socket peers after the first stdio client closes stdin", async () => {
    const dir = tempDir();
    const coreStateDir = path.join(dir, "core-state");
    const coreSock = path.join(dir, "core.sock");

    const first = spawnRpc(["stdio", "--state-dir", coreStateDir, "--socket", coreSock, "--no-chat"]);
    await first.call("add_project", { path: "/work/shared", title: "Shared" });

    const second = spawnRpc(["stdio", "--state-dir", coreStateDir, "--socket", coreSock, "--no-chat"]);
    const initial = await second.call("list_projects", {});
    expect((initial.result as { projects: Array<{ title: string }> }).projects.map((p) => p.title)).toEqual(["Shared"]);

    let firstExited = false;
    const firstExit = new Promise<number | null>((resolve) => {
      first.child.once("exit", (code) => {
        firstExited = true;
        resolve(code);
      });
    });
    const secondExit = new Promise<number | null>((resolve) => {
      second.child.once("exit", resolve);
    });

    first.child.stdin.end();
    await new Promise((r) => setTimeout(r, 50));
    expect(firstExited).toBe(false);

    await second.call("add_project", { path: "/work/after", title: "After" });
    const after = await second.call("list_projects", {});
    expect((after.result as { projects: Array<{ title: string }> }).projects.map((p) => p.title)).toEqual(["Shared", "After"]);

    second.child.stdin.end();
    await expect(secondExit).resolves.toBe(0);
    await expect(firstExit).resolves.toBe(0);
  });
});
