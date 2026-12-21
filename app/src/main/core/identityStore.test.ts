import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IdentityStore, KeystoreError, type SecretBox } from "./identityStore.js";
import { HubPins } from "./hubPins.js";

let dir: string;
let file: string;

// Not real encryption: it only makes the stored text differ from the key, so a test can tell the two apart.
const box = (available = true): SecretBox => ({
  available: () => available,
  encrypt: (text) => `sealed:${Buffer.from(text).toString("hex")}`,
  decrypt: (text) => {
    if (!text.startsWith("sealed:")) {
      throw new Error("not sealed");
    }
    return Buffer.from(text.slice(7), "hex").toString();
  },
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-identity-"));
  file = path.join(dir, "identity.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("IdentityStore", () => {
  it("makes a key once, gives the same key id on every load, and after a restart", () => {
    const first = new IdentityStore(file, box()).load();
    expect(first.id).toMatch(/^([A-Z2-7]{4}-){5}[A-Z2-7]{4}$/);
    const store = new IdentityStore(file, box());
    expect(store.load().id).toBe(first.id);
    expect(new IdentityStore(file, box()).load().id).toBe(first.id);
  });

  it("keeps the private key only in encrypted form, in a private file", () => {
    const { identity } = new IdentityStore(file, box()).load();
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("sealed:");
    const stored = JSON.parse(text) as { privateKey: string };
    expect(stored.privateKey).not.toContain(identity.publicKey.toString("base64"));
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("signs with the key it stored", () => {
    const { identity } = new IdentityStore(file, box()).load();
    const again = new IdentityStore(file, box()).load().identity;
    expect(again.publicKey.equals(identity.publicKey)).toBe(true);
    expect(again.sign(Buffer.from("c")).equals(identity.sign(Buffer.from("c")))).toBe(true);
  });

  it("refuses without a keystore and writes nothing", () => {
    expect(() => new IdentityStore(file, box(false)).load()).toThrow(KeystoreError);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("refuses a key it cannot open instead of making a new one", () => {
    new IdentityStore(file, box()).load();
    const before = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, JSON.stringify({ version: 1, privateKey: "garbage" }));
    expect(() => new IdentityStore(file, box()).load()).toThrow("cannot open the app's key");
    expect(fs.readFileSync(file, "utf-8")).not.toBe(before);
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).privateKey).toBe("garbage");
  });
});

describe("HubPins", () => {
  it("remembers a hub key per address, across restarts", () => {
    const pinFile = path.join(dir, "hub-keys.json");
    const pins = new HubPins(pinFile);
    expect(pins.get("192.0.2.10", 7777)).toBeUndefined();
    pins.put("192.0.2.10", 7777, "a2V5");
    pins.put("192.0.2.11", 7777, "b3RoZXI=");
    expect(new HubPins(pinFile).get("192.0.2.10", 7777)).toBe("a2V5");
    expect(new HubPins(pinFile).get("192.0.2.11", 7777)).toBe("b3RoZXI=");
    expect(new HubPins(pinFile).get("192.0.2.10", 7778)).toBeUndefined();
  });

  it("replaces the key when the user trusts the address again", () => {
    const pins = new HubPins(path.join(dir, "hub-keys.json"));
    pins.put("192.0.2.10", 7777, "old");
    pins.put("192.0.2.10", 7777, "new");
    expect(pins.get("192.0.2.10", 7777)).toBe("new");
  });

  it("fails on a damaged file instead of treating it as empty", () => {
    const pinFile = path.join(dir, "hub-keys.json");
    fs.writeFileSync(pinFile, "{not json");
    expect(() => new HubPins(pinFile).get("192.0.2.10", 7777)).toThrow("cannot read");
  });
});
