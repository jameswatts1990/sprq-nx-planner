// Builders for API shapes, with plain defaults and per-test overrides. Add a builder when a test
// first needs one; TypeScript flags a builder that misses a field the type gains.
import type { DowntimeOut, InstrumentOut } from "@/types/instrument";
import type { QcReview, QcReviewMatch, QcReviewWell } from "@/types/qcReview";
import type { PlateOut, RunOut, SlotIndex, StageOut } from "@/types/schedule";

let nextId = 1000;
const id = () => nextId++;

export function makeStage(overrides: Partial<StageOut> = {}): StageOut {
  const cellUseId = overrides.cell_use_id ?? id();
  const sampleId = overrides.sample_id === undefined ? id() : overrides.sample_id;
  return {
    slot_index: 0 as SlotIndex,
    well: "A01",
    cell_use_id: cellUseId,
    cell_id: id(),
    cell_ref: `CELL-${cellUseId}`,
    cell_home_well: "A01",
    use_number: 1,
    cell_max_uses: 3,
    cell_type: "sprq_nx",
    run_time_hours: 24,
    sample_id: sampleId,
    sample_pool_id: sampleId == null ? null : `POOL-${sampleId}`,
    sample_plate_id: null,
    sample_sanger_ids: [],
    insert_size_bp: null,
    barcodes: [],
    cell_use_status: "planned",
    cell_status: "open",
    cell_has_failed_use: false,
    tray_position: 1,
    tray_id: null,
    window_hours_elapsed: null,
    reuse_not_ready_hours: null,
    notes: null,
    ...overrides,
  };
}

export function makePlate(overrides: Partial<PlateOut> = {}): PlateOut {
  return {
    plate_id: id(),
    plate_index: 1,
    acquire_date: "2026-12-07",
    is_reuse: false,
    movie_hours: 24,
    status: "planned",
    planned_start_at: "2026-12-07T09:00:00Z",
    planned_end_at: "2026-12-08T09:00:00Z",
    actual_start_at: null,
    actual_end_at: null,
    stages: [],
    ...overrides,
  };
}

/** A one-plate run holding `stages` (pass `plates` instead for more). */
export function makeRun(overrides: Partial<RunOut> & { stages?: StageOut[] } = {}): RunOut {
  const { stages = [], ...rest } = overrides;
  return {
    run_id: id(),
    instrument_serial: "84001",
    load_date: "2026-12-07",
    run_name: null,
    status: "planned",
    cell_type: "sprq_nx",
    lock_until: "2026-12-09T09:00:00Z",
    is_locked: false,
    effective_start_at: null,
    starts_later_than_requested: false,
    plates: [makePlate({ stages })],
    ...rest,
  };
}

export function makeReviewMatch(overrides: Partial<QcReviewMatch> = {}): QcReviewMatch {
  return {
    by: "run_name",
    run_batch_id: id(),
    run_label: "TRACTION-RUN-9001",
    cell_use_id: id(),
    cell_id: id(),
    cell_code: "CELL-9001",
    cell_type: "sprq_nx",
    cell_status: "open",
    use_number: 1,
    use_status: "completed",
    sample_id: id(),
    pool_id: "POOL-9001",
    pool_matches: true,
    can_fail: true,
    blocked_reason: null,
    log_instead: false,
    ...overrides,
  };
}

/** A QC Review well (MLWH's failed SMRT cell), matched to a RunNx use unless `match` is given. */
export function makeReviewWell(overrides: Partial<QcReviewWell> = {}): QcReviewWell {
  const run = overrides.run_name ?? "TRACTION-RUN-9001";
  return {
    key: `${run}|1|A1`,
    run_name: run,
    plate_number: 1,
    well_label: "A1",
    instrument_name: "Revio 84001",
    qc_state: "Failed, SMRT cell",
    qc_date: "2026-11-20T10:00:00",
    well_start: null,
    well_complete: null,
    smrt_cell_id: null,
    cell_lot: null,
    cell_use_count: 1,
    is_multi_use: true,
    sequencing_kit: null,
    movie_name: null,
    movie_minutes: null,
    loading_conc: null,
    hifi_yield_gb: null,
    library_barcodes: ["TRAC-2-1"],
    sample_count: 1,
    smrt_link_url: null,
    match: makeReviewMatch(),
    ignored: null,
    ...overrides,
  };
}

export function makeReview(overrides: Partial<QcReview> = {}): QcReview {
  return {
    configured: true,
    ok: true,
    error: null,
    lookback_days: 30,
    since: "2026-11-04",
    pending: [],
    ignored: [],
    already_failed: 0,
    already_logged: 0,
    ...overrides,
  };
}

export function makeDowntime(overrides: Partial<DowntimeOut> = {}): DowntimeOut {
  return {
    id: id(),
    start_date: "2026-12-10",
    end_date: null,
    kind: "unplanned",
    note: null,
    created_by: null,
    created_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function makeInstrument(overrides: Partial<InstrumentOut> = {}): InstrumentOut {
  return {
    id: id(),
    serial_number: "84001",
    name: null,
    location: null,
    asset_number: null,
    active: true,
    downtimes: [],
    down_now: false,
    next_downtime: null,
    down_from: null,
    down_note: null,
    is_locked: false,
    locked_until: null,
    ...overrides,
  };
}
