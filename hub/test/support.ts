import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const AGENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "agent.mjs");

/** Bridge socket paths are derived from the session name alone, so parallel test files need distinct names. */
export const uniqueName = (base: string) => `${base}-${randomBytes(3).toString("hex")}`;

/** A child process that is a real peer-messaging session, so the hub sees real socket credentials. */
export class Agent {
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

export async function until(check: () => boolean, what: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
