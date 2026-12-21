import net from "node:net";
import type { Readable, Writable } from "node:stream";

export interface AttachOptions {
  socketPath: string;
  input: Readable;
  output: Writable;
  /** Called once when nothing listens on the socket; the bridge then waits for it to come up. */
  startDaemon?: () => void;
  waitMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function connect(socketPath: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

const notRunning = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ECONNREFUSED";

async function connectOrStart(options: AttachOptions): Promise<net.Socket> {
  try {
    return await connect(options.socketPath);
  } catch (error) {
    if (!options.startDaemon || !notRunning(error)) {
      throw error;
    }
  }
  options.startDaemon();
  const deadline = Date.now() + (options.waitMs ?? 10000);
  for (;;) {
    await sleep(100);
    try {
      return await connect(options.socketPath);
    } catch (error) {
      if (!notRunning(error) || Date.now() > deadline) {
        throw error;
      }
    }
  }
}

/** Pipes stdio to the hub's local socket, so a spawned `bot-tavern-hub attach` (wsl.exe, ssh) is a JSON-RPC pipe. */
export async function attach(options: AttachOptions): Promise<void> {
  const socket = await connectOrStart(options);
  options.output.once("error", () => socket.destroy());
  options.input.pipe(socket);
  socket.pipe(options.output, { end: false });
  await new Promise<void>((resolve) => {
    socket.once("close", () => resolve());
    options.input.once("end", () => socket.end());
  });
}
