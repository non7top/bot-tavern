import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadOrCreateKeyPair } from "./keyfile.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secure-keyfile-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("loadOrCreateKeyPair", () => {
  it("creates a private file once and returns the same key afterwards", () => {
    const file = path.join(dir, "state", "hub.key");
    const first = loadOrCreateKeyPair(file);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    const second = loadOrCreateKeyPair(file);
    expect(second.publicKey.equals(first.publicKey)).toBe(true);
  });

  it("refuses a key file other users can read", () => {
    const file = path.join(dir, "hub.key");
    loadOrCreateKeyPair(file);
    fs.chmodSync(file, 0o640);
    expect(() => loadOrCreateKeyPair(file)).toThrow(/readable by other users/);
  });

  it("refuses a file that is not a 32-byte key", () => {
    const file = path.join(dir, "hub.key");
    fs.writeFileSync(file, "AAAA\n", { mode: 0o600 });
    expect(() => loadOrCreateKeyPair(file)).toThrow(/32-byte/);
  });
});
