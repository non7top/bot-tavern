/** A Noise message is at most 65535 bytes, so a 2-byte length is enough. */
export const MAX_FRAME = 65535;

export class FrameError extends Error {}

export function encodeFrame(body: Buffer): Buffer {
  if (body.length === 0 || body.length > MAX_FRAME) {
    throw new FrameError(`a frame is 1 to ${MAX_FRAME} bytes`);
  }
  const header = Buffer.alloc(2);
  header.writeUInt16BE(body.length);
  return Buffer.concat([header, body]);
}

/** Splits a byte stream into length-prefixed frames. */
export class FrameSplitter {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Buffer[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const frames: Buffer[] = [];
    while (this.buffer.length >= 2) {
      const length = this.buffer.readUInt16BE(0);
      if (length === 0) {
        throw new FrameError("empty frame");
      }
      if (this.buffer.length < 2 + length) {
        break;
      }
      frames.push(Buffer.from(this.buffer.subarray(2, 2 + length)));
      this.buffer = this.buffer.subarray(2 + length);
    }
    return frames;
  }
}
