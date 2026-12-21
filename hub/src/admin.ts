import net from "node:net";
import { LineSplitter } from "@bot-tavern/protocol";

export class AdminError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** One request to a running hub over its local socket. The hub's own notifications on that socket are skipped. */
export function adminCall(socketPath: string, method: string, params: unknown, timeoutMs = 10000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    const splitter = new LineSplitter();
    const done = (error: Error | null, result?: unknown) => {
      socket.destroy();
      clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    };
    const timer = setTimeout(() => done(new Error("the hub did not answer")), timeoutMs);
    socket.once("connect", () => socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`));
    socket.once("error", (error) => done((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ECONNREFUSED" ? new Error(`no hub is running on ${socketPath}`) : error));
    socket.on("data", (chunk: Buffer) => {
      for (const line of splitter.push(chunk)) {
        const frame = JSON.parse(line) as { id?: unknown; result?: unknown; error?: { code: number; message: string } };
        if (frame.id !== 1) {
          continue;
        }
        if (frame.error) {
          done(new AdminError(frame.error.code, frame.error.message));
        } else {
          done(null, frame.result);
        }
      }
    });
  });
}
