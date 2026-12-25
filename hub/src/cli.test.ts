import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent, uniqueName, until } from "../test/support.js";
import { brief } from "./brief.testing.js";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");

let home: string;
let project: string;
let socketPath: string;
let stateDir: string;
let attachProc: ChildProcess | null = null;
const agents: Agent[] = [];
const frames: Record<string, unknown>[] = [];

function openAttach(): ChildProcess {
  const proc = spawn(process.execPath, [CLI, "attach", "--socket", socketPath, "--state-dir", stateDir], {
    env: { ...process.env, HOME: home },
    stdio: ["pipe", "pipe", "inherit"],
  });
  if (!proc.stdout) {
    throw new Error("attach has no stdout");
  }
  readline.createInterface({ input: proc.stdout }).on("line", (line) => frames.push(JSON.parse(line)));
  return proc;
}

let nextId = 1;
async function call(method: string, params: unknown): Promise<Record<string, unknown>> {
  const id = nextId++;
  attachProc?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  await until(() => frames.some((f) => f.id === id), `the reply to ${method}`, 20000);
  return frames.find((f) => f.id === id) as Record<string, unknown>;
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-cli-"));
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-cli-project-")));
  socketPath = path.join(home, "run", "hub.sock");
  stateDir = path.join(home, "state");
  frames.length = 0;
});

afterEach(async () => {
  for (const agent of agents.splice(0)) {
    agent.stop();
  }
  attachProc?.stdin?.end();
  attachProc = null;
  const pidPath = path.join(stateDir, "hub.pid");
  if (fs.existsSync(pidPath)) {
    process.kill(Number(fs.readFileSync(pidPath, "utf-8")), "SIGTERM");
    await until(() => !fs.existsSync(pidPath), "the daemon to exit", 10000);
  }
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});

describe("bot-tavern-hub version", () => {
  it("prints its version without starting anything, for both spellings", () => {
    for (const argument of ["version", "--version"]) {
      expect(execFileSync(process.execPath, [CLI, argument], { encoding: "utf8" })).toBe("bot-tavern-hub dev\n");
    }
  });
});

describe("bot-tavern-hub attach", () => {
  it("starts the hub, shows a live agent as a room peer and delivers a user message to it", async () => {
    const alpha = new Agent(uniqueName("alpha"), project, home);
    agents.push(alpha);
    attachProc = openAttach();

    await until(() => frames.some((f) => f.method === "rooms_snapshot"), "the first snapshot");
    let peers = 0;
    await until(async () => {
      const reply = await call("list_rooms", {});
      peers = (reply.result as { rooms: { id: string; peers: unknown[] }[] }).rooms.find((r) => r.id === project)?.peers.length ?? 0;
      return peers === 1;
    }, "alpha to appear in the room");

    await call("send_message", { roomId: project, text: "please start" });
    await until(() => alpha.received().length > 0, "alpha to receive the message", 20000);
    expect(brief(alpha.received()[0] ?? "")).toContain("[From: user -> @all] please start");
  }, 60000);
});
