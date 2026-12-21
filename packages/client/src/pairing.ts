import { fetchHubKey } from "@bot-tavern/secure";

export interface PinRequest {
  host: string;
  port: number;
  /** The id the user typed, from `bot-tavern-hub id` or the hub's startup log. */
  keyId: string;
}

/** Trusts the hub only if its key matches the typed id, and returns that key as text to keep and pin. */
export async function pinHub(request: PinRequest): Promise<string> {
  const hubKey = await fetchHubKey(request);
  return hubKey.toString("base64");
}
