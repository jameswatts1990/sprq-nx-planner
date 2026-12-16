import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { cellUsesApi, type BulkRemoveOut, type RestoreItem } from "@/api/cellUses";
import type { GridSelection } from "@/components/scheduler/useGridSelection";
import type { SlotSelection } from "@/components/scheduler/useSlotSelection";
import { makeRun, makeStage } from "@/test/factories";
import { renderHookWithProviders } from "@/test/render";
import type { SlotIndex, StageOut } from "@/types/schedule";
import type { RunDesignState } from "@/types/schedulerGrid";

import { clearUndo } from "./useUndoSlot";
import { useScheduleActions, type UseScheduleActionsArgs } from "./useScheduleActions";

vi.mock("@/api/cellUses", () => ({
  cellUsesApi: { bulkRemove: vi.fn(), restore: vi.fn(), swap: vi.fn(), move: vi.fn(), place: vi.fn() },
}));
// The insert-size threshold query never answers, so the hook uses its built-in default.
vi.mock("@/api/settings", () => ({ settingsApi: { getScheduling: () => new Promise(() => {}) } }));

const api = vi.mocked(cellUsesApi);

function setup(overrides: Partial<UseScheduleActionsArgs> = {}) {
  const slotSelection = { selectedStages: [], clear: vi.fn() } as unknown as SlotSelection;
  const args: UseScheduleActionsArgs = {
    selection: {} as GridSelection,
    slotSelection,
    selectedCells: [],
    runDesign: { run_time_hours: 24 } as RunDesignState,
    weekPlannedStages: [],
    visibleRuns: [],
    ...overrides,
  };
  return renderHookWithProviders(() => useScheduleActions(args));
}

function restoreItem(stage: StageOut): RestoreItem {
  return {
    sample_id: stage.sample_id!,
    cell_use_id: stage.cell_use_id,
    instrument_serial: "84001",
    load_date: "2026-12-07",
    acquire_date: "2026-12-07",
    plate_index: 1,
    slot_index: stage.slot_index,
    well: stage.well,
    cell_id: stage.cell_id,
    cell_code: stage.cell_ref,
    cell_type: "sprq_nx",
    run_time_hours: 24,
    notes: null,
    start_hour: 9,
    start_minute: 0,
    run_name: null,
  };
}

function removed(stages: StageOut[], failed: BulkRemoveOut["failed"] = []): BulkRemoveOut {
  return {
    removed_count: stages.length,
    removed_ids: stages.map((s) => s.cell_use_id),
    failed,
    snapshot: stages.map(restoreItem),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  clearUndo();
});

describe("swap", () => {
  const a = makeStage({ sample_id: 1, sample_pool_id: "POOL-A", slot_index: 0 });
  const b = makeStage({ sample_id: 2, sample_pool_id: "POOL-B", slot_index: 1 });
  const visibleRuns = [makeRun({ stages: [a, b] })];

  it("offers Undo, which swaps back only while each well still holds what the swap left there", async () => {
    api.swap.mockResolvedValue([]);
    const { result, user } = setup({ visibleRuns });

    act(() => result.current.swap.mutate({ a: a.cell_use_id, b: b.cell_use_id }));
    expect(await screen.findByText("Swapped POOL-A and POOL-B.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Swap undone.")).toBeTruthy();
    expect(api.swap).toHaveBeenLastCalledWith(a.cell_use_id, b.cell_use_id, { sample_id: 2, other_sample_id: 1 });
  });

  it("offers no Undo when one side wasn't on screen to record", async () => {
    api.swap.mockResolvedValue([]);
    const { result } = setup({ visibleRuns: [makeRun({ stages: [a] })] });

    act(() => result.current.swap.mutate({ a: a.cell_use_id, b: 999 }));
    await waitFor(() => expect(result.current.swap.isSuccess).toBe(true));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("reports why a swap was refused", async () => {
    api.swap.mockRejectedValue(new ApiError(409, {}, "That run is locked."));
    const { result } = setup({ visibleRuns });

    act(() => result.current.swap.mutate({ a: a.cell_use_id, b: b.cell_use_id }));
    await waitFor(() => expect(result.current.removeSlotsError).toBe("That run is locked."));
  });
});

describe("move", () => {
  const original = makeStage({ sample_id: 7, sample_pool_id: "POOL-7", slot_index: 2 as SlotIndex, cell_id: 501, cell_ref: "C-501" });
  const from = makeRun({
    instrument_serial: "84001",
    load_date: "2026-12-07",
    stages: [original],
  });
  from.plates[0].planned_start_at = "2026-12-07T09:30:00Z";
  const movedStage = makeStage({ ...original, cell_id: 777, cell_ref: "C-777", slot_index: 0 });
  const destination = makeRun({ instrument_serial: "84002", load_date: "2026-12-08", stages: [movedStage] });

  function moveIt(result: { current: ReturnType<typeof useScheduleActions> }) {
    act(() =>
      result.current.move.mutate({ cell_use_id: original.cell_use_id, instrument_serial: "84002", load_date: "2026-12-08", slot_index: 0 }),
    );
  }

  it("Undo moves the sample back to its slot, asking for its original cell", async () => {
    api.move.mockResolvedValueOnce(destination).mockResolvedValueOnce(from);
    const { result, user } = setup({ visibleRuns: [from] });

    moveIt(result);
    expect(await screen.findByText("Moved POOL-7.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("Moved POOL-7 back.")).toBeTruthy();
    expect(api.move).toHaveBeenLastCalledWith(movedStage.cell_use_id, {
      instrument_serial: "84001",
      load_date: "2026-12-07",
      slot_index: 2,
      run_time_hours: 24,
      start_hour: 9,
      start_minute: 30,
      expected_sample_id: 7,
      prefer_cell_id: 501,
      prefer_cell_code: "C-501",
    });
  });

  it("says so when the sample couldn't go back on its original cell", async () => {
    const elsewhere = makeRun({ ...from, plates: [{ ...from.plates[0], stages: [{ ...original, cell_id: 888, cell_ref: "C-888" }] }] });
    api.move.mockResolvedValueOnce(destination).mockResolvedValueOnce(elsewhere);
    const { result, user } = setup({ visibleRuns: [from] });

    moveIt(result);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Moved POOL-7 back — on cell C-888, as C-501 can't take it now.")).toBeTruthy();
  });

  it("reports the server's reason when the Undo is refused", async () => {
    api.move
      .mockResolvedValueOnce(destination)
      .mockRejectedValueOnce(new ApiError(409, {}, "Another sample is in that slot now."));
    const { result, user } = setup({ visibleRuns: [from] });

    moveIt(result);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Another sample is in that slot now.")).toBeTruthy();
  });
});

describe("remove selected", () => {
  const s1 = makeStage({ sample_id: 11 });
  const s2 = makeStage({ sample_id: 12 });
  const s3 = makeStage({ sample_id: 13 });

  function selecting(stages: StageOut[]) {
    return { selectedStages: stages, clear: vi.fn() } as unknown as SlotSelection;
  }

  it("removes them in one request and offers Undo, which restores the snapshot", async () => {
    api.bulkRemove.mockResolvedValue(removed([s1, s2]));
    api.restore.mockResolvedValue({ restored: [], runs: [] });
    const slotSelection = selecting([s1, s2]);
    const { result, user } = setup({ slotSelection });

    act(() => result.current.removeSlots.mutate());
    expect(await screen.findByText("Removed 2 samples from the schedule.")).toBeTruthy();
    expect(api.bulkRemove).toHaveBeenCalledWith([s1.cell_use_id, s2.cell_use_id]);
    expect(slotSelection.clear).toHaveBeenCalled();
    expect(result.current.removeSlotsError).toBeNull();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith(removed([s1, s2]).snapshot));
  });

  it("says how many couldn't be removed, and why, while still offering Undo for the rest", async () => {
    api.bulkRemove.mockResolvedValue(removed([s1, s2], [{ cell_use_id: s3.cell_use_id, reason: "Its run is loaded." }]));
    const { result } = setup({ slotSelection: selecting([s1, s2, s3]) });

    act(() => result.current.removeSlots.mutate());
    await waitFor(() =>
      expect(result.current.removeSlotsError).toBe("2 of 3 sample(s) removed; 1 could not be removed (Its run is loaded.)."),
    );
    expect(screen.getByText("Removed 2 samples from the schedule.")).toBeTruthy();
  });

  it("offers no Undo when nothing was removed", async () => {
    api.bulkRemove.mockResolvedValue(removed([], [{ cell_use_id: s1.cell_use_id, reason: "Not planned." }]));
    const { result } = setup({ slotSelection: selecting([s1]) });

    act(() => result.current.removeSlots.mutate());
    await waitFor(() => expect(result.current.removeSlotsError).toMatch(/could not be removed \(Not planned\.\)/));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("drag a sample off the grid", () => {
  it("removes it with Undo, or explains why it couldn't", async () => {
    const s = makeStage({ sample_id: 21 });
    api.bulkRemove.mockResolvedValueOnce(removed([], [{ cell_use_id: s.cell_use_id, reason: "Its run is loaded." }]));
    const { result } = setup();

    act(() => result.current.dragRemove.mutate(s.cell_use_id));
    await waitFor(() =>
      expect(result.current.removeSlotsError).toBe("Couldn't remove the sample from the schedule. Its run is loaded."),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    api.bulkRemove.mockResolvedValueOnce(removed([s]));
    act(() => result.current.dragRemove.mutate(s.cell_use_id));
    expect(await screen.findByText("Removed 1 sample from the schedule.")).toBeTruthy();
    expect(result.current.removeSlotsError).toBeNull();
  });
});

