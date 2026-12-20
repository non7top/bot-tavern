import { spawn } from "node:child_process";
import net from "node:net";
import { LineSplitter } from "@bot-tavern/protocol";

/** stdio is the only unencrypted transport: a spawned command (for example `ssh host bot-tavern-hub attach`) or the hub's private local socket. */
export type Endpoint =
  | { kind: "spawn"; command: string; args?: string[]; env?: NodeJS.ProcessEnv }
  | { kind: "socket"; path: string };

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

export function openConnection(endpoint: Endpoint, handlers: ConnectionHandlers): Promise<Connection> {
  return endpoint.kind === "spawn" ? openSpawn(endpoint, handlers) : openSocket(endpoint, handlers);
}
