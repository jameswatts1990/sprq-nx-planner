import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { importsApi } from "@/api/imports";
import { renderWithProviders } from "@/test/render";
import type { ExistingState, ImportField, ImportPreviewResult, ImportResult, SchedulerPool } from "@/types/importing";

import { ImportPage } from "./ImportPage";

vi.mock("@/api/imports", () => ({
  importsApi: {
    fields: vi.fn(),
    latest: vi.fn(),
    preview: vi.fn(),
    poolCheck: vi.fn(),
    create: vi.fn(),
    undo: vi.fn(),
    schedulerConvert: vi.fn(),
  },
  importTemplateUrl: () => "/api/imports/template",
}));
const api = vi.mocked(importsApi);

const FIELDS: ImportField[] = [
  { key: "pool_id", label: "Pool ID", kind: "text", required: true, example: "" },
  { key: "plate_id", label: "Plate ID", kind: "text", required: false, example: "" },
  { key: "barcodes", label: "Barcodes", kind: "barcodes", required: true, example: "" },
];

const CSV = "Pool ID,Plate ID,Barcodes\nP1,,bc1\nP2,,bc2\nP3,,bc3";

function previewOf(rows: string[][], map: Record<string, number> = { pool_id: 0, plate_id: 1, barcodes: 2 }): ImportPreviewResult {
  return {
    has_header: true,
    columns: [
      { index: 0, name: "Pool ID" },
      { index: 1, name: "Plate ID" },
      { index: 2, name: "Barcodes" },
    ],
    suggested_map: map,
    sample_rows: rows,
    row_count: rows.length,
    unmatched_required: [],
    within_file_duplicates: [],
  };
}

const ROWS = [
  ["P1", "", "bc1"],
  ["P2", "", "bc2"],
  ["P3", "", "bc3"],
];

function inRunnx(states: Record<string, ExistingState>) {
  api.poolCheck.mockImplementation(async (pools) => ({
    pools: pools.map((p) => ({ ...p, state: states[p.pool_id] ?? "new", sample_count: 1 })),
  }));
}

function result(overrides: Partial<ImportResult> = {}): ImportResult {
  return {
    import_batch_id: 12,
    row_count: 3,
    imported_count: 3,
    skipped_count: 0,
    duplicate_count: 0,
    warnings: [],
    rejected: [],
    skipped: [],
    duplicates: [],
    samples: [],
    updated_count: 0,
    updated: [],
    ...overrides,
  };
}

/** Paste the CSV and go to the mapping step. */
async function toMapping(preview = previewOf(ROWS)) {
  api.preview.mockResolvedValue(preview);
  const rendered = renderWithProviders(<ImportPage />);
  const box = await screen.findByPlaceholderText(/Paste CSV here/);
  fireEvent.change(box, { target: { value: CSV } });
  await rendered.user.click(screen.getByRole("button", { name: "Continue to mapping" }));
  await screen.findByRole("heading", { name: "Review columns" });
  return rendered;
}

// "Import 3 samples", "Update 1 sample", "Import 2 samples · update 1" - not "Update all waiting".
const importButton = () => screen.getByRole("button", { name: /^(Import|Update) \d/ }) as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  api.fields.mockResolvedValue(FIELDS);
  api.latest.mockResolvedValue(null);
  inRunnx({});
});

describe("ImportPage: paste and map", () => {
  it("sends the pasted text for a preview, then shows every row and checks which pools exist", async () => {
    await toMapping();
    expect(api.preview).toHaveBeenCalledWith({ raw_text: CSV, has_header: true });
    expect(screen.getByText("Showing all 3 rows.")).toBeTruthy();
    await waitFor(() => expect(importButton().textContent).toBe("Import 3 samples"));
    expect(api.poolCheck).toHaveBeenCalledWith([
      { pool_id: "P1", plate_id: null },
      { pool_id: "P2", plate_id: null },
      { pool_id: "P3", plate_id: null },
    ]);
  });

  it("asks for a column for each required field before importing", async () => {
    await toMapping(previewOf(ROWS, { pool_id: 0 }));
    expect(screen.getByText("Barcodes", { selector: "b" })).toBeTruthy();
    expect(screen.getByText(/Map a column for:/)).toBeTruthy();
    await waitFor(() => expect(importButton().disabled).toBe(true));
  });

  it("says how many rows have no barcode and will be skipped", async () => {
    await toMapping(previewOf([...ROWS.slice(0, 2), ["P3", "", ""]]));
    expect(screen.getByText("1 of 3 rows have no barcode and will be skipped.")).toBeTruthy();
    await waitFor(() => expect(importButton().textContent).toBe("Import 2 samples"));
  });

  it("warns about a pool that lists a barcode twice", async () => {
    await toMapping(previewOf([["P1", "", "bc1, bc1, bc2"], ...ROWS.slice(1)]));
    expect(screen.getByText(/A pool lists a barcode more than once — each barcode is imported once: P1: bc1/)).toBeTruthy();
  });

  it("shows why a preview failed", async () => {
    api.preview.mockRejectedValue(new ApiError(422, { detail: "The file has no rows." }, "The file has no rows."));
    const { user } = renderWithProviders(<ImportPage />);
    fireEvent.change(await screen.findByPlaceholderText(/Paste CSV here/), { target: { value: "x" } });
    await user.click(screen.getByRole("button", { name: "Continue to mapping" }));
    expect(await screen.findByText("The file has no rows.")).toBeTruthy();
  });
});

describe("ImportPage: pools already in RunNx", () => {
  it("skips a waiting pool by default, and Update all waiting turns it into an update", async () => {
    inRunnx({ P1: "waiting" });
    const { user } = await toMapping();

    expect(await screen.findByText(/1 waiting in the backlog \(skipped unless you choose Update\)/)).toBeTruthy();
    expect(importButton().textContent).toBe("Import 2 samples");

    await user.click(screen.getByRole("button", { name: "Update all waiting" }));
    expect(importButton().textContent).toBe("Import 2 samples · update 1");
    expect((screen.getByRole("combobox", { name: "What to do with P1" }) as HTMLSelectElement).value).toBe("update");

    api.create.mockResolvedValue(result({ imported_count: 2, updated_count: 1 }));
    await user.click(importButton());
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        raw_text: CSV,
        filename: null,
        has_header: true,
        column_map: { pool_id: 0, plate_id: 1, barcodes: 2 },
        existing: { P1: "update" },
      }),
    );
  });

  it("skips a scheduled pool, imports a finished one again as a repeat", async () => {
    inRunnx({ P1: "active", P2: "finished" });
    await toMapping();
    expect(await screen.findByText(/1 scheduled or running \(skipped\)/)).toBeTruthy();
    expect(screen.getByText(/1 finished, failed or cancelled \(imported again as a repeat\)/)).toBeTruthy();
    expect(importButton().textContent).toBe("Import 2 samples");

    const p2 = screen.getByRole("combobox", { name: "What to do with P2" }) as HTMLSelectElement;
    expect([...p2.options].map((o) => o.textContent)).toEqual(["Import as a repeat", "Skip"]);
  });

  it("each pool's choice changes the count, and Skip on everything leaves nothing to import", async () => {
    inRunnx({ P1: "waiting", P2: "waiting", P3: "waiting" });
    const { user } = await toMapping();
    await screen.findByText(/pools are already in RunNx/); // the count is in its own <b>

    expect(screen.getByText(/Nothing to import: every row is already in RunNx and set to/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 0 samples" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Import 0 samples" }) as HTMLButtonElement).disabled).toBe(true);

    await user.selectOptions(screen.getByRole("combobox", { name: "What to do with P2" }), "add");
    expect(importButton().textContent).toBe("Import 1 sample");
    await user.selectOptions(screen.getByRole("combobox", { name: "What to do with P3" }), "update");
    expect(importButton().textContent).toBe("Import 1 sample · update 1");
  });

  it("a second row updating the same pool is shown as skipped", async () => {
    inRunnx({ P1: "waiting" });
    const { user } = await toMapping(previewOf([["P1", "", "bc1"], ["P1", "", "bc9"], ["P2", "", "bc2"]]));
    await user.click(await screen.findByRole("button", { name: "Update all waiting" }));
    expect(screen.getByTitle("An earlier row with this Pool ID already updates it.").textContent).toBe("Skipped");
    expect(importButton().textContent).toBe("Import 1 sample · update 1");
  });

  it("still lets you import when the pool check fails, saying what the server will do", async () => {
    api.poolCheck.mockRejectedValue(new ApiError(500, {}));
    await toMapping();
    expect(await screen.findByText(/Couldn't check which pools are already in RunNx\..*Importing still skips any pool already waiting/)).toBeTruthy();
    expect(importButton().disabled).toBe(false);
  });
});

describe("ImportPage: scheduler sheet", () => {
  function pool(pool_id: string, status: SchedulerPool["status"], row: string[], portion_percent = 100): SchedulerPool {
    return { pool_id, status, portion_percent, note: null, members: [{ label: pool_id, portion_percent }], row, duplicate_barcodes: [] };
  }

  it("imports whole-cell pools and only the part-cell pools ticked to include", async () => {
    api.schedulerConvert.mockResolvedValue({
      columns: ["Pool ID", "Plate ID", "Barcodes"],
      pools: [pool("P1", "ok", ROWS[0]), pool("P2", "review", ROWS[1], 50), pool("P3", "review", ROWS[2], 66)],
      source_row_count: 3,
      pool_count: 3,
      review_count: 2,
      warnings: [],
    });
    api.preview.mockResolvedValue(previewOf(ROWS));
    api.create.mockResolvedValue(result({ imported_count: 2 }));
    const { user } = renderWithProviders(<ImportPage />);
    await screen.findByPlaceholderText(/Paste CSV here/);

    await user.click(screen.getByRole("button", { name: "More upload options" }));
    await user.click(screen.getByRole("menuitem", { name: /Upload from scheduler/ }));
    const sheetInput = document.querySelector<HTMLInputElement>('input[type="file"][accept=".csv,.tsv,.txt,.xlsx"]')!;
    await user.upload(sheetInput, new File(["Pool ID,Portion\nP1,100"], "scheduler.csv", { type: "text/csv" }));

    await screen.findByRole("heading", { name: "Review columns" });
    expect(screen.getByText(/pools don't add up to a/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: /Include P3/ }));
    await user.click(importButton());

    await waitFor(() => expect(api.create).toHaveBeenCalled());
    const sent = api.create.mock.calls[0][0].raw_text.split("\r\n");
    expect(sent).toEqual(["Pool ID,Plate ID,Barcodes", "P1,,bc1", "P3,,bc3"]);
  });
});

describe("ImportPage: result and undo", () => {
  it("shows the result, then Undo import removes what it added", async () => {
    api.create.mockResolvedValue(
      result({ imported_count: 2, updated_count: 1, updated: [{ sample_id: 5, pool_id: "P1", changed_fields: ["target_oplc"] }] as never }),
    );
    api.undo.mockResolvedValue({ import_batch_id: 12, removed_count: 2 });
    const { user } = await toMapping();
    await waitFor(() => expect(importButton().disabled).toBe(false));
    await user.click(importButton());

    expect(await screen.findByRole("heading", { name: "Import result" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "P1" }).getAttribute("href")).toBe("/samples/5");
    expect(screen.getByText("Target OPLC")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Undo import" }));
    const dialog = screen.getByRole("dialog", { name: "Undo this import?" });
    await user.click(within(dialog).getByRole("button", { name: "Undo import" }));

    expect(await screen.findByText(/Import undone — removed/)).toBeTruthy();
    expect(api.undo).toHaveBeenCalledWith(12);
  });

  it("keeps the undo dialog open with the reason when it's too late", async () => {
    api.create.mockResolvedValue(result());
    api.undo.mockRejectedValue(new ApiError(409, {}, "2 of these samples have been scheduled."));
    const { user } = await toMapping();
    await waitFor(() => expect(importButton().disabled).toBe(false));
    await user.click(importButton());
    await user.click(await screen.findByRole("button", { name: "Undo import" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Undo import" }));
    expect(await screen.findByText("2 of these samples have been scheduled.")).toBeTruthy();
  });

  it("shows why an import was refused", async () => {
    api.create.mockRejectedValue(new ApiError(409, {}, "Another import is running."));
    const { user } = await toMapping();
    await waitFor(() => expect(importButton().disabled).toBe(false));
    await user.click(importButton());
    expect(await screen.findByText("Another import is running.")).toBeTruthy();
  });
});
