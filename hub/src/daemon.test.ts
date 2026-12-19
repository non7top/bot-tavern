import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Daemon, startDaemon } from "./daemon.js";

const AGENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "test", "agent.mjs");

class Agent {
  readonly lines: Record<string, unknown>[] = [];
  readonly proc: ChildProcess;
  pid = 0;

  constructor(name: string, project: string, home: string) {
    this.proc = spawn(process.execPath, [AGENT, name, project], {
      env: { ...process.env, HOME: home },
      stdio: ["pipe", "pipe", "inherit"],
    });
    if (!this.proc.stdout) {
      throw new Error("agent has no stdout");
    }
    readline.createInterface({ input: this.proc.stdout }).on("line", (line) => {
      const entry = JSON.parse(line) as Record<string, unknown>;
      this.lines.push(entry);
      if (entry.kind === "ready") {
        this.pid = Number(entry.pid);
      }
    });
  }

  send(text: string): void {
    this.proc.stdin?.write(`${text}\n`);
  }

  received(): string[] {
    return this.lines.filter((l) => l.kind === "inbound").map((l) => String(l.content));
  }

  stop(): void {
    this.proc.kill("SIGTERM");
  }
}

async function until(check: () => boolean, what: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let home: string;
let project: string;
let previousHome: string | undefined;
let daemon: Daemon;
const agents: Agent[] = [];

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-it-"));
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-project-")));
  previousHome = process.env.HOME;
  process.env.HOME = home;
  daemon = await startDaemon({
    journalPath: path.join(home, "journal.db"),
    stateDir: home,
    pollMs: 100,
    onError: (error) => console.error("hub refresh failed", error),
  });
});

afterEach(() => {
  for (const agent of agents.splice(0)) {
    agent.stop();
  }
});

afterAll(async () => {
  await daemon.stop();
  process.env.HOME = previousHome;
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});

describe("hub with real sockets", () => {
  it("routes between two agent processes using the socket's kernel credentials", async () => {
    const alpha = new Agent("alpha", project, home);
    const beta = new Agent("beta", project, home);
    agents.push(alpha, beta);
    await until(() => (daemon.hub.listRooms().find((r) => r.id === project)?.peers.length ?? 0) === 2, "both peers in the room");

    alpha.send("[From: user -> @all] @beta hello from alpha");
    await until(() => beta.received().length > 0, "beta to receive the routed message");

    const delivered = beta.received()[0] ?? "";
    expect(delivered.endsWith("[From: alpha -> @beta] @beta hello from alpha")).toBe(true);
    expect(alpha.received()).toEqual([]);

    await until(() => daemon.hub.listMessages(project)[0]?.state === "routed", "the journal to settle the message");
    const [message] = daemon.hub.listMessages(project);
    expect(message?.state).toBe("routed");
    expect(message?.sender).toMatchObject({ handle: "alpha", trust: "verified" });
    expect(message?.rawText).toBe("[From: user -> @all] @beta hello from alpha");
  }, 40000);
});
