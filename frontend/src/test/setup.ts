// Runs before every test file (vite.config.ts `test.setupFiles`).
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { dismissToast } from "@/components/ui/Toast";

afterEach(() => {
  // Testing Library only unmounts on its own when Vitest globals are on; they're off here.
  cleanup();
  // The toast store is module state, so a toast from one test would leak into the next.
  dismissToast();
});
