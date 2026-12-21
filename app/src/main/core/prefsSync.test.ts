import { describe, expect, it } from "vitest";
import { pushPrefs } from "./prefsSync.js";

const recorder = () => {
  const calls: [string, unknown][] = [];
  return { calls, call: async (method: string, params: unknown) => void calls.push([method, params]) };
};

describe("pushPrefs", () => {
  it("sends the batching choice and the custom rules", async () => {
    const { calls, call } = recorder();
    await pushPrefs(call, { rules: "Be brief.", batchUnaddressed: true });
    expect(calls).toEqual([
      ["set_hub_settings", { batchUnaddressed: true }],
      ["set_rules", { rules: "Be brief." }],
    ]);
  });

  it("puts the built-in rules back when the user has none of their own", async () => {
    const { calls, call } = recorder();
    await pushPrefs(call, { rules: null, batchUnaddressed: false });
    expect(calls).toEqual([
      ["set_hub_settings", { batchUnaddressed: false }],
      ["reset_rules", {}],
    ]);
  });

  it("passes on the hub's refusal", async () => {
    await expect(
      pushPrefs(async () => {
        throw new Error("the rules are limited to 8000 characters");
      }, { rules: "x", batchUnaddressed: false }),
    ).rejects.toThrow("limited to");
  });
});
