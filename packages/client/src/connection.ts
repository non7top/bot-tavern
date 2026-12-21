import { spawn } from "node:child_process";
import net from "node:net";
import { LineSplitter } from "@bot-tavern/protocol";
import { connectClient, type Identity } from "@bot-tavern/secure";

/**
 * stdio is the only unencrypted transport: a spawned command (for example `ssh host bot-tavern-hub attach`) or the
 * hub's private local socket. `noise` is the network transport; `hubKey` comes from `pinHub` and `identity` is this
 * client's own key, which the hub must have been told to allow.
 */
export type Endpoint =
  | { kind: "spawn"; command: string; args?: string[]; env?: NodeJS.ProcessEnv }
  | { kind: "socket"; path: string }
  | { kind: "noise"; host: string; port: number; hubKey: string; identity: Identity; name?: string };

export interface ConnectionHandlers {
  onLine(line: string): void;
  onClose(reason: string): void;
  onLog?(text: string): void;
}

export interface Connection {
  write(line: string): void;
  close(): void;
}

function feed(splitter: LineSplitter, chunk: Buffer, handlers: ConnectionHandlers, abort: (reason: string) => void): void {
  try {
    for (const line of splitter.push(chunk)) {
      handlers.onLine(line);
    }
  } catch (error) {
    abort(error instanceof Error ? error.message : String(error));
  }
}

function openSpawn(endpoint: Extract<Endpoint, { kind: "spawn" }>, handlers: ConnectionHandlers): Promise<Connection> {
  return new Promise((resolve, reject) => {
    const child = spawn(endpoint.command, endpoint.args ?? [], {
      env: endpoint.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const splitter = new LineSplitter();
    let closed = false;
    const finish = (reason: string) => {
      if (!closed) {
        closed = true;
        handlers.onClose(reason);
      }
    };
    child.once("error", (error) => {
      reject(error);
      finish(error.message);
    });
    child.once("spawn", () =>
      resolve({
        write: (line) => {
          if (child.stdin.writable) {
            child.stdin.write(`${line}\n`);
          }
        },
        close: () => {
          child.stdin.end();
          child.kill();
        },
      }),
    );
    child.stdout.on("data", (chunk: Buffer) =>
      feed(splitter, chunk, handlers, (reason) => {
        child.kill();
        finish(reason);
      }),
    );
    child.stderr.on("data", (chunk: Buffer) => handlers.onLog?.(chunk.toString("utf-8")));
    child.once("close", (code, signal) => finish(`process exited (${signal ?? code})`));
  });
}

function openSocket(endpoint: Extract<Endpoint, { kind: "socket" }>, handlers: ConnectionHandlers): Promise<Connection> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(endpoint.path);
    const splitter = new LineSplitter();
    let connected = false;
    let closed = false;
    const finish = (reason: string) => {
      if (!closed) {
        closed = true;
        handlers.onClose(reason);
      }
    };
    socket.once("connect", () => {
      connected = true;
      resolve({
        write: (line) => {
          if (!socket.destroyed) {
            socket.write(`${line}\n`);
          }
        },
        close: () => socket.destroy(),
      });
    });
    socket.on("data", (chunk: Buffer) =>
      feed(splitter, chunk, handlers, (reason) => {
        socket.destroy();
        finish(reason);
      }),
    );
    socket.once("error", (error) => {
      if (!connected) {
        reject(error);
      }
      finish(error.message);
    });
    socket.once("close", () => finish("connection closed"));
  });
}

async function openNoise(endpoint: Extract<Endpoint, { kind: "noise" }>, handlers: ConnectionHandlers): Promise<Connection> {
  return connectClient(
    {
      host: endpoint.host,
      port: endpoint.port,
      hubKey: Buffer.from(endpoint.hubKey, "base64"),
      identity: endpoint.identity,
      name: endpoint.name,
    },
    { onLine: handlers.onLine, onClose: handlers.onClose },
  );
}

export function openConnection(endpoint: Endpoint, handlers: ConnectionHandlers): Promise<Connection> {
  if (endpoint.kind === "spawn") {
    return openSpawn(endpoint, handlers);
  }
  return endpoint.kind === "socket" ? openSocket(endpoint, handlers) : openNoise(endpoint, handlers);
}
