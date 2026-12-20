import net from "node:net";
import { matchesKeyId, NkInitiator } from "noise-nk";
import { encodeFrame, FrameSplitter } from "./frames.js";
import { type ChannelHandlers, Link, type SecureChannel } from "./link.js";
import { OP_HELLO, OP_KEY } from "./wire.js";

const KEY_BYTES = 32;

export interface Address {
  host: string;
  port: number;
  timeoutMs?: number;
}

/**
 * Pairing, step 1. The hub's public key arrives unauthenticated; it is trusted only because its id equals the one the
 * user typed. Store the returned key and pass it to `connectSecure` from then on.
 */
export function fetchHubKey(address: Address & { keyId: string }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address.host, port: address.port });
    const frames = new FrameSplitter();
    let done = false;
    const finish = (error: Error | null, key?: Buffer) => {
      if (done) {
        return;
      }
      done = true;
      socket.destroy();
      if (error || !key) {
        reject(error ?? new Error("no key"));
      } else {
        resolve(key);
      }
    };
    socket.setTimeout(address.timeoutMs ?? 10000, () => finish(new Error("timed out")));
    socket.once("error", (error) => finish(error));
    socket.once("close", () => finish(new Error("the hub closed the connection before sending its key")));
    socket.once("connect", () => socket.write(encodeFrame(Buffer.from([OP_KEY]))));
    socket.on("data", (chunk: Buffer) => {
      try {
        const [body] = frames.push(chunk);
        if (!body) {
          return;
        }
        const key = body.subarray(1);
        if (body[0] !== OP_KEY || key.length !== KEY_BYTES) {
          finish(new Error("the hub answered with something that is not a key"));
        } else if (!matchesKeyId(key, address.keyId)) {
          finish(new Error("the hub's key does not match the key id you typed"));
        } else {
          finish(null, Buffer.from(key));
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

/** Resolves once the handshake with the pinned key has succeeded; rejects if the hub does not hold that key. */
export function connectSecure(address: Address & { hubKey: Buffer }, handlers: ChannelHandlers): Promise<SecureChannel> {
  return new Promise((resolve, reject) => {
    const initiator = new NkInitiator({ remoteStatic: address.hubKey });
    const socket = net.connect({ host: address.host, port: address.port });
    const frames = new FrameSplitter();
    let link: Link | null = null;
    let settled = false;
    const fail = (reason: string) => {
      socket.destroy();
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
    };
    socket.setTimeout(address.timeoutMs ?? 10000, () => fail("timed out"));
    socket.on("error", (error) => fail(error.message));
    socket.once("close", () => fail("the hub closed the connection during the handshake; it may not hold the pinned key"));
    socket.once("connect", () => socket.write(encodeFrame(Buffer.concat([Buffer.from([OP_HELLO]), initiator.writeMessage1()]))));
    socket.on("data", (chunk: Buffer) => {
      let bodies: Buffer[];
      try {
        bodies = frames.push(chunk);
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
        return;
      }
      for (const body of bodies) {
        if (link) {
          link.receive(body);
          continue;
        }
        try {
          initiator.readMessage2(body);
        } catch {
          fail("the hub's handshake reply did not verify");
          return;
        }
        link = new Link(socket, initiator.complete, handlers);
        settled = true;
        socket.setTimeout(0);
        resolve(link);
      }
    });
  });
}
