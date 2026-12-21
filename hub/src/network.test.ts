import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Transport } from "@bot-tavern/hub-core";
import type { PeerInfo } from "@bot-tavern/protocol";
import { connectClient, type SecureChannel, fetchHubKey } from "@bot-tavern/secure";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { until } from "../test/support.js";
import { AdminError, adminCall } from "./admin.js";
import { Hub } from "./hub.js";
import { Network, parseListen } from "./network.js";
import type { ScannedSession } from "./registry.js";
import { HubServer } from "./server.js";

const ROOM = "/work/project";
const sessions: ScannedSession[] = [{ name: "alpha", pid: 10, sessionId: "id-10", cwd: ROOM, projectPath: null, agent: "claude", status: "idle" }];

class Recorder implements Transport {
  sent: string[] = [];
  async send(_peer: PeerInfo, text: string): Promise<void> {
    this.sent.push(text);
  }
}

class NetClient {
  readonly frames: Record<string, unknown>[] = [];
  readonly handlers = {
    onLine: (line: string) => void this.frames.push(JSON.parse(line)),
    onClose: () => {
      this.closed = true;
    },
  };
  closed = false;
  channel!: SecureChannel;
  hubKey!: Buffer;
  token = "";
  private nextId = 1;

  async call(method: string, params?: unknown): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    this.channel.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    await until(() => this.frames.some((f) => f.id === id), `the reply to ${method}`, 5000);
    return this.frames.find((f) => f.id === id) as Record<string, unknown>;
  }

  notifications(method: string): Record<string, unknown>[] {
    return this.frames.filter((f) => f.method === method);
  }
}

let dir: string;
let socketPath: string;
let hub: Hub;
let server: HubServer;
let network: Network;
const open: NetClient[] = [];

async function pair(client: string): Promise<{ keyId: string; code: string }> {
  return (await adminCall(socketPath, "pair", { client })) as { keyId: string; code: string };
}

async function join(client: string): Promise<NetClient> {
  const issued = await pair(client);
  const net = new NetClient();
  net.hubKey = await fetchHubKey({ host: "127.0.0.1", port: network.port, keyId: issued.keyId });
  const { channel, token } = await connectClient(
    { host: "127.0.0.1", port: network.port, hubKey: net.hubKey, client, code: issued.code },
    net.handlers,
  );
  net.channel = channel;
  net.token = token;
  open.push(net);
  return net;
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-net-"));
  socketPath = path.join(dir, "run", "hub.sock");
  hub = new Hub({ journalPath: ":memory:", selfPid: 999, scan: () => sessions, transport: new Recorder() });
  await hub.refresh();
  server = new HubServer(hub);
  await server.listen(socketPath);
  network = new Network(server, { host: "127.0.0.1", port: 0, keyPath: path.join(dir, "hub.key"), clientsPath: path.join(dir, "clients.json") });
  await network.start();
});

afterEach(async () => {
  for (const client of open.splice(0)) {
    client.channel.close();
  }
  await network.stop();
  await server.close();
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("parseListen", () => {
  it("reads host and port, with or without v6 brackets", () => {
    expect(parseListen("127.0.0.1:7777")).toEqual({ host: "127.0.0.1", port: 7777 });
    expect(parseListen("[::1]:7777")).toEqual({ host: "::1", port: 7777 });
    expect(parseListen("hub.example:0")).toEqual({ host: "hub.example", port: 0 });
  });

  it("refuses a missing host or a bad port", () => {
    for (const text of ["7777", ":7777", "host", "host:", "host:abc", "host:70000", "host:-1", "host:1.5"]) {
      expect(() => parseListen(text)).toThrow(/HOST:PORT/);
    }
  });
});

describe("the hub key", () => {
  it("is made once, private, and gives the same id after a restart", async () => {
    const keyPath = path.join(dir, "hub.key");
    expect(fs.statSync(keyPath).mode & 0o777).toBe(0o600);
    const again = new Network(server, { host: "127.0.0.1", port: 0, keyPath, clientsPath: path.join(dir, "clients.json") });
    expect(again.keyId).toBe(network.keyId);
    expect(network.keyId).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  });
});

describe("pairing and use over the network", () => {
  it("pairs with a code, gets the snapshot and answers requests", async () => {
    const client = await join("laptop");
    await until(() => client.notifications("rooms_snapshot").length > 0, "the snapshot");
    const reply = await client.call("list_rooms");
    expect((reply.result as { rooms: { id: string }[] }).rooms.map((r) => r.id)).toEqual([ROOM]);
    expect((await adminCall(socketPath, "list_clients", {})) as unknown).toMatchObject({ clients: [{ name: "laptop" }] });
  });

  it("shows a message sent by one network client to another", async () => {
    const sender = await join("laptop");
    const watcher = await join("phone");
    await sender.call("send_message", { roomId: ROOM, text: "hello over the wire" });
    await until(() => watcher.notifications("message_created").length > 0, "the event on the other client");
  });

  it("does not offer the admin commands to a network client", async () => {
    const client = await join("laptop");
    for (const method of ["pair", "list_clients", "revoke_client"]) {
      expect((await client.call(method, { client: "laptop" })).error).toMatchObject({ code: -32601 });
    }
    expect(network.clients.list().map((c) => c.name)).toEqual(["laptop"]);
    expect(network.clients.isActive("laptop")).toBe(true);
  });

  it("refuses a second code for a client that is already paired, and a bad name", async () => {
    await join("laptop");
    await expect(pair("laptop")).rejects.toMatchObject({ code: -32602 });
    await expect(pair("../etc")).rejects.toMatchObject({ code: -32602 });
  });

  it("drops a client the moment it is revoked, and refuses its token afterwards", async () => {
    const client = await join("laptop");
    await adminCall(socketPath, "revoke_client", { client: "laptop" });
    await until(() => client.closed, "the client to be dropped");
    await expect(
      connectClient(
        { host: "127.0.0.1", port: network.port, hubKey: client.hubKey, client: "laptop", token: client.token },
        { onLine: () => undefined, onClose: () => undefined },
      ),
    ).rejects.toThrow();
    await expect(adminCall(socketPath, "revoke_client", { client: "laptop" })).rejects.toMatchObject({ code: -32001 });
  });
});

describe("a hub without a network listener", () => {
  it("has no pairing commands", async () => {
    const plain = new HubServer(hub);
    const plainSocket = path.join(dir, "plain", "hub.sock");
    await plain.listen(plainSocket);
    await expect(adminCall(plainSocket, "pair", { client: "laptop" })).rejects.toBeInstanceOf(AdminError);
    await expect(adminCall(plainSocket, "pair", { client: "laptop" })).rejects.toMatchObject({ code: -32601 });
    await plain.close();
  });
});
