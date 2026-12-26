import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LineSplitter, PROTOCOL_VERSION } from "@bot-tavern/protocol";
import { afterEach, describe, expect, it } from "vitest";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const cleanups: Array<() => void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-core-cli-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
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

  it("serves projects over stdio JSON-RPC", async () => {
    const stateDir = tempDir();
    const child = spawn(process.execPath, [CLI, "stdio", "--state-dir", stateDir], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    cleanups.push(() => {
      if (!child.killed) {
        child.kill();
      }
    });

    const splitter = new LineSplitter();
    const replies: Array<{ id?: number; method?: string; result?: unknown }> = [];
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.stdout.on("data", (chunk: Buffer) => {
        for (const line of splitter.push(chunk)) {
          const msg = JSON.parse(line) as { id?: number; method?: string; result?: unknown };
          replies.push(msg);
          if (msg.id === 2) {
            resolve();
          }
        }
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "authenticate", params: { token: "", protocol: PROTOCOL_VERSION } })}\n`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "add_project", params: { path: "/work/demo", title: "Demo" } })}\n`);
    });

    child.stdin.end();
    const auth = replies.find((r) => r.id === 1)?.result as { capabilities: { projects: boolean; hostRunner: boolean } };
    expect(auth.capabilities.projects).toBe(true);
    expect(auth.capabilities.hostRunner).toBe(true);
    const add = replies.find((r) => r.id === 2)?.result as { project: { title: string } };
    expect(add.project.title).toBe("Demo");
  });
});
