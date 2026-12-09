import base64
import io
import logging
import os
import re
import tempfile
from pathlib import Path
from typing import Optional, Tuple

from app.config import settings

logger = logging.getLogger("lms.proctoring.storage")

MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024  # 3 MB cap per malpractice screenshot
LOCAL_FALLBACK_DIR = Path(
    os.getenv("PROCTORING_SNAPSHOT_DIR", os.path.join(tempfile.gettempdir(), "sannalms_proctoring_snapshots"))
)

try:
    from minio import Minio
except ImportError:  # pragma: no cover - local test environment fallback
    Minio = None  # type: ignore

_minio_client: Optional["Minio"] = None


def _get_minio_client() -> Optional["Minio"]:
    global _minio_client
    if Minio is None:
        return None
    if _minio_client is None:
        endpoint = f"{settings.MINIO_ENDPOINT}:{settings.MINIO_PORT}"
        _minio_client = Minio(
            endpoint,
            access_key=settings.MINIO_ACCESS_KEY,
            secret_key=settings.MINIO_SECRET_KEY,
            secure=settings.MINIO_SECURE,
        )
    return _minio_client


def _sanitize_segment(value: str, fallback: str = "unknown") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", (value or "").strip())
    return cleaned[:80] or fallback


def decode_snapshot_base64(image_base64: str) -> bytes:
    """Decode base64 JPEG/PNG data URI into raw bytes and enforce max payload size."""
    raw = (image_base64 or "").strip()
    if not raw:
        raise ValueError("Empty snapshot image payload.")
    if "base64," in raw:
        raw = raw.split("base64,", 1)[1]
    try:
        data = base64.b64decode(raw, validate=True)
    except Exception:
        data = base64.b64decode(raw)
    if not data:
        raise ValueError("Decoded snapshot payload is empty.")
    if len(data) > MAX_SNAPSHOT_BYTES:
        raise ValueError(f"Snapshot exceeds max allowed size ({MAX_SNAPSHOT_BYTES} bytes).")
    return data


def save_snapshot_bytes(
    image_bytes: bytes,
    exam_id: str,
    student_id: str,
    snapshot_id: str,
    event_type: str,
) -> Tuple[str, str]:
    """
    Persist JPEG bytes to MinIO (primary) or local fallback directory.
    Returns (storage_backend, object_key).
    """
    object_key = (
        f"proctoring/{_sanitize_segment(exam_id, 'exam')}/"
        f"{_sanitize_segment(student_id, 'student')}/"
        f"{_sanitize_segment(snapshot_id)}_{_sanitize_segment(event_type, 'event')}.jpg"
    )

    client = _get_minio_client()
    if client is not None:
        try:
            if not client.bucket_exists(settings.MINIO_BUCKET):
                client.make_bucket(settings.MINIO_BUCKET)
            client.put_object(
                settings.MINIO_BUCKET,
                object_key,
                io.BytesIO(image_bytes),
                length=len(image_bytes),
                content_type="image/jpeg",
            )
            return "minio", object_key
        except Exception as exc:
            logger.warning(f"MinIO upload failed ({exc}); using local snapshot fallback.")

    local_path = LOCAL_FALLBACK_DIR / object_key
    local_path.parent.mkdir(parents=True, exist_ok=True)
    local_path.write_bytes(image_bytes)
    return "local", str(local_path)


def read_snapshot_bytes(storage_backend: str, object_key: str) -> Optional[bytes]:
    """Read persisted JPEG bytes from MinIO or local fallback path."""
    if storage_backend == "minio":
        client = _get_minio_client()
        if client is None:
            return None
        resp = None
        try:
            resp = client.get_object(settings.MINIO_BUCKET, object_key)
            return resp.read()
        except Exception as exc:
            logger.warning(f"MinIO read failed for {object_key}: {exc}")
            return None
        finally:
            if resp is not None:
                try:
                    resp.close()
                    resp.release_conn()
                except Exception:
                    pass

    local_path = Path(object_key)
    if local_path.is_file():
        return local_path.read_bytes()
    return None
