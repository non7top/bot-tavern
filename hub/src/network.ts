import { AllowedKeys, keyId, loadOrCreateKeyPair, SecureListener } from "@bot-tavern/secure";
import { ERR_INVALID, ERR_NOT_FOUND, HubError } from "./hub.js";
import type { AdminHandlers, HubServer } from "./server.js";

export interface NetworkOptions {
  host: string;
  port: number;
  keyPath: string;
  /** The file of allowed client keys. */
  clientsPath: string;
  /** An app proved it holds a key that is not on the allow list. Called at most once a minute per key. */
  onUnknownClient?(id: string, name: string | undefined, address: string): void;
}

const UNKNOWN_LOG_INTERVAL_MS = 60_000;

/** `host:port` or `[v6]:port`. The host is required: there is no default that binds every interface. */
export function parseListen(text: string): { host: string; port: number } {
  const cut = text.lastIndexOf(":");
  const host = cut > 0 ? text.slice(0, cut).replace(/^\[(.*)\]$/, "$1") : "";
  const portText = text.slice(cut + 1);
  const port = cut > 0 && /^\d+$/.test(portText) ? Number(portText) : Number.NaN;
  if (!host || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`--listen needs HOST:PORT, for example 127.0.0.1:7777 (got ${text})`);
  }
  return { host, port };
}

/** The hub's encrypted network listener and the commands that manage which client keys may use it. */
export class Network {
  readonly keyId: string;
  readonly keys: AllowedKeys;
  port = 0;
  private readonly listener: SecureListener;
  private readonly reported = new Map<string, number>();

  constructor(
    private readonly server: HubServer,
    private readonly options: NetworkOptions,
  ) {
    const staticKey = loadOrCreateKeyPair(options.keyPath);
    this.keyId = keyId(staticKey.publicKey);
    this.keys = new AllowedKeys(options.clientsPath);
    this.listener = new SecureListener({
      staticKey,
      auth: { keys: this.keys, onUnknownKey: (id, name, address) => this.unknownKey(id, name, address) },
      onChannel: (channel) => {
        const session = this.server.attach((line) => channel.write(line), false);
        return { onLine: session.onLine, onClose: () => session.onClose() };
      },
    });
  }

  async start(): Promise<void> {
    this.port = await this.listener.listen(this.options.port, this.options.host);
    this.server.setAdmin(this.admin());
  }

  stop(): Promise<void> {
    return this.listener.close();
  }

  private unknownKey(id: string, name: string | undefined, address: string): void {
    const now = Date.now();
    if (now - (this.reported.get(id) ?? 0) < UNKNOWN_LOG_INTERVAL_MS) {
      return;
    }
    this.reported.set(id, now);
    this.options.onUnknownClient?.(id, name, address);
  }

  private admin(): AdminHandlers {
    return {
      allow_client: ({ id, name }) => {
        if (typeof id !== "string" || (name !== undefined && typeof name !== "string")) {
          throw new HubError(ERR_INVALID, "allow_client needs a key id and optionally a name");
        }
        try {
          return { id: this.keys.allow(id, name) };
        } catch (error) {
          throw new HubError(ERR_INVALID, error instanceof Error ? error.message : String(error));
        }
      },
      list_clients: () => ({ clients: this.keys.list() }),
      revoke_client: ({ id }) => {
        const revoked = typeof id === "string" ? this.keys.revoke(id) : null;
        if (!revoked) {
          throw new HubError(ERR_NOT_FOUND, "no such allowed key");
        }
        this.listener.disconnectClient(revoked);
        return { revoked };
      },
    };
  }
}
