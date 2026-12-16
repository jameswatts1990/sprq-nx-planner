import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { settingsApi } from "@/api/settings";
import { renderHookWithProviders } from "@/test/render";

import { useOverdueDays } from "./useOverdueDays";

vi.mock("@/api/settings", () => ({ settingsApi: { getQc: vi.fn() } }));
const getQc = vi.mocked(settingsApi.getQc);

beforeEach(() => getQc.mockReset());

describe("useOverdueDays", () => {
  it("is undefined until the QC settings load, then the lab's limit", async () => {
    getQc.mockResolvedValue({ overdue_days: 21, review_lookback_days: 30 });
    const { result } = renderHookWithProviders(() => useOverdueDays());
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe(21));
  });
});
