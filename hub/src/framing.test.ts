import { describe, expect, it } from "vitest";
import { FrameTooLarge, LineSplitter } from "./framing.js";

describe("LineSplitter", () => {
  it("returns whole lines and keeps the partial tail", () => {
    const splitter = new LineSplitter();
    expect(splitter.push(Buffer.from("one\ntw"))).toEqual(["one"]);
    expect(splitter.push(Buffer.from("o\nthree\n"))).toEqual(["two", "three"]);
  });

  it("decodes a multibyte character split across chunks", () => {
    const bytes = Buffer.from("caf\u00e9\n");
    const splitter = new LineSplitter();
    expect(splitter.push(bytes.subarray(0, 4))).toEqual([]);
    expect(splitter.push(bytes.subarray(4))).toEqual(["caf\u00e9"]);
  });

  it("rejects a line that grows past the limit without a newline", () => {
    const splitter = new LineSplitter(8);
    expect(() => splitter.push(Buffer.from("123456789"))).toThrow(FrameTooLarge);
  });
});
