import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildQuery } from "./client";
import { cellsApi } from "./cells";
import { cellUsesApi } from "./cellUses";
import { importsApi } from "./imports";
import { instrumentsApi } from "./instruments";
import { qcApi } from "./qc";
import { samplesApi } from "./samples";
import { settingsApi } from "./settings";

// The request each API call sends: method, URL and JSON body. fetch is stubbed (vite.config's
// unstubGlobals restores it after each test); every call answers 200 with an empty JSON object.
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
});

function sent() {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, method: init.method ?? "GET", body: init.body === undefined ? undefined : JSON.parse(init.body as string) };
}

describe("API requests", () => {
  it.each([
    ["QC summary", () => qcApi.summary(), { url: "/api/qc/summary", method: "GET", body: undefined }],
    ["QC Review", () => qcApi.review(), { url: "/api/qc/review", method: "GET", body: undefined }],
    [
      "ignore a QC Review well",
      () => qcApi.ignoreReviewWell("RUN|1|A1", "control"),
      { url: "/api/qc/review/ignore", method: "POST", body: { key: "RUN|1|A1", reason: "control" } },
    ],
    ["restore a QC Review well", () => qcApi.restoreReviewWell("RUN|1|A1"), { url: "/api/qc/review/restore", method: "POST", body: { key: "RUN|1|A1" } }],
    ["QC settings", () => settingsApi.getQc(), { url: "/api/settings/qc", method: "GET", body: undefined }],
    [
      "save QC settings",
      () => settingsApi.updateQc({ overdue_days: 21 }),
      { url: "/api/settings/qc", method: "PUT", body: { overdue_days: 21 } },
    ],
    [
      "add downtime",
      () => instrumentsApi.addDowntime(3, { start_date: "2026-12-10", end_date: null, kind: "planned", note: null }),
      { url: "/api/instruments/3/downtimes", method: "POST", body: { start_date: "2026-12-10", end_date: null, kind: "planned", note: null } },
    ],
    [
      "edit downtime",
      () => instrumentsApi.updateDowntime(3, 8, { start_date: "2026-12-10", end_date: "2026-12-11", kind: "unplanned", note: "x" }),
      { url: "/api/instruments/3/downtimes/8", method: "PUT", body: { start_date: "2026-12-10", end_date: "2026-12-11", kind: "unplanned", note: "x" } },
    ],
    ["end downtime today", () => instrumentsApi.endDowntime(3, 8), { url: "/api/instruments/3/downtimes/8/end", method: "POST", body: { back_online_on: null } }],
    [
      "end downtime on a day",
      () => instrumentsApi.endDowntime(3, 8, "2026-12-12"),
      { url: "/api/instruments/3/downtimes/8/end", method: "POST", body: { back_online_on: "2026-12-12" } },
    ],
    ["delete downtime", () => instrumentsApi.deleteDowntime(3, 8), { url: "/api/instruments/3/downtimes/8", method: "DELETE", body: undefined }],
    [
      "bulk remove",
      () => cellUsesApi.bulkRemove([1, 2]),
      { url: "/api/cell-uses/bulk-remove", method: "POST", body: { cell_use_ids: [1, 2] } },
    ],
    ["restore (Undo)", () => cellUsesApi.restore([]), { url: "/api/cell-uses/restore", method: "POST", body: { items: [] } }],
    ["swap", () => cellUsesApi.swap(1, 2), { url: "/api/cell-uses/1/swap", method: "POST", body: { other_cell_use_id: 2 } }],
    [
      "swap back (Undo) with its guards",
      () => cellUsesApi.swap(1, 2, { sample_id: 20, other_sample_id: 10 }),
      { url: "/api/cell-uses/1/swap", method: "POST", body: { other_cell_use_id: 2, expected_sample_id: 20, expected_other_sample_id: 10 } },
    ],
    ["well note", () => cellUsesApi.updateNotes(4, "check"), { url: "/api/cell-uses/4/notes", method: "PATCH", body: { notes: "check" } }],
    ["movie time", () => cellUsesApi.updateRunTime(4, 30), { url: "/api/cell-uses/4/run-time", method: "PATCH", body: { run_time_hours: 30 } }],
    [
      "return a blocked slot to the backlog",
      () => cellUsesApi.returnToBacklog(4),
      { url: "/api/cell-uses/4/return-to-backlog", method: "POST", body: undefined },
    ],
    ["sample note", () => samplesApi.updateNotes(7, "low yield"), { url: "/api/samples/7/notes", method: "PATCH", body: { notes: "low yield" } }],
    [
      "pool check before an import",
      () => importsApi.poolCheck([{ pool_id: "P1", plate_id: null }]),
      { url: "/api/imports/pool-check", method: "POST", body: { pools: [{ pool_id: "P1", plate_id: null }] } },
    ],
    ["trays for the schedule", () => cellsApi.scheduleTrays("2026-12-07"), { url: "/api/cells/schedule-trays?date_from=2026-12-07", method: "GET", body: undefined }],
  ])("%s", async (_name, call, expected) => {
    await call();
    expect(sent()).toEqual(expected);
  });

  it("returns nothing for a 204", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
    await expect(instrumentsApi.deleteDowntime(3, 8)).resolves.toBeUndefined();
  });
});

describe("buildQuery", () => {
  it("drops undefined, null and empty values, and encodes the rest", () => {
    expect(buildQuery({ a: undefined, b: null, c: "", d: 0, e: false, f: "x y&z" })).toBe("?d=0&e=false&f=x+y%26z");
    expect(buildQuery({})).toBe("");
  });
});
