import { describe, expect, it } from "vitest";
import { errorText, formatLogLine } from "./log.js";

describe("formatLogLine", () => {
  it("starts with the date and time like the library's lines", () => {
    const now = new Date(2026, 11, 21, 8, 48, 50, 159);
    expect(formatLogLine("INFO", "hub listening on a socket", 335476, now)).toBe(
      "2026-12-21 08:48:50,159 [INFO] [pid=335476] hub listening on a socket",
    );
  });

  it("zero-pads single digit fields and milliseconds", () => {
    const now = new Date(2026, 0, 2, 3, 4, 5, 6);
    expect(formatLogLine("ERROR", "x", 1, now)).toBe("2026-01-02 03:04:05,006 [ERROR] [pid=1] x");
  });
});

describe("errorText", () => {
  it("uses the message of an Error and the string form of anything else", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
  });
});
