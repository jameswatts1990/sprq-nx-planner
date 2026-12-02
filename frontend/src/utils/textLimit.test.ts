import { describe, expect, it } from "vitest";

import { fieldTooLongMessage, tooLongMessage } from "./textLimit";

describe("tooLongMessage", () => {
  it("is null up to the limit, counting the trimmed value", () => {
    expect(tooLongMessage("", 5)).toBeNull();
    expect(tooLongMessage("abcde", 5)).toBeNull();
    expect(tooLongMessage("  abcde  ", 5)).toBeNull();
  });

  it("says the limit and the current length when over it", () => {
    expect(tooLongMessage("abcdef", 5)).toBe("Must be 5 characters or fewer (now 6).");
  });
});

describe("fieldTooLongMessage", () => {
  it("is null without a field or without a limit", () => {
    expect(fieldTooLongMessage(undefined)).toBeNull();
    expect(fieldTooLongMessage({ value: "x".repeat(1000) })).toBeNull();
  });

  it("checks a field against its limit", () => {
    expect(fieldTooLongMessage({ value: "x".repeat(500), maxLength: 500 })).toBeNull();
    expect(fieldTooLongMessage({ value: "x".repeat(501), maxLength: 500 })).toBe(
      "Must be 500 characters or fewer (now 501).",
    );
  });
});
