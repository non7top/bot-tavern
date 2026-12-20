import { describe, expect, it } from "vitest";
import { encodeFrame, FrameError, FrameSplitter, MAX_FRAME } from "./frames.js";

describe("frames", () => {
  it("round-trips a frame split into single bytes", () => {
    const splitter = new FrameSplitter();
    const wire = encodeFrame(Buffer.from("hello"));
    const out: Buffer[] = [];
    for (const byte of wire) {
      out.push(...splitter.push(Buffer.from([byte])));
    }
    expect(out.map(String)).toEqual(["hello"]);
  });

  it("reads several frames from one chunk and keeps a partial one", () => {
    const splitter = new FrameSplitter();
    const wire = Buffer.concat([encodeFrame(Buffer.from("a")), encodeFrame(Buffer.from("bc")), encodeFrame(Buffer.from("def")).subarray(0, 3)]);
    expect(splitter.push(wire).map(String)).toEqual(["a", "bc"]);
    expect(splitter.push(encodeFrame(Buffer.from("def")).subarray(3)).map(String)).toEqual(["def"]);
  });

  it("carries the largest frame", () => {
    const splitter = new FrameSplitter();
    const [body] = splitter.push(encodeFrame(Buffer.alloc(MAX_FRAME, 7)));
    expect(body?.length).toBe(MAX_FRAME);
  });

  it("refuses to encode an empty or oversized body", () => {
    expect(() => encodeFrame(Buffer.alloc(0))).toThrow(FrameError);
    expect(() => encodeFrame(Buffer.alloc(MAX_FRAME + 1))).toThrow(FrameError);
  });

  it("rejects an empty frame on the wire", () => {
    expect(() => new FrameSplitter().push(Buffer.from([0, 0]))).toThrow(FrameError);
  });
});
