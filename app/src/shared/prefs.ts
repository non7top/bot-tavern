import { MAX_RULES_LENGTH } from "@bot-tavern/protocol";

/** The user's own choices about how the hub treats the room. The app keeps them and sends them to the hub on every connect. */
export interface Prefs {
  /** Text the agents are given as the room rules; null means the hub's built-in rules. */
  rules: string | null;
  /** A message aimed at someone else waits for the agent's next message instead of waking it. */
  batchUnaddressed: boolean;
}

export const DEFAULT_PREFS: Prefs = { rules: null, batchUnaddressed: false };

export class PrefsError extends Error {}

export function parsePrefs(raw: unknown): Prefs {
  if (typeof raw !== "object" || raw === null) {
    throw new PrefsError("preferences must be an object");
  }
  const { rules = null, batchUnaddressed = false } = raw as Record<string, unknown>;
  if (typeof batchUnaddressed !== "boolean") {
    throw new PrefsError("batchUnaddressed must be true or false");
  }
  if (rules === null) {
    return { rules: null, batchUnaddressed };
  }
  if (typeof rules !== "string" || rules.trim() === "") {
    throw new PrefsError("the rules must be text, or null for the built-in rules");
  }
  const text = rules.trim();
  if (text.length > MAX_RULES_LENGTH) {
    throw new PrefsError(`the rules are limited to ${MAX_RULES_LENGTH} characters`);
  }
  return { rules: text, batchUnaddressed };
}
