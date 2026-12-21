import fs from "node:fs";
import path from "node:path";
import type { Pairing } from "@bot-tavern/client";

/** Encrypts with the operating system's keystore. */
export interface SecretBox {
  available(): boolean;
  encrypt(text: string): string;
  decrypt(text: string): string;
}

export class PairingError extends Error {}

interface Stored {
  hubKey: string;
  token: string;
}

const keyOf = (host: string, port: number) => `${host}:${port}`;

/** The pinned hub key and the client token per hub address. The token is kept encrypted; without a keystore nothing is saved. */
export class PairingStore {
  constructor(
    private readonly file: string,
    private readonly box: SecretBox,
  ) {}

  private read(): Record<string, Stored> {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf-8")) as Record<string, Stored>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {};
      }
      throw new PairingError(`cannot read ${this.file}: ${(error as Error).message}`);
    }
  }

  get(host: string, port: number): Pairing | undefined {
    const stored = this.read()[keyOf(host, port)];
    if (!stored || !this.box.available()) {
      return undefined;
    }
    try {
      return { hubKey: stored.hubKey, token: this.box.decrypt(stored.token) };
    } catch {
      return undefined;
    }
  }

  put(host: string, port: number, pairing: Pairing): void {
    if (!this.box.available()) {
      throw new PairingError("this system has no keystore to keep the pairing token in, so the app will not pair");
    }
    const all = this.read();
    all[keyOf(host, port)] = { hubKey: pairing.hubKey, token: this.box.encrypt(pairing.token) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
