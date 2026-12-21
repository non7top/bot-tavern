import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { clientKeyId, createIdentity } from "@bot-tavern/secure";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HubClient } from "./client.js";
import { pinHub } from "./pairing.js";

const run = promisify(execFile);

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

  it("is refused until its key is allowed, then talks to the hub over the encrypted port, and is cut off by a revoke", async () => {
    const socket = path.join(home, "run", "hub.sock");
    const common = ["--socket", socket, "--state-dir", stateDir];
    const env = { ...process.env, HOME: home };
    const daemon = spawn(process.execPath, [HUB_CLI, "run", "--listen", "127.0.0.1:0", ...common], { env, stdio: ["ignore", "ignore", "pipe"] });
    let log = "";
    daemon.stderr.on("data", (chunk: Buffer) => {
      log += chunk.toString("utf-8");
    });
    const start = Date.now();
    while (!/key id/.test(log)) {
      if (Date.now() - start > 20000) {
        throw new Error(`the hub did not report its network port: ${log}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const port = Number(/listening on 127\.0\.0\.1:(\d+)/.exec(log)?.[1]);
    const keyId = /key id ([0-9A-Z-]+)/.exec(log)?.[1] ?? "";

    expect((await run(process.execPath, [HUB_CLI, "id", ...common], { env })).stdout.trim()).toBe(keyId);

    const hubKey = await pinHub({ host: "127.0.0.1", port, keyId });
    const { identity } = createIdentity();
    const appId = clientKeyId(identity.publicKey);
    const endpoint = { kind: "noise" as const, host: "127.0.0.1", port, hubKey, identity, name: "laptop" };

    const refused = new HubClient({ endpoint, reconnect: false, requestTimeoutMs: 20000 });
    await expect(refused.start()).rejects.toThrow();
    await refused.stop();
    const waitedFor = Date.now();
    while (!log.includes(`bot-tavern-hub allow ${appId}`)) {
      if (Date.now() - waitedFor > 10000) {
        throw new Error(`the hub did not log the unknown app: ${log}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    await run(process.execPath, [HUB_CLI, "allow", appId, "laptop", ...common], { env });
    client = new HubClient({ endpoint, reconnect: false, requestTimeoutMs: 20000 });
    await client.start();
    expect(client.hubName).toBe("operator");
    expect(await client.call("list_rooms", {})).toEqual({ rooms: [] });

    expect((await run(process.execPath, [HUB_CLI, "clients", ...common], { env })).stdout).toContain(appId);
    await run(process.execPath, [HUB_CLI, "revoke", appId, ...common], { env });
    const dropped = Date.now();
    while (client.state === "connected") {
      if (Date.now() - dropped > 10000) {
        throw new Error("the revoked client stayed connected");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const exited = new Promise<void>((resolve) => daemon.once("exit", () => resolve()));
    daemon.kill("SIGTERM");
    await exited;
  }, 90000);
});
