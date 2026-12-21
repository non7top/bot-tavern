import fs from "node:fs";
import path from "node:path";
import { normalizeClientKeyId } from "./identity.js";

/** A label for a client in lists and logs. It is never used to decide anything. */
export const CLIENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;

interface Entry {
  id: string;
  name?: string;
  addedAt: number;
  revokedAt?: number;
}

export interface AllowedKey {
  id: string;
  name?: string;
  addedAt: number;
  revokedAt?: number;
}

/**
 * The keys that may connect, by key id. Revoking keeps the row, so the history survives, but a revoked key no longer
 * gets in. Allowing a revoked key again adds a new row.
 */
export class AllowedKeys {
  private entries: Entry[];

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.entries = this.load();
  }

  /** Returns the canonical id. Allowing an id that is already allowed changes nothing. */
  allow(typedId: string, name?: string): string {
    const id = normalizeClientKeyId(typedId);
    if (!id) {
      throw new Error("a key id is 24 letters and digits, like ABCD-EFGH-IJKL-MNOP-QRST-2345");
    }
    if (name !== undefined && !CLIENT_NAME.test(name)) {
      throw new Error("a client name is 1 to 64 letters, digits, dots, dashes or underscores");
    }
    if (!this.active(id)) {
      this.entries.push({ id, ...(name ? { name } : {}), addedAt: this.now() });
      this.save();
    }
    return id;
  }

  isAllowed(id: string): boolean {
    return this.active(id) !== undefined;
  }

  revoke(typedId: string): string | null {
    const id = normalizeClientKeyId(typedId);
    const entry = id ? this.active(id) : undefined;
    if (!id || !entry) {
      return null;
    }
    entry.revokedAt = this.now();
    this.save();
    return id;
  }

  list(): AllowedKey[] {
    return this.entries.map(({ id, name, addedAt, revokedAt }) => ({
      id,
      ...(name ? { name } : {}),
      addedAt,
      ...(revokedAt ? { revokedAt } : {}),
    }));
  }

  private active(id: string): Entry | undefined {
    return this.entries.find((entry) => entry.id === id && entry.revokedAt === undefined);
  }

  private load(): Entry[] {
    if (!fs.existsSync(this.file)) {
      return [];
    }
    if (fs.statSync(this.file).mode & 0o077) {
      throw new Error(`${this.file} is readable by other users; run chmod 600 on it`);
    }
    const parsed = JSON.parse(fs.readFileSync(this.file, "utf-8")) as { keys?: Entry[] };
    if (!Array.isArray(parsed.keys)) {
      throw new Error(`${this.file} is not a list of allowed keys`);
    }
    return parsed.keys;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, keys: this.entries }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }
}
