import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { samplesApi } from "@/api/samples";
import { topupsApi } from "@/api/topups";
import { renderWithProviders } from "@/test/render";
import type { SampleDetailOut } from "@/types/sample";

import { SampleDetailPage } from "./SampleDetailPage";

vi.mock("@/api/samples", () => ({ samplesApi: { get: vi.fn(), updateNotes: vi.fn() } }));
vi.mock("@/api/topups", () => ({ topupsApi: { list: vi.fn() } }));
const getSample = vi.mocked(samplesApi.get);
const listTopups = vi.mocked(topupsApi.list);

/** Only the fields the page reads. */
function sample(overrides: Record<string, unknown> = {}): SampleDetailOut {
  return {
    id: 7,
    pool_id: "TRAC-2-1",
    plate_id: null,
    status: "backlog",
    priority: "Standard (3)",
    qc_disposition: null,
    qc_disposition_at: null,
    target_oplc: null,
    actual_oplc: null,
    cleaned_complex_volume: null,
    loading_buffer_volume: null,
    library_pool_volume_used: null,
    adaptive_loading: null,
    full_resolution_base_q: null,
    base_kinetics: null,
    movie_time_hours: null,
    insert_size_bp: 12000,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    barcodes: ["bc2001"],
    sanger_ids: [],
    notes: null,
    duplicate_index: null,
    duplicate_total: null,
    cell_uses: [],
    ...overrides,
  } as unknown as SampleDetailOut;
}

const open = (id = "7") => renderWithProviders(<SampleDetailPage />, { route: `/samples/${id}`, path: "/samples/:sampleId" });

beforeEach(() => {
  vi.resetAllMocks();
  listTopups.mockResolvedValue([]);
});

describe("SampleDetailPage", () => {
  it("loads the sample named in the URL and shows its details", async () => {
    getSample.mockResolvedValue(sample());
    open();
    expect(screen.getByText("Loading sample…")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: /TRAC-2-1/ })).toBeTruthy();
    expect(getSample).toHaveBeenCalledWith(7);
    expect(listTopups).toHaveBeenCalledWith({ sample_id: 7 });
    expect(screen.getByText("24 h")).toBeTruthy(); // movie time defaults to 24 h
    expect(screen.getByText(`${(12000).toLocaleString()} bp`)).toBeTruthy();
    expect(screen.getByText("This sample has not been placed on any cell yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View activity/ })).toBeTruthy();
  });

  it("lists every cell use with links to its run and cell", async () => {
    getSample.mockResolvedValue(
      sample({
        status: "completed",
        cell_uses: [
          {
            id: 1,
            run_batch_id: 40,
            run_name: "TRACTION-RUN-40",
            plate_number: 1,
            cell_id: 9,
            cell_code: "C-0009",
            well: "A01",
            status: "failed",
            started_at: "2026-12-02T09:00:00Z",
            completed_at: null,
            outcome_notes: "low yield",
          },
        ],
      }),
    );
    open();
    expect((await screen.findByRole("link", { name: "TRACTION-RUN-40" })).getAttribute("href")).toBe("/history/runs/40");
    expect(screen.getByRole("link", { name: "C-0009" }).getAttribute("href")).toBe("/cells/9");
    expect(screen.getByText("low yield")).toBeTruthy();
  });

  it("offers Edit until the sample is finished", async () => {
    getSample.mockResolvedValue(sample({ status: "scheduled" }));
    const { unmount } = open();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    unmount();

    getSample.mockResolvedValue(sample({ status: "failed" }));
    open();
    await screen.findByRole("heading", { name: /TRAC-2-1/ });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("edits a scheduled or running sample in placed mode, with its identity locked", async () => {
    // The editor loads its own form settings; leave those requests pending, they don't matter here.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    for (const status of ["scheduled", "in_progress"]) {
      getSample.mockResolvedValue(sample({ status }));
      const { user, unmount } = open();
      await user.click(await screen.findByRole("button", { name: "Edit" }));
      expect(screen.getByText(/This sample is already scheduled\. Its barcodes and identity are locked/)).toBeTruthy();
      unmount();
    }

    getSample.mockResolvedValue(sample({ status: "backlog" }));
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByText(/Update this backlog sample\./)).toBeTruthy();
  });

  it("lists resupply requests, sent or still pending", async () => {
    getSample.mockResolvedValue(sample());
    listTopups.mockResolvedValue([
      { id: 1, request_sent_at: null, source_run_name: "TRACTION-RUN-40", source_cell_code: "C-0009", created_at: "2026-12-02T10:00:00Z", created_by: "Sam", note: null },
      { id: 2, request_sent_at: "2026-12-03T10:00:00Z", source_run_name: null, source_cell_code: null, created_at: "2026-12-01T10:00:00Z", created_by: null, note: "chased" },
    ] as never);
    open();
    expect(await screen.findByText("Pending — on the Backlog")).toBeTruthy();
    expect(screen.getByText("Sent")).toBeTruthy();
    expect(screen.getByText("TRACTION-RUN-40 · C-0009")).toBeTruthy();
  });

  it("says when the sample can't be loaded, and when the id isn't a number", async () => {
    getSample.mockRejectedValue(new ApiError(404, { detail: "Sample not found" }, "Sample not found"));
    const { unmount } = open("999");
    expect(await screen.findByText("Sample not found")).toBeTruthy();
    unmount();

    open("abc");
    expect(screen.getByText("Invalid sample id.")).toBeTruthy();
  });
});
