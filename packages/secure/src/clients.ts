import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CLIENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;

interface Entry {
  name: string;
  tokenHash: string;
  createdAt: number;
  revokedAt?: number;
}

export interface ClientInfo {
  name: string;
  createdAt: number;
  revokedAt?: number;
}

const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/**
 * Paired clients. Only a hash of each 256-bit token is stored. Revoking keeps the row, so the history of who was
 * paired survives, but a revoked token no longer verifies.
 */
export class ClientStore {
  private entries: Entry[];

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.entries = this.load();
  }

  /** Mints the token. The caller hands it to the client once; it cannot be read back. */
  enroll(name: string): string {
    if (!CLIENT_NAME.test(name)) {
      throw new Error("a client name is 1 to 64 letters, digits, dots, dashes or underscores");
    }
    if (this.active(name)) {
      throw new Error(`${name} is already paired; revoke it first`);
    }
    const token = crypto.randomBytes(32).toString("base64url");
    this.entries.push({ name, tokenHash: hash(token), createdAt: this.now() });
    this.save();
    return token;
  }

  verify(name: string, token: string): boolean {
    const entry = this.active(name);
    const given = Buffer.from(hash(token), "hex");
    // Hash a decoy for an unknown name too, so the lookup does not change how long a refusal takes.
    const wanted = Buffer.from(entry?.tokenHash ?? hash("no such client"), "hex");
    return crypto.timingSafeEqual(given, wanted) && entry !== undefined;
  }

  revoke(name: string): boolean {
    const entry = this.active(name);
    if (!entry) {
      return false;
    }
    entry.revokedAt = this.now();
    this.save();
    return true;
  }

  list(): ClientInfo[] {
    return this.entries.map(({ name, createdAt, revokedAt }) => ({ name, createdAt, ...(revokedAt ? { revokedAt } : {}) }));
  }

  isActive(name: string): boolean {
    return this.active(name) !== undefined;
  }

  private active(name: string): Entry | undefined {
    return this.entries.find((entry) => entry.name === name && entry.revokedAt === undefined);
  }

  private load(): Entry[] {
    if (!fs.existsSync(this.file)) {
      return [];
    }
    if (fs.statSync(this.file).mode & 0o077) {
      throw new Error(`${this.file} is readable by other users; run chmod 600 on it`);
    }
    const parsed = JSON.parse(fs.readFileSync(this.file, "utf-8")) as { clients?: Entry[] };
    if (!Array.isArray(parsed.clients)) {
      throw new Error(`${this.file} is not a client list`);
    }
    return parsed.clients;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, clients: this.entries }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }
}
