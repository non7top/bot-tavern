import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { generateKeyPair } from "noise-nk";
import { afterEach } from "vitest";
import { connectClient } from "../src/client.js";
import { clientKeyId, createIdentity, type Identity } from "../src/identity.js";
import { AllowedKeys } from "../src/keys.js";
import type { SecureChannel } from "../src/link.js";
import { SecureListener, type SecureListenerOptions } from "../src/server.js";

export const HOST = "127.0.0.1";

const cleanup: (() => Promise<void> | void)[] = [];
export const onCleanup = (fn: () => Promise<void> | void) => cleanup.push(fn);

/** Call once at the top of a test file. */
export function useCleanup(): void {
  afterEach(async () => {
    while (cleanup.length) {
      await cleanup.pop()?.();
    }
  });
}

export interface Seen {
  lines: string[];
  closes: string[];
  channels: SecureChannel[];
  clients: string[];
}

export async function startHub(extra: Partial<SecureListenerOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secure-hub-"));
  onCleanup(() => fs.rmSync(dir, { recursive: true, force: true }));
  const staticKey = generateKeyPair();
  const keys = new AllowedKeys(path.join(dir, "allowed.json"));
  const unknown: { id: string; name: string | undefined }[] = [];
  const seen: Seen = { lines: [], closes: [], channels: [], clients: [] };
  const listener = new SecureListener({
    staticKey,
    auth: { keys, onUnknownKey: (id, name) => unknown.push({ id, name }) },
    onChannel: (channel, peer) => {
      seen.channels.push(channel);
      seen.clients.push(peer.client);
      return { onLine: (line) => seen.lines.push(line), onClose: (reason) => seen.closes.push(reason) };
    },
    ...extra,
  });
  const port = await listener.listen(0, HOST);
  onCleanup(() => listener.close());
  return { staticKey, seen, port, keys, unknown, listener, dir };
}

export type Hub = Awaited<ReturnType<typeof startHub>>;

export async function until(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A new client key; `allowed` puts it on the hub's allow list straight away. */
export function newClient(hub: Pick<Hub, "keys">, allowed = true): { identity: Identity; id: string } {
  const { identity } = createIdentity();
  const id = clientKeyId(identity.publicKey);
  if (allowed) {
    hub.keys.allow(id);
  }
  return { identity, id };
}

/** An allowed client: puts a fresh key on the hub's list, then connects with it. */
export async function connect(hub: Pick<Hub, "staticKey" | "keys">, port: number, name = "laptop") {
  const lines: string[] = [];
  const closes: string[] = [];
  const { identity, id } = newClient(hub);
  const channel = await connectClient(
    { host: HOST, port, hubKey: hub.staticKey.publicKey, identity, name },
    { onLine: (line) => lines.push(line), onClose: (reason) => closes.push(reason) },
  );
  onCleanup(() => channel.close());
  return { channel, lines, closes, id, identity };
}

/** A TCP relay that records every byte and can change the hub-to-client stream. */
export async function relay(targetPort: number, tamper?: (chunk: Buffer, index: number) => Buffer) {
  const toHub: Buffer[] = [];
  const toClient: Buffer[] = [];
  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, HOST);
    client.on("data", (chunk) => {
      toHub.push(chunk);
      upstream.write(chunk);
    });
    upstream.on("data", (chunk) => {
      toClient.push(chunk);
      client.write(tamper ? tamper(chunk, toClient.length - 1) : chunk);
    });
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
    client.on("error", () => client.destroy());
    upstream.on("error", () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, HOST, () => resolve()));
  onCleanup(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { port: (server.address() as net.AddressInfo).port, toHub, toClient };
}
