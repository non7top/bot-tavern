import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LineSplitter } from "@bot-tavern/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectionLost, HubClient, RpcError } from "./client.js";

type Handler = (request: { id: number; method: string; params: unknown }, socket: net.Socket) => void;

class FakeServer {
  readonly sockets = new Set<net.Socket>();
  connections = 0;
  private server: net.Server | null = null;

  constructor(
    readonly socketPath: string,
    private readonly handler: Handler,
  ) {}

  async listen(): Promise<void> {
    this.server = net.createServer((socket) => {
      this.connections++;
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      socket.on("error", () => undefined);
      const splitter = new LineSplitter();
      socket.on("data", (chunk: Buffer) => {
        for (const line of splitter.push(chunk)) {
          this.handler(JSON.parse(line), socket);
        }
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(this.socketPath, resolve));
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
}

const reply = (socket: net.Socket, id: number, result: unknown) =>
  socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
const fail = (socket: net.Socket, id: number, code: number, message: string) =>
  socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } })}\n`);

const standard: Handler = (request, socket) => {
  if (request.method === "authenticate") {
    reply(socket, request.id, { hubName: "operator", hubVersion: "1.2.3 (abc12345)" });
    socket.write(`${JSON.stringify({ jsonrpc: "2.0", method: "rooms_snapshot", params: { rooms: [] } })}\n`);
  } else if (request.method === "list_rooms") {
    reply(socket, request.id, { rooms: [] });
  } else if (request.method === "set_auto_turns") {
    fail(socket, request.id, -32001, "no room");
  }
};

let dir: string;
let socketPath: string;
let server: FakeServer | null;
let client: HubClient | null;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fast = { minMs: 10, maxMs: 40 };

async function until(check: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 5000) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await wait(10);
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-client-"));
  socketPath = path.join(dir, "hub.sock");
  server = null;
  client = null;
});

afterEach(async () => {
  await client?.stop();
  await server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("socket endpoint", () => {
  it("connects, calls and receives events", async () => {
    server = new FakeServer(socketPath, standard);
    await server.listen();
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath } });
    const snapshots: unknown[] = [];
    client.on("rooms_snapshot", (params) => snapshots.push(params));
    await client.start();
    expect(client.state).toBe("connected");
    expect(client.hubName).toBe("operator");
    expect(client.hubVersion).toBe("1.2.3 (abc12345)");
    expect(await client.call("list_rooms", {})).toEqual({ rooms: [] });
    await until(() => snapshots.length > 0, "the snapshot event");
  });

  it("maps an error reply to RpcError and refuses calls while not connected", async () => {
    server = new FakeServer(socketPath, standard);
    await server.listen();
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath } });
    await expect(client.call("list_rooms", {})).rejects.toBeInstanceOf(ConnectionLost);
    await client.start();
    await expect(client.call("set_auto_turns", { roomId: "x", max: 1 })).rejects.toMatchObject({
      code: -32001,
      message: "no room",
    });
  });

  it("times out a request the hub never answers", async () => {
    server = new FakeServer(socketPath, (request, socket) => {
      if (request.method === "authenticate") {
        reply(socket, request.id, { hubName: "operator" });
      }
    });
    await server.listen();
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath }, requestTimeoutMs: 100 });
    await client.start();
    await expect(client.call("list_rooms", {})).rejects.toThrow("timed out");
  });

  it("drops a link that stops answering pings and reconnects", async () => {
    server = new FakeServer(socketPath, (request, socket) => {
      if (request.method === "authenticate") {
        reply(socket, request.id, { hubName: "operator" });
      }
    });
    await server.listen();
    client = new HubClient({
      endpoint: { kind: "socket", path: socketPath },
      reconnect: fast,
      heartbeat: { intervalMs: 40, timeoutMs: 40 },
    });
    const details: (string | undefined)[] = [];
    client.onState((state, detail) => state === "disconnected" && details.push(detail));
    await client.start();
    await until(() => (server?.connections ?? 0) >= 2, "the reconnect after a missed ping");
    expect(details[0]).toBe("the hub did not answer a ping");
  });

  it("keeps a link whose hub answers pings, even with an error", async () => {
    server = new FakeServer(socketPath, (request, socket) => {
      if (request.method === "authenticate") {
        reply(socket, request.id, { hubName: "operator" });
      } else if (request.method === "ping") {
        fail(socket, request.id, -32601, "unknown method ping");
      }
    });
    await server.listen();
    client = new HubClient({
      endpoint: { kind: "socket", path: socketPath },
      reconnect: fast,
      heartbeat: { intervalMs: 40, timeoutMs: 40 },
    });
    await client.start();
    await wait(300);
    expect(server.connections).toBe(1);
    expect(client.state).toBe("connected");
  });

  it("fails pending requests when the connection drops, then reconnects", async () => {
    server = new FakeServer(socketPath, (request, socket) => {
      if (request.method === "list_rooms") {
        return;
      }
      standard(request, socket);
    });
    await server.listen();
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath }, reconnect: fast });
    const states: string[] = [];
    client.onState((state) => states.push(state));
    await client.start();
    const hanging = client.call("list_rooms", {});
    await wait(30);
    for (const socket of server.sockets) {
      socket.destroy();
    }
    await expect(hanging).rejects.toBeInstanceOf(ConnectionLost);
    await until(() => server?.connections === 2 && client?.state === "connected", "the reconnect");
    expect(states).toEqual(["connecting", "connected", "disconnected", "connecting", "connected"]);
  });

  it("waits for a hub that is not up yet when reconnect is on", async () => {
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath }, reconnect: fast });
    const started = client.start();
    await wait(60);
    server = new FakeServer(socketPath, standard);
    await server.listen();
    await started;
    expect(client.state).toBe("connected");
  });

  it("fails the first attempt when reconnect is off", async () => {
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath }, reconnect: false });
    await expect(client.start()).rejects.toBeInstanceOf(ConnectionLost);
    expect(client.state).toBe("disconnected");
  });

  it("does not retry a protocol mismatch", async () => {
    server = new FakeServer(socketPath, (request, socket) => fail(socket, request.id, -32602, "this hub speaks protocol 9"));
    await server.listen();
    client = new HubClient({ endpoint: { kind: "socket", path: socketPath }, reconnect: fast });
    await expect(client.start()).rejects.toBeInstanceOf(RpcError);
    await wait(150);
    expect(server.connections).toBe(1);
  });
});

describe("spawn endpoint", () => {
  const fakeHub = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "test", "fake-hub.mjs");

  it("talks JSON-RPC over a child's stdio and notices when it exits", async () => {
    client = new HubClient({
      endpoint: { kind: "spawn", command: process.execPath, args: [fakeHub] },
      reconnect: false,
    });
    const snapshots: unknown[] = [];
    client.on("rooms_snapshot", (params) => snapshots.push(params));
    await client.start();
    expect(await client.call("list_rooms", {})).toEqual({ rooms: [] });
    expect(snapshots).toHaveLength(1);
    await expect(client.call("resume_room", { roomId: "x" })).rejects.toBeInstanceOf(ConnectionLost);
    await until(() => client?.state === "disconnected", "the exit to be noticed");
  });

  it("rejects when the command does not exist", async () => {
    client = new HubClient({ endpoint: { kind: "spawn", command: path.join(dir, "missing") }, reconnect: false });
    await expect(client.start()).rejects.toThrow();
  });
});
