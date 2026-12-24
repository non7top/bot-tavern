import net from "node:net";
import { type KeyPair, NkResponder } from "noise-nk";
import { AUTH_MAX_LINE, type AuthDeps, ServerAuth } from "./auth.js";
import { encodeFrame, FrameSplitter } from "./frames.js";
import { type ChannelHandlers, Link, type SecureChannel } from "./link.js";
import { KEEPALIVE_MS, OP_HELLO, OP_KEY } from "./wire.js";

export interface PeerInfo {
  address: string;
  /** The key id of the client, proven by its signature. */
  client: string;
  /** The label the client gave itself; for display only. */
  name?: string;
}

export interface SecureListenerOptions {
  staticKey: KeyPair;
  /** Every channel must prove it holds a key on the allow list before the hub hands it anything. */
  auth: AuthDeps;
  /** Called once per authenticated channel; returns the handlers for it. */
  onChannel(channel: SecureChannel, peer: PeerInfo): ChannelHandlers;
  /** A connection that has not finished the handshake and authentication by then is dropped. */
  handshakeTimeoutMs?: number;
  /** Connections still in the handshake or authentication; more than this are refused. */
  maxPending?: number;
}

/** Accepts TCP connections and only ever hands out channels that completed a Noise NK handshake and authenticated. */
export class SecureListener {
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly clients = new Map<Link, string>();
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

  /** Drops every open channel of a client, for example one that was just revoked. */
  disconnectClient(name: string): void {
    for (const [link, client] of this.clients) {
      if (client === name) {
        link.close();
      }
    }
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
    socket.setKeepAlive(true, KEEPALIVE_MS);
    let waiting = true;
    const leavePending = () => {
      if (waiting) {
        waiting = false;
        this.pending--;
        socket.setTimeout(0);
      }
    };
    socket.setTimeout(this.options.handshakeTimeoutMs ?? 10000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      leavePending();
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
          link = this.first(socket, body, leavePending);
          if (!link) {
            return;
          }
        }
      }
    });
  }

  /** The first frame is either a request for the public key or message 1 of the handshake. */
  private first(socket: net.Socket, body: Buffer, leavePending: () => void): Link | null {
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

    const address = socket.remoteAddress ?? "unknown";
    const auth = new ServerAuth(this.options.auth, address);
    let handlers: ChannelHandlers = {
      onLine: (line) => this.authenticate(link, auth, line, address, leavePending, (next) => {
        handlers = next;
      }),
      onClose: () => undefined,
    };
    const link: Link = new Link(
      socket,
      responder.complete,
      {
        onLine: (line) => handlers.onLine(line),
        onClose: (reason) => {
          this.clients.delete(link);
          handlers.onClose(reason);
        },
      },
      AUTH_MAX_LINE,
    );
    return link;
  }

  private authenticate(
    link: Link,
    auth: ServerAuth,
    line: string,
    address: string,
    leavePending: () => void,
    adopt: (handlers: ChannelHandlers) => void,
  ): void {
    const step = auth.handle(line);
    if (step.kind === "send") {
      link.write(step.line);
      return;
    }
    if (step.kind === "refused") {
      link.endWith(step.line);
      return;
    }
    leavePending();
    link.liftLineLimit();
    this.clients.set(link, step.id);
    link.write(step.reply);
    adopt(this.options.onChannel(link, { address, client: step.id, ...(step.name ? { name: step.name } : {}) }));
  }
}
