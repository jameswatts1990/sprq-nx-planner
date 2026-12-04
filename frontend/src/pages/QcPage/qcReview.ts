import type { CellType } from "@/types/common";
import type { QcReview, QcReviewWell } from "@/types/qcReview";
import { formatDateUTC, parseDateOnly, todayIsoUTC } from "@/utils/calendarDates";
import { ACQUISITIONS_PER_CELL } from "@/utils/creditCase";

import type { PacbioCasePrefill } from "./PacbioCaseModal";

/** "TRACTION-RUN-2589 · Plate 1 · A1" - how a QC Review well is named everywhere on the page. */
export function reviewWellLabel(well: QcReviewWell): string {
  return `${well.run_name} · Plate ${well.plate_number} · ${well.well_label}`;
}

/** What an empty QC Review queue means, for the QC page and the Today card: no failures at all, or
 * every failure already in RunNx (failed or logged as a case), ignored, or both. `since` is the
 * window's start, already formatted for the caller. */
export function reviewNothingText(
  review: Pick<QcReview, "already_failed" | "already_logged" | "ignored">,
  since: string,
): string {
  const inRunnx = review.already_failed + review.already_logged > 0;
  const ignored = review.ignored.length > 0;
  if (!inRunnx && !ignored) return `Nothing to review: the QC team hasn't failed a SMRT cell in LangQC since ${since}.`;
  const where = inRunnx && ignored ? "already in RunNx or ignored" : inRunnx ? "already in RunNx" : "ignored";
  return `Nothing to review: every SMRT cell the QC team failed since ${since} is ${where}.`;
}

/** What to tell the user when Ignore or Restore fails because it was already done - by someone else,
 * in another tab or by an earlier click (Ignore: 409, already ignored; Restore: 404, no longer on the
 * Ignored list), or null for any other failure, which stays an error in place. Either way the caller
 * refreshes the list. */
export function reviewConflictText(action: "ignore" | "restore", status: number | undefined, well: QcReviewWell): string | null {
  const label = reviewWellLabel(well);
  if (action === "ignore" && status === 409) return `${label} was already ignored. It's on the Ignored list.`;
  if (action === "restore" && status === 404) return `${label} was already restored. It's back in QC Review.`;
  return null;
}

/** The YYYY-MM-DD day of an MLWH timestamp (passed through as recorded, so no timezone shift). */
function mlwhDay(iso: string | null): string | null {
  return iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null;
}

/** "20 Nov 2026" for an MLWH timestamp, or null. */
export function mlwhDateLabel(iso: string | null): string | null {
  const day = mlwhDay(iso);
  return day ? formatDateUTC(parseDateOnly(day)) : null;
}

/** The reason the Cell QC dialog starts with when a fail is confirmed from QC Review - it becomes
 * the use's outcome note, so the RunNx record says where the verdict came from. */
export function reviewFailReason(well: QcReviewWell): string {
  const on = mlwhDateLabel(well.qc_date);
  return `QC Review: ${well.qc_state} (LangQC${on ? `, ${on}` : ""}) - ${reviewWellLabel(well)}`;
}

/** The well's cell type as MLWH records it: a single-use cell is SPRQ, anything else SPRQ-Nx. */
function reviewCellType(well: QcReviewWell): CellType {
  return well.is_multi_use === false ? "sprq" : "sprq_nx";
}

/** Acquisitions to claim, on the same basis RunNx uses for a cell's own case (utils/creditCase
 * expectedReimbursement): the failed use plus every use the cell could still have run. Null when
 * MLWH doesn't say which use of a multi-use cell this was. */
export function reviewExpectedAcquisitions(well: QcReviewWell): number | null {
  const cellType = reviewCellType(well);
  if (cellType === "sprq") return ACQUISITIONS_PER_CELL.sprq;
  if (well.cell_use_count == null) return null;
  return Math.max(1, ACQUISITIONS_PER_CELL.sprq_nx + 1 - well.cell_use_count);
}

/** The case form's Pool ID limit (pacbio_cases.pool_id is 120 characters). */
const POOL_ID_MAX = 120;

/** The library tubes as a Pool ID that fits the field: whole barcodes, then ", …" when the rest
 * don't fit - never a barcode cut in half. */
export function reviewPoolId(barcodes: string[], max = POOL_ID_MAX): string {
  const all = barcodes.join(", ");
  if (all.length <= max) return all;
  const more = ", …";
  let kept = "";
  for (const barcode of barcodes) {
    const next = kept ? `${kept}, ${barcode}` : barcode;
    if (next.length + more.length > max) break;
    kept = next;
  }
  return kept ? kept + more : `${all.slice(0, max - 1)}…`;
}

/** A case without a cell, pre-filled from a QC Review well RunNx has no cell to fail for. */
export function reviewCasePrefill(well: QcReviewWell): PacbioCasePrefill {
  const where = reviewWellLabel(well);
  return {
    mlwhWellKey: well.key,
    context: `${well.qc_state} on ${where}`,
    summary: `${well.qc_state} (LangQC) - ${where}`.slice(0, 200),
    occurredOn: mlwhDay(well.well_complete) ?? mlwhDay(well.well_start) ?? mlwhDay(well.qc_date) ?? todayIsoUTC(),
    instrumentSerial: well.instrument_name,
    runName: well.run_name,
    poolId: reviewPoolId(well.library_barcodes),
    cellType: reviewCellType(well),
    expectedAcquisitions: reviewExpectedAcquisitions(well),
  };
}

/** Does a QC Review well match the QC page's search box? Case-insensitive substring over the run,
 * plate/well, instrument, QC state, SMRT cell barcode, library tubes, and the matched RunNx cell
 * and Pool ID - the same kinds of thing the case search looks at. */
export function reviewWellMatches(well: QcReviewWell, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    reviewWellLabel(well),
    well.instrument_name,
    well.qc_state,
    well.smrt_cell_id,
    ...well.library_barcodes,
    well.match?.cell_code,
    well.match?.pool_id,
    well.match?.run_label,
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase()
    .includes(q);
}
