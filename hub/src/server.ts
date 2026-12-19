import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { FrameTooLarge, LineSplitter } from "@bot-tavern/protocol";
import { dispatch, ERR_INTERNAL, ERR_PARSE, ERR_REQUEST } from "./dispatch.js";
import { type Hub, HubError } from "./hub.js";

type Id = number | string | null;

const isId = (value: unknown): value is number | string => typeof value === "number" || typeof value === "string";

function reply(socket: net.Socket, frame: object): void {
  if (!socket.destroyed) {
    socket.write(`${JSON.stringify(frame)}\n`);
  }
}

const failure = (socket: net.Socket, id: Id, code: number, message: string) =>
  reply(socket, { jsonrpc: "2.0", id, error: { code, message } });

/** Where a hub is already accepting connections: leaves no file behind and tells a live socket from a stale one. */
function isLive(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socketPath);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}

/**
 * JSON-RPC 2.0 over NDJSON on a UNIX socket. The socket's directory is 0700 and the socket 0600, so only the
 * same OS user connects; that is why this endpoint needs no token and no encryption, like stdio.
 */
export class HubServer {
  private server: net.Server | null = null;
  private readonly clients = new Set<net.Socket>();
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly hub: Hub) {}

  async listen(socketPath: string): Promise<void> {
    const dir = path.dirname(socketPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    if (fs.existsSync(socketPath)) {
      if (await isLive(socketPath)) {
        throw new Error(`a hub is already listening on ${socketPath}`);
      }
      fs.unlinkSync(socketPath);
    }
    const server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    fs.chmodSync(socketPath, 0o600);
    this.server = server;
    this.unsubscribe = this.hub.subscribe((event) => {
      for (const client of this.clients) {
        reply(client, { jsonrpc: "2.0", method: event.name, params: event.params });
      }
    });
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    for (const client of this.clients) {
      client.destroy();
    }
    const server = this.server;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private accept(socket: net.Socket): void {
    this.clients.add(socket);
    socket.on("close", () => this.clients.delete(socket));
    socket.on("error", () => socket.destroy());
    const splitter = new LineSplitter();
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const line of splitter.push(chunk)) {
          void this.handleLine(socket, line);
        }
      } catch (error) {
        if (error instanceof FrameTooLarge) {
          failure(socket, null, ERR_REQUEST, error.message);
          socket.end();
        }
      }
    });
    reply(socket, { jsonrpc: "2.0", method: "rooms_snapshot", params: { rooms: this.hub.listRooms() } });
  }

  private async handleLine(socket: net.Socket, line: string): Promise<void> {
    if (!line.trim()) {
      return;
    }
    let request: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    try {
      request = JSON.parse(line);
    } catch {
      failure(socket, null, ERR_PARSE, "invalid JSON");
      return;
    }
    if (typeof request !== "object" || request === null || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      failure(socket, isId(request?.id) ? request.id : null, ERR_REQUEST, "not a JSON-RPC 2.0 request");
      return;
    }
    if (!isId(request.id)) {
      return;
    }
    try {
      reply(socket, { jsonrpc: "2.0", id: request.id, result: await dispatch(this.hub, request.method, request.params) });
    } catch (error) {
      if (error instanceof HubError) {
        failure(socket, request.id, error.code, error.message);
      } else {
        failure(socket, request.id, ERR_INTERNAL, "internal error");
      }
    }
  }
}
