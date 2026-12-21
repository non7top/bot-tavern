import { describe, expect, it } from "vitest";
import { clientKeyId, createIdentity, identityFromPrivate, normalizeClientKeyId, verifyProof } from "./identity.js";

describe("identity", () => {
  it("signs a challenge that verifies with the public key and with nothing else", () => {
    const { identity } = createIdentity();
    const other = createIdentity().identity;
    const challenge = Buffer.from("a challenge");
    const proof = identity.sign(challenge);
    expect(verifyProof(identity.publicKey, challenge, proof)).toBe(true);
    expect(verifyProof(identity.publicKey, Buffer.from("another challenge"), proof)).toBe(false);
    expect(verifyProof(other.publicKey, challenge, proof)).toBe(false);
    expect(verifyProof(identity.publicKey, challenge, Buffer.alloc(64))).toBe(false);
  });

  it("refuses a public key of the wrong length instead of throwing", () => {
    expect(verifyProof(Buffer.alloc(5), Buffer.from("c"), Buffer.alloc(64))).toBe(false);
  });

  it("comes back from its private half with the same public key", () => {
    const { identity, privateKey } = createIdentity();
    const again = identityFromPrivate(privateKey);
    expect(again.publicKey.equals(identity.publicKey)).toBe(true);
    expect(verifyProof(identity.publicKey, Buffer.from("c"), again.sign(Buffer.from("c")))).toBe(true);
  });
});

describe("clientKeyId", () => {
  it("is six groups of four, the same every time for one key, and different between keys", () => {
    const { identity } = createIdentity();
    const id = clientKeyId(identity.publicKey);
    expect(id).toMatch(/^([A-Z2-7]{4}-){5}[A-Z2-7]{4}$/);
    expect(clientKeyId(identity.publicKey)).toBe(id);
    expect(clientKeyId(createIdentity().identity.publicKey)).not.toBe(id);
  });
});

describe("normalizeClientKeyId", () => {
  const id = "ABCD-EFGH-IJKL-MNOP-QRST-2345";

  it("accepts the printed form, lower case, spaces and no dashes", () => {
    expect(normalizeClientKeyId(id)).toBe(id);
    expect(normalizeClientKeyId(id.toLowerCase())).toBe(id);
    expect(normalizeClientKeyId(id.replaceAll("-", " "))).toBe(id);
    expect(normalizeClientKeyId(id.replaceAll("-", ""))).toBe(id);
  });

  it("refuses anything that is not 24 letters and digits of the alphabet", () => {
    expect(normalizeClientKeyId("ABCD-EFGH")).toBeNull();
    expect(normalizeClientKeyId("ABCD-EFGH-IJKL-MNOP-QRST-2341")).toBeNull();
    expect(normalizeClientKeyId("")).toBeNull();
  });
});
