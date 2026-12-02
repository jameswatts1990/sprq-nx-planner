import { describe, expect, it } from "vitest";

import { tooLongMessage } from "./textLimit";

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
