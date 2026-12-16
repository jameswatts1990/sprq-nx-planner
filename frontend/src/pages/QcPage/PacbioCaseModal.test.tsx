import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { creditApi } from "@/api/credit";
import { instrumentsApi } from "@/api/instruments";
import { pacbioCasesApi } from "@/api/pacbioCases";
import { makeInstrument } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import type { PacbioCaseOut } from "@/types/pacbioCase";
import { setOperatorName } from "@/utils/operatorName";

import { PacbioCaseModal, type PacbioCasePrefill } from "./PacbioCaseModal";

vi.mock("@/api/instruments", () => ({ instrumentsApi: { list: vi.fn() } }));
vi.mock("@/api/pacbioCases", () => ({ pacbioCasesApi: { create: vi.fn(), update: vi.fn() } }));
vi.mock("@/api/credit", () => ({ creditApi: { caseNumberCheck: vi.fn() } }));
const instruments = vi.mocked(instrumentsApi);
const cases = vi.mocked(pacbioCasesApi);

const REVIO = makeInstrument({ id: 3, serial_number: "r84001", name: "Revio A" });
const saved = { id: 99, summary: "x" } as PacbioCaseOut;

function setup(props: Partial<Parameters<typeof PacbioCaseModal>[0]> = {}) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  return { ...renderWithProviders(<PacbioCaseModal onClose={onClose} onSaved={onSaved} {...props} />), onSaved, onClose };
}

const addCase = () => screen.getByRole("button", { name: "Add case" }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
  vi.resetAllMocks();
  instruments.list.mockResolvedValue([REVIO]);
  vi.mocked(creditApi.caseNumberCheck).mockResolvedValue([]);
  act(() => setOperatorName(""));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 10, 0)); // 4 Dec 2026, local time
});
afterEach(() => vi.useRealTimers());

describe("PacbioCaseModal: a case without a cell", () => {
  it("warns it won't be linked to a cell, needs a summary, and sends trimmed details with blanks as null", async () => {
    act(() => setOperatorName("ab12"));
    cases.create.mockResolvedValue(saved);
    const { user, onSaved, queryClient } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    expect(screen.getByRole("dialog", { name: "Add case without a cell" })).toBeTruthy();
    expect(screen.getByText("This case won't be linked to a cell.")).toBeTruthy();
    expect(field("Date it happened").value).toBe("2026-12-04");
    expect(field("Owner (optional)").value).toBe("ab12");
    expect(addCase().disabled).toBe(true);

    await user.type(field("What happened"), "  Tray damaged on arrival ");
    await user.type(field("Run (optional)"), " ");
    await user.click(screen.getByRole("button", { name: /^SPRQ(?!-)/ })); // not "SPRQ-Nx"
    await user.type(field("Acquisitions to claim (optional)"), "1");
    await user.click(addCase());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(cases.create).toHaveBeenCalledWith({
      summary: "Tray damaged on arrival",
      occurred_on: "2026-12-04",
      instrument_id: null,
      run_name: null,
      pool_id: null,
      expected_acquisitions: 1,
      cell_type: "sprq",
      pacbio_case_number: null,
      internal_report_id: null,
      credit_acquisitions: null,
      credit_received: false,
      credit_owner: "ab12",
      credit_notes: null,
      mlwh_well_key: null,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["pacbio-cases"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
  });

  it("refuses acquisitions that aren't a whole number of 1 or more", async () => {
    const { user } = setup();
    await user.type(field("What happened"), "Tray damaged");
    await user.type(field("Acquisitions to claim (optional)"), "0");
    expect(screen.getByText("Acquisitions to claim must be a whole number of 1 or more.")).toBeTruthy();
    expect(addCase().disabled).toBe(true);
  });

  it("needs a PacBio case number before a credit can be recorded as confirmed or received", async () => {
    cases.create.mockResolvedValue(saved);
    const { user } = setup();
    await user.type(field("What happened"), "Cell failed");
    await user.type(field("Acquisitions credited"), "2");
    expect(screen.getByText(/Enter the PacBio case number/)).toBeTruthy();
    expect(addCase().disabled).toBe(true);

    await user.type(field("PacBio case number"), "00316913");
    await user.click(screen.getByLabelText("Credit already received in lab"));
    await user.click(addCase());
    await waitFor(() =>
      expect(cases.create).toHaveBeenCalledWith(
        expect.objectContaining({ pacbio_case_number: "00316913", credit_acquisitions: 2, credit_received: true }),
      ),
    );
  });

  it("shows why a save was refused", async () => {
    cases.create.mockRejectedValue(new ApiError(409, {}, "This well already has a case."));
    const { user, onSaved } = setup();
    await user.type(field("What happened"), "Cell failed");
    await user.click(addCase());
    expect(await screen.findByText("This well already has a case.")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("PacbioCaseModal: from QC Review", () => {
  const prefill: PacbioCasePrefill = {
    mlwhWellKey: "TRACTION-RUN-9001|1|A1",
    context: "TRACTION-RUN-9001 · Plate 1 · A1",
    summary: "QC Review: Failed, SMRT cell",
    occurredOn: "2026-11-20",
    instrumentSerial: "R84001 ",
    runName: "TRACTION-RUN-9001",
    poolId: "TRAC-2-1",
    cellType: "sprq_nx",
    expectedAcquisitions: 3,
  };

  it("fills the form from MLWH, picks the instrument by serial (any case), and saves the well's key", async () => {
    cases.create.mockResolvedValue(saved);
    const { user } = setup({ prefill });

    expect(screen.getByRole("dialog", { name: "Log QC Review case" })).toBeTruthy();
    expect(field("What happened").value).toBe("QC Review: Failed, SMRT cell");
    expect(field("Run (optional)").value).toBe("TRACTION-RUN-9001");
    await waitFor(() => expect((screen.getByLabelText("Instrument (optional)") as HTMLSelectElement).value).toBe("3"));

    await user.click(addCase());
    await waitFor(() =>
      expect(cases.create).toHaveBeenCalledWith(
        expect.objectContaining({
          instrument_id: 3,
          occurred_on: "2026-11-20",
          pool_id: "TRAC-2-1",
          expected_acquisitions: 3,
          mlwh_well_key: "TRACTION-RUN-9001|1|A1",
        }),
      ),
    );
  });
});

describe("PacbioCaseModal: editing", () => {
  const existing = {
    id: 7,
    summary: "Tray damaged",
    occurred_on: "2026-11-01",
    instrument_id: null,
    instrument_serial: null,
    run_name: null,
    pool_id: "P1",
    expected_acquisitions: 2,
    cell_type: "sprq_nx",
    created_by: null,
    created_at: "2026-11-01T09:00:00Z",
    mlwh_well_key: null,
  } as unknown as PacbioCaseOut;

  it("edits only the details, sending the full set so a cleared field is cleared", async () => {
    cases.update.mockResolvedValue(saved);
    const { user } = setup({ existing });

    expect(screen.getByRole("dialog", { name: "Edit case details" })).toBeTruthy();
    expect(screen.queryByLabelText("Owner (optional)")).toBeNull();
    expect(screen.queryByText("Already progressed? (optional)")).toBeNull();

    await user.clear(field("Sample / Pool ID (optional)"));
    fireEvent.change(field("Date it happened"), { target: { value: "2026-11-02" } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(cases.update).toHaveBeenCalledWith(7, {
        summary: "Tray damaged",
        occurred_on: "2026-11-02",
        instrument_id: null,
        run_name: null,
        pool_id: null,
        expected_acquisitions: 2,
        cell_type: "sprq_nx",
      }),
    );
  });
});
