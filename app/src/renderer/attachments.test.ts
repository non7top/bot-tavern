import { describe, expect, it } from "vitest";
import { appendPath, fileName, fromBase64, imageType, keptPaths, toBase64 } from "./attachments.js";

const image = "/home/u/.local/bot-tavern/cache/room_a-1234/0a1b-shot.png";

describe("attachments", () => {
  it("finds kept files in a message and names them", () => {
    const report = "/home/u/.local/bot-tavern/cache/room-1/0a1b2c3d-Отчет.pdf";
    expect(keptPaths(`ready: [file: ${report}] and ${image}. Not /tmp/x.pdf`)).toEqual([report, image]);
    expect(fileName(report)).toBe("Отчет.pdf");
    expect([...fromBase64(toBase64(new Uint8Array([1, 2, 255])))]).toEqual([1, 2, 255]);
  });

  it("previews pictures only", () => {
    expect(imageType(image)).toBe("image/png");
    expect(imageType("/c/a.JPG")).toBe("image/jpeg");
    expect(imageType("/c/a.pdf")).toBeUndefined();
    expect(imageType("/c/constructor")).toBeUndefined();
  });

  it("encodes large input and appends a path", () => {
    const bytes = new Uint8Array(200_000).fill(65);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    expect(appendPath("@all see  ", image)).toBe(`@all see ${image} `);
    expect(appendPath("", image)).toBe(`${image} `);
  });
});
