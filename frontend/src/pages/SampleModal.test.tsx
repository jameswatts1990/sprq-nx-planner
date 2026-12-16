import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { importsApi } from "@/api/imports";
import { samplesApi } from "@/api/samples";
import { settingsApi } from "@/api/settings";
import { renderWithProviders } from "@/test/render";
import type { ImportField } from "@/types/importing";
import type { SampleOut } from "@/types/sample";

import { SampleModal } from "./SampleModal";

vi.mock("@/api/imports", () => ({ importsApi: { fields: vi.fn() } }));
vi.mock("@/api/samples", () => ({ samplesApi: { create: vi.fn(), update: vi.fn() } }));
vi.mock("@/api/settings", () => ({ settingsApi: { getSampleDefaults: vi.fn(), getScheduling: vi.fn() } }));
const samples = vi.mocked(samplesApi);

// The form is laid out from the backend's import-field spec; these are the fields under test.
const FIELDS: ImportField[] = [
  { key: "pool_id", label: "Pool ID", kind: "text", required: true, example: "" },
  { key: "priority", label: "Priority", kind: "select", required: false, example: "", choices: ["Standard (3)", "High (1)"] },
  { key: "barcodes", label: "Barcodes", kind: "barcodes", required: true, example: "" },
  { key: "cleaned_complex_volume", label: "Cleaned complex vol", kind: "number", required: false, example: "" },
  { key: "loading_buffer_volume", label: "Loading buffer vol", kind: "number", required: false, example: "" },
  { key: "movie_time_hours", label: "Movie time", kind: "number", required: false, example: "" },
];

const box = (label: RegExp) => screen.getByRole("textbox", { name: label }) as HTMLInputElement;
/** The form's fields come from a query: wait for them before typing. */
const formReady = () => screen.findByRole("textbox", { name: /^Pool ID/ });
const DUPLICATE = new ApiError(409, { detail: { code: "duplicate_pool", message: "TRAC-2-1 has been seen 2 times before.", seen_count: 2 } });

function setup(props: Partial<Parameters<typeof SampleModal>[0]> = {}) {
  const onClose = vi.fn();
  return { ...renderWithProviders(<SampleModal onClose={onClose} {...props} />), onClose };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(importsApi.fields).mockResolvedValue(FIELDS);
  vi.mocked(settingsApi.getSampleDefaults).mockResolvedValue({
    adaptive_loading: "True",
    full_resolution_base_q: "False",
    base_kinetics: "False",
    priority: "Standard (3)",
  });
  vi.mocked(settingsApi.getScheduling).mockResolvedValue({ default_movie_hours: 24 } as never);
  samples.create.mockResolvedValue({} as SampleOut);
});

describe("SampleModal: add to backlog", () => {
  it("starts from the lab's defaults and needs a Pool ID and a barcode", async () => {
    const { user } = setup();
    await waitFor(() => expect((screen.getByRole("combobox", { name: /^Priority/ }) as HTMLSelectElement).value).toBe("Standard (3)"));
    await waitFor(() => expect(box(/^Movie time/).value).toBe("24"));

    await user.click(screen.getByRole("button", { name: "Add to backlog" }));
    expect(screen.getByText("Pool ID is required.")).toBeTruthy();
    await user.type(box(/^Pool ID/), "TRAC-2-1");
    await user.click(screen.getByRole("button", { name: "Add to backlog" }));
    expect(screen.getByText("At least one barcode is required.")).toBeTruthy();
    expect(samples.create).not.toHaveBeenCalled();
  });

  it("sends the sample with barcodes split and blanks as null, then closes", async () => {
    const { user, onClose } = setup();
    await waitFor(() => expect(box(/^Movie time/).value).toBe("24"));
    await user.type(box(/^Pool ID/), " TRAC-2-1 ");
    await user.type(box(/^Barcodes/), "bc2001, bc2002 bc2003");
    await user.click(screen.getByRole("button", { name: "Add to backlog" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(samples.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pool_id: "TRAC-2-1",
        barcodes: ["bc2001", "bc2002", "bc2003"],
        priority: "Standard (3)",
        movie_time_hours: 24,
        cleaned_complex_volume: null,
        notes: null,
      }),
      false,
    );
  });

  it("asks before adding a Pool ID seen before, and Add anyway resends allowing the duplicate", async () => {
    samples.create.mockRejectedValueOnce(DUPLICATE).mockResolvedValueOnce({} as SampleOut);
    const { user, onClose } = setup();
    await formReady();
    await user.type(box(/^Pool ID/), "TRAC-2-1");
    await user.type(box(/^Barcodes/), "bc2001");
    await user.click(screen.getByRole("button", { name: "Add to backlog" }));

    expect(await screen.findByText(/TRAC-2-1 has been seen 2 times before\. Duplicates are allowed/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add anyway" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(samples.create).toHaveBeenLastCalledWith(expect.objectContaining({ pool_id: "TRAC-2-1" }), true);
  });

  it("drops the duplicate question when the Pool ID is changed", async () => {
    samples.create.mockRejectedValueOnce(DUPLICATE);
    const { user } = setup();
    await formReady();
    await user.type(box(/^Pool ID/), "TRAC-2-1");
    await user.type(box(/^Barcodes/), "bc2001");
    await user.click(screen.getByRole("button", { name: "Add to backlog" }));
    await screen.findByRole("button", { name: "Add anyway" });

    await user.type(box(/^Pool ID/), "0");
    expect(screen.queryByRole("button", { name: "Add anyway" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add to backlog" })).toBeTruthy();
  });

  it("keeps the loading buffer at 25 µL minus the complex, and flags a hand-set value with a reset", async () => {
    const { user } = setup();
    await formReady();
    await user.type(box(/^Cleaned complex vol/), "8.1");
    expect(box(/^Loading buffer vol/).value).toBe("16.9");

    await user.clear(box(/^Loading buffer vol/));
    await user.type(box(/^Loading buffer vol/), "20");
    expect(screen.getByText(/Loading buffer is 20 µL, above the 16\.9 µL/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Use 16.9 µL" }));
    expect(box(/^Loading buffer vol/).value).toBe("16.9");
  });

  it("keeps a hand-set loading buffer when the complex changes, and tracks again after a reset", async () => {
    const { user } = setup();
    await formReady();
    await user.type(box(/^Cleaned complex vol/), "8");
    await user.clear(box(/^Loading buffer vol/));
    await user.type(box(/^Loading buffer vol/), "20");

    await user.clear(box(/^Cleaned complex vol/));
    await user.type(box(/^Cleaned complex vol/), "10");
    expect(box(/^Loading buffer vol/).value).toBe("20");

    await user.click(screen.getByRole("button", { name: "Use 15 µL" }));
    expect(box(/^Loading buffer vol/).value).toBe("15");
    await user.clear(box(/^Cleaned complex vol/));
    await user.type(box(/^Cleaned complex vol/), "5");
    expect(box(/^Loading buffer vol/).value).toBe("20");
  });
});

describe("SampleModal: edit", () => {
  const existing = {
    id: 7,
    pool_id: "TRAC-2-1",
    barcodes: ["bc2001"],
    sanger_ids: [],
    priority: "High (1)",
    cleaned_complex_volume: null,
    loading_buffer_volume: null,
    notes: null,
  } as unknown as SampleOut;

  it("locks the Pool ID and saves the rest", async () => {
    samples.update.mockResolvedValue({} as SampleOut);
    const { user, onClose } = setup({ sample: existing });
    expect(screen.getByRole("dialog", { name: "Edit backlog sample" })).toBeTruthy();
    await waitFor(() => expect(box(/^Pool ID/).disabled).toBe(true));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [id, body] = samples.update.mock.calls[0];
    expect(id).toBe(7);
    expect(body).toMatchObject({ barcodes: ["bc2001"], priority: "High (1)" });
    expect(body).not.toHaveProperty("pool_id");
  });
});
