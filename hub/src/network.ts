import {
  CLIENT_NAME,
  ClientStore,
  EnrollmentCodes,
  keyId,
  loadOrCreateKeyPair,
  SecureListener,
} from "@bot-tavern/secure";
import { ERR_INVALID, ERR_NOT_FOUND, HubError } from "./hub.js";
import type { AdminHandlers, HubServer } from "./server.js";

export interface NetworkOptions {
  host: string;
  port: number;
  keyPath: string;
  clientsPath: string;
}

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

/** The hub's encrypted network listener and the pairing commands that go with it. */
export class Network {
  readonly keyId: string;
  readonly clients: ClientStore;
  readonly codes = new EnrollmentCodes();
  port = 0;
  private readonly listener: SecureListener;

  constructor(
    private readonly server: HubServer,
    private readonly options: NetworkOptions,
  ) {
    const staticKey = loadOrCreateKeyPair(options.keyPath);
    this.keyId = keyId(staticKey.publicKey);
    this.clients = new ClientStore(options.clientsPath);
    this.listener = new SecureListener({
      staticKey,
      auth: { clients: this.clients, codes: this.codes },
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

  private admin(): AdminHandlers {
    return {
      pair: ({ client }) => {
        if (typeof client !== "string" || !CLIENT_NAME.test(client)) {
          throw new HubError(ERR_INVALID, "a client name is 1 to 64 letters, digits, dots, dashes or underscores");
        }
        if (this.clients.isActive(client)) {
          throw new HubError(ERR_INVALID, `${client} is already paired; revoke it first`);
        }
        return { ...this.codes.issue(client), keyId: this.keyId, host: this.options.host, port: this.port };
      },
      list_clients: () => ({ clients: this.clients.list() }),
      revoke_client: ({ client }) => {
        if (typeof client !== "string" || !this.clients.revoke(client)) {
          throw new HubError(ERR_NOT_FOUND, "no such paired client");
        }
        this.listener.disconnectClient(client);
        return { revoked: client };
      },
    };
  }
}
