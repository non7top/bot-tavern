import { describe, expect, it } from "vitest";
import { appendPath, toBase64 } from "./attachments.js";

const image = "/home/u/.local/bot-tavern/cache/room_a-1234/0a1b-shot.png";

describe("attachments", () => {
  it("encodes large input and appends a path", () => {
    const bytes = new Uint8Array(200_000).fill(65);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    expect(appendPath("@all see  ", image)).toBe(`@all see ${image} `);
    expect(appendPath("", image)).toBe(`${image} `);
  });
});
