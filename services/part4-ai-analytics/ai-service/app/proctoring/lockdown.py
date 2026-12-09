import uuid
from typing import Optional
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Query, Response
from app.db.database import db_manager
from app.db.schemas import ProctoringViolationCreate, ProctoringSnapshotCreate
from app.proctoring.snapshot_storage import (
    decode_snapshot_base64,
    save_snapshot_bytes,
    read_snapshot_bytes,
)

router = APIRouter(tags=["Browser Lockdown & Violation Logger"])

def unwrap_param(val):
    """Unwraps FastAPI Query default objects if function is invoked directly in Python."""
    if val is None or hasattr(val, 'default'):
        return None
    return val

@router.post("/violations", status_code=201)
async def log_proctoring_violation(violation: ProctoringViolationCreate):
    """
    Day 9 Endpoint:
    Receives real-time browser lockdown violation events (tab switch, window focus loss, copy-paste)
    from injected JS snippet and logs them directly to MongoDB.
    """
    record = violation.model_dump()
    if not record.get("timestamp"):
        record["timestamp"] = datetime.now(timezone.utc).isoformat()
    record["severity"] = "HIGH" if record["event_type"] in ["tab_switch", "multiple_faces"] else "MEDIUM"

    clean_record = dict(record)

    if not db_manager.use_in_memory and db_manager.db is not None:
        try:
            await db_manager.db.proctoring_violations.insert_one(dict(record))
        except Exception:
            pass
    
    db_manager.in_memory_store["proctoring_violations"].append(clean_record)

    return {
        "status": "success",
        "message": f"Violation '{violation.event_type}' logged successfully.",
        "event_type": violation.event_type,
        "logged_at": record["timestamp"]
    }

@router.get("/violations")
async def get_proctoring_violations(
    student_id: Optional[str] = Query(None),
    exam_id: Optional[str] = Query(None)
):
    """Retrieves all logged proctoring violation events for review."""
    student_id = unwrap_param(student_id)
    exam_id = unwrap_param(exam_id)

    query = {}
    if student_id:
        query["student_id"] = student_id
    if exam_id:
        query["exam_id"] = exam_id

    logs = []
    if not db_manager.use_in_memory and db_manager.db is not None:
        try:
            logs = await db_manager.db.proctoring_violations.find(query, {"_id": 0}).to_list(500)
        except Exception:
            logs = []

    in_mem_logs = [
        dict(log) for log in db_manager.in_memory_store["proctoring_violations"]
        if (not student_id or log.get("student_id") == student_id) and
           (not exam_id or log.get("exam_id") == exam_id)
    ]

    for item in in_mem_logs:
        item.pop("_id", None)

    all_logs = list(logs)
    for item in in_mem_logs:
        if item not in all_logs:
            all_logs.append(item)

    return {
        "total_violations": len(all_logs),
        "violations": all_logs
    }

@router.get("/exam-summary/{exam_id}")
async def get_exam_proctoring_summary(exam_id: str):
    """
    Day 7-9 Comprehensive Proctoring Audit & Summary Endpoint:
    Calculates overall exam integrity score, violation severity breakdown, and official proctoring status decision.
    """
    res = await get_proctoring_violations(exam_id=exam_id)
    violations = res["violations"]
    
    total = len(violations)
    high_sev = sum(1 for v in violations if v.get("severity") == "HIGH" or v.get("event_type") in ["tab_switch", "multiple_faces"])
    med_sev = total - high_sev
    
    # Calculate integrity score out of 100%
    deductions = (high_sev * 20) + (med_sev * 5)
    integrity_score = max(0, 100 - deductions)
    
    if integrity_score >= 85:
        decision = "PASS"
        recommendation = "Exam completed cleanly with minimal or no infractions."
    elif integrity_score >= 50:
        decision = "MANUAL_REVIEW_REQUIRED"
        recommendation = "Moderate infractions detected. Human proctor review required before score release."
    else:
        decision = "FLAGGED_FOR_DISQUALIFICATION"
        recommendation = "SEVERE INFRACTIONS: Automatic disqualification recommended due to excessive tab switching / blur."

    return {
        "exam_id": exam_id,
        "total_violations_logged": total,
        "high_severity_count": high_sev,
        "medium_severity_count": med_sev,
        "integrity_score": integrity_score,
        "official_proctoring_decision": decision,
        "recommendation": recommendation,
        "audit_timestamp": datetime.now(timezone.utc).isoformat()
    }


@router.post("/snapshots", status_code=201)
async def upload_proctoring_snapshot(snapshot: ProctoringSnapshotCreate):
    """
    Stores a single malpractice-triggered JPEG screenshot in MinIO (or local
    fallback) and records lightweight snapshot metadata in MongoDB.
    """
    try:
        image_bytes = decode_snapshot_base64(snapshot.image_base64)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    snapshot_id = uuid.uuid4().hex
    timestamp = snapshot.timestamp or datetime.now(timezone.utc).isoformat()
    storage_backend, object_key = save_snapshot_bytes(
        image_bytes=image_bytes,
        exam_id=snapshot.exam_id,
        student_id=snapshot.student_id,
        snapshot_id=snapshot_id,
        event_type=snapshot.event_type,
    )

    record = {
        "snapshot_id": snapshot_id,
        "student_id": snapshot.student_id,
        "exam_id": snapshot.exam_id,
        "event_type": snapshot.event_type,
        "timestamp": timestamp,
        "storage": storage_backend,
        "object_key": object_key,
        "size_bytes": len(image_bytes),
        "details": snapshot.details or {},
        "image_url": f"/api/v1/proctoring/snapshots/{snapshot_id}/image",
    }

    if not db_manager.use_in_memory and db_manager.db is not None:
        try:
            await db_manager.db.proctoring_snapshots.insert_one(dict(record))
        except Exception:
            pass

    db_manager.in_memory_store.setdefault("proctoring_snapshots", []).append(dict(record))

    return {
        "status": "success",
        "snapshot_id": snapshot_id,
        "image_url": record["image_url"],
        "timestamp": timestamp,
        "size_bytes": len(image_bytes),
    }


@router.get("/snapshots")
async def get_proctoring_snapshots(
    student_id: Optional[str] = Query(None),
    exam_id: Optional[str] = Query(None),
):
    """Lists malpractice screenshots captured for an exam and/or student."""
    student_id = unwrap_param(student_id)
    exam_id = unwrap_param(exam_id)

    query = {}
    if student_id:
        query["student_id"] = student_id
    if exam_id:
        query["exam_id"] = exam_id

    docs = []
    if not db_manager.use_in_memory and db_manager.db is not None:
        try:
            docs = await db_manager.db.proctoring_snapshots.find(query, {"_id": 0}).sort("timestamp", 1).to_list(500)
        except Exception:
            docs = []

    seen_ids = {d.get("snapshot_id") for d in docs if d.get("snapshot_id")}
    in_mem = [
        dict(item)
        for item in db_manager.in_memory_store.get("proctoring_snapshots", [])
        if (not student_id or item.get("student_id") == student_id)
        and (not exam_id or item.get("exam_id") == exam_id)
        and item.get("snapshot_id") not in seen_ids
    ]
    all_snaps = sorted(docs + in_mem, key=lambda s: str(s.get("timestamp") or ""))
    return {
        "total_snapshots": len(all_snaps),
        "snapshots": all_snaps,
    }


@router.get("/snapshots/{snapshot_id}/image")
async def get_proctoring_snapshot_image(snapshot_id: str):
    """Serves raw JPEG bytes for a stored proctoring screenshot."""
    record = None
    if not db_manager.use_in_memory and db_manager.db is not None:
        try:
            record = await db_manager.db.proctoring_snapshots.find_one(
                {"snapshot_id": snapshot_id}, {"_id": 0}
            )
        except Exception:
            record = None

    if record is None:
        for item in db_manager.in_memory_store.get("proctoring_snapshots", []):
            if item.get("snapshot_id") == snapshot_id:
                record = item
                break

    if not record:
        raise HTTPException(status_code=404, detail="Proctoring snapshot not found")

    img_bytes = read_snapshot_bytes(record.get("storage", "minio"), record.get("object_key", ""))
    if not img_bytes:
        raise HTTPException(status_code=404, detail="Snapshot image object missing")

    return Response(
        content=img_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


