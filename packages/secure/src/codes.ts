import crypto from "node:crypto";

// Crockford base32, the same alphabet as the hub key id.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 8;

export interface IssuedCode {
  code: string;
  expiresAt: number;
}

export interface EnrollmentOptions {
  ttlMs?: number;
  /** Wrong tries before the code dies. */
  attempts?: number;
  now?: () => number;
}

function normalize(text: string): string | null {
  const squeezed = text
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return squeezed.length === CODE_CHARS && [...squeezed].every((ch) => ALPHABET.includes(ch)) ? squeezed : null;
}

/**
 * One-time codes for pairing a new client. They live in memory only, so a hub restart cancels them. A short code is
 * safe because it is only ever sent inside a channel whose server is already verified, so nobody can capture it for
 * offline guessing; the limits below bound online guessing to 3 tries in 40 bits.
 */
export class EnrollmentCodes {
  private readonly pending = new Map<string, { code: string; expiresAt: number; attemptsLeft: number }>();
  private readonly ttlMs: number;
  private readonly attempts: number;
  private readonly now: () => number;

  constructor(options: EnrollmentOptions = {}) {
    this.ttlMs = options.ttlMs ?? 5 * 60 * 1000;
    this.attempts = options.attempts ?? 3;
    this.now = options.now ?? Date.now;
  }

  /** A new code replaces any earlier one for the same client name. */
  issue(client: string): IssuedCode {
    let raw = "";
    for (const byte of crypto.randomBytes(CODE_CHARS)) {
      raw += ALPHABET[byte & 31];
    }
    const expiresAt = this.now() + this.ttlMs;
    this.pending.set(client, { code: raw, expiresAt, attemptsLeft: this.attempts });
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt };
  }

  /** One try. True spends the code; a wrong try counts even when the text is malformed. */
  redeem(client: string, typed: string): boolean {
    const entry = this.pending.get(client);
    if (!entry) {
      return false;
    }
    if (this.now() >= entry.expiresAt) {
      this.pending.delete(client);
      return false;
    }
    entry.attemptsLeft--;
    const given = normalize(typed);
    if (given !== null && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(entry.code))) {
      this.pending.delete(client);
      return true;
    }
    if (entry.attemptsLeft <= 0) {
      this.pending.delete(client);
    }
    return false;
  }

  cancel(client: string): void {
    this.pending.delete(client);
  }
}
