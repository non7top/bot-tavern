import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PairingError, PairingStore, type SecretBox } from "./pairingStore.js";

const box = (available = true): SecretBox => ({
  available: () => available,
  encrypt: (text) => Buffer.from(`sealed:${text}`).toString("base64"),
  decrypt: (text) => Buffer.from(text, "base64").toString("utf-8").replace(/^sealed:/, ""),
});

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-pairing-"));
  file = path.join(dir, "pairings.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("PairingStore", () => {
  it("returns what was saved for the same address and nothing for another", () => {
    const store = new PairingStore(file, box());
    store.put("192.0.2.10", 7777, { hubKey: "a2V5", token: "secret-token" });
    expect(store.get("192.0.2.10", 7777)).toEqual({ hubKey: "a2V5", token: "secret-token" });
    expect(store.get("192.0.2.10", 7778)).toBeUndefined();
    expect(store.get("192.0.2.11", 7777)).toBeUndefined();
  });

  it("keeps the token out of the file in plain text, and the file private", () => {
    new PairingStore(file, box()).put("192.0.2.10", 7777, { hubKey: "a2V5", token: "secret-token" });
    expect(fs.readFileSync(file, "utf-8")).not.toContain("secret-token");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("keeps the other addresses when one is added", () => {
    const store = new PairingStore(file, box());
    store.put("192.0.2.10", 7777, { hubKey: "a2V5MQ==", token: "one" });
    store.put("192.0.2.11", 7777, { hubKey: "a2V5Mg==", token: "two" });
    expect(store.get("192.0.2.10", 7777)?.token).toBe("one");
    expect(store.get("192.0.2.11", 7777)?.token).toBe("two");
  });

  it("refuses to save without a keystore, and does not hand a token back when it is gone", () => {
    expect(() => new PairingStore(file, box(false)).put("192.0.2.10", 7777, { hubKey: "a2V5", token: "t" })).toThrow(PairingError);
    expect(fs.existsSync(file)).toBe(false);
    new PairingStore(file, box()).put("192.0.2.10", 7777, { hubKey: "a2V5", token: "t" });
    expect(new PairingStore(file, box(false)).get("192.0.2.10", 7777)).toBeUndefined();
  });

  it("does not return a token it cannot decrypt", () => {
    new PairingStore(file, box()).put("192.0.2.10", 7777, { hubKey: "a2V5", token: "t" });
    const broken: SecretBox = {
      ...box(),
      decrypt: () => {
        throw new Error("wrong keystore");
      },
    };
    expect(new PairingStore(file, broken).get("192.0.2.10", 7777)).toBeUndefined();
  });
});
