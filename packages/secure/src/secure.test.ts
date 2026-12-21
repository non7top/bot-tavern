import net from "node:net";
import { generateKeyPair, keyId } from "noise-nk";
import { describe, expect, it } from "vitest";
import { connect, HOST, onCleanup, relay, startHub, until, useCleanup } from "../test/support.js";
import { connectSecure, fetchHubKey } from "./client.js";

useCleanup();

const none = { onLine: () => undefined, onClose: () => undefined };

describe("trusting a hub by its typed key id", () => {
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
    const client = await connect(hub, hub.port);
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
    const client = await connect(hub, hub.port);
    const big = `${"x".repeat(300_000)}\u00e9\u4e2d${"y".repeat(70_000)}`;
    client.channel.write(big);
    client.channel.write("after");
    await until(() => hub.seen.lines.length === 2, "both lines");
    expect(hub.seen.lines).toEqual([big, "after"]);
  });

  it("keeps lines in order when the hub writes straight after the handshake", async () => {
    const hub = await startHub();
    const client = await connect(hub, hub.port);
    hub.seen.channels[0]?.write("first");
    hub.seen.channels[0]?.write("second");
    await until(() => client.lines.length === 2, "two lines");
    expect(client.lines).toEqual(["first", "second"]);
  });

  it("shows nothing readable on the wire, the client's key included", async () => {
    const hub = await startHub();
    const proxy = await relay(hub.port);
    const client = await connect(hub, proxy.port, "wire-check");
    const secret = "SECRET-MARKER-needle-12345";
    client.channel.write(`{"method":"send_message","params":{"text":"${secret}"}}`);
    await until(() => hub.seen.lines.length === 1, "the line");
    hub.seen.channels[0]?.write(`{"result":"${secret}"}`);
    await until(() => client.lines.length === 1, "the reply");
    const wire = Buffer.concat([...proxy.toHub, ...proxy.toClient]);
    for (const needle of ["SECRET-MARKER", "send_message", "wire-check", "challenge", client.identity.publicKey.toString("base64")]) {
      expect(wire.includes(needle)).toBe(false);
    }
  });

  it("refuses a hub that does not hold the pinned key", async () => {
    const hub = await startHub();
    const other = generateKeyPair();
    await expect(connectSecure({ host: HOST, port: hub.port, hubKey: other.publicKey }, none)).rejects.toThrow(/pinned key/);
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("ends the channel when a ciphertext byte is flipped", async () => {
    const hub = await startHub();
    // Chunk 0 is the handshake reply, 1 the challenge and 2 the login reply; later ones are tampered.
    const proxy = await relay(hub.port, (chunk, index) => {
      if (index < 3) {
        return chunk;
      }
      const copy = Buffer.from(chunk);
      copy[copy.length - 1] = (copy[copy.length - 1] ?? 0) ^ 1;
      return copy;
    });
    const client = await connect(hub, proxy.port);
    hub.seen.channels[0]?.write("tampered in transit");
    await until(() => client.closes.length === 1, "the client to drop the channel");
    expect(client.lines).toEqual([]);
  });

  it("ends the channel when a frame is replayed", async () => {
    const hub = await startHub();
    const proxy = await relay(hub.port, (chunk, index) => (index < 3 ? chunk : Buffer.concat([chunk, chunk])));
    const client = await connect(hub, proxy.port);
    hub.seen.channels[0]?.write("replayed");
    await until(() => client.closes.length === 1, "the replay to be refused");
    expect(client.lines).toEqual(["replayed"]);
  });

  it("reports the close to both sides", async () => {
    const hub = await startHub();
    const client = await connect(hub, hub.port);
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
    const client = await connect(hub, hub.port);
    client.channel.write("still works");
    await until(() => hub.seen.lines.length === 1, "the line");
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
      onCleanup(() => {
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
    const client = await connect(hub, hub.port);
    expect(client.channel).toBeDefined();
  });
});
