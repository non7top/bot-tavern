import crypto from "node:crypto";

// Keeps a signature made for this login from being valid for anything else.
const CONTEXT = Buffer.from("bot-tavern client auth v1\0");
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A client's long-lived key: the public half is shown and given to the hub, the private half never leaves the client. */
export interface Identity {
  publicKey: Buffer;
  sign(challenge: Buffer): Buffer;
}

function toIdentity(privateKey: crypto.KeyObject): Identity {
  const x = crypto.createPublicKey(privateKey).export({ format: "jwk" }).x;
  return {
    publicKey: Buffer.from(x ?? "", "base64url"),
    sign: (challenge) => crypto.sign(null, Buffer.concat([CONTEXT, challenge]), privateKey),
  };
}

/** `privateKey` is the PKCS8 form, for the client to keep in its keystore. */
export function createIdentity(): { identity: Identity; privateKey: Buffer } {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  return { identity: toIdentity(privateKey), privateKey: privateKey.export({ format: "der", type: "pkcs8" }) };
}

export function identityFromPrivate(pkcs8: Buffer): Identity {
  return toIdentity(crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }));
}

export function verifyProof(publicKey: Buffer, challenge: Buffer, signature: Buffer): boolean {
  if (publicKey.length !== 32) {
    return false;
  }
  try {
    const key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey.toString("base64url") }, format: "jwk" });
    return crypto.verify(null, Buffer.concat([CONTEXT, challenge]), key, signature);
  } catch {
    return false;
  }
}

const group = (plain: string) => plain.replace(/(.{4})(?=.)/g, "$1-");

/** 120 bits of the key's SHA-256 as `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`. Public; the hub's allow list is made of these. */
export function clientKeyId(publicKey: Buffer): string {
  const digest = crypto.createHash("sha256").update(publicKey).digest().subarray(0, 15);
  let bits = 0n;
  for (const byte of digest) {
    bits = (bits << 8n) | BigInt(byte);
  }
  let plain = "";
  for (let i = 23; i >= 0; i--) {
    plain += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  }
  return group(plain);
}

/** The canonical form of a typed or pasted id, or null when it is not one. */
export function normalizeClientKeyId(text: string): string | null {
  const plain = text.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z2-7]{24}$/.test(plain) ? group(plain) : null;
}
