import { describe, expect, it } from "vitest";
import { connect, HOST, newClient, startHub, until, useCleanup } from "../test/support.js";
import { helloLine, parseChallenge, proofLine } from "./auth.js";
import { connectClient, connectSecure } from "./client.js";
import { clientKeyId, createIdentity } from "./identity.js";

useCleanup();

const none = { onLine: () => undefined, onClose: () => undefined };

/** Speaks the login by hand, so a test can send what a client library never would. */
async function raw(hub: Awaited<ReturnType<typeof startHub>>) {
  const lines: string[] = [];
  const closes: string[] = [];
  const channel = await connectSecure(
    { host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey },
    { onLine: (line) => lines.push(line), onClose: (reason) => closes.push(reason) },
  );
  return { channel, lines, closes };
}

describe("logging in with a key", () => {
  it("lets an allowed key in, again and again, with nothing but the key", async () => {
    const hub = await startHub();
    const { identity, id } = newClient(hub);
    const open = async (lines: string[]) =>
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, identity }, { onLine: (line) => lines.push(line), onClose: () => undefined });

    const first = await open([]);
    await until(() => hub.seen.clients.length === 1, "the hub to see the client");
    first.close();

    const lines: string[] = [];
    await open(lines);
    await until(() => hub.seen.clients.length === 2, "the second connection");
    expect(hub.seen.clients).toEqual([id, id]);
    hub.seen.channels[1]?.write("hello again");
    await until(() => lines.length === 1, "a line");
    expect(lines).toEqual(["hello again"]);
  });

  it("tells a key that is not allowed yet what to run on the hub, and lets it in once it is allowed", async () => {
    const hub = await startHub();
    const { identity, id } = newClient(hub, false);
    const attempt = () =>
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, identity, name: "laptop" }, none);
    await expect(attempt()).rejects.toThrow(`bot-tavern-hub allow ${id}`);
    expect(hub.unknown).toEqual([{ id, name: "laptop" }]);
    expect(hub.seen.channels).toHaveLength(0);

    hub.keys.allow(id);
    await expect(attempt()).resolves.toBeDefined();
    expect(hub.seen.clients).toEqual([id]);
  });

  it("refuses someone who knows a public key but not its private half", async () => {
    const hub = await startHub();
    const victim = newClient(hub);
    const attacker = createIdentity().identity;
    const { channel, lines, closes } = await raw(hub);
    channel.write(helloLine(victim.identity.publicKey, undefined));
    await until(() => lines.length === 1, "the challenge");
    const challenge = parseChallenge(lines[0] ?? "");
    expect(challenge).not.toBeNull();
    channel.write(proofLine(attacker.sign(challenge ?? Buffer.alloc(0))));
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(lines[1]).toBe('{"auth":"denied"}');
    expect(hub.seen.channels).toHaveLength(0);
    expect(hub.unknown).toEqual([]);
  });

  it("refuses an answer recorded from an earlier login", async () => {
    const hub = await startHub();
    const client = newClient(hub);

    const first = await raw(hub);
    first.channel.write(helloLine(client.identity.publicKey, undefined));
    await until(() => first.lines.length === 1, "the first challenge");
    const recorded = proofLine(client.identity.sign(parseChallenge(first.lines[0] ?? "") ?? Buffer.alloc(0)));
    first.channel.close();

    const second = await raw(hub);
    second.channel.write(helloLine(client.identity.publicKey, undefined));
    await until(() => second.lines.length === 1, "the second challenge");
    expect(second.lines[0]).not.toBe(first.lines[0]);
    second.channel.write(recorded);
    await until(() => second.closes.length === 1, "the hub to drop the channel");
    expect(second.lines[1]).toBe('{"auth":"denied"}');
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("refuses a revoked key and says what would let it back in", async () => {
    const hub = await startHub();
    const { identity, id } = newClient(hub);
    hub.keys.revoke(id);
    await expect(
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, identity }, none),
    ).rejects.toThrow(`bot-tavern-hub allow ${id}`);
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("ignores a client name that is not a plain label", async () => {
    const hub = await startHub();
    const { identity, id } = newClient(hub, false);
    await expect(
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, identity, name: "bad name\nwith lines" }, none),
    ).rejects.toThrow();
    expect(hub.unknown).toEqual([{ id, name: undefined }]);
  });
});

describe("before the login completes", () => {
  it("gives the hub nothing, and answers garbage with the same refusal", async () => {
    const hub = await startHub();
    const { channel, lines, closes } = await raw(hub);
    channel.write('{"jsonrpc":"2.0","id":1,"method":"list_rooms"}');
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(hub.seen.channels).toHaveLength(0);
    expect(hub.seen.lines).toEqual([]);
    expect(lines).toEqual(['{"auth":"denied"}']);
  });

  it("refuses a key of the wrong length", async () => {
    const hub = await startHub();
    const { channel, lines, closes } = await raw(hub);
    channel.write(JSON.stringify({ auth: { key: Buffer.alloc(5).toString("base64") } }));
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(lines).toEqual(['{"auth":"denied"}']);
  });

  it("drops a first line that is far too long", async () => {
    const hub = await startHub();
    const { channel, closes } = await raw(hub);
    channel.write("x".repeat(200_000));
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("drops a client that finishes the handshake and then says nothing", async () => {
    const hub = await startHub({ handshakeTimeoutMs: 150 });
    const { closes } = await raw(hub);
    await until(() => closes.length === 1, "the hub to drop the idle client");
    expect(hub.seen.channels).toHaveLength(0);
  });
});

describe("after the login", () => {
  it("disconnects a client the moment it is revoked, and keeps it out", async () => {
    const hub = await startHub();
    const client = await connect(hub, hub.port, "laptop");
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    hub.keys.revoke(client.id);
    hub.listener.disconnectClient(client.id);
    await until(() => client.closes.length === 1, "the client to be dropped");
    await expect(
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, identity: client.identity }, none),
    ).rejects.toThrow(/allow/);
  });

  it("leaves other clients connected when one is dropped", async () => {
    const hub = await startHub();
    const laptop = await connect(hub, hub.port, "laptop");
    const phone = await connect(hub, hub.port, "phone");
    await until(() => hub.seen.channels.length === 2, "both clients");
    hub.listener.disconnectClient(laptop.id);
    await until(() => laptop.closes.length === 1, "the laptop to be dropped");
    expect(phone.closes).toEqual([]);
    expect(clientKeyId(phone.identity.publicKey)).toBe(phone.id);
  });
});
