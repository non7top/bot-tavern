import { describe, expect, it } from "vitest";
import { generateKeyPair, keyId, matchesKeyId, normalizeKeyId } from "./index.js";

describe("keyId", () => {
  it("is three groups of four characters from the unambiguous alphabet", () => {
    expect(keyId(generateKeyPair().publicKey)).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it("is stable for a key and differs between keys", () => {
    const a = generateKeyPair().publicKey;
    const b = generateKeyPair().publicKey;
    expect(keyId(a)).toBe(keyId(a));
    expect(keyId(a)).not.toBe(keyId(b));
  });

  it("is the first 60 bits of the SHA-256 of a known key", () => {
    // sha256 of 32 zero bytes starts 66687aadf862bd7; expected value computed with a separate Python implementation.
    expect(keyId(Buffer.alloc(32))).toBe("CSM7-NBFR-CAYQ");
  });
});

describe("normalizeKeyId", () => {
  it("accepts any case, spaces, missing dashes and the look-alike letters", () => {
    expect(normalizeKeyId("csm7 nbfr cayq")).toBe("CSM7-NBFR-CAYQ");
    expect(normalizeKeyId("CSM7NBFRCAYQ")).toBe("CSM7-NBFR-CAYQ");
    expect(normalizeKeyId("o1o1-0000-0000")).toBe("0101-0000-0000");
    expect(normalizeKeyId("L111-0000-0000")).toBe("1111-0000-0000");
  });

  it("rejects the wrong length and characters outside the alphabet", () => {
    expect(normalizeKeyId("CSM7-NBFR")).toBeNull();
    expect(normalizeKeyId("CSM7-NBFR-CAYQX")).toBeNull();
    expect(normalizeKeyId("CSM7-NBFR-CAY!")).toBeNull();
    expect(normalizeKeyId("CSM7-NBFR-CAYU")).toBeNull();
    expect(normalizeKeyId("")).toBeNull();
  });
});

describe("matchesKeyId", () => {
  it("accepts the id of the key however it was typed", () => {
    const key = generateKeyPair().publicKey;
    const id = keyId(key);
    expect(matchesKeyId(key, id)).toBe(true);
    expect(matchesKeyId(key, id.toLowerCase().replaceAll("-", " "))).toBe(true);
  });

  it("rejects another key's id, a one-character change and junk", () => {
    const key = generateKeyPair().publicKey;
    const other = generateKeyPair().publicKey;
    const id = keyId(key);
    const changed = `${id.slice(0, -1)}${id.endsWith("0") ? "1" : "0"}`;
    expect(matchesKeyId(key, keyId(other))).toBe(false);
    expect(matchesKeyId(key, changed)).toBe(false);
    expect(matchesKeyId(key, "not an id")).toBe(false);
  });
});
