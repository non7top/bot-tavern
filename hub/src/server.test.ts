import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { PeerInfo } from "@bot-tavern/protocol";
import type { Transport } from "@bot-tavern/hub-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { until } from "../test/support.js";
import { brief } from "./brief.testing.js";
import { Hub } from "./hub.js";
import type { ScannedSession } from "./registry.js";
import { HubServer } from "./server.js";

const ROOM = "/work/project";
const sessions: ScannedSession[] = [
  { name: "alpha", pid: 10, sessionId: "id-10", cwd: ROOM, projectPath: null, agent: "claude", status: "idle" },
];

class Recorder implements Transport {
  sent: string[] = [];
  async send(_peer: PeerInfo, text: string): Promise<void> {
    this.sent.push(text);
  }
}

class Client {
  readonly frames: Record<string, unknown>[] = [];
  private buffer = "";
  private nextId = 1;

  constructor(readonly socket: net.Socket) {
    socket.setEncoding("utf-8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      let newline = this.buffer.indexOf("\n");
      while (newline !== -1) {
        this.frames.push(JSON.parse(this.buffer.slice(0, newline)));
        this.buffer = this.buffer.slice(newline + 1);
        newline = this.buffer.indexOf("\n");
      }
    });
  }

  static async open(socketPath: string): Promise<Client> {
    const socket = net.connect(socketPath);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    return new Client(socket);
  }

  async call(method: string, params?: unknown): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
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
let transport: Recorder;
const clients: Client[] = [];

const connect = async () => {
  const client = await Client.open(socketPath);
  clients.push(client);
  return client;
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-srv-"));
  socketPath = path.join(dir, "run", "hub.sock");
  transport = new Recorder();
  hub = new Hub({ journalPath: ":memory:", selfPid: 999, scan: () => sessions, transport });
  await hub.refresh();
  server = new HubServer(hub);
  await server.listen(socketPath);
});

afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.socket.destroy();
  }
  await server.close();
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("socket", () => {
  it("is private to the owner", () => {
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(socketPath)).mode & 0o777).toBe(0o700);
  });

  it("replaces a stale socket but refuses to take over a live one", async () => {
    const other = new HubServer(hub);
    await expect(other.listen(socketPath)).rejects.toThrow("already listening");
    await server.close();
    fs.writeFileSync(socketPath, "");
    server = new HubServer(hub);
    await server.listen(socketPath);
    await connect();
  });
});

describe("rpc", () => {
  it("sends the room list on connect and answers list_rooms", async () => {
    const client = await connect();
    await until(() => client.notifications("rooms_snapshot").length > 0, "the snapshot");
    const reply = await client.call("list_rooms");
    expect((reply.result as { rooms: { id: string }[] }).rooms.map((r) => r.id)).toEqual([ROOM]);
  });

  it("answers ping with an empty result", async () => {
    const client = await connect();
    expect((await client.call("ping")).result).toEqual({});
  });

  it("routes a user message and pushes the created event to every client", async () => {
    const sender = await connect();
    const watcher = await connect();
    const reply = await sender.call("send_message", { roomId: ROOM, text: "hello there" });
    expect(typeof (reply.result as { messageId: string }).messageId).toBe("string");
    await until(() => watcher.notifications("message_created").length > 0, "the event on the other client");
    expect(brief(String(transport.sent.at(-1)))).toContain("[From: user -> @all] hello there");
  });

  it("accepts the current protocol version on authenticate and refuses another", async () => {
    const client = await connect();
    expect((await client.call("authenticate", { token: "", protocol: 1 })).result).toEqual({ hubName: "operator", hubVersion: "dev" });
    expect((await client.call("authenticate", { token: "", protocol: 2 })).error).toMatchObject({ code: -32602 });
  });

  it("maps failures to JSON-RPC errors", async () => {
    const client = await connect();
    expect((await client.call("nope")).error).toMatchObject({ code: -32601 });
    expect((await client.call("send_message", { roomId: ROOM })).error).toMatchObject({ code: -32602 });
    expect((await client.call("send_message", { roomId: "/missing", text: "x" })).error).toMatchObject({ code: -32001 });
    expect((await client.call("resolve_message", { messageId: "m", action: "bogus" })).error).toMatchObject({
      code: -32602,
    });
  });

  it("answers malformed input without dropping the connection", async () => {
    const client = await connect();
    client.socket.write("not json\n");
    client.socket.write(`${JSON.stringify({ id: 7, method: "list_rooms" })}\n`);
    await until(() => client.frames.some((f) => (f.error as { code?: number } | undefined)?.code === -32700), "a parse error");
    await until(() => client.frames.some((f) => f.id === 7 && f.error), "a request error");
    expect((await client.call("list_rooms")).result).toBeDefined();
  });

  it("rejects a line past the size limit and closes", async () => {
    const client = await connect();
    const closed = new Promise<void>((resolve) => client.socket.once("close", () => resolve()));
    client.socket.write("x".repeat(9 * 1024 * 1024));
    await closed;
    expect(client.frames.some((f) => (f.error as { code?: number } | undefined)?.code === -32600)).toBe(true);
  });
});
