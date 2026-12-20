export const MAX_LINE_BYTES = 8 * 1024 * 1024;

export class FrameTooLarge extends Error {
  constructor() {
    super(`a line exceeded ${MAX_LINE_BYTES} bytes`);
  }
}

/** Splits a byte stream into lines. Decodes only whole lines, so a multibyte character split across chunks survives. */
export class LineSplitter {
  private buffer: Buffer = Buffer.alloc(0);

  constructor(private readonly maxBytes = MAX_LINE_BYTES) {}

  push(chunk: Buffer): string[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const lines: string[] = [];
    let newline = this.buffer.indexOf(10);
    while (newline !== -1) {
      lines.push(this.buffer.subarray(0, newline).toString("utf-8"));
      this.buffer = this.buffer.subarray(newline + 1);
      newline = this.buffer.indexOf(10);
    }
    if (this.buffer.length > this.maxBytes) {
      throw new FrameTooLarge();
    }
    return lines;
  }
}
