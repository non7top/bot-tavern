import crypto from "node:crypto";
import { clientKeyId, verifyProof } from "./identity.js";
import { CLIENT_NAME, type AllowedKeys } from "./keys.js";

export interface AuthDeps {
  keys: AllowedKeys;
  /** A client proved it owns this key, but the key is not on the allow list. */
  onUnknownKey?(id: string, name: string | undefined, address: string): void;
}

/** Pre-auth lines are tiny; a longer one is not a client. */
export const AUTH_MAX_LINE = 4096;

/** Every refusal reads the same, so a caller learns nothing about which part was wrong. */
export const DENIED = JSON.stringify({ auth: "denied" });

/** Only sent to a client that proved it holds the key, so it learns about its own key and nothing else. */
export const UNKNOWN_KEY = JSON.stringify({ auth: "denied", reason: "unknown key" });

export const OK = JSON.stringify({ auth: "ok" });

export function helloLine(publicKey: Buffer, name: string | undefined): string {
  return JSON.stringify({ auth: { key: publicKey.toString("base64"), ...(name ? { name } : {}) } });
}

export function proofLine(signature: Buffer): string {
  return JSON.stringify({ proof: signature.toString("base64") });
}

export function parseChallenge(line: string): Buffer | null {
  try {
    const { challenge } = JSON.parse(line) as { challenge?: unknown };
    return typeof challenge === "string" ? Buffer.from(challenge, "base64") : null;
  } catch {
    return null;
  }
}

export function parseReply(line: string): { ok: true } | { ok: false; unknownKey: boolean } {
  try {
    const reply = JSON.parse(line) as { auth?: unknown; reason?: unknown };
    if (reply.auth === "ok") {
      return { ok: true };
    }
    return { ok: false, unknownKey: reply.reason === "unknown key" };
  } catch {
    return { ok: false, unknownKey: false };
  }
}

export type AuthStep =
  | { kind: "send"; line: string }
  | { kind: "accepted"; id: string; name?: string; reply: string }
  | { kind: "refused"; line: string };

/**
 * The hub's side of one login: the client names its key, the hub sends a fresh random challenge, and the client signs
 * it. Only the owner of the key can answer, and a recorded answer is useless on the next connection.
 */
export class ServerAuth {
  private key: Buffer | null = null;
  private name: string | undefined;
  private challenge: Buffer | null = null;

  constructor(
    private readonly deps: AuthDeps,
    private readonly address: string,
  ) {}

  handle(line: string): AuthStep {
    let frame: { auth?: { key?: unknown; name?: unknown }; proof?: unknown };
    try {
      frame = JSON.parse(line) as typeof frame;
    } catch {
      return { kind: "refused", line: DENIED };
    }
    if (!this.challenge) {
      const key = typeof frame.auth?.key === "string" ? Buffer.from(frame.auth.key, "base64") : null;
      if (key?.length !== 32) {
        return { kind: "refused", line: DENIED };
      }
      const name = frame.auth?.name;
      this.key = key;
      this.name = typeof name === "string" && CLIENT_NAME.test(name) ? name : undefined;
      this.challenge = crypto.randomBytes(32);
      return { kind: "send", line: JSON.stringify({ challenge: this.challenge.toString("base64") }) };
    }
    const signature = typeof frame.proof === "string" ? Buffer.from(frame.proof, "base64") : null;
    if (!this.key || !signature || !verifyProof(this.key, this.challenge, signature)) {
      return { kind: "refused", line: DENIED };
    }
    const id = clientKeyId(this.key);
    if (!this.deps.keys.isAllowed(id)) {
      this.deps.onUnknownKey?.(id, this.name, this.address);
      return { kind: "refused", line: UNKNOWN_KEY };
    }
    return { kind: "accepted", id, ...(this.name ? { name: this.name } : {}), reply: OK };
  }
}
