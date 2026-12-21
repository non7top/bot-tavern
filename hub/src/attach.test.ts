import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attach } from "./attach.js";

let dir: string;
let server: net.Server;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-attach-"));
  server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.write("hello\n");
  });
  await new Promise<void>((resolve) => server.listen(path.join(dir, "hub.sock"), resolve));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("attach", () => {
  it("ends quietly when whoever reads its output goes away", async () => {
    const gone = new Writable({
      write(_chunk, _encoding, callback) {
        callback(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      },
    });
    await expect(attach({ socketPath: path.join(dir, "hub.sock"), input: new PassThrough(), output: gone })).resolves.toBeUndefined();
  });
});
