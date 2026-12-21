import { describe, expect, it } from "vitest";
import { applyCompletion, insertMention, mentionAt, suggestions } from "./mention.js";

describe("insertMention", () => {
  it("puts the handle into an empty box with a space after it", () => {
    expect(insertMention("", 0, "alpha")).toEqual({ text: "@alpha ", caret: 7 });
  });

  it("adds a space before it when the caret follows a word", () => {
    expect(insertMention("hello", 5, "alpha")).toEqual({ text: "hello @alpha ", caret: 13 });
  });

  it("does not double a space that is already there, and moves the caret past it", () => {
    expect(insertMention("hello ", 6, "alpha")).toEqual({ text: "hello @alpha ", caret: 13 });
    expect(insertMention("a  b", 2, "all")).toEqual({ text: "a @all b", caret: 7 });
  });
});

describe("mentionAt", () => {
  it("finds the word being typed after an @", () => {
    expect(mentionAt("hello @al", 9)).toEqual({ start: 6, prefix: "al" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, prefix: "" });
  });

  it("ignores an @ inside a word, such as an address", () => {
    expect(mentionAt("mail me@host", 12)).toBeNull();
  });

  it("stops once the caret is past a space", () => {
    expect(mentionAt("@alpha and", 10)).toBeNull();
  });

  it("only looks before the caret", () => {
    expect(mentionAt("@alpha", 3)).toEqual({ start: 0, prefix: "al" });
  });
});

describe("suggestions", () => {
  it("offers peers and the reserved targets matching the prefix", () => {
    expect(suggestions("a", ["alpha", "beta"])).toEqual(["alpha", "all"]);
    expect(suggestions("", ["beta"])).toEqual(["beta", "all", "user"]);
    expect(suggestions("zz", ["alpha"])).toEqual([]);
  });

  it("is case insensitive and capped", () => {
    expect(suggestions("AL", ["alpha"])).toEqual(["alpha", "all"]);
    expect(suggestions("", ["a", "b", "c", "d", "e", "f", "g", "h", "i"])).toHaveLength(8);
  });
});

describe("applyCompletion", () => {
  it("replaces the partial mention and moves the caret past the space after it", () => {
    expect(applyCompletion("hi @al there", 6, 3, "alpha")).toEqual({ text: "hi @alpha there", caret: 10 });
  });

  it("adds the space when the mention ends the text", () => {
    expect(applyCompletion("hi @al", 6, 3, "alpha")).toEqual({ text: "hi @alpha ", caret: 10 });
  });
});
