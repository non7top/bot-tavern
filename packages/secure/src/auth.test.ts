import { describe, expect, it } from "vitest";
import { connect, HOST, startHub, until, useCleanup } from "../test/support.js";
import { connectClient, connectSecure } from "./client.js";

useCleanup();

const none = { onLine: () => undefined, onClose: () => undefined };

async function pair(hub: Awaited<ReturnType<typeof startHub>>, name: string, code: string) {
  return connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, client: name, code }, none);
}

describe("pairing step 2: enrollment", () => {
  it("pairs a client with a code and hands it a token that works later", async () => {
    const hub = await startHub();
    const { code } = hub.codes.issue("laptop");
    const first = await pair(hub, "laptop", code);
    expect(hub.clients.verify("laptop", first.token)).toBe(true);
    await until(() => hub.seen.clients.length === 1, "the hub to see the client");
    expect(hub.seen.clients).toEqual(["laptop"]);
    first.channel.close();

    const lines: string[] = [];
    const again = await connectClient(
      { host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, client: "laptop", token: first.token },
      { onLine: (line) => lines.push(line), onClose: () => undefined },
    );
    expect(again.token).toBe(first.token);
    await until(() => hub.seen.clients.length === 2, "the second connection");
    hub.seen.channels[1]?.write("hello again");
    await until(() => lines.length === 1, "a line");
    expect(lines).toEqual(["hello again"]);
  });

  it("spends the code on its first use", async () => {
    const hub = await startHub();
    const { code } = hub.codes.issue("laptop");
    await pair(hub, "laptop", code);
    await expect(pair(hub, "laptop", code)).rejects.toThrow(/refused/);
  });

  it("refuses a code issued for a different client name", async () => {
    const hub = await startHub();
    const { code } = hub.codes.issue("laptop");
    await expect(pair(hub, "phone", code)).rejects.toThrow(/refused/);
    expect(hub.clients.list()).toEqual([]);
  });

  it("stops accepting a code after three wrong tries", async () => {
    const hub = await startHub();
    const { code } = hub.codes.issue("laptop");
    for (let i = 0; i < 3; i++) {
      await expect(pair(hub, "laptop", "AAAA-AAAA")).rejects.toThrow(/refused/);
    }
    await expect(pair(hub, "laptop", code)).rejects.toThrow(/refused/);
    expect(hub.clients.list()).toEqual([]);
  });

  it("refuses an expired code", async () => {
    const time = { now: 1_000 };
    const hub = await startHub({}, { ttlMs: 1000, now: () => time.now });
    const { code } = hub.codes.issue("laptop");
    time.now += 1000;
    await expect(pair(hub, "laptop", code)).rejects.toThrow(/refused/);
  });

  it("does not let a code replace a client that is already paired", async () => {
    const hub = await startHub();
    const original = hub.clients.enroll("laptop");
    const { code } = hub.codes.issue("laptop");
    await expect(pair(hub, "laptop", code)).rejects.toThrow(/refused/);
    expect(hub.clients.verify("laptop", original)).toBe(true);
  });
});

describe("authentication on every connection", () => {
  it("refuses a wrong token, an unknown client and a revoked one the same way", async () => {
    const hub = await startHub();
    const token = hub.clients.enroll("laptop");
    const attempts = [
      { client: "laptop", token: `${token}x` },
      { client: "stranger", token },
    ];
    for (const credentials of attempts) {
      await expect(
        connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, ...credentials }, none),
      ).rejects.toThrow(/refused/);
    }
    hub.clients.revoke("laptop");
    await expect(
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, client: "laptop", token }, none),
    ).rejects.toThrow(/refused/);
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("gives the hub nothing before the credentials check out", async () => {
    const hub = await startHub();
    const closes: string[] = [];
    const lines: string[] = [];
    const raw = await connectSecure(
      { host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey },
      { onLine: (line) => lines.push(line), onClose: (reason) => closes.push(reason) },
    );
    raw.write('{"jsonrpc":"2.0","id":1,"method":"list_rooms"}');
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(hub.seen.channels).toHaveLength(0);
    expect(hub.seen.lines).toEqual([]);
    expect(lines.every((line) => line === '{"auth":"denied"}')).toBe(true);
  });

  it("drops a first line that is far too long", async () => {
    const hub = await startHub();
    const closes: string[] = [];
    const raw = await connectSecure(
      { host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey },
      { onLine: () => undefined, onClose: (reason) => closes.push(reason) },
    );
    raw.write("x".repeat(200_000));
    await until(() => closes.length === 1, "the hub to drop the channel");
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("drops a client that finishes the handshake and then says nothing", async () => {
    const hub = await startHub({ handshakeTimeoutMs: 150 });
    const closes: string[] = [];
    await connectSecure(
      { host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey },
      { onLine: () => undefined, onClose: (reason) => closes.push(reason) },
    );
    await until(() => closes.length === 1, "the hub to drop the idle client");
    expect(hub.seen.channels).toHaveLength(0);
  });

  it("disconnects a client the moment it is revoked", async () => {
    const hub = await startHub();
    const client = await connect(hub, hub.port, "laptop");
    await until(() => hub.seen.channels.length === 1, "the hub to see the client");
    hub.clients.revoke("laptop");
    hub.listener.disconnectClient("laptop");
    await until(() => client.closes.length === 1, "the client to be dropped");
    await expect(
      connectClient({ host: HOST, port: hub.port, hubKey: hub.staticKey.publicKey, client: "laptop", token: client.token }, none),
    ).rejects.toThrow(/refused/);
  });

  it("leaves other clients connected when one is dropped", async () => {
    const hub = await startHub();
    const laptop = await connect(hub, hub.port, "laptop");
    const phone = await connect(hub, hub.port, "phone");
    await until(() => hub.seen.channels.length === 2, "both clients");
    hub.listener.disconnectClient("laptop");
    await until(() => laptop.closes.length === 1, "the laptop to be dropped");
    expect(phone.closes).toEqual([]);
  });
});
