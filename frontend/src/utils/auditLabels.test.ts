import { describe, expect, it } from "vitest";

import { ACTION_GROUPS, ACTION_LABEL, actionLabel, describeAuditDetails, formatAuditValue } from "./auditLabels";

// The Activity page's one-line summaries, per action. activityView.test.ts covers edits,
// place_sample and import_samples; these are the rest.
const describe1 = (action: string, details_json: Record<string, unknown>) => describeAuditDetails({ action, details_json });

describe("describeAuditDetails", () => {
  it.each([
    ["restore_sample", { well: "B01", cell_changed: true }, ["Well B01 · on a different cell"]],
    ["restore_sample", { well: "B01", cell_changed: false }, ["Well B01"]],
    ["move_sample", { well: "C01" }, ["To well C01"]],
    ["auto_fill", { placed: 6, runs: 2, unplaced: 1 }, ["6 placed on 2 run(s), 1 left in the backlog"]],
    ["update_cell_use_run_time", { from: 24, to: 30 }, ["Movie time: 24h → 30h"]],
    ["update_cell_use_status", { status: "cancelled" }, ["Status: Blocked"]],
    ["update_cell_use_status", { status: "failed", notes: "low yield" }, ["Status: Failed", "Note: low yield"]],
    ["reschedule_run", { new_load_date: "2026-12-08" }, ["New load date: 8 Dec 2026"]],
    ["cancel_run", { reverted_sample_count: 4 }, ["4 sample(s) back to the backlog"]],
    ["undo_import", { removed_count: 9 }, ["9 sample(s) removed"]],
    ["instrument_down", { down_from: "2026-07-01", note: "laser" }, ["From 1 Jul 2026: laser"]],
    ["instrument_down", { down_from: "2026-07-01" }, ["From 1 Jul 2026"]],
    ["discard_cell", { reason: "dropped" }, ["Reason: dropped"]],
    ["rotate_tray", {}, []],
    ["qc_commit", { verdict: "fail", source: "qc_review", reason: "low HiFi" }, ["Verdict: fail (from QC Review)", "Reason: low HiFi"]],
    ["qc_commit", { verdict: "pass" }, ["Verdict: pass"]],
    ["ignore_qc_review_well", { well: "RUN-1|A01|1", reason: "control" }, ["Well: RUN-1|A01|1", "Reason: control"]],
    ["restore_qc_review_well", { well: "RUN-1|A01|1", reason: "mistake" }, ["Well: RUN-1|A01|1", "Reason: mistake"]],
    ["report_case_to_pacbio", { case_number: "CS-42" }, ["Case number: CS-42"]],
    ["set_cell_internal_report", { report_id: "R-7" }, ["Report ID: R-7"]],
    ["confirm_case_credit", { acquisitions: 2 }, ["2 acquisition(s) credited"]],
    ["set_case_credit_owner", { owner: "Sam" }, ["Owner: Sam"]],
    ["set_cell_credit_notes", { notes: "chased" }, ["Notes: chased"]],
    ["create_schedule_note", { note_date: "2026-12-07", body: "Engineer visit" }, ["7 Dec 2026: Engineer visit"]],
    ["update_credit_email", { fields: ["subject", "body"] }, ["Changed: subject, body"]],
  ])("%s %j", (action, details, expected) => {
    expect(describe1(action, details)).toEqual(expected);
  });

  it("summarises a downtime period: one day, a range, or open-ended, with its note", () => {
    expect(describe1("instrument_downtime_add", { kind: "planned", start_date: "2026-11-12", end_date: "2026-11-12" })).toEqual([
      "Planned · 12 Nov 2026",
    ]);
    expect(
      describe1("instrument_downtime_delete", { kind: "unplanned", start_date: "2026-11-12", end_date: "2026-11-14", note: "Laser swap" }),
    ).toEqual(["Unplanned · 12 Nov 2026 → 14 Nov 2026: Laser swap"]);
    expect(describe1("instrument_downtime_add", { kind: "unplanned", start_date: "2026-11-12", end_date: null })).toEqual([
      "Unplanned · from 12 Nov 2026",
    ]);
  });

  it("says whether ending a downtime brought the instrument back or removed a period that hadn't started", () => {
    const period = { kind: "planned", start_date: "2026-11-12", end_date: null };
    expect(describe1("instrument_downtime_end", { ...period, back_online_on: "2026-11-13" })).toEqual([
      "Planned · from 12 Nov 2026 · back online 13 Nov 2026",
    ]);
    expect(describe1("instrument_downtime_end", { ...period, removed: true })).toEqual([
      "Planned · from 12 Nov 2026 · removed (it hadn't started)",
    ]);
  });

  it("shows a sample's cancel or requeue in status words, other fields as values", () => {
    expect(describe1("cancel_sample", { status: { from: "backlog", to: "cancelled" } })).toEqual(["Status: Backlog → Cancelled"]);
    expect(describe1("instrument_update", { active: { from: true, to: false } })).toEqual(["Active: Yes → No"]);
  });

  it("lists the values a settings save set, and nothing for an action with no details", () => {
    expect(describe1("update_qc_settings", { overdue_days: 21, review_lookback_days: 30 })).toEqual([
      "Overdue days: 21",
      "Review lookback days: 30",
    ]);
    expect(describe1("delete_pacbio_case", { id: 3 })).toEqual([]);
  });
});

describe("formatAuditValue", () => {
  it.each([
    [null, "—"],
    ["", "—"],
    [[], "—"],
    [true, "Yes"],
    [false, "No"],
    [["a", 2, null], "a, 2, —"],
    ["2026-01-05", "5 Jan 2026"],
    [{ a: 1 }, '{"a":1}'],
    [12.5, "12.5"],
  ])("%j → %s", (value, expected) => {
    expect(formatAuditValue(value)).toBe(expected);
  });

  it("cuts a long value at 60 characters", () => {
    const text = formatAuditValue("x".repeat(80));
    expect(text).toHaveLength(60);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("action names", () => {
  it("names every action in a filter group", () => {
    const unnamed = ACTION_GROUPS.flatMap((g) => g.actions).filter((a) => !(a in ACTION_LABEL));
    expect(unnamed).toEqual([]);
  });

  it("names aborting and completing a run", () => {
    expect(actionLabel({ action: "update_run_status", details_json: { status: "aborted" } })).toBe("Aborted run");
    expect(actionLabel({ action: "update_run_status", details_json: { status: "completed" } })).toBe("Marked run completed");
  });
});
