import type { ClientStore } from "./clients.js";
import type { EnrollmentCodes } from "./codes.js";

/** The first line on a new channel. Both forms name the client; no other line is accepted before it. */
export type Credentials = { client: string; token: string } | { client: string; code: string };

export interface AuthDeps {
  clients: ClientStore;
  codes: EnrollmentCodes;
}

/** Pre-auth lines are tiny; a longer one is not a client. */
export const AUTH_MAX_LINE = 4096;

/** Every refusal reads the same, so a caller learns nothing about which part was wrong. */
export const DENIED = JSON.stringify({ auth: "denied" });

export function authLine(credentials: Credentials): string {
  return JSON.stringify({ auth: credentials });
}

export function parseReply(line: string): { ok: true; token?: string } | { ok: false } {
  try {
    const reply = JSON.parse(line) as { auth?: unknown; token?: unknown };
    if (reply.auth === "ok") {
      return { ok: true, ...(typeof reply.token === "string" ? { token: reply.token } : {}) };
    }
  } catch {
    // falls through to a refusal
  }
  return { ok: false };
}

/** Checks the first line of a channel. A null result means refuse. */
export function checkAuth(line: string, deps: AuthDeps): { client: string; reply: string } | null {
  let credentials: { client?: unknown; token?: unknown; code?: unknown };
  try {
    credentials = (JSON.parse(line) as { auth?: typeof credentials }).auth ?? {};
  } catch {
    return null;
  }
  if (typeof credentials !== "object" || credentials === null || typeof credentials.client !== "string") {
    return null;
  }
  const client = credentials.client;
  if (typeof credentials.token === "string") {
    return deps.clients.verify(client, credentials.token) ? { client, reply: JSON.stringify({ auth: "ok" }) } : null;
  }
  if (typeof credentials.code === "string") {
    if (deps.clients.isActive(client) || !deps.codes.redeem(client, credentials.code)) {
      return null;
    }
    try {
      return { client, reply: JSON.stringify({ auth: "ok", token: deps.clients.enroll(client) }) };
    } catch {
      return null;
    }
  }
  return null;
}
