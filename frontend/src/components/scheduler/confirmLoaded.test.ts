import { describe, expect, it } from "vitest";

import { canConfirmLoaded, loadedByError } from "./confirmLoaded";

describe("Confirm loaded: Loaded by", () => {
  it("confirms with a valid time and a name of up to 120 characters", () => {
    expect(canConfirmLoaded("ab12", true)).toBe(true);
    expect(canConfirmLoaded("a".repeat(120), true)).toBe(true);
    expect(loadedByError("a".repeat(120))).toBeNull();
  });

  it("refuses a 121-character name, and says why", () => {
    expect(canConfirmLoaded("a".repeat(121), true)).toBe(false);
    expect(loadedByError("a".repeat(121))).toBe("Must be 120 characters or fewer (now 121).");
  });

  it("refuses a blank name or an invalid time, without a length message", () => {
    expect(canConfirmLoaded("   ", true)).toBe(false);
    expect(loadedByError("   ")).toBeNull();
    expect(canConfirmLoaded("ab12", false)).toBe(false);
  });
});
