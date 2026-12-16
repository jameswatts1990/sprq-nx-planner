import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { creditApi } from "@/api/credit";
import { instrumentsApi } from "@/api/instruments";
import { pacbioCasesApi } from "@/api/pacbioCases";
import { renderWithProviders } from "@/test/render";
import type { PacbioCaseOut } from "@/types/pacbioCase";
import { copyText } from "@/utils/clipboard";
import { downloadCsv } from "@/utils/toCsv";

import { PacbioCaseActions } from "./CreditCaseActions";

// The stage actions are shared with a cell's case (CreditCaseActions); this drives them through
// a case without a cell, whose inputs are all on the case itself.
vi.mock("@/api/pacbioCases", () => ({
  pacbioCasesApi: {
    reportToPacbio: vi.fn(),
    setInternalReport: vi.fn(),
    confirmCredit: vi.fn(),
    setCreditNotes: vi.fn(),
    setCreditOwner: vi.fn(),
    receiveCredit: vi.fn(),
  },
}));
vi.mock("@/api/instruments", () => ({ instrumentsApi: { list: vi.fn() } }));
// Settings never answer: the email falls back to its built-in template, the report to blank settings.
vi.mock("@/api/settings", () => ({
  settingsApi: { getIssueReport: () => new Promise(() => {}), getCreditEmail: () => new Promise(() => {}) },
}));
vi.mock("@/api/credit", () => ({ creditApi: { caseNumberCheck: vi.fn() } }));
vi.mock("@/utils/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("@/utils/toCsv", async (importOriginal) => ({ ...(await importOriginal<object>()), downloadCsv: vi.fn() }));

const api = vi.mocked(pacbioCasesApi);

function pacbioCase(overrides: Partial<PacbioCaseOut> = {}): PacbioCaseOut {
  return {
    id: 7,
    summary: "Tray damaged",
    occurred_on: "2026-11-20",
    instrument_id: null,
    instrument_serial: "84001",
    run_name: "TRACTION-RUN-1",
    pool_id: "P1",
    expected_acquisitions: 2,
    cell_type: "sprq_nx",
    created_by: null,
    created_at: "2026-11-20T09:00:00Z",
    mlwh_well_key: null,
    internal_report_id: null,
    internal_report_at: null,
    pacbio_case_number: null,
    pacbio_reported_at: null,
    pacbio_credit_confirmed_at: null,
    credit_acquisitions: null,
    credit_notes: null,
    credit_received_at: null,
    credit_owner: null,
    credit_source: null,
    ...overrides,
  };
}

const REPORTED = { pacbio_case_number: "CS-1", pacbio_reported_at: "2026-11-21T09:00:00Z" };
const INTERNAL = { ...REPORTED, internal_report_id: "26_NC_S_004", internal_report_at: "2026-11-22T09:00:00Z" };
const CONFIRMED = { ...INTERNAL, credit_acquisitions: 2, pacbio_credit_confirmed_at: "2026-11-23T09:00:00Z" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(instrumentsApi.list).mockResolvedValue([]);
  vi.mocked(creditApi.caseNumberCheck).mockResolvedValue([]);
  for (const fn of [api.reportToPacbio, api.setInternalReport, api.confirmCredit, api.setCreditNotes, api.setCreditOwner, api.receiveCredit]) {
    fn.mockResolvedValue(pacbioCase());
  }
});

describe("PacbioCaseActions: one control per stage", () => {
  it("not yet reported: shows the expected reimbursement, records the case number, and offers the email", async () => {
    const { user, queryClient } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase()} />);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    expect(screen.getByText("2 acquisitions")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Generate email…" }).getAttribute("href")).toMatch(/^mailto:/);
    const add = screen.getByRole("button", { name: "Add case number" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    await user.type(screen.getByPlaceholderText(/Case number, e\.g\./), "  CS-000123 ");
    await user.click(add);
    await waitFor(() => expect(api.reportToPacbio).toHaveBeenCalledWith(7, { case_number: "CS-000123" }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["pacbio-cases"] });
  });

  it("shows why recording the case number failed", async () => {
    api.reportToPacbio.mockRejectedValue(new ApiError(409, {}, "That case number is on another case."));
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase()} />);
    await user.type(screen.getByPlaceholderText(/Case number, e\.g\./), "CS-1");
    await user.click(screen.getByRole("button", { name: "Add case number" }));
    expect(await screen.findByText("That case number is on another case.")).toBeTruthy();
  });

  it("reported: records the internal report ID", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(REPORTED)} />);
    await user.type(screen.getByPlaceholderText(/Report ID, e\.g\./), "26_NC_S_004");
    await user.click(screen.getByRole("button", { name: "Add report ID" }));
    await waitFor(() => expect(api.setInternalReport).toHaveBeenCalledWith(7, { report_id: "26_NC_S_004" }));
  });

  it("internal report done: records the credit, starting from the expected figure", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(INTERNAL)} />);
    expect((screen.getByPlaceholderText(/Acquisitions credited/) as HTMLInputElement).value).toBe("2");
    await user.click(screen.getByRole("button", { name: "Record credit" }));
    await waitFor(() => expect(api.confirmCredit).toHaveBeenCalledWith(7, { acquisitions: 2 }));
  });

  it("won't record a credit of no acquisitions", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(INTERNAL)} />);
    const credited = screen.getByPlaceholderText(/Acquisitions credited/);
    const record = () => screen.getByRole("button", { name: "Record credit" }) as HTMLButtonElement;
    await user.clear(credited);
    expect(record().disabled).toBe(true);
    await user.type(credited, "0");
    expect(record().disabled).toBe(true);
    await user.clear(credited);
    await user.type(credited, "1");
    expect(record().disabled).toBe(false);
  });

  it("confirmed: marks the credit received", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(CONFIRMED)} />);
    await user.click(screen.getByRole("button", { name: "Mark as received in lab" }));
    await waitFor(() => expect(api.receiveCredit).toHaveBeenCalledWith(7));
  });

  it("received: says the case is closed, with its number and credit", () => {
    renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase({ ...CONFIRMED, credit_received_at: "2026-11-24T09:00:00Z" })} />);
    expect(screen.getByText("Credit received in lab — case CS-1 (2 acquisitions credited). This case is closed.")).toBeTruthy();
    expect(screen.queryByText("Expected reimbursement")).toBeNull();
  });
});

describe("PacbioCaseActions: recorded values and notes", () => {
  it("corrects a recorded case number in place", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(INTERNAL)} />);
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    const input = screen.getByRole("textbox", { name: "Case number" });
    await user.clear(input);
    await user.type(input, "CS-2{Enter}");
    await waitFor(() => expect(api.reportToPacbio).toHaveBeenCalledWith(7, { case_number: "CS-2" }));
  });

  it("saves a case note trimmed, and only when it changed", async () => {
    const { user } = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase({ credit_notes: "chased" })} />);
    const save = screen.getByRole("button", { name: "Update note" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.type(screen.getByLabelText("Case notes"), " twice ");
    await user.click(save);
    await waitFor(() => expect(api.setCreditNotes).toHaveBeenCalledWith(7, { notes: "chased twice" }));
  });

  it("compact rows leave out the recorded values and notes", () => {
    renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(INTERNAL)} compact />);
    expect(screen.queryByLabelText("Case notes")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit case number" })).toBeNull();
    expect(screen.queryByText("Expected reimbursement")).toBeNull();
  });
});

describe("PacbioCaseActions: Generate report", () => {
  async function openMenu() {
    const rendered = renderWithProviders(<PacbioCaseActions pacbioCase={pacbioCase(REPORTED)} />);
    await rendered.user.click(screen.getByRole("button", { name: "Generate report ▾" }));
    return rendered;
  }

  it("copies the issue row and shows what was copied", async () => {
    vi.mocked(copyText).mockResolvedValue(true);
    const { user } = await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Copy to clipboard" }));

    const dialog = await screen.findByRole("dialog", { name: "Issue report" });
    expect(within(dialog).getByText(/Report copied to your clipboard/)).toBeTruthy();
    expect(vi.mocked(copyText).mock.calls[0][0]).toContain("CS-1");
  });

  it("says so when the copy fails, pointing at Download CSV", async () => {
    vi.mocked(copyText).mockResolvedValue(false);
    const { user } = await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Copy to clipboard" }));
    expect(await screen.findByText(/Couldn't copy automatically/)).toBeTruthy();
  });

  it("downloads the row as a CSV named after the case", async () => {
    const { user } = await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Download CSV" }));
    expect(await screen.findByText(/CSV downloaded/)).toBeTruthy();
    expect(vi.mocked(downloadCsv)).toHaveBeenCalledWith("pacbio-credit-case-7.csv", expect.stringContaining("CS-1"));
  });

  it("closes the menu on Escape", async () => {
    const { user } = await openMenu();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
