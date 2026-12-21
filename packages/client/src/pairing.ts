import { connectClient, fetchHubKey } from "@bot-tavern/secure";

export interface PairRequest {
  host: string;
  port: number;
  /** The id the user typed, from `bot-tavern-hub id` or `pair` on the hub. */
  keyId: string;
  client: string;
  /** The one-time code from `bot-tavern-hub pair`. */
  code: string;
}

/** What to keep for later connections: the pinned hub key and this client's token, both as text. */
export interface Pairing {
  hubKey: string;
  token: string;
}

/** Trusts the hub only if its key matches the typed id, then spends the code for a token. */
export async function pairWithHub(request: PairRequest): Promise<Pairing> {
  const hubKey = await fetchHubKey({ host: request.host, port: request.port, keyId: request.keyId });
  const { channel, token } = await connectClient(
    { host: request.host, port: request.port, hubKey, client: request.client, code: request.code },
    { onLine: () => undefined, onClose: () => undefined },
  );
  channel.close();
  return { hubKey: hubKey.toString("base64"), token };
}
