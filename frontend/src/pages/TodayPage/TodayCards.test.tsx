import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { samplesApi } from "@/api/samples";
import { renderWithProviders } from "@/test/render";
import type { Page } from "@/types/common";
import type { SampleOut } from "@/types/sample";
import { ABORTED_PRIORITY, HIGH_PRIORITY } from "@/utils/priority";

import { BacklogTodayCard } from "./TodayCards";

vi.mock("@/api/samples", () => ({ samplesApi: { list: vi.fn() } }));
const listSamples = vi.mocked(samplesApi.list);

const total = (n: number) => ({ items: [], total: n }) as Page<SampleOut>;

beforeEach(() => vi.resetAllMocks());

describe("BacklogTodayCard", () => {
  it("counts the backlog with the Backlog list's own filters, leaving out QC-disposed samples", async () => {
    listSamples.mockImplementation(async (params = {}) =>
      total(params.priority === HIGH_PRIORITY ? 2 : params.priority === ABORTED_PRIORITY ? 1 : 9),
    );
    renderWithProviders(<BacklogTodayCard />);

    expect(await screen.findByText("9")).toBeTruthy();
    expect(screen.getByRole("link", { name: "2" }).getAttribute("href")).toBe(`/backlog?priority=${encodeURIComponent(HIGH_PRIORITY)}`);
    expect(screen.getByRole("link", { name: "1" }).getAttribute("href")).toBe(`/backlog?priority=${encodeURIComponent(ABORTED_PRIORITY)}`);
    expect(listSamples).toHaveBeenCalledTimes(3);
    for (const priority of [undefined, HIGH_PRIORITY, ABORTED_PRIORITY]) {
      expect(listSamples).toHaveBeenCalledWith({ status: "backlog", qc_disposition: "none", priority, page: 1, page_size: 1 });
    }
  });
});
