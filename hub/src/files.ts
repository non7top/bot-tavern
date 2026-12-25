import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_FILE_BYTES } from "@bot-tavern/protocol";

/** The message is for the client; the hub wraps it in its own error type. */
export class FileRefused extends Error {}

const safe = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");

/** Keeps a room's dropped files where the agents can read them, and returns the path to put in a message. */
export function saveFile(dir: string, roomId: string, name: string, data: string): string {
  // Checked before decoding, so an oversized request is not expanded in memory.
  if (data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) {
    throw new FileRefused(`a file can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`);
  }
  const bytes = Buffer.from(data, "base64");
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
