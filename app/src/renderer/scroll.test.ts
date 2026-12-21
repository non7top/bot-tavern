import { describe, expect, it } from "vitest";
import { nearBottom } from "./scroll.js";

describe("nearBottom", () => {
  it("is true at the end and within the slack", () => {
    expect(nearBottom(600, 400, 1000)).toBe(true);
    expect(nearBottom(580, 400, 1000)).toBe(true);
  });

  it("is false once the user has scrolled up", () => {
    expect(nearBottom(500, 400, 1000)).toBe(false);
  });

  it("is true when everything fits", () => {
    expect(nearBottom(0, 400, 300)).toBe(true);
  });
});
