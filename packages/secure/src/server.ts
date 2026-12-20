import net from "node:net";
import { type KeyPair, NkResponder } from "noise-nk";
import { encodeFrame, FrameSplitter } from "./frames.js";
import { type ChannelHandlers, Link, type SecureChannel } from "./link.js";
import { OP_HELLO, OP_KEY } from "./wire.js";

export interface PeerInfo {
  address: string;
}

export interface SecureListenerOptions {
  staticKey: KeyPair;
  /** Called once per finished handshake; returns the handlers for that channel. */
  onChannel(channel: SecureChannel, peer: PeerInfo): ChannelHandlers;
  /** A connection that has not finished the handshake by then is dropped. */
  handshakeTimeoutMs?: number;
  /** Connections still in the handshake; more than this are refused. */
  maxPending?: number;
}

/** Accepts TCP connections and only ever hands out channels that completed a Noise NK handshake with the hub's key. */
export class SecureListener {
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private pending = 0;

  constructor(private readonly options: SecureListenerOptions) {}

  /** The host is always named by the caller; there is no default that binds every interface. */
  async listen(port: number, host: string): Promise<number> {
    const server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    this.server = server;
    return (server.address() as net.AddressInfo).port;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    const server = this.server;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private accept(socket: net.Socket): void {
    if (this.pending >= (this.options.maxPending ?? 32)) {
      socket.destroy();
      return;
    }
    this.pending++;
    this.sockets.add(socket);
    let handshaking = true;
    const leaveHandshake = () => {
      if (handshaking) {
        handshaking = false;
        this.pending--;
        socket.setTimeout(0);
      }
    };
    socket.setTimeout(this.options.handshakeTimeoutMs ?? 10000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      leaveHandshake();
      this.sockets.delete(socket);
    });

    const frames = new FrameSplitter();
    let link: Link | null = null;
    socket.on("data", (chunk: Buffer) => {
      let bodies: Buffer[];
      try {
        bodies = frames.push(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const body of bodies) {
        if (link) {
          link.receive(body);
        } else {
          link = this.first(socket, body, leaveHandshake);
          if (!link) {
            return;
          }
        }
      }
    });
  }

  /** The first frame is either a request for the public key or message 1 of the handshake. */
  private first(socket: net.Socket, body: Buffer, leaveHandshake: () => void): Link | null {
    const op = body[0];
    if (op === OP_KEY) {
      socket.end(encodeFrame(Buffer.concat([Buffer.from([OP_KEY]), this.options.staticKey.publicKey])));
      return null;
    }
    if (op !== OP_HELLO) {
      socket.destroy();
      return null;
    }
    let reply: Buffer;
    let responder: NkResponder;
    try {
      responder = new NkResponder({ staticKey: this.options.staticKey });
      responder.readMessage1(body.subarray(1));
      reply = responder.writeMessage2();
    } catch {
      socket.destroy();
      return null;
    }
    socket.write(encodeFrame(reply));
    leaveHandshake();
    const peer = { address: socket.remoteAddress ?? "unknown" };
    const handlers: ChannelHandlers = { onLine: () => undefined, onClose: () => undefined };
    const link = new Link(socket, responder.complete, {
      onLine: (line) => handlers.onLine(line),
      onClose: (reason) => handlers.onClose(reason),
    });
    Object.assign(handlers, this.options.onChannel(link, peer));
    return link;
  }
}
