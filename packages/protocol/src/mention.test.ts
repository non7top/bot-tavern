import { describe, expect, it } from "vitest";
import { parseMention } from "./mention.js";

describe("parseMention", () => {
  it("addresses the whole room when there is no mention", () => {
    expect(parseMention("hello there")).toEqual({ target: "all", explicit: false });
  });

  it("takes the first mention wherever it sits", () => {
    expect(parseMention("@agy please review").target).toBe("agy");
    expect(parseMention("please review this, @agy").target).toBe("agy");
    expect(parseMention("@agy then @claude").target).toBe("agy");
  });

  it("lowercases the target and accepts @all", () => {
    expect(parseMention("@Claude go").target).toBe("claude");
    expect(parseMention("@all status?")).toEqual({ target: "all", explicit: true });
  });

  it("stops at punctuation that is not part of a handle", () => {
    expect(parseMention("ping @claude, thanks").target).toBe("claude");
    expect(parseMention("ping @claude.").target).toBe("claude");
    expect(parseMention("(@agy)").target).toBe("agy");
    expect(parseMention("@my.agent-2 go").target).toBe("my.agent-2");
  });

  it("ignores email addresses and a bare @", () => {
    expect(parseMention("mail a@b.com now").explicit).toBe(false);
    expect(parseMention("price @ 5").explicit).toBe(false);
    expect(parseMention("@").explicit).toBe(false);
  });

  it("ignores mentions inside code", () => {
    expect(parseMention("run `npm i @scope/pkg` then ask @agy").target).toBe("agy");
    expect(parseMention("```\n@claude\n```\n@agy").target).toBe("agy");
    expect(parseMention("```\n@claude never closed").explicit).toBe(false);
    expect(parseMention("only `@claude` in code").explicit).toBe(false);
  });
});
