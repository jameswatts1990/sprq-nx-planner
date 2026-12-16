import type { UseQueryResult } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cellsApi } from "@/api/cells";
import { ApiError } from "@/api/client";
import { qcApi } from "@/api/qc";
import { makeReview, makeReviewMatch, makeReviewWell } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import type { CellDetailOut } from "@/types/cell";
import type { QcCommitOut, QcPreviewOut } from "@/types/qc";
import type { QcReview } from "@/types/qcReview";

import { QcReviewSection } from "./QcReviewSection";

vi.mock("@/api/qc", () => ({ qcApi: { ignoreReviewWell: vi.fn(), restoreReviewWell: vi.fn() } }));
const api = vi.mocked(qcApi);
vi.mock("@/api/cells", () => ({ cellsApi: { get: vi.fn(), qcPreview: vi.fn(), qcCommit: vi.fn(), qcUndo: vi.fn() } }));
const cells = vi.mocked(cellsApi);

/** QcReviewSection takes its query result as a prop (the QC page owns the query), so a plain
 * object stands in for it. */
function reviewResult(data: QcReview | undefined, extra: Partial<UseQueryResult<QcReview>> = {}) {
  return { data, isLoading: false, isError: false, isFetching: false, refetch: vi.fn(), ...extra } as unknown as UseQueryResult<QcReview>;
}

function renderSection(data: QcReview | undefined, { query = "", extra = {} } = {}) {
  const review = reviewResult(data, extra);
  const onResolved = vi.fn();
  return { ...renderWithProviders(<QcReviewSection review={review} query={query} onResolved={onResolved} />), review, onResolved };
}

beforeEach(() => vi.resetAllMocks());

describe("QcReviewSection: states", () => {
  it("explains when there's no MLWH connection", () => {
    renderSection(makeReview({ configured: false, ok: false }));
    expect(screen.getByText(/this deployment has no MLWH connection/)).toBeTruthy();
  });

  it("shows MLWH's error with a Retry that refetches", async () => {
    const { user, review } = renderSection(makeReview({ ok: false, error: "timed out" }));
    expect(screen.getByText(/Couldn't read the QC team's verdicts from MLWH: timed out/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(review.refetch).toHaveBeenCalled();
  });

  it("says why the queue is empty", () => {
    renderSection(makeReview({ already_failed: 2 }));
    expect(screen.getByText("Nothing to review: every SMRT cell the QC team failed since 4 Nov 2026 is already in RunNx.")).toBeTruthy();
  });

  it("says when a search matches nothing", () => {
    renderSection(makeReview({ pending: [makeReviewWell()] }), { query: "nomatch" });
    expect(screen.getByText("No QC Review wells match “nomatch”.")).toBeTruthy();
  });
});

describe("QcReviewSection: what each well offers", () => {
  it("Confirm fail for a matched use that can be failed", () => {
    renderSection(makeReview({ pending: [makeReviewWell()] }));
    expect((screen.getByRole("button", { name: "Confirm fail…" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Confirm fail opens Cell QC on the matched use, not the cell's latest one", async () => {
    // The cell has a later use too: without the matched use, Cell QC would fail that one instead.
    cells.get.mockResolvedValue({
      id: 77,
      code: "CELL-9001",
      status: "open",
      use_history: [
        { id: 501, well: "A01", status: "started", run_started: true },
        { id: 502, well: "B01", status: "started", run_started: true },
      ],
    } as unknown as CellDetailOut);
    cells.qcPreview.mockResolvedValue({
      verdict: "fail",
      cell_use_id: 501,
      affected_samples: [],
      requires_disposition: false,
      total_complex_ul: 20,
      repeat_safe_min_ul: 8,
    } as QcPreviewOut);
    cells.qcCommit.mockResolvedValue({} as QcCommitOut);
    const well = makeReviewWell({ match: makeReviewMatch({ cell_id: 77, cell_use_id: 501 }) });
    const { user } = renderSection(makeReview({ pending: [well] }));

    await user.click(screen.getByRole("button", { name: "Confirm fail…" }));
    expect(await screen.findByText(/Fail \/ Fail-and-Stop act on Use 1 \(well A01\)\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Fail cell/ }));
    await waitFor(() => expect(cells.qcPreview).toHaveBeenCalledWith(77, { verdict: "fail", cell_use_id: 501 }));
  });

  it("Confirm fail disabled, with the reason, for a use that can't be failed yet", () => {
    const well = makeReviewWell({ match: makeReviewMatch({ can_fail: false, blocked_reason: "The run hasn't been loaded." }) });
    renderSection(makeReview({ pending: [well] }));
    expect((screen.getByRole("button", { name: "Confirm fail…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("The run hasn't been loaded.")).toBeTruthy();
  });

  it.each([
    ["no RunNx run", null],
    ["a run but no cell in that well", makeReviewMatch({ cell_id: null, cell_code: null, cell_use_id: null })],
    ["the backend says to log instead", makeReviewMatch({ log_instead: true })],
  ])("Log case when there's %s", (_why, match) => {
    renderSection(makeReview({ pending: [makeReviewWell({ match })] }));
    expect(screen.getByRole("button", { name: "Log case…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm fail…" })).toBeNull();
  });

  it("flags a match by instrument and date, and a Pool ID that differs", () => {
    const well = makeReviewWell({ match: makeReviewMatch({ by: "instrument_date", pool_matches: false }) });
    renderSection(makeReview({ pending: [well] }));
    expect(screen.getByText("Matched by instrument & date")).toBeTruthy();
    expect(screen.getByText("Pool ID differs")).toBeTruthy();
  });
});

describe("QcReviewSection: Ignore and Restore", () => {
  const well = makeReviewWell();

  it("Ignore needs a reason, sends it trimmed, then refreshes the list", async () => {
    api.ignoreReviewWell.mockResolvedValue({ reason: "control", ignored_by: null, ignored_at: "2026-12-01T10:00:00Z" });
    const { user, queryClient } = renderSection(makeReview({ pending: [well] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Ignore…" }));
    const dialog = screen.getByRole("dialog", { name: `Ignore ${well.run_name} · Plate 1 · A1?` });
    const confirm = within(dialog).getByRole("button", { name: "Ignore well" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText("Why isn't this a credit case?"), "  control  ");
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.ignoreReviewWell).toHaveBeenCalledWith(well.key, "control");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
  });

  it("keeps the dialog open with the reason when Ignore is refused, and refreshes the list", async () => {
    api.ignoreReviewWell.mockRejectedValue(new ApiError(500, {}, "Something went wrong."));
    const { user, queryClient, onResolved } = renderSection(makeReview({ pending: [well] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Ignore…" }));
    await user.type(screen.getByLabelText("Why isn't this a credit case?"), "control");
    await user.click(screen.getByRole("button", { name: "Ignore well" }));

    expect(await screen.findByText(/The server hit a problem/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("an Ignore someone already did closes the dialog, says so and refreshes the list", async () => {
    api.ignoreReviewWell.mockRejectedValue(new ApiError(409, {}, "This well is already ignored."));
    const { user, queryClient, onResolved } = renderSection(makeReview({ pending: [well] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Ignore…" }));
    await user.type(screen.getByLabelText("Why isn't this a credit case?"), "control");
    await user.click(screen.getByRole("button", { name: "Ignore well" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onResolved).toHaveBeenCalledWith(expect.stringMatching(/was already ignored\. It's on the Ignored list\.$/));
    expect(screen.queryByText("This well is already ignored.")).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
  });

  it("lists ignored wells under a toggle, each with who ignored it and why, and Restore", async () => {
    const ignored = makeReviewWell({
      run_name: "TRACTION-RUN-9002",
      ignored: { reason: "predates RunNx", ignored_by: "Sam", ignored_at: "2026-11-30T09:00:00Z" },
    });
    api.restoreReviewWell.mockResolvedValue(undefined);
    const { user, queryClient } = renderSection(makeReview({ ignored: [ignored] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    expect(screen.queryByText(/predates RunNx/)).toBeNull();
    await user.click(screen.getByRole("button", { name: /Ignored/ }));
    expect(screen.getByText("Ignored 30 Nov 2026 by Sam: predates RunNx")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] }));
    expect(api.restoreReviewWell).toHaveBeenCalledWith(ignored.key);
  });

  it("shows why a Restore failed, and refreshes the list", async () => {
    const ignored = makeReviewWell({ ignored: { reason: "x", ignored_by: null, ignored_at: "2026-11-30T09:00:00Z" } });
    api.restoreReviewWell.mockRejectedValue(new ApiError(500, {}, "Something went wrong."));
    const { user, queryClient, onResolved } = renderSection(makeReview({ ignored: [ignored] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: /Ignored/ }));
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText(/The server hit a problem/)).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("a Restore someone already did is passed up as a note, and refreshes the list", async () => {
    const ignored = makeReviewWell({ ignored: { reason: "x", ignored_by: null, ignored_at: "2026-11-30T09:00:00Z" } });
    api.restoreReviewWell.mockRejectedValue(new ApiError(404, {}, "That well isn't on the Ignored list."));
    const { user, queryClient, onResolved } = renderSection(makeReview({ ignored: [ignored] }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: /Ignored/ }));
    await user.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(expect.stringMatching(/was already restored\. It's back in QC Review\.$/)),
    );
    // The row's own error line still shows until the refreshed list drops the restored well (the
    // list here is a fixed prop, so it stays).
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
  });

  it("opens the ignored list by itself when a search matches an ignored well", () => {
    const ignored = makeReviewWell({
      run_name: "TRACTION-RUN-7777",
      ignored: { reason: "control", ignored_by: null, ignored_at: "2026-11-30T09:00:00Z" },
    });
    renderSection(makeReview({ pending: [makeReviewWell()], ignored: [ignored] }), { query: "7777" });
    expect(screen.getByText(/Ignored 30 Nov 2026: control/)).toBeTruthy();
  });
});
