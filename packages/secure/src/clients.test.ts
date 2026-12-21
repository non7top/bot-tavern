import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClientStore } from "./clients.js";

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secure-clients-"));
  file = path.join(dir, "state", "clients.json");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ClientStore", () => {
  it("verifies the token it minted and nothing else", () => {
    const store = new ClientStore(file);
    const token = store.enroll("laptop");
    expect(store.verify("laptop", token)).toBe(true);
    expect(store.verify("laptop", `${token}x`)).toBe(false);
    expect(store.verify("laptop", "")).toBe(false);
    expect(store.verify("phone", token)).toBe(false);
  });

  it("keeps only a hash, in a private file", () => {
    const store = new ClientStore(file);
    const token = store.enroll("laptop");
    expect(fs.readFileSync(file, "utf-8")).not.toContain(token);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
  });

  it("survives a restart", () => {
    const token = new ClientStore(file).enroll("laptop");
    expect(new ClientStore(file).verify("laptop", token)).toBe(true);
  });

  it("revokes a client but keeps the row", () => {
    let time = 100;
    const store = new ClientStore(file, () => time);
    const token = store.enroll("laptop");
    time = 200;
    expect(store.revoke("laptop")).toBe(true);
    expect(store.verify("laptop", token)).toBe(false);
    expect(store.revoke("laptop")).toBe(false);
    expect(store.list()).toEqual([{ name: "laptop", createdAt: 100, revokedAt: 200 }]);
    expect(new ClientStore(file).verify("laptop", token)).toBe(false);
  });

  it("lets a revoked name pair again, with a new token only", () => {
    const store = new ClientStore(file);
    const old = store.enroll("laptop");
    store.revoke("laptop");
    const fresh = store.enroll("laptop");
    expect(store.verify("laptop", fresh)).toBe(true);
    expect(store.verify("laptop", old)).toBe(false);
    expect(store.list()).toHaveLength(2);
  });

  it("refuses to pair a name that is already paired", () => {
    const store = new ClientStore(file);
    store.enroll("laptop");
    expect(() => store.enroll("laptop")).toThrow(/already paired/);
  });

  it("refuses a name that is not plain", () => {
    const store = new ClientStore(file);
    for (const name of ["", "a b", "../x", "x".repeat(65), "caf\u00e9"]) {
      expect(() => store.enroll(name)).toThrow(/client name/);
    }
  });

  it("refuses a client file other users can read", () => {
    new ClientStore(file).enroll("laptop");
    fs.chmodSync(file, 0o644);
    expect(() => new ClientStore(file)).toThrow(/readable by other users/);
  });

  it("refuses a file that is not a client list", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}", { mode: 0o600 });
    expect(() => new ClientStore(file)).toThrow(/not a client list/);
  });
});
