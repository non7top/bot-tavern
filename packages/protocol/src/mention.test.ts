import { describe, expect, it } from "vitest";
import { parseMention } from "./mention.js";

describe("parseMention", () => {
  it("defaults to all for the user and to user for a peer", () => {
    expect(parseMention("hello there", true)).toEqual({ target: "all", explicit: false });
    expect(parseMention("hello there", false)).toEqual({ target: "user", explicit: false });
  });

  it("takes the first mention wherever it sits", () => {
    expect(parseMention("@agy please review", true).target).toBe("agy");
    expect(parseMention("please review this, @agy", true).target).toBe("agy");
    expect(parseMention("@agy then @claude", true).target).toBe("agy");
  });

  it("lowercases the target and accepts @all", () => {
    expect(parseMention("@Claude go", true).target).toBe("claude");
    expect(parseMention("@all status?", false)).toEqual({ target: "all", explicit: true });
  });

  it("stops at punctuation that is not part of a handle", () => {
    expect(parseMention("ping @claude, thanks", true).target).toBe("claude");
    expect(parseMention("ping @claude.", true).target).toBe("claude");
    expect(parseMention("(@agy)", true).target).toBe("agy");
    expect(parseMention("@my.agent-2 go", true).target).toBe("my.agent-2");
  });

  it("ignores email addresses and a bare @", () => {
    expect(parseMention("mail a@b.com now", true).explicit).toBe(false);
    expect(parseMention("price @ 5", true).explicit).toBe(false);
    expect(parseMention("@", true).explicit).toBe(false);
  });

  it("ignores mentions inside code", () => {
    expect(parseMention("run `npm i @scope/pkg` then ask @agy", true).target).toBe("agy");
    expect(parseMention("```\n@claude\n```\n@agy", true).target).toBe("agy");
    expect(parseMention("```\n@claude never closed", true).explicit).toBe(false);
    expect(parseMention("only `@claude` in code", true).explicit).toBe(false);
  });
});
