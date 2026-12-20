import net from "node:net";
import { generateKeyPair, keyId } from "noise-nk";
import { afterEach, describe, expect, it } from "vitest";
import { connectSecure, fetchHubKey } from "./client.js";
import type { SecureChannel } from "./link.js";
import { SecureListener, type SecureListenerOptions } from "./server.js";

const HOST = "127.0.0.1";
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length) {
    await cleanup.pop()?.();
  }
});

interface Seen {
  lines: string[];
  closes: string[];
  channels: SecureChannel[];
}

async function startHub(extra: Partial<SecureListenerOptions> = {}) {
  const staticKey = generateKeyPair();
  const seen: Seen = { lines: [], closes: [], channels: [] };
  const listener = new SecureListener({
    staticKey,
    onChannel: (channel) => {
      seen.channels.push(channel);
      return { onLine: (line) => seen.lines.push(line), onClose: (reason) => seen.closes.push(reason) };
    },
    ...extra,
  });
  const port = await listener.listen(0, HOST);
  cleanup.push(() => listener.close());
  return { staticKey, seen, port };
}

async function until(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function connect(hub: { staticKey: { publicKey: Buffer }; port: number }, port = hub.port) {
  const lines: string[] = [];
  const closes: string[] = [];
  const channel = await connectSecure(
    { host: HOST, port, hubKey: hub.staticKey.publicKey },
    { onLine: (line) => lines.push(line), onClose: (reason) => closes.push(reason) },
  );
  cleanup.push(() => channel.close());
  return { channel, lines, closes };
}

/** A TCP relay that records every byte and can change the hub-to-client stream. */
async function relay(targetPort: number, tamper?: (chunk: Buffer, index: number) => Buffer) {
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
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { port: (server.address() as net.AddressInfo).port, toHub, toClient };
}

describe("pairing step 1: the typed key id", () => {
  it("returns the hub's key when the id matches", async () => {
    const hub = await startHub();
    const key = await fetchHubKey({ host: HOST, port: hub.port, keyId: keyId(hub.staticKey.publicKey) });
    expect(key.equals(hub.staticKey.publicKey)).toBe(true);
  });

  it("accepts the id typed in lower case without dashes", async () => {
    const hub = await startHub();
    const typed = keyId(hub.staticKey.publicKey).replaceAll("-", "").toLowerCase();
    await expect(fetchHubKey({ host: HOST, port: hub.port, keyId: typed })).resolves.toBeInstanceOf(Buffer);
  });

  it("rejects a hub whose key has a different id", async () => {
    const hub = await startHub();
    const impostorId = keyId(generateKeyPair().publicKey);
    await expect(fetchHubKey({ host: HOST, port: hub.port, keyId: impostorId })).rejects.toThrow(/does not match/);
  });

  it("rejects a man in the middle that substitutes its own key", async () => {
    const real = generateKeyPair();
    const attacker = await startHub();
    await expect(fetchHubKey({ host: HOST, port: attacker.port, keyId: keyId(real.publicKey) })).rejects.toThrow(/does not match/);
  });

  it("rejects text that is not an id", async () => {
    const hub = await startHub();
    await expect(fetchHubKey({ host: HOST, port: hub.port, keyId: "nonsense" })).rejects.toThrow();
  });
});

describe("the encrypted channel", () => {
  it("carries lines both ways", async () => {
    const hub = await startHub();
    const client = await connect(hub);
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    client.channel.write('{"jsonrpc":"2.0","id":1,"method":"list_rooms"}');
    await until(() => hub.seen.lines.length === 1, "the line at the hub");
    expect(hub.seen.lines).toEqual(['{"jsonrpc":"2.0","id":1,"method":"list_rooms"}']);
    hub.seen.channels[0]?.write('{"id":1,"result":[]}');
    await until(() => client.lines.length === 1, "the reply at the client");
    expect(client.lines).toEqual(['{"id":1,"result":[]}']);
  });

  it("splits one line across many frames and puts it back together", async () => {
    const hub = await startHub();
    const client = await connect(hub);
    const big = `${"x".repeat(300_000)}\u00e9\u4e2d${"y".repeat(70_000)}`;
    client.channel.write(big);
    client.channel.write("after");
    await until(() => hub.seen.lines.length === 2, "both lines");
    expect(hub.seen.lines).toEqual([big, "after"]);
  });

  it("keeps lines in order when the hub writes straight after the handshake", async () => {
    const hub = await startHub();
    const staticKey = hub.staticKey;
    const client = await connect({ staticKey, port: hub.port });
    hub.seen.channels[0]?.write("first");
    hub.seen.channels[0]?.write("second");
    await until(() => client.lines.length === 2, "two lines");
    expect(client.lines).toEqual(["first", "second"]);
  });

  it("shows nothing readable on the wire", async () => {
    const hub = await startHub();
    const proxy = await relay(hub.port);
    const client = await connect(hub, proxy.port);
    const secret = "SECRET-MARKER-needle-12345";
    client.channel.write(`{"method":"send_message","params":{"text":"${secret}"}}`);
    await until(() => hub.seen.lines.length === 1, "the line");
    hub.seen.channels[0]?.write(`{"result":"${secret}"}`);
    await until(() => client.lines.length === 1, "the reply");
    const wire = Buffer.concat([...proxy.toHub, ...proxy.toClient]);
    expect(wire.includes("SECRET-MARKER")).toBe(false);
    expect(wire.includes("send_message")).toBe(false);
  });

  it("refuses a hub that does not hold the pinned key", async () => {
    const hub = await startHub();
    const other = generateKeyPair();
    await expect(connectSecure({ host: HOST, port: hub.port, hubKey: other.publicKey }, { onLine: () => undefined, onClose: () => undefined })).rejects.toThrow(/pinned key/);
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("ends the channel when a ciphertext byte is flipped", async () => {
    const hub = await startHub();
    const proxy = await relay(hub.port, (chunk, index) => {
      if (index === 0) {
        return chunk;
      }
      const copy = Buffer.from(chunk);
      copy[copy.length - 1] = (copy[copy.length - 1] ?? 0) ^ 1;
      return copy;
    });
    const client = await connect(hub, proxy.port);
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    hub.seen.channels[0]?.write("tampered in transit");
    await until(() => client.closes.length === 1, "the client to drop the channel");
    expect(client.lines).toEqual([]);
  });

  it("ends the channel when frames are replayed", async () => {
    const hub = await startHub();
    const proxy = await relay(hub.port, (chunk, index) => (index === 0 ? chunk : Buffer.concat([chunk, chunk])));
    const client = await connect(hub, proxy.port);
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    hub.seen.channels[0]?.write("replayed");
    await until(() => client.closes.length === 1, "the replay to be refused");
    expect(client.lines).toEqual(["replayed"]);
  });

  it("reports the close to both sides", async () => {
    const hub = await startHub();
    const client = await connect(hub);
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    client.channel.close();
    await until(() => hub.seen.closes.length === 1, "the hub to see the close");
    expect(client.closes).toHaveLength(1);
  });
});

describe("hostile connections", () => {
  it("drops a connection that sends garbage and keeps serving", async () => {
    const hub = await startHub();
    const bad = net.connect(hub.port, HOST);
    bad.on("error", () => undefined);
    bad.write(Buffer.from([0, 5, 9, 9, 9, 9, 9]));
    await new Promise<void>((resolve) => bad.once("close", () => resolve()));
    const client = await connect(hub);
    client.channel.write("still works");
    await until(() => hub.seen.lines.length === 1, "the line");
  });

  it("drops a handshake whose first message was made for another key", async () => {
    const hub = await startHub();
    const other = generateKeyPair();
    await expect(connectSecure({ host: HOST, port: hub.port, hubKey: other.publicKey }, { onLine: () => undefined, onClose: () => undefined })).rejects.toThrow();
    const client = await connect(hub);
    expect(client.channel).toBeDefined();
  });

  it("drops a connection that never finishes the handshake", async () => {
    const hub = await startHub({ handshakeTimeoutMs: 100 });
    const idle = net.connect(hub.port, HOST);
    idle.on("error", () => undefined);
    await new Promise<void>((resolve) => idle.once("close", () => resolve()));
    expect(idle.destroyed).toBe(true);
  });

  it("refuses connections beyond the pending limit, and frees the slot when one ends", async () => {
    const hub = await startHub({ maxPending: 2, handshakeTimeoutMs: 60_000 });
    const open = (): net.Socket => {
      const socket = net.connect(hub.port, HOST);
      socket.on("error", () => undefined);
      cleanup.push(() => {
        socket.destroy();
      });
      return socket;
    };
    const a = open();
    const b = open();
    await new Promise<void>((resolve) => b.once("connect", () => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const c = open();
    await new Promise<void>((resolve) => c.once("close", () => resolve()));
    expect(a.destroyed).toBe(false);
    a.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const client = await connect(hub);
    expect(client.channel).toBeDefined();
  });
});
