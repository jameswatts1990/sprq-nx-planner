import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { instrumentsApi } from "@/api/instruments";
import { makeDowntime, makeInstrument } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import type { DowntimeWriteOut, InstrumentOut } from "@/types/instrument";

import { InstrumentDowntimeModal } from "./InstrumentDowntimeModal";

vi.mock("@/api/instruments", () => ({
  instrumentsApi: { addDowntime: vi.fn(), updateDowntime: vi.fn(), endDowntime: vi.fn(), deleteDowntime: vi.fn() },
}));
const api = vi.mocked(instrumentsApi);

const TODAY = "2026-12-10";

function written(instrument: InstrumentOut, affected: DowntimeWriteOut["affected_runs"] = []): DowntimeWriteOut {
  return { downtime: null, instrument, affected_runs: affected };
}

function setup(instrument = makeInstrument({ name: "Revio A" })) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  return { ...renderWithProviders(<InstrumentDowntimeModal instrument={instrument} onClose={onClose} onChanged={onChanged} />), instrument, onChanged, onClose };
}

// Date inputs: user-event can't type into type="date" in jsdom, so set the value directly.
const setDate = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  // Only Date is faked (today = 10 Dec 2026); timers stay real so user-event and React Query run normally.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
});
afterEach(() => vi.useRealTimers());

describe("InstrumentDowntimeModal: list", () => {
  it("splits periods into current/upcoming and past, newest past first", () => {
    const instrument = makeInstrument({
      downtimes: [
        makeDowntime({ start_date: "2026-10-01", end_date: "2026-10-02", note: "older" }),
        makeDowntime({ start_date: "2026-11-01", end_date: "2026-11-03", note: "newer" }),
        makeDowntime({ start_date: "2026-12-09", end_date: null, note: "now" }),
        makeDowntime({ start_date: "2026-12-20", end_date: "2026-12-21", kind: "planned", note: "service" }),
      ],
    });
    setup(instrument);

    const ahead = screen.getByRole("list", { name: "Current and upcoming downtime" });
    expect(within(ahead).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("until brought back online"),
      expect.stringContaining("service"),
    ]);
    expect(screen.getByText("Past (2)")).toBeTruthy();
    const pastNotes = [...document.querySelectorAll("details li")].map((li) => li.textContent);
    expect(pastNotes[0]).toContain("newer");
    expect(pastNotes[1]).toContain("older");
  });

  it("keeps a period whose last day is today as current; one that ended yesterday is past", () => {
    const instrument = makeInstrument({
      downtimes: [
        makeDowntime({ start_date: "2026-12-07", end_date: "2026-12-09", note: "ended yesterday" }),
        makeDowntime({ start_date: "2026-12-08", end_date: TODAY, note: "ends today" }),
      ],
    });
    setup(instrument);

    const ahead = screen.getByRole("list", { name: "Current and upcoming downtime" });
    expect(within(ahead).getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("ends today")]);
    expect(screen.getByText("Past (1)")).toBeTruthy();
    expect(document.querySelector("details li")?.textContent).toContain("ended yesterday");
  });

  it("offers End today only for a period under way, not one that starts later", () => {
    const instrument = makeInstrument({
      downtimes: [makeDowntime({ start_date: "2026-12-09", note: "now" }), makeDowntime({ start_date: "2026-12-20", note: "later" })],
    });
    setup(instrument);
    const [now, later] = within(screen.getByRole("list", { name: "Current and upcoming downtime" })).getAllByRole("listitem");
    expect(within(now).queryByRole("button", { name: "End today" })).toBeTruthy();
    expect(within(later).queryByRole("button", { name: "End today" })).toBeNull();
  });

  it("says when there's nothing current or upcoming", () => {
    setup();
    expect(screen.getByText("No current or upcoming downtime.")).toBeTruthy();
  });
});

describe("InstrumentDowntimeModal: add and edit", () => {
  it("adds a period from today by default, with the note trimmed, and says no runs are affected", async () => {
    const { user, instrument, onChanged } = setup();
    api.addDowntime.mockResolvedValue(written(instrument));

    await user.click(screen.getByRole("button", { name: "Planned" }));
    await user.type(screen.getByLabelText("Reason (optional)"), "  laser swap  ");
    await user.click(screen.getByRole("button", { name: "Add downtime" }));

    expect(await screen.findByText("Saved. No runs are booked on those days.")).toBeTruthy();
    expect(api.addDowntime).toHaveBeenCalledWith(instrument.id, { start_date: TODAY, end_date: null, kind: "planned", note: "laser swap" });
    expect(onChanged).toHaveBeenCalled();
  });

  it("lists runs already booked on the down days, never moved", async () => {
    const { user, instrument } = setup();
    api.addDowntime.mockResolvedValue(
      written(instrument, [
        { run_id: 5, load_date: "2026-12-11", run_name: "TRACTION-RUN-5", status: "planned", plates: [1] },
        { run_id: 6, load_date: "2026-12-08", run_name: null, status: "running", plates: [2] },
      ]),
    );
    await user.click(screen.getByRole("button", { name: "Add downtime" }));

    expect(await screen.findByText(/2 runs are already booked on down days and weren't moved/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Run TRACTION-RUN-5 — loads/ }).getAttribute("href")).toBe("/schedule?from=2026-12-11");
    expect(screen.getByText(/its Plate 2 acquires on a down day/)).toBeTruthy();
    expect(screen.getByText(/already loaded/)).toBeTruthy();
  });

  it("refuses a last day before the first", () => {
    setup();
    setDate("First down day", "2026-12-15");
    setDate("Last down day", "2026-12-14");
    expect(screen.getByText("The last down day can't be before the first.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add downtime" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("edits a period in the same form, and Cancel edit goes back to adding", async () => {
    const period = makeDowntime({ start_date: "2026-12-20", end_date: "2026-12-21", kind: "planned", note: "service" });
    const { user, instrument } = setup(makeInstrument({ downtimes: [period] }));
    api.updateDowntime.mockResolvedValue(written(instrument));

    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByText("Edit downtime")).toBeTruthy();
    expect((screen.getByLabelText("First down day") as HTMLInputElement).value).toBe("2026-12-20");
    setDate("Last down day", "2026-12-22");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateDowntime).toHaveBeenCalledWith(instrument.id, period.id, {
        start_date: "2026-12-20",
        end_date: "2026-12-22",
        kind: "planned",
        note: "service",
      }),
    );
    expect(await screen.findByText("Add downtime", { selector: "div" })).toBeTruthy();
  });

  it("shows the server's reason when a save is refused", async () => {
    const { user } = setup();
    api.addDowntime.mockRejectedValue(new ApiError(409, {}, "Overlaps the period from 9 Dec."));
    await user.click(screen.getByRole("button", { name: "Add downtime" }));
    expect(await screen.findByText("Overlaps the period from 9 Dec.")).toBeTruthy();
  });
});

describe("InstrumentDowntimeModal: end and delete", () => {
  it("End today ends the period under way", async () => {
    const period = makeDowntime({ start_date: "2026-12-09" });
    const { user, instrument, onChanged } = setup(makeInstrument({ downtimes: [period] }));
    api.endDowntime.mockResolvedValue(written(instrument));

    await user.click(screen.getByRole("button", { name: "End today" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.endDowntime).toHaveBeenCalledWith(instrument.id, period.id);
  });

  it("Delete asks first, then deletes; deleting the period being edited resets the form", async () => {
    const period = makeDowntime({ start_date: "2026-12-20", note: "service" });
    const { user, instrument, onChanged } = setup(makeInstrument({ downtimes: [period] }));
    api.deleteDowntime.mockResolvedValue(undefined as never);

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: "Delete this downtime?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete this downtime?" })).toBeNull());
    expect(api.deleteDowntime).toHaveBeenCalledWith(instrument.id, period.id);
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add downtime" })).toBeTruthy();
  });

  it("keeps the delete dialog open with the reason when it fails", async () => {
    const period = makeDowntime({ start_date: "2026-12-20" });
    const { user } = setup(makeInstrument({ downtimes: [period] }));
    api.deleteDowntime.mockRejectedValue(new ApiError(404, {}, "That downtime no longer exists."));

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(screen.getByRole("dialog", { name: "Delete this downtime?" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("That downtime no longer exists.")).toBeTruthy();
  });
});
