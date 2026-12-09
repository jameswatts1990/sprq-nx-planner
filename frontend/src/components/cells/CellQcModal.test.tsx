import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cellsApi } from "@/api/cells";
import { ApiError } from "@/api/client";
import { renderWithProviders } from "@/test/render";
import type { CellDetailOut } from "@/types/cell";
import type { AffectedSample, QcCommitOut, QcPreviewOut } from "@/types/qc";

import { CellQcModal } from "./CellQcModal";

vi.mock("@/api/cells", () => ({ cellsApi: { get: vi.fn(), qcPreview: vi.fn(), qcCommit: vi.fn(), qcUndo: vi.fn() } }));
const api = vi.mocked(cellsApi);

/** Only the fields the dialog reads. */
function cell(status: string, uses: { id: number; well: string; status: string; run_started: boolean }[]) {
  return { id: 1, code: "C-0001", status, use_history: uses } as unknown as CellDetailOut;
}
const STARTED = { id: 11, well: "A01", status: "started", run_started: true };

function affected(overrides: Partial<AffectedSample>): AffectedSample {
  return {
    sample_id: 1,
    pool_id: "POOL-1",
    barcodes: [],
    sanger_ids: [],
    cleaned_complex_volume: null,
    cell_use_id: 101,
    use_number: 1,
    run_date: "2026-12-01",
    instrument_serial: "84001",
    plate_index: 1,
    well: "A01",
    planned_cell_code: null,
    actual_cell_code: null,
    role: "failed",
    reassigned: false,
    barcode_clash: false,
    disposition_required: true,
    ...overrides,
  };
}

function previewOf(samples: AffectedSample[]): QcPreviewOut {
  return {
    verdict: "fail",
    cell_use_id: 11,
    affected_samples: samples,
    requires_disposition: samples.length > 0,
    total_complex_ul: 20,
    repeat_safe_min_ul: 8,
  };
}

function setup(props: Partial<Parameters<typeof CellQcModal>[0]> = {}) {
  const onClose = vi.fn();
  const onApplied = vi.fn();
  return { ...renderWithProviders(<CellQcModal cellId={1} onClose={onClose} onApplied={onApplied} {...props} />), onClose, onApplied };
}

const verdict = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  api.qcCommit.mockResolvedValue({} as QcCommitOut);
});

describe("CellQcModal: choose a verdict", () => {
  it("fails the current use straight away when no sample needs a decision", async () => {
    api.get.mockResolvedValue(cell("open", [STARTED]));
    api.qcPreview.mockResolvedValue(previewOf([]));
    const { user, onClose, onApplied } = setup();

    expect(await screen.findByText(/Fail \/ Fail-and-Stop act on Use 1 \(well A01\)\. Retire takes the whole cell out of service\./)).toBeTruthy();
    await user.type(screen.getByPlaceholderText(/Reason \/ note/), "  low yield ");
    await user.click(verdict(/^Fail cell/));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.qcPreview).toHaveBeenCalledWith(1, { verdict: "fail", cell_use_id: 11 });
    expect(api.qcCommit).toHaveBeenCalledWith(1, { verdict: "fail", cell_use_id: 11, reason: "low yield", dispositions: {} });
    expect(onApplied).toHaveBeenCalled();
  });

  it("on a whole cell, fails its latest still-failable use; opened from a use, that one", async () => {
    const uses = [
      { id: 11, well: "A01", status: "completed", run_started: true },
      { id: 12, well: "B01", status: "started", run_started: true },
      { id: 13, well: "C01", status: "started", run_started: true },
    ];
    api.get.mockResolvedValue(cell("open", uses));
    api.qcPreview.mockResolvedValue(previewOf([]));
    const whole = setup();
    expect(await screen.findByText(/Fail \/ Fail-and-Stop act on Use 3 \(well C01\)\./)).toBeTruthy();
    await whole.user.click(verdict(/^Fail cell/));
    await waitFor(() => expect(api.qcPreview).toHaveBeenCalledWith(1, { verdict: "fail", cell_use_id: 13 }));
    whole.unmount();

    api.qcPreview.mockClear();
    const fromUse = setup({ cellUseId: 12 });
    expect(await screen.findByText(/Fail \/ Fail-and-Stop act on Use 2 \(well B01\)\./)).toBeTruthy();
    await fromUse.user.click(verdict(/^Fail cell/));
    await waitFor(() => expect(api.qcPreview).toHaveBeenCalledWith(1, { verdict: "fail", cell_use_id: 12 }));
  });

  it("offers only Retire before any run has started", async () => {
    api.get.mockResolvedValue(cell("open", [{ id: 11, well: "A01", status: "planned", run_started: false }]));
    setup();
    expect(await screen.findByText("This cell has no run that has started yet, so only Retire is available.")).toBeTruthy();
    expect(verdict(/^Fail cell/).disabled).toBe(true);
    expect(verdict(/^Fail and stop cell/).disabled).toBe(true);
    expect(verdict(/^Retire cell/).disabled).toBe(false);
  });

  it("from QC Review: starts with its reason, hides Retire, and labels the commit's source", async () => {
    api.get.mockResolvedValue(cell("open", [STARTED]));
    api.qcPreview.mockResolvedValue(previewOf([]));
    const { user, onClose } = setup({ cellUseId: 11, qcReview: { reason: "QC Review: Failed (LangQC)", summary: "Failed on RUN · Plate 1 · A1" } });

    expect(await screen.findByText(/Failed on RUN · Plate 1 · A1\. Confirming records the fail in RunNx/)).toBeTruthy();
    expect((screen.getByPlaceholderText(/Reason \/ note/) as HTMLTextAreaElement).value).toBe("QC Review: Failed (LangQC)");
    expect(screen.queryByRole("button", { name: /^Retire cell/ })).toBeNull();

    await user.click(verdict(/^Fail and stop cell/));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.qcCommit).toHaveBeenCalledWith(1, {
      verdict: "fail_and_stop",
      cell_use_id: 11,
      reason: "QC Review: Failed (LangQC)",
      dispositions: {},
      source: "qc_review",
    });
  });

  it("shows why the preview was refused", async () => {
    api.get.mockResolvedValue(cell("open", [STARTED]));
    api.qcPreview.mockRejectedValue(new ApiError(409, {}, "The run is no longer running."));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /^Fail cell/ }));
    expect(await screen.findByText("The run is no longer running.")).toBeTruthy();
  });
});

describe("CellQcModal: decide each sample", () => {
  it("suggests a repeat from complex when enough is left, else Instrument; a sample that ran elsewhere defaults to Keep", async () => {
    api.get.mockResolvedValue(cell("open", [STARTED]));
    api.qcPreview.mockResolvedValue(
      previewOf([
        affected({ sample_id: 1, pool_id: "POOL-1", cleaned_complex_volume: 10, cell_use_id: 101 }), // 10 left of 20, safe at 8
        affected({ sample_id: 2, pool_id: "POOL-2", cleaned_complex_volume: 15, cell_use_id: 102 }), // 5 left: at risk
        affected({ sample_id: 3, pool_id: "POOL-3", cell_use_id: 103, disposition_required: false, role: "reassigned" }),
      ]),
    );
    const { user, onClose } = setup();
    await user.click(await screen.findByRole("button", { name: /^Fail cell/ }));

    const pressed = (pool: string) =>
      within(screen.getByRole("group", { name: `Disposition for ${pool}` }))
        .getAllByRole("button")
        .find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
    expect(await screen.findByText("Decide what happens to each affected sample:")).toBeTruthy();
    expect(pressed("POOL-1")).toMatch(/^Complex/);
    expect(pressed("POOL-2")).toMatch(/^Instrument/);
    expect(pressed("POOL-3")).toBe("Keep");
    expect(screen.getByText(/below 8 µL — repeat from complex is at risk/)).toBeTruthy();

    await user.click(within(screen.getByRole("group", { name: "Disposition for POOL-2" })).getByRole("button", { name: /^Lost/ }));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.qcCommit).toHaveBeenCalledWith(1, {
      verdict: "fail",
      cell_use_id: 11,
      reason: null,
      dispositions: { 1: "repeatable_complex", 2: "lost" },
    });
  });
});

describe("CellQcModal: a stopped or retired cell", () => {
  it("offers Undo QC instead of verdicts", async () => {
    api.get.mockResolvedValue(cell("stopped", [STARTED]));
    api.qcUndo.mockResolvedValue({} as never);
    const { user, onClose } = setup();
    await user.click(await screen.findByRole("button", { name: "Undo QC" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.qcUndo).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("button", { name: /^Fail cell/ })).toBeNull();
  });
});
