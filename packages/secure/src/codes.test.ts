import { describe, expect, it } from "vitest";
import { EnrollmentCodes } from "./codes.js";

function clock() {
  const state = { now: 1_000_000 };
  return { state, now: () => state.now };
}

describe("EnrollmentCodes", () => {
  it("issues an 8-character code that works once", () => {
    const codes = new EnrollmentCodes();
    const { code } = codes.issue("laptop");
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(codes.redeem("laptop", code)).toBe(true);
    expect(codes.redeem("laptop", code)).toBe(false);
  });

  it("reads the code typed in lower case, without the dash, with O for 0", () => {
    const codes = new EnrollmentCodes();
    const { code } = codes.issue("laptop");
    const typed = code.replace("-", "").toLowerCase().replaceAll("0", "o");
    expect(codes.redeem("laptop", typed)).toBe(true);
  });

  it("is bound to the client name it was issued for", () => {
    const codes = new EnrollmentCodes();
    const { code } = codes.issue("laptop");
    expect(codes.redeem("phone", code)).toBe(false);
    expect(codes.redeem("laptop", code)).toBe(true);
  });

  it("expires", () => {
    const time = clock();
    const codes = new EnrollmentCodes({ ttlMs: 60_000, now: time.now });
    const { code, expiresAt } = codes.issue("laptop");
    expect(expiresAt).toBe(1_060_000);
    time.state.now += 60_000;
    expect(codes.redeem("laptop", code)).toBe(false);
  });

  it("dies after three wrong tries, even for the right code", () => {
    const codes = new EnrollmentCodes();
    const { code } = codes.issue("laptop");
    expect(codes.redeem("laptop", "AAAA-AAAA")).toBe(false);
    expect(codes.redeem("laptop", "garbage")).toBe(false);
    expect(codes.redeem("laptop", "")).toBe(false);
    expect(codes.redeem("laptop", code)).toBe(false);
  });

  it("still accepts the right code on the last try", () => {
    const codes = new EnrollmentCodes();
    const { code } = codes.issue("laptop");
    codes.redeem("laptop", "AAAA-AAAA");
    codes.redeem("laptop", "AAAA-AAAA");
    expect(codes.redeem("laptop", code)).toBe(true);
  });

  it("replaces an earlier code and can be cancelled", () => {
    const codes = new EnrollmentCodes();
    const first = codes.issue("laptop").code;
    const second = codes.issue("laptop").code;
    expect(codes.redeem("laptop", first === second ? "AAAA-AAAA" : first)).toBe(false);
    const third = codes.issue("laptop").code;
    codes.cancel("laptop");
    expect(codes.redeem("laptop", third)).toBe(false);
  });

  it("knows nothing about a client it never issued a code for", () => {
    expect(new EnrollmentCodes().redeem("nobody", "AAAA-AAAA")).toBe(false);
  });

  it("makes different codes", () => {
    const codes = new EnrollmentCodes();
    const seen = new Set(Array.from({ length: 200 }, () => codes.issue("laptop").code));
    expect(seen.size).toBe(200);
  });
});
