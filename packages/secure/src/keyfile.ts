import fs from "node:fs";
import path from "node:path";
import { generateKeyPair, type KeyPair, keyPairFromPrivate } from "noise-nk";

/** The hub's static key: made on first start, kept as base64 in a file only its owner can read. */
export function loadOrCreateKeyPair(file: string): KeyPair {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const pair = generateKeyPair();
    try {
      fs.writeFileSync(file, `${pair.privateKey.toString("base64")}\n`, { mode: 0o600, flag: "wx" });
      return pair;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }
  if (fs.statSync(file).mode & 0o077) {
    throw new Error(`${file} is readable by other users; run chmod 600 on it`);
  }
  const key = Buffer.from(fs.readFileSync(file, "utf-8").trim(), "base64");
  if (key.length !== 32) {
    throw new Error(`${file} does not hold a 32-byte key`);
  }
  return keyPairFromPrivate(key);
}
