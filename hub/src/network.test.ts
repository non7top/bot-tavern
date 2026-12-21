import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Transport } from "@bot-tavern/hub-core";
import type { PeerInfo } from "@bot-tavern/protocol";
import { clientKeyId, connectClient, createIdentity, fetchHubKey, type Identity, type SecureChannel } from "@bot-tavern/secure";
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
  identity!: Identity;
  id = "";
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
let unknown: { id: string; name: string | undefined }[];
const open: NetClient[] = [];

const newIdentity = () => {
  const { identity } = createIdentity();
  return { identity, id: clientKeyId(identity.publicKey) };
};

async function connectWith(identity: Identity, name?: string): Promise<NetClient> {
  const net = new NetClient();
  net.identity = identity;
  net.id = clientKeyId(identity.publicKey);
  net.hubKey = await fetchHubKey({ host: "127.0.0.1", port: network.port, keyId: network.keyId });
  net.channel = await connectClient({ host: "127.0.0.1", port: network.port, hubKey: net.hubKey, identity, name }, net.handlers);
  open.push(net);
  return net;
}

async function join(name: string): Promise<NetClient> {
  const { identity, id } = newIdentity();
  await adminCall(socketPath, "allow_client", { id, name });
  return connectWith(identity, name);
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-net-"));
  socketPath = path.join(dir, "run", "hub.sock");
  hub = new Hub({ journalPath: ":memory:", selfPid: 999, scan: () => sessions, transport: new Recorder() });
  await hub.refresh();
  server = new HubServer(hub);
  await server.listen(socketPath);
  unknown = [];
  network = new Network(server, {
    host: "127.0.0.1",
    port: 0,
    keyPath: path.join(dir, "hub.key"),
    clientsPath: path.join(dir, "allowed-clients.json"),
    onUnknownClient: (id, name) => unknown.push({ id, name }),
  });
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
    const again = new Network(server, { host: "127.0.0.1", port: 0, keyPath, clientsPath: path.join(dir, "allowed-clients.json") });
    expect(again.keyId).toBe(network.keyId);
    expect(network.keyId).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  });
});

describe("allowing and using a client key over the network", () => {
  it("lets an allowed key in, gives it the snapshot and answers requests", async () => {
    const client = await join("laptop");
    await until(() => client.notifications("rooms_snapshot").length > 0, "the snapshot");
    const reply = await client.call("list_rooms");
    expect((reply.result as { rooms: { id: string }[] }).rooms.map((r) => r.id)).toEqual([ROOM]);
    expect((await adminCall(socketPath, "list_clients", {})) as unknown).toMatchObject({ clients: [{ id: client.id, name: "laptop" }] });
  });

  it("reports a key that is not allowed yet, once, with the id to allow", async () => {
    const { identity, id } = newIdentity();
    await expect(connectWith(identity, "laptop")).rejects.toThrow(`bot-tavern-hub allow ${id}`);
    await expect(connectWith(identity, "laptop")).rejects.toThrow(`allow ${id}`);
    expect(unknown).toEqual([{ id, name: "laptop" }]);

    await adminCall(socketPath, "allow_client", { id });
    await expect(connectWith(identity)).resolves.toBeDefined();
  });

  it("shows a message sent by one network client to another", async () => {
    const sender = await join("laptop");
    const watcher = await join("phone");
    await sender.call("send_message", { roomId: ROOM, text: "hello over the wire" });
    await until(() => watcher.notifications("message_created").length > 0, "the event on the other client");
  });

  it("does not offer the admin commands to a network client", async () => {
    const client = await join("laptop");
    for (const method of ["allow_client", "list_clients", "revoke_client"]) {
      expect((await client.call(method, { id: client.id })).error).toMatchObject({ code: -32601 });
    }
    expect(network.keys.list().map((key) => key.id)).toEqual([client.id]);
    expect(network.keys.isAllowed(client.id)).toBe(true);
  });

  it("refuses an allow with a bad id or name", async () => {
    await expect(adminCall(socketPath, "allow_client", { id: "nonsense" })).rejects.toMatchObject({ code: -32602 });
    await expect(adminCall(socketPath, "allow_client", { id: newIdentity().id, name: "../etc" })).rejects.toMatchObject({ code: -32602 });
    await expect(adminCall(socketPath, "allow_client", {})).rejects.toMatchObject({ code: -32602 });
  });

  it("drops a client the moment it is revoked, and refuses its key afterwards", async () => {
    const client = await join("laptop");
    await adminCall(socketPath, "revoke_client", { id: client.id });
    await until(() => client.closed, "the client to be dropped");
    await expect(connectWith(client.identity)).rejects.toThrow();
    await expect(adminCall(socketPath, "revoke_client", { id: client.id })).rejects.toMatchObject({ code: -32001 });
  });
});

describe("a hub without a network listener", () => {
  it("has no client commands", async () => {
    const plain = new HubServer(hub);
    const plainSocket = path.join(dir, "plain", "hub.sock");
    await plain.listen(plainSocket);
    await expect(adminCall(plainSocket, "allow_client", { id: newIdentity().id })).rejects.toBeInstanceOf(AdminError);
    await expect(adminCall(plainSocket, "allow_client", { id: newIdentity().id })).rejects.toMatchObject({ code: -32601 });
    await plain.close();
  });
});
