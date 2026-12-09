// useScheduleActions, part 2: clear week, plain drop (place), day-note move, Autoschedule and
// Recalculate. Part 1 (useScheduleActions.test.tsx) covers swap, move and the removes.
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { cellUsesApi } from "@/api/cellUses";
import { scheduleNotesApi } from "@/api/scheduleNotes";
import { schedulerApi } from "@/api/schedulerGrid";
import type { GridSelection } from "@/components/scheduler/useGridSelection";
import type { SlotSelection } from "@/components/scheduler/useSlotSelection";
import { makeRun, makeStage } from "@/test/factories";
import { renderHookWithProviders } from "@/test/render";
import { inTimeZone } from "@/test/timeZone";
import type { ScheduleNoteOut } from "@/types/scheduleNote";
import type { AutoFillResponse, RunDesignState } from "@/types/schedulerGrid";
import { localWallTimeToUtcParts } from "@/utils/calendarDates";

import { clearUndo } from "./useUndoSlot";
import { useScheduleActions, type UseScheduleActionsArgs } from "./useScheduleActions";

vi.mock("@/api/cellUses", () => ({ cellUsesApi: { bulkRemove: vi.fn(), restore: vi.fn(), place: vi.fn() } }));
vi.mock("@/api/schedulerGrid", () => ({ schedulerApi: { autoFill: vi.fn(), recalculate: vi.fn() } }));
vi.mock("@/api/scheduleNotes", () => ({ scheduleNotesApi: { move: vi.fn() } }));
vi.mock("@/api/settings", () => ({ settingsApi: { getScheduling: () => new Promise(() => {}) } }));

const cellUses = vi.mocked(cellUsesApi);
const scheduler = vi.mocked(schedulerApi);
const notes = vi.mocked(scheduleNotesApi);

const runDesign: RunDesignState = {
  max_uses: 3,
  run_time_hours: 24,
  movie_times: [24],
  objective: "fewest",
  cells_per_day: 4,
  load_hour: 9,
} as RunDesignState;

function setup(overrides: Partial<UseScheduleActionsArgs> = {}) {
  const selection = { clear: vi.fn() } as unknown as GridSelection;
  const args: UseScheduleActionsArgs = {
    selection,
    slotSelection: { selectedStages: [], clear: vi.fn() } as unknown as SlotSelection,
    selectedCells: [],
    runDesign,
    weekPlannedStages: [],
    visibleRuns: [],
    ...overrides,
  };
  return { ...renderHookWithProviders(() => useScheduleActions(args)), selection };
}

function filled(overrides: Partial<AutoFillResponse> = {}): AutoFillResponse {
  return {
    placed_sample_ids: [],
    unplaced_sample_ids: [],
    unplaced_pool_ids: [],
    skipped_cells: [],
    window_flags: [],
    reuse_timing_flags: [],
    barcode_conflicts: [],
    runs: [],
    disposed_cell_ids: [],
    day_changed_sample_ids: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  clearUndo();
});

describe("clear the week", () => {
  it("removes every planned sample in one request and offers Undo", async () => {
    const stages = [makeStage(), makeStage(), makeStage()];
    cellUses.bulkRemove.mockResolvedValue({ removed_count: 3, removed_ids: [], failed: [], snapshot: [{} as never] });
    const { result } = setup({ weekPlannedStages: stages });

    act(() => result.current.onRequestClearSchedule());
    expect(result.current.clearConfirmOpen).toBe(true);
    act(() => result.current.clearSchedule.mutate());

    expect(await screen.findByText("Cleared 3 samples from the schedule.")).toBeTruthy();
    expect(cellUses.bulkRemove).toHaveBeenCalledWith(stages.map((s) => s.cell_use_id));
    expect(result.current.clearConfirmOpen).toBe(false);
    expect(result.current.runDesignNote).toBeNull();
  });

  it("warns how many couldn't be cleared, and why", async () => {
    cellUses.bulkRemove.mockResolvedValue({
      removed_count: 1,
      removed_ids: [],
      failed: [{ cell_use_id: 1, reason: "Its run is loaded." }],
      snapshot: [{} as never],
    });
    const { result } = setup({ weekPlannedStages: [makeStage(), makeStage()] });
    act(() => result.current.clearSchedule.mutate());
    await waitFor(() =>
      expect(result.current.runDesignNote).toEqual({
        tone: "warn",
        icon: "!",
        text: "1 of 2 sample(s) cleared; 1 could not be removed (Its run is loaded.).",
      }),
    );
  });

  it("reports a failed clear", async () => {
    cellUses.bulkRemove.mockRejectedValue(new ApiError(500, {}));
    const { result } = setup();
    act(() => result.current.clearSchedule.mutate());
    await waitFor(() => expect(result.current.runDesignNote?.tone).toBe("bad"));
    expect(result.current.runDesignNote?.text).toMatch(/^Couldn't clear the schedule\. The server hit a problem/);
  });
});

describe("drop a backlog sample on an empty slot", () => {
  const drop = { sample_id: 31, instrument_serial: "84001", load_date: "2026-12-07", slot_index: 0 as const };

  it("places it, then Undo sends it back to the backlog", async () => {
    const placed = makeStage({ sample_id: 31, sample_pool_id: "POOL-31" });
    cellUses.place.mockResolvedValue(makeRun({ stages: [placed] }));
    cellUses.bulkRemove.mockResolvedValue({ removed_count: 1, removed_ids: [], failed: [], snapshot: [] });
    const { result, user } = setup();

    act(() => result.current.autoPlace.mutate(drop));
    expect(await screen.findByText("Placed POOL-31.")).toBeTruthy();
    expect(result.current.placementAdvisory).toBeNull();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("POOL-31 is back in the backlog.")).toBeTruthy();
    expect(cellUses.bulkRemove).toHaveBeenCalledWith([placed.cell_use_id]);
  });

  it("explains a queued start and a reuse past its 108-hour window", async () => {
    const run = makeRun({
      stages: [makeStage({ sample_id: 31, use_number: 2, reuse_window_exceeded: true, cell_use_status: "planned" })],
      starts_later_than_requested: true,
      effective_start_at: "2026-12-07T18:00:00Z",
    });
    cellUses.place.mockResolvedValue(run);
    const { result } = setup();

    act(() => result.current.autoPlace.mutate(drop));
    await waitFor(() => expect(result.current.placementAdvisory).not.toBeNull());
    expect(result.current.placementAdvisory).toMatch(/^Revio 84001 is busy, so this run has to queue/);
    expect(result.current.placementAdvisory).toMatch(/gone past its 108-hour reuse window/);
  });

  it("names a plate that acquires on a down day", async () => {
    const run = makeRun({ stages: [makeStage({ sample_id: 31 })] });
    run.plates[0].acquires_in_downtime = true;
    cellUses.place.mockResolvedValue(run);
    const { result } = setup();
    act(() => result.current.autoPlace.mutate(drop));
    await waitFor(() => expect(result.current.placementAdvisory).toMatch(/^Plate 1 acquires on a day this instrument is down/));
  });

  it("an Undo that can't remove it says why", async () => {
    cellUses.place.mockResolvedValue(makeRun({ stages: [makeStage({ sample_id: 31, sample_pool_id: "POOL-31" })] }));
    cellUses.bulkRemove.mockResolvedValue({ removed_count: 0, removed_ids: [], failed: [{ cell_use_id: 1, reason: "Its run is loaded." }], snapshot: [] });
    const { result, user } = setup();
    act(() => result.current.autoPlace.mutate(drop));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Couldn't undo. Its run is loaded.")).toBeTruthy();
  });

  it("a refused drop shows the reason", async () => {
    cellUses.place.mockRejectedValue(new ApiError(409, {}, "That slot is taken."));
    const { result } = setup();
    act(() => result.current.autoPlace.mutate(drop));
    await waitFor(() => expect(result.current.removeSlotsError).toBe("That slot is taken."));
  });
});

describe("drag a day note", () => {
  const note: ScheduleNoteOut = {
    id: 5,
    note_date: "2026-12-07",
    body: "Engineer visit",
    instrument_ids: [1],
    instrument_serials: ["84001"],
    created_by: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
  };
  const move = { note_date: "2026-12-08", from_instrument_serial: "84001", to_instrument_serial: "84002" };

  it("moves it at once, before the server answers", async () => {
    notes.move.mockReturnValue(new Promise(() => {}));
    const { result, queryClient } = setup();
    queryClient.setQueryData(["schedule-notes", "week"], [note]);

    act(() => result.current.moveNote.mutate({ note, move, toInstrumentId: 2 }));
    await waitFor(() =>
      expect(queryClient.getQueryData<ScheduleNoteOut[]>(["schedule-notes", "week"])?.[0]).toMatchObject({
        note_date: "2026-12-08",
        instrument_serials: ["84002"],
        instrument_ids: [2],
      }),
    );
  });

  it("puts it back and says why when the move is refused", async () => {
    notes.move.mockRejectedValue(new ApiError(409, {}, "That day is locked."));
    const { result, queryClient } = setup();
    queryClient.setQueryData(["schedule-notes", "week"], [note]);

    act(() => result.current.moveNote.mutate({ note, move, toInstrumentId: 2 }));
    await waitFor(() => expect(result.current.removeSlotsError).toBe("That day is locked."));
    expect(queryClient.getQueryData<ScheduleNoteOut[]>(["schedule-notes", "week"])).toEqual([note]);
  });
});

describe("Autoschedule", () => {
  it("sends the run design, with the load hour as UTC for the earliest day, and summarises a clean result", async () => {
    scheduler.autoFill.mockResolvedValue(filled({ placed_sample_ids: [1, 2, 3], disposed_cell_ids: [9] }));
    const cells = [
      { instrument_serial: "84001", load_date: "2026-12-09" },
      { instrument_serial: "84001", load_date: "2026-12-08" },
    ];
    const { result, selection } = setup({ selectedCells: cells });

    act(() => result.current.onAutoSchedule());
    await waitFor(() => expect(result.current.runDesignNote).toEqual({ tone: "good", icon: "✓", text: "3 placed · 1 cell(s) disposed" }));
    const utc = localWallTimeToUtcParts("2026-12-08", 9, 0);
    expect(scheduler.autoFill).toHaveBeenCalledWith({
      cells,
      max_uses: 3,
      movie_times: [24],
      objective: "fewest",
      cells_per_day: 4,
      start_hour: utc.hour,
      start_minute: utc.minute,
    });
    expect(selection.clear).toHaveBeenCalled();
  });

  describe("in British Summer Time", () => {
    inTimeZone("Europe/London");

    it("sends the 09:00 load hour as UTC for the earliest selected day, across the change back to GMT", async () => {
      scheduler.autoFill.mockResolvedValue(filled({ placed_sample_ids: [1] }));
      // 24 Oct is still BST (09:00 = 08:00 UTC); 26 Oct is GMT (09:00 = 09:00 UTC). The earliest day decides.
      const cells = [
        { instrument_serial: "84001", load_date: "2026-10-26" },
        { instrument_serial: "84001", load_date: "2026-10-24" },
      ];
      const { result } = setup({ selectedCells: cells });

      act(() => result.current.onAutoSchedule());
      await waitFor(() => expect(scheduler.autoFill).toHaveBeenCalled());
      expect(scheduler.autoFill).toHaveBeenCalledWith(expect.objectContaining({ start_hour: 8, start_minute: 0 }));
    });
  });

  it("names the samples left in the backlog and the flags, as a warning", async () => {
    scheduler.autoFill.mockResolvedValue(
      filled({
        placed_sample_ids: [1],
        unplaced_sample_ids: [2, 3, 4, 5],
        unplaced_pool_ids: ["P2", "P3", "P4", "P5"],
        skipped_cells: [{ instrument_serial: "84001", load_date: "2026-12-12" }],
        window_flags: [{} as never],
        barcode_conflicts: [{} as never],
        runs: [makeRun({ starts_later_than_requested: true })],
      }),
    );
    const { result } = setup();
    act(() => result.current.onAutoSchedule());
    await waitFor(() => expect(result.current.runDesignNote?.tone).toBe("warn"));
    expect(result.current.runDesignNote?.text).toBe(
      "1 placed · 4 unplaced (P2, P3, P4 and 1 more) · 1 day slot(s) skipped · 1 window flag(s) · 1 barcode conflict(s) · 1 run(s) start later (instrument busy)",
    );
  });

  it("drops an earlier Undo, since its changes are too broad to undo safely", async () => {
    cellUses.bulkRemove.mockResolvedValue({ removed_count: 1, removed_ids: [], failed: [], snapshot: [{} as never] });
    scheduler.autoFill.mockResolvedValue(filled());
    const { result } = setup();
    act(() => result.current.dragRemove.mutate(1));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();

    act(() => result.current.onAutoSchedule());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
  });
});

describe("Recalculate", () => {
  it("re-packs one instrument and calls out samples moved to another day", async () => {
    scheduler.recalculate.mockResolvedValue(filled({ placed_sample_ids: [1, 2], day_changed_sample_ids: [2] }));
    const { result } = setup();

    act(() => result.current.onRequestRecalculate("84001"));
    expect(result.current.recalculateTarget).toBe("84001");
    act(() => result.current.recalculate.mutate("84001"));

    await waitFor(() => expect(result.current.recalculateNote).not.toBeNull());
    expect(scheduler.recalculate).toHaveBeenCalledWith({ instrument_serial: "84001" });
    expect(result.current.recalculateNote).toEqual({
      tone: "warn",
      icon: "!",
      text: "84001 recalculated: 2 placed · 1 sample(s) moved to a different day",
    });
    expect(result.current.recalculateTarget).toBeNull();
  });

  it("reports a failed recalculation", async () => {
    scheduler.recalculate.mockRejectedValue(new ApiError(409, {}, "A run on 84001 is loaded."));
    const { result } = setup();
    act(() => result.current.recalculate.mutate("84001"));
    await waitFor(() => expect(result.current.recalculateNote).toEqual({ tone: "bad", icon: "!", text: "A run on 84001 is loaded." }));
  });
});
