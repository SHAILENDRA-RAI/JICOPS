import { describe, expect, it } from "vitest";
import { authErrorMessage, isValidEmail, isValidIndianPhone } from "./validation";

describe("Indian phone authentication validation", () => {
  it("accepts valid ten-digit Indian mobile numbers", () => {
    expect(isValidIndianPhone("6267665588")).toBe(true);
    expect(isValidIndianPhone("9876543210")).toBe(true);
  });
  it("rejects invalid prefixes, lengths and formatting", () => {
    expect(isValidIndianPhone("1234567890")).toBe(false);
    expect(isValidIndianPhone("987654321")).toBe(false);
    expect(isValidIndianPhone("+919876543210")).toBe(false);
  });
});

describe("email validation", () => {
  it("accepts ordinary addresses and rejects incomplete addresses", () => {
    expect(isValidEmail("hero@jicops.in")).toBe(true);
    expect(isValidEmail("hero@")).toBe(false);
  });
});

describe("authentication error copy", () => {
  it("maps rate limit, expiry, invalid OTP and missing provider errors", () => {
    expect(authErrorMessage("rate limit exceeded")).toContain("Too many attempts");
    expect(authErrorMessage("token expired")).toContain("expired");
    expect(authErrorMessage("invalid token")).toContain("invalid");
    expect(authErrorMessage("Phone provider is not enabled")).toContain("SMS provider");
  });
});
