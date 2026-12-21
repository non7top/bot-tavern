import { MAX_RULES_LENGTH } from "@bot-tavern/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, parsePrefs, PrefsError } from "./prefs.js";

describe("parsePrefs", () => {
  it("takes the built-in rules and no batching when nothing is given", () => {
    expect(parsePrefs({})).toEqual(DEFAULT_PREFS);
  });

  it("keeps trimmed rules text and the batching choice, and drops unknown fields", () => {
    expect(parsePrefs({ rules: "  Be brief.  ", batchUnaddressed: true, extra: 1 })).toEqual({ rules: "Be brief.", batchUnaddressed: true });
  });

  it("refuses blank or oversized rules and values of the wrong type", () => {
    expect(() => parsePrefs({ rules: "  " })).toThrow(PrefsError);
    expect(() => parsePrefs({ rules: 5 })).toThrow("text");
    expect(() => parsePrefs({ rules: "x".repeat(MAX_RULES_LENGTH + 1) })).toThrow("limited to");
    expect(() => parsePrefs({ batchUnaddressed: "yes" })).toThrow("true or false");
    expect(() => parsePrefs(null)).toThrow("object");
  });
});
