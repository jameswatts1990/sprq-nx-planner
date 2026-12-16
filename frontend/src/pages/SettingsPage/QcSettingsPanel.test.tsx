import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { settingsApi } from "@/api/settings";
import { renderWithProviders } from "@/test/render";

import { QcSettingsPanel } from "./QcSettingsPanel";

vi.mock("@/api/settings", () => ({ settingsApi: { getQc: vi.fn(), updateQc: vi.fn() } }));
const api = vi.mocked(settingsApi);

const overdue = () => screen.getByRole("spinbutton", { name: "Days before an open credit case is overdue" });
const lookback = () => screen.getByRole("spinbutton", { name: "Days the QC Review list looks back" });
const save = () => screen.getByRole("button", { name: "Save" });

async function renderLoaded() {
  api.getQc.mockResolvedValue({ overdue_days: 14, review_lookback_days: 30 });
  const rendered = renderWithProviders(<QcSettingsPanel />);
  await screen.findByText("All changes saved");
  return rendered;
}

beforeEach(() => vi.resetAllMocks());

describe("QcSettingsPanel", () => {
  it("shows the saved values, with Save off until something changes", async () => {
    await renderLoaded();
    expect((overdue() as HTMLInputElement).value).toBe("14");
    expect((lookback() as HTMLInputElement).value).toBe("30");
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ["0", "Overdue after: enter a whole number of days from 1 to 365."],
    ["366", "Overdue after: enter a whole number of days from 1 to 365."],
    ["2.5", "Overdue after: enter a whole number of days from 1 to 365."],
  ])("refuses %s overdue days", async (value, message) => {
    const { user } = await renderLoaded();
    await user.clear(overdue());
    await user.type(overdue(), value);
    expect(screen.getByText(message)).toBeTruthy();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it("allows up to 730 days of QC Review lookback, not more", async () => {
    const { user } = await renderLoaded();
    await user.clear(lookback());
    await user.type(lookback(), "731");
    expect(screen.getByText("QC Review looks back: enter a whole number of days from 1 to 730.")).toBeTruthy();
    await user.clear(lookback());
    await user.type(lookback(), "730");
    expect((save() as HTMLButtonElement).disabled).toBe(false);
  });

  it("saves, then refreshes the QC nav count and the QC Review list", async () => {
    const { user, queryClient } = await renderLoaded();
    api.updateQc.mockResolvedValue({ overdue_days: 21, review_lookback_days: 30 });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.clear(overdue());
    await user.type(overdue(), "21");
    await user.click(save());

    expect(await screen.findByText("All changes saved")).toBeTruthy();
    expect(api.updateQc).toHaveBeenCalledWith({ overdue_days: 21, review_lookback_days: 30 });
    expect(queryClient.getQueryData(["qc-settings"])).toEqual({ overdue_days: 21, review_lookback_days: 30 });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-summary"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qc-review"] });
  });

  it("shows the server's reason when a save is refused", async () => {
    const { user } = await renderLoaded();
    api.updateQc.mockRejectedValue(
      new ApiError(422, { detail: [{ loc: ["body", "overdue_days"], msg: "Input should be less than or equal to 365" }] }),
    );
    await user.clear(overdue());
    await user.type(overdue(), "20");
    await user.click(save());
    expect(await screen.findByText(/Couldn't save the QC settings\. Not accepted — /)).toBeTruthy();
  });

  it("says when the settings can't be loaded", async () => {
    api.getQc.mockRejectedValue(new ApiError(500, {}));
    renderWithProviders(<QcSettingsPanel />);
    await waitFor(() => expect(screen.getByText(/Couldn't load the QC settings\. The server hit a problem/)).toBeTruthy());
  });
});
