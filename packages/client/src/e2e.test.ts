import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HubClient } from "./client.js";

const HUB_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "hub", "dist", "cli.js");

let home: string;
let stateDir: string;
let client: HubClient | null;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-e2e-"));
  stateDir = path.join(home, "state");
  client = null;
});

afterEach(async () => {
  await client?.stop();
  const pidPath = path.join(stateDir, "hub.pid");
  if (fs.existsSync(pidPath)) {
    process.kill(Number(fs.readFileSync(pidPath, "utf-8")), "SIGTERM");
    const start = Date.now();
    while (fs.existsSync(pidPath) && Date.now() - start < 10000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  fs.rmSync(home, { recursive: true, force: true });
});

describe("against the real hub", () => {
  it("reaches a hub through the attach command, starting it on demand", async () => {
    client = new HubClient({
      endpoint: {
        kind: "spawn",
        command: process.execPath,
        args: [HUB_CLI, "attach", "--socket", path.join(home, "run", "hub.sock"), "--state-dir", stateDir],
        env: { ...process.env, HOME: home },
      },
      reconnect: false,
      requestTimeoutMs: 20000,
    });
    const snapshots: unknown[] = [];
    client.on("rooms_snapshot", (params) => snapshots.push(params));
    await client.start();
    expect(client.hubName).toBe("operator");
    expect(await client.call("list_rooms", {})).toEqual({ rooms: [] });
    expect(snapshots.length).toBeGreaterThan(0);
  }, 60000);
});
