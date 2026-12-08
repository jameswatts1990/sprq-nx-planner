import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cyclesApi } from "@/api/cycles";
import { ApiError } from "@/api/client";
import { instrumentsApi } from "@/api/instruments";
import { makeInstrument, makePlate, makeRun, makeStage } from "@/test/factories";
import { renderWithProviders } from "@/test/render";

import { LoadingTodayCard } from "./TodayCards";
import { TodayPage } from "./TodayPage";

// TodayPage: only the date it hands its cards is under test here, so the cards are stubs that
// print it - except LoadingTodayCard, imported for its own tests below from the real module.
vi.mock("./TodayCards", async (importOriginal) => {
  const real = await importOriginal<typeof import("./TodayCards")>();
  const stub = (name: string) => ({ today }: { today?: string }) => <p>{`${name}${today ? ` ${today}` : ""}`}</p>;
  return {
    ...real,
    InstrumentsTodayCard: stub("instruments"),
    ExpiringTraysCard: stub("trays"),
    BacklogTodayCard: stub("backlog"),
    QcTodayCard: stub("qc"),
    QcReviewTodayCard: stub("qc review"),
    DayNotesCard: stub("notes"),
  };
});
vi.mock("@/api/cycles", () => ({ cyclesApi: { list: vi.fn() } }));
vi.mock("@/api/instruments", () => ({ instrumentsApi: { list: vi.fn() } }));
const listRuns = vi.mocked(cyclesApi.list);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(instrumentsApi.list).mockResolvedValue([makeInstrument({ serial_number: "84001", name: "Revio A" })]);
});
afterEach(() => vi.useRealTimers());

describe("TodayPage", () => {
  it("rolls over to the new day when left open past midnight", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T23:59:30Z"));
    listRuns.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<TodayPage />);
    expect(screen.getByText(/^Friday 4 December · refreshes every minute$/)).toBeTruthy();
    expect(screen.getByText("notes 2026-12-04")).toBeTruthy();

    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText(/^Saturday 5 December/)).toBeTruthy();
    expect(screen.getByText("notes 2026-12-05")).toBeTruthy();
  });
});

describe("LoadingTodayCard", () => {
  it("lists today's runs with something to load, by instrument, with loaded or not yet", async () => {
    const planned = makeRun({ run_id: 2, instrument_serial: "84002", run_name: "TRACTION-RUN-2", stages: [makeStage(), makeStage()] });
    const running = makeRun({
      run_id: 1,
      instrument_serial: "84001",
      run_name: "TRACTION-RUN-1",
      status: "running",
      plates: [makePlate({ stages: [makeStage()], status: "running", actual_start_at: "2026-12-04T09:15:00Z" })],
    });
    const emptied = makeRun({ run_id: 3, instrument_serial: "84001", stages: [] });
    listRuns.mockResolvedValue([planned, running, emptied]);
    renderWithProviders(<LoadingTodayCard today="2026-12-04" />);

    const links = await screen.findAllByRole("link", { name: /^TRACTION-RUN-/ });
    expect(links.map((l) => l.textContent)).toEqual(["TRACTION-RUN-1", "TRACTION-RUN-2"]);
    expect(listRuns).toHaveBeenCalledWith({ date_from: "2026-12-04", date_to: "2026-12-04" });
    expect(screen.getByText(/✓ Loaded/)).toBeTruthy();
    expect(screen.getByText("Not loaded yet")).toBeTruthy();
    expect(await screen.findByText(/Revio A · 1 well/)).toBeTruthy(); // once the instruments load
    expect(screen.getByText(/Revio 84002 · 2 wells/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Batch Sheet →" }).getAttribute("href")).toBe("/batch-sheet?date=2026-12-04");
  });

  it("says when nothing loads today, with no Batch Sheet link", async () => {
    listRuns.mockResolvedValue([makeRun({ stages: [] })]);
    renderWithProviders(<LoadingTodayCard today="2026-12-04" />);
    expect(await screen.findByText("No runs load today.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Batch Sheet/ })).toBeNull();
  });

  it("shows loading, then the error", async () => {
    listRuns.mockRejectedValue(new ApiError(0, null));
    renderWithProviders(<LoadingTodayCard today="2026-12-04" />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(await screen.findByText(/Couldn't load today's runs\. RunNx couldn't reach its server/)).toBeTruthy();
  });
});

