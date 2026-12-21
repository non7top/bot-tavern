import { describe, expect, it } from "vitest";
import { launchInProcessHub } from "./inProcessHub.js";

describe("launchInProcessHub", () => {
  it("refuses on Windows with a way out, instead of failing to load a native module", async () => {
    await expect(launchInProcessHub("win32")).rejects.toThrow("choose WSL or ssh");
  });
});
