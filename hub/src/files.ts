import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_FILE_BYTES } from "@bot-tavern/protocol";

/** The message is for the client; the hub wraps it in its own error type. */
export class FileRefused extends Error {}

const safe = (text: string) => text.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/, "");

/** Keeps a room's dropped files where the agents can read them, and returns the path to put in a message. */
export function saveFile(dir: string, roomId: string, name: string, data: string): string {
  // Checked before decoding, so an oversized request is not expanded in memory.
  if (data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) {
    throw tooBig();
  }
  return store(dir, roomId, name, Buffer.from(data, "base64"));
}

/** Copies a file an agent attached, so the reference keeps working and nothing outside the cache is served. */
export function keepFile(dir: string, roomId: string, source: string): string {
  let size: number;
  try {
    const stat = fs.statSync(source);
    if (!stat.isFile()) {
      throw new FileRefused("not a file");
    }
    size = stat.size;
  } catch (error) {
    throw error instanceof FileRefused ? error : new FileRefused("no such file");
  }
  if (size > MAX_FILE_BYTES) {
    throw tooBig();
  }
  return store(dir, roomId, path.basename(source), fs.readFileSync(source));
}

/** Reads a kept file. A client may only reach what is inside the cache, links included. */
export function readKept(dir: string, file: string): string {
  let real: string;
  let root: string;
  try {
    real = fs.realpathSync(file);
    root = fs.realpathSync(dir);
  } catch {
    throw new FileRefused("no such file");
  }
  const stat = fs.statSync(real);
  if (!real.startsWith(root + path.sep) || !stat.isFile()) {
    throw new FileRefused("not a file kept by this hub");
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw tooBig();
  }
  return fs.readFileSync(real).toString("base64");
}

const tooBig = () => new FileRefused(`a file can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`);

function store(dir: string, roomId: string, name: string, bytes: Buffer): string {
  if (bytes.length === 0) {
    throw new FileRefused("the file is empty");
  }
  // The hash keeps two room ids that clean up to the same text apart.
  const room = `${safe(roomId).slice(-60)}-${createHash("sha256").update(roomId).digest("hex").slice(0, 8)}`;
  const folder = path.join(dir, room);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const base = safe(name.split(/[\\/]/).pop() ?? "").slice(-80) || "file";
  const file = path.join(folder, `${randomBytes(4).toString("hex")}-${base}`);
  fs.writeFileSync(file, bytes, { mode: 0o600, flag: "wx" });
  return file;
}
