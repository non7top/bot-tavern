import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AllowedKeys } from "./keys.js";

const A = "ABCD-EFGH-IJKL-MNOP-QRST-2345";
const B = "ZZZZ-YYYY-XXXX-WWWW-VVVV-7777";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-keys-"));
  file = path.join(dir, "allowed.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("AllowedKeys", () => {
  it("allows a key by id, in any typed form, and remembers it across restarts", () => {
    const keys = new AllowedKeys(file);
    expect(keys.allow(A.toLowerCase().replaceAll("-", " "), "laptop")).toBe(A);
    expect(keys.isAllowed(A)).toBe(true);
    expect(keys.isAllowed(B)).toBe(false);
    expect(new AllowedKeys(file).isAllowed(A)).toBe(true);
    expect(new AllowedKeys(file).list()).toMatchObject([{ id: A, name: "laptop" }]);
  });

  it("keeps the file private", () => {
    new AllowedKeys(file).allow(A);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("allowing the same key twice adds one row", () => {
    const keys = new AllowedKeys(file);
    keys.allow(A);
    keys.allow(A);
    expect(keys.list()).toHaveLength(1);
  });

  it("revokes a key, keeps its row, and lets it be allowed again", () => {
    const keys = new AllowedKeys(file, () => 5);
    keys.allow(A);
    expect(keys.revoke(A)).toBe(A);
    expect(keys.isAllowed(A)).toBe(false);
    expect(keys.list()).toEqual([{ id: A, addedAt: 5, revokedAt: 5 }]);
    expect(keys.revoke(A)).toBeNull();
    keys.allow(A);
    expect(keys.isAllowed(A)).toBe(true);
    expect(keys.list()).toHaveLength(2);
  });

  it("refuses an id that is not one and a name with odd characters", () => {
    const keys = new AllowedKeys(file);
    expect(() => keys.allow("nonsense")).toThrow("24 letters");
    expect(() => keys.allow(A, "a b")).toThrow("client name");
    expect(keys.revoke("nonsense")).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("refuses a file other users can read", () => {
    new AllowedKeys(file).allow(A);
    fs.chmodSync(file, 0o644);
    expect(() => new AllowedKeys(file)).toThrow("chmod 600");
  });
});
