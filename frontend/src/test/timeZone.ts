import { afterEach, beforeEach, vi } from "vitest";

/** Run the tests of the enclosing `describe` as if the machine were in `zone` (an IANA name such
 * as "Europe/London"). CI runs in UTC, where local time and UTC agree, so a missing local ↔ UTC
 * conversion only shows up under another zone. Node applies a change to TZ immediately. */
export function inTimeZone(zone: string): void {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}
