import fs from "node:fs";
import path from "node:path";
import { clientKeyId, createIdentity, type Identity, identityFromPrivate } from "@bot-tavern/client";

/** Encrypts with the operating system's keystore. */
export interface SecretBox {
  available(): boolean;
  encrypt(text: string): string;
  decrypt(text: string): string;
}

export class KeystoreError extends Error {}

export interface AppIdentity {
  identity: Identity;
  /** Public; shown to the user, who tells the hub to allow it. */
  id: string;
}

/**
 * This app's own key. The private half is kept encrypted by the system keystore and never leaves the main process; a
 * file that cannot be opened is an error, not a reason to make a new key, because the hub allows keys by id.
 */
export class IdentityStore {
  private cached: AppIdentity | null = null;

  constructor(
    private readonly file: string,
    private readonly box: SecretBox,
  ) {}

  load(): AppIdentity {
    if (this.cached) {
      return this.cached;
    }
    if (!this.box.available()) {
      throw new KeystoreError("this system has no keystore to keep the app's key in, so the app will not use the encrypted port");
    }
    const loaded = fs.existsSync(this.file) ? this.open() : this.create();
    this.cached = { identity: loaded, id: clientKeyId(loaded.publicKey) };
    return this.cached;
  }

  private open(): Identity {
    try {
      const stored = JSON.parse(fs.readFileSync(this.file, "utf-8")) as { privateKey?: string };
      return identityFromPrivate(Buffer.from(this.box.decrypt(stored.privateKey ?? ""), "base64"));
    } catch (error) {
      throw new KeystoreError(
        `cannot open the app's key in ${this.file} (${(error as Error).message}); delete the file to make a new key, then allow the new key id on the hub`,
      );
    }
  }

  private create(): Identity {
    const { identity, privateKey } = createIdentity();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, privateKey: this.box.encrypt(privateKey.toString("base64")) }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    return identity;
  }
}
