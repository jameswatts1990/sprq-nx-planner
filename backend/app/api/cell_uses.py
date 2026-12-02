from datetime import datetime

from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import ActorDep, SessionDep
from app.models.schedule import CELL_USE_STATUSES, CellUse, Cycle, RunBatch
from app.schemas.common import Actor
from app.schemas.run import (
    MoveSampleRequest,
    PlaceSampleRequest,
    RestoreOut,
    RestoreRequest,
    RunOut,
    SwapCellUsesRequest,
)
from app.services.audit_util import diff, log_action
from app.services.placement_service import (
    PlacementError,
    move_sample,
    place_sample,
    remove_sample,
    remove_samples,
    restore_placements,
    return_cancelled_use_to_backlog,
    swap_samples,
    update_cell_use_run_time,
)
from app.services.run_serializer import RUN_LOAD_OPTIONS, run_out
from app.services.run_service import undo_cell_use_status, update_cell_use_status

router = APIRouter(prefix="/api/cell-uses", tags=["cell-uses"])

_OPTIONS = [selectinload(CellUse.cell), selectinload(CellUse.sample), selectinload(CellUse.barcodes)]


class CellUseStatusUpdate(BaseModel):
    status: str
    at: datetime | None = None
    notes: str | None = None
    actor: Actor = None


class BulkRemoveRequest(BaseModel):
    cell_use_ids: list[int]


class CellUseNotesUpdate(BaseModel):
    # Empty/whitespace-only clears the note back to null; anything else is stored trimmed.
    notes: str | None = None


class CellUseRunTimeUpdate(BaseModel):
    run_time_hours: Literal[12, 24, 30]


def _cell_use_dict(cu: CellUse) -> dict:
    return {
        "id": cu.id,
        "cycle_id": cu.cycle_id,
        "cell_id": cu.cell_id,
        "cell_code": cu.cell.code if cu.cell else None,
        "sample_id": cu.sample_id,
        "sample_pool_id": cu.sample.pool_id if cu.sample else None,
        "well": cu.well,
        "run_time_hours": cu.run_time_hours,
        "status": cu.status,
        "barcodes": cu.barcode_list,
        "outcome_notes": cu.outcome_notes,
        "notes": cu.notes,
        "started_at": cu.started_at,
        "completed_at": cu.completed_at,
    }


@router.post("", response_model=RunOut, status_code=201)
def create_cell_use(req: PlaceSampleRequest, db: SessionDep, actor: ActorDep) -> RunOut:
    try:
        run_batch = place_sample(
            db,
            sample_id=req.sample_id,
            instrument_serial=req.instrument_serial,
            load_date=req.load_date,
            slot_index=req.slot_index,
            cell_choice=req.cell_choice.model_dump() if req.cell_choice is not None else None,
            run_time_hours=req.run_time_hours,
            start_hour=req.start_hour,
            start_minute=req.start_minute,
            cell_type=req.cell_type,
            actor=actor,
        )
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    run_batch = db.get(RunBatch, run_batch.id, options=RUN_LOAD_OPTIONS)
    # with_effective_start: attach when this run's cells will really break out if the instrument is
    # busy, so the UI can alert "loaded 12:00, cells start ~18:00" instead of silently implying now.
    return run_out(db, run_batch, with_effective_start=True)


@router.post("/{cell_use_id}/move", response_model=RunOut)
def move_cell_use(cell_use_id: int, req: MoveSampleRequest, db: SessionDep, actor: ActorDep) -> RunOut:
    try:
        run_batch = move_sample(
            db,
            cell_use_id=cell_use_id,
            instrument_serial=req.instrument_serial,
            load_date=req.load_date,
            slot_index=req.slot_index,
            run_time_hours=req.run_time_hours,
            start_hour=req.start_hour,
            start_minute=req.start_minute,
            cell_choice=req.cell_choice.model_dump() if req.cell_choice is not None else None,
            expected_sample_id=req.expected_sample_id,
            prefer_cell_id=req.prefer_cell_id,
            prefer_cell_code=req.prefer_cell_code,
            actor=actor,
        )
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    run_batch = db.get(RunBatch, run_batch.id, options=RUN_LOAD_OPTIONS)
    return run_out(db, run_batch, with_effective_start=True)


@router.post("/{cell_use_id}/swap", response_model=list[RunOut])
def swap_cell_use(cell_use_id: int, req: SwapCellUsesRequest, db: SessionDep, actor: ActorDep) -> list[RunOut]:
    try:
        runs = swap_samples(
            db,
            cell_use_id_a=cell_use_id,
            cell_use_id_b=req.other_cell_use_id,
            expected_sample_id_a=req.expected_sample_id,
            expected_sample_id_b=req.expected_other_sample_id,
            actor=actor,
        )
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    refreshed = [db.get(RunBatch, rb.id, options=RUN_LOAD_OPTIONS) for rb in runs]
    return [run_out(db, rb) for rb in refreshed]


@router.get("/{cell_use_id}")
def get_cell_use(cell_use_id: int, db: SessionDep) -> dict:
    cu = db.get(CellUse, cell_use_id, options=_OPTIONS)
    if cu is None:
        raise HTTPException(404, "Cell use not found")
    return _cell_use_dict(cu)


@router.patch("/{cell_use_id}")
def patch_cell_use(cell_use_id: int, req: CellUseStatusUpdate, db: SessionDep, actor: ActorDep) -> dict:
    if req.status not in CELL_USE_STATUSES:
        raise HTTPException(400, f"Unknown status '{req.status}'. Valid: {', '.join(CELL_USE_STATUSES)}")
    # Failing a use is a Cell QC verdict now (it may cascade a tray re-zip and needs a
    # per-sample disposition), so it goes through POST /api/cells/{id}/qc/*, not this generic
    # run-lifecycle PATCH. started/completed/aborted stay here.
    if req.status == "failed":
        raise HTTPException(409, "Fail a use via Cell QC (the cell's QC action), not this endpoint.")
    cu = db.get(CellUse, cell_use_id, options=_OPTIONS)
    if cu is None:
        raise HTTPException(404, "Cell use not found")
    try:
        cu = update_cell_use_status(db, cu, req.status, req.at, req.notes, req.actor or actor)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return _cell_use_dict(cu)


@router.patch("/{cell_use_id}/notes")
def patch_cell_use_notes(cell_use_id: int, req: CellUseNotesUpdate, db: SessionDep, actor: ActorDep) -> dict:
    """Set/clear the free-text note on a placement. Deliberately not gated by the owning
    cycle's lock: a note stays editable after the run is confirmed/loaded, unlike the
    placement itself. Blank input clears the note."""
    cu = db.get(CellUse, cell_use_id, options=_OPTIONS)
    if cu is None:
        raise HTTPException(404, "Cell use not found")
    before = cu.notes
    cu.notes = (req.notes or "").strip() or None
    if cu.notes != before:
        log_action(db, actor, "update_cell_use_notes", "cell_use", cu.id, diff({"notes": before}, {"notes": cu.notes}))
    db.commit()
    db.refresh(cu)
    return _cell_use_dict(cu)


@router.patch("/{cell_use_id}/run-time", response_model=RunOut)
def patch_cell_use_run_time(cell_use_id: int, req: CellUseRunTimeUpdate, db: SessionDep, actor: ActorDep) -> RunOut:
    """Change one well's own movie / run time (12/24/30 h) from the slot-detail popover.
    Returns the owning run's refreshed RunOut so the grid reflects the new representative
    run time / planned end. 409 if the run is locked or this placement isn't planned."""
    try:
        run_batch = update_cell_use_run_time(db, cell_use_id=cell_use_id, run_time_hours=req.run_time_hours, actor=actor)
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    run_batch = db.get(RunBatch, run_batch.id, options=RUN_LOAD_OPTIONS)
    return run_out(db, run_batch)


@router.post("/{cell_use_id}/undo")
def undo_cell_use(cell_use_id: int, db: SessionDep, actor: ActorDep) -> dict:
    cu = db.get(CellUse, cell_use_id, options=_OPTIONS)
    if cu is None:
        raise HTTPException(404, "Cell use not found")
    try:
        cu = undo_cell_use_status(db, cu, actor)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return _cell_use_dict(cu)


@router.delete("/{cell_use_id}", status_code=204)
def delete_cell_use(cell_use_id: int, db: SessionDep, actor: ActorDep) -> Response:
    try:
        remove_sample(db, cell_use_id, actor)
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    return Response(status_code=204)


@router.post("/bulk-remove")
def bulk_remove_cell_uses(req: BulkRemoveRequest, db: SessionDep, actor: ActorDep) -> dict:
    """Atomically remove many placements in one transaction - the "Clear schedule" and
    multi-select "Remove from schedule" actions. Unlike firing one DELETE per stage
    concurrently, this can't race the empty-plate cleanup and strand an orphaned cycle (a
    stale instrument lock). Skips any id that can't be removed rather than failing the batch;
    the response lists what was removed and why anything was skipped, plus `snapshot` - what
    the client sends back to POST /restore to Undo the removal."""
    removed, failures, snapshot = remove_samples(db, req.cell_use_ids, actor)
    return {
        "removed_count": len(removed),
        "removed_ids": removed,
        "failed": [{"cell_use_id": cid, "reason": reason} for cid, reason in failures],
        "snapshot": [item.model_dump(mode="json") for item in snapshot],
    }


@router.post("/restore", response_model=RestoreOut)
def restore_cell_uses(req: RestoreRequest, db: SessionDep, actor: ActorDep) -> RestoreOut:
    """Undo a removal: put bulk-remove's `snapshot` back, all or nothing (409 if the schedule
    has moved on since - see placement_service.restore_placements)."""
    try:
        restored = restore_placements(db, req.items, actor)
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    run_ids = sorted(
        {
            rb_id
            for (rb_id,) in db.execute(
                select(Cycle.run_batch_id).join(CellUse, CellUse.cycle_id == Cycle.id).where(
                    CellUse.id.in_([r.cell_use_id for r in restored])
                )
            )
        }
    )
    runs = [run_out(db, db.get(RunBatch, rid, options=RUN_LOAD_OPTIONS)) for rid in run_ids]
    return RestoreOut(restored=restored, runs=runs)


@router.post("/{cell_use_id}/return-to-backlog")
def return_to_backlog(cell_use_id: int, db: SessionDep, actor: ActorDep) -> dict:
    """Recover a cancelled ("Blocked") slot left behind by a cell discard or a Cell QC
    Stop/Retire: delete the dead placement (freeing its well) and put its sample back in the
    backlog. 409 if the placement isn't a cancelled one."""
    try:
        sample_id = return_cancelled_use_to_backlog(db, cell_use_id, actor)
    except PlacementError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    return {"sample_id": sample_id}
