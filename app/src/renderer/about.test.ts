import { describe, expect, it } from "vitest";
import { aboutLines } from "./about.js";

const info = { version: "0.4.0", build: "abc12345", electron: "45.8.2" };

describe("aboutLines", () => {
  it("shows the app build and the connected hub's version", () => {
    expect(aboutLines(info, "0.4.0 (abc12345)", true)).toEqual({ app: "app 0.4.0 (abc12345)", hub: "hub 0.4.0 (abc12345)" });
  });

  it("says so when the hub is not connected or reports no version", () => {
    expect(aboutLines(info, undefined, false).hub).toBe("hub not connected");
    expect(aboutLines(info, undefined, true).hub).toBe("hub version not reported");
  });

  it("still renders before the app info has arrived", () => {
    expect(aboutLines(null, undefined, false).app).toBe("app");
  });
});
