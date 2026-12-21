import type net from "node:net";
import { LineSplitter } from "@bot-tavern/protocol";
import type { Session } from "noise-nk";
import { encodeFrame } from "./frames.js";

export interface ChannelHandlers {
  onLine(line: string): void;
  onClose(reason: string): void;
}

/** The same shape as a stdio or local-socket connection, so the hub and the client treat all transports alike. */
export interface SecureChannel {
  write(line: string): void;
  close(): void;
}

// A Noise message holds 65535 bytes, 16 of them the authentication tag.
const MAX_PLAINTEXT = 65535 - 16;

/** One established Noise session over a socket: JSON-RPC lines in, lines out, cut into encrypted frames. */
export class Link implements SecureChannel {
  private lines: LineSplitter;
  private closed = false;

  constructor(
    private readonly socket: net.Socket,
    private readonly session: Session,
    private readonly handlers: ChannelHandlers,
    maxLineBytes?: number,
  ) {
    this.lines = new LineSplitter(maxLineBytes);
    socket.once("close", () => this.finish("connection closed"));
  }

  /** Back to the normal line limit once the peer is authenticated; a partial line buffered so far is dropped. */
  liftLineLimit(): void {
    this.lines = new LineSplitter();
  }

  /** Sends one last line and closes once it is flushed. */
  endWith(line: string): void {
    if (this.closed || this.socket.destroyed) {
      return;
    }
    this.socket.end(encodeFrame(this.session.encrypt(Buffer.from(`${line}\n`, "utf-8"))));
  }

  write(line: string): void {
    if (this.closed || this.socket.destroyed) {
      return;
    }
    const bytes = Buffer.from(`${line}\n`, "utf-8");
    for (let start = 0; start < bytes.length; start += MAX_PLAINTEXT) {
      this.socket.write(encodeFrame(this.session.encrypt(bytes.subarray(start, start + MAX_PLAINTEXT))));
    }
  }

  /** One frame body from the socket. Any frame that does not authenticate ends the link. */
  receive(body: Buffer): void {
    if (this.closed) {
      return;
    }
    let lines: string[];
    try {
      lines = this.lines.push(this.session.decrypt(body));
    } catch (error) {
      this.abort(error instanceof Error ? error.message : String(error));
      return;
    }
    for (const line of lines) {
      this.handlers.onLine(line);
    }
  }

  close(): void {
    this.abort("closed");
  }

  private abort(reason: string): void {
    this.socket.destroy();
    this.finish(reason);
  }

  private finish(reason: string): void {
    if (!this.closed) {
      this.closed = true;
      this.session.close();
      this.handlers.onClose(reason);
    }
  }
}
