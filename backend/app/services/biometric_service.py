import json
import hashlib
from datetime import datetime, timezone

from utils import get_db_connection


def parse_punch_time(value):
    """Convert an ISO timestamp into a MySQL DATETIME (UTC)."""
    if not value:
        raise ValueError("punch_time is required")

    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Invalid punch_time format. Expected ISO timestamp.") from exc

    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)

    return dt


def _make_attendance_lock_name(user_id, punch_time):
    lock_key = f"{user_id}_{punch_time.date()}"
    return "biometric_" + hashlib.sha256(lock_key.encode("utf-8")).hexdigest()[:40]


def _apply_attendance_punch(cursor, user_id, punch_time, punch_type):
    """Apply one already-mapped punch to attendance; caller manages transaction/lock."""
    cursor.execute(
        """
        SELECT id, login_time, logout_time
        FROM attendance
        WHERE user_id = %s
          AND DATE(login_time) = %s
        ORDER BY id DESC
        LIMIT 1
        FOR UPDATE
        """,
        (user_id, punch_time.date()),
    )
    attendance = cursor.fetchone()

    attendance_updated = False
    action = None
    processing_status = "Processed"
    processing_error = None

    if punch_type == "IN":
        if attendance is None:
            cursor.execute(
                """
                INSERT INTO attendance
                    (user_id, login_time, attendance_status, login_source)
                VALUES (%s, %s, 'Present', 'Fingerprint')
                """,
                (user_id, punch_time),
            )
            action = "Login"
            attendance_updated = True
        else:
            processing_status = "Ignored"
            processing_error = "Login already exists for this date"

    elif punch_type == "OUT":
        if attendance is None:
            processing_status = "Pending"
            processing_error = "OUT punch received before IN punch"
        elif attendance[2] is None and punch_time > attendance[1]:
            cursor.execute(
                """
                UPDATE attendance
                SET logout_time = %s,
                    logout_source = 'Fingerprint'
                WHERE id = %s AND logout_time IS NULL
                """,
                (punch_time, attendance[0]),
            )
            if cursor.rowcount == 1:
                action = "Logout"
                attendance_updated = True
            else:
                processing_status = "Ignored"
                processing_error = "Attendance was already completed"
        else:
            processing_status = "Ignored"
            processing_error = "Invalid or duplicate OUT punch"

    elif punch_type in ("ADMS", "ADMS_UNKNOWN"):
        processing_status = "Pending"
        processing_error = "Unsupported or unclassified ADMS attendance status"

    else:
        # Preserve the existing first-scan/second-scan behavior for other event types.
        if attendance is None:
            cursor.execute(
                """
                INSERT INTO attendance
                    (user_id, login_time, attendance_status, login_source)
                VALUES (%s, %s, 'Present', 'Fingerprint')
                """,
                (user_id, punch_time),
            )
            action = "Login"
            attendance_updated = True
        elif attendance[2] is None:
            cursor.execute(
                """
                UPDATE attendance
                SET logout_time = %s,
                    logout_source = 'Fingerprint'
                WHERE id = %s AND logout_time IS NULL
                """,
                (punch_time, attendance[0]),
            )
            if cursor.rowcount == 1:
                action = "Logout"
                attendance_updated = True
            else:
                processing_status = "Ignored"
                processing_error = "Attendance was already completed"
        else:
            processing_status = "Ignored"
            processing_error = "Login and logout already completed for today"

    return processing_status, processing_error, action, attendance_updated


def _process_mapped_punch_with_lock(cursor, user_id, punch_time, punch_type):
    """Acquire per-employee/day lock, apply punch, and release lock."""
    lock_name = _make_attendance_lock_name(user_id, punch_time)
    cursor.execute("SELECT GET_LOCK(%s, 10)", (lock_name,))
    lock_result = cursor.fetchone()

    if not lock_result or lock_result[0] != 1:
        raise RuntimeError("Could not acquire attendance lock. Please retry.")

    try:
        return _apply_attendance_punch(cursor, user_id, punch_time, punch_type)
    finally:
        cursor.execute("SELECT RELEASE_LOCK(%s)", (lock_name,))
        cursor.fetchone()


def receive_punch(data):
    """Save a raw punch and process it when an active employee mapping exists."""
    device_code = str(data.get("device_code", "")).strip()
    device_user_id = str(data.get("device_user_id", "")).strip()
    punch_type = str(data.get("punch_type", "Unknown")).strip()

    if not device_code or not device_user_id:
        raise ValueError("device_code and device_user_id are required")
    if len(device_code) > 100 or len(device_user_id) > 100:
        raise ValueError("Device identifiers are too long")
    if len(punch_type) > 30:
        raise ValueError("punch_type must not exceed 30 characters")

    punch_time = parse_punch_time(data.get("punch_time"))
    event_data = {
        "device_code": device_code,
        "device_user_id": device_user_id,
        "punch_time": punch_time.isoformat(),
        "punch_type": punch_type,
    }

    record_id = data.get("record_id") or data.get("log_id") or data.get("transaction_id")
    if record_id is not None:
        event_data["record_id"] = str(record_id)

    event_hash = hashlib.sha256(
        json.dumps(event_data, sort_keys=True).encode("utf-8")
    ).hexdigest()
    raw_payload = json.dumps(data, default=str)

    conn = get_db_connection()
    if conn is None:
        raise RuntimeError("Database connection failed")

    cursor = None
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT user_id
            FROM biometric_employee_mapping
            WHERE device_code = %s
              AND device_user_id = %s
              AND is_active = 1
            """,
            (device_code, device_user_id),
        )
        mapping = cursor.fetchone()
        mapped_user_id = mapping[0] if mapping else None
        error_message = None if mapped_user_id is not None else "Employee mapping not found"
        initial_status = "Pending" if mapped_user_id is not None else "Unmapped"

        cursor.execute(
            """
            INSERT IGNORE INTO biometric_punches
                (device_code, device_user_id, mapped_user_id, punch_time,
                 punch_type, event_hash, raw_payload, processing_status, error_message)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                device_code, device_user_id, mapped_user_id, punch_time,
                punch_type, event_hash, raw_payload, initial_status, error_message,
            ),
        )

        if cursor.rowcount != 1:
            conn.commit()
            return {
                "success": True,
                "duplicate": True,
                "employee_mapped": mapped_user_id is not None,
                "mapped_user_id": mapped_user_id,
                "attendance_updated": False,
                "message": "Duplicate punch ignored",
            }

        if mapped_user_id is None:
            conn.commit()
            return {
                "success": True,
                "duplicate": False,
                "employee_mapped": False,
                "mapped_user_id": None,
                "attendance_updated": False,
                "processing_status": "Unmapped",
                "message": "Punch saved. Employee mapping is required.",
            }

        status, error, action, attendance_updated = _process_mapped_punch_with_lock(
            cursor, mapped_user_id, punch_time, punch_type
        )
        cursor.execute(
            """
            UPDATE biometric_punches
            SET processing_status = %s, error_message = %s
            WHERE event_hash = %s
            """,
            (status, error, event_hash),
        )
        conn.commit()

        return {
            "success": True,
            "duplicate": False,
            "employee_mapped": True,
            "mapped_user_id": mapped_user_id,
            "attendance_updated": attendance_updated,
            "action": action,
            "processing_status": status,
            "message": f"{action} marked successfully" if action else error,
        }

    except Exception:
        conn.rollback()
        raise
    finally:
        if cursor:
            cursor.close()
        conn.close()


def get_mapping_data():
    """Fetch HRMS employees and existing biometric mappings."""
    conn = get_db_connection()
    if conn is None:
        raise RuntimeError("Database connection failed")

    cursor = None
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, username, email, position
            FROM users
            WHERE is_admin = 0
            ORDER BY username
            """
        )
        users = [
            {"id": row[0], "username": row[1], "email": row[2], "position": row[3]}
            for row in cursor.fetchall()
        ]

        cursor.execute(
            """
            SELECT m.id, m.device_code, m.device_user_id, m.user_id,
                   u.username, m.is_active
            FROM biometric_employee_mapping m
            LEFT JOIN users u ON u.id = m.user_id
            ORDER BY m.id DESC
            """
        )
        mappings = [
            {
                "id": row[0], "device_code": row[1], "device_user_id": row[2],
                "user_id": row[3], "username": row[4], "is_active": row[5],
            }
            for row in cursor.fetchall()
        ]
        return {"users": users, "mappings": mappings}
    finally:
        if cursor:
            cursor.close()
        conn.close()


def save_employee_mapping(data):
    """Save a device-user mapping and reprocess eligible historical punches."""
    device_code = str(data.get("device_code", "")).strip()
    device_user_id = str(data.get("device_user_id", "")).strip()

    try:
        user_id = int(data.get("user_id"))
    except (TypeError, ValueError) as exc:
        raise ValueError("A valid HRMS user_id is required") from exc

    if not device_code or not device_user_id:
        raise ValueError("Device code and device user ID are required")
    if len(device_code) > 100 or len(device_user_id) > 100:
        raise ValueError("Device identifiers are too long")

    conn = get_db_connection()
    if conn is None:
        raise RuntimeError("Database connection failed")

    cursor = None
    reprocessed = 0
    attendance_updates = 0
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id
            FROM users
            WHERE id = %s AND is_admin = 0
            """,
            (user_id,),
        )
        if not cursor.fetchone():
            raise ValueError("Selected HRMS employee was not found")

        cursor.execute(
            """
            INSERT INTO biometric_employee_mapping
                (device_code, device_user_id, user_id, is_active)
            VALUES (%s, %s, %s, 1)
            ON DUPLICATE KEY UPDATE
                user_id = VALUES(user_id),
                is_active = 1
            """,
            (device_code, device_user_id, user_id),
        )

        # Reprocess only unresolved punches for this device user. This includes
        # records already linked to this employee but left Pending/Unmapped.
        cursor.execute(
            """
            SELECT id, punch_time, punch_type
            FROM biometric_punches
            WHERE device_code = %s
              AND device_user_id = %s
              AND processing_status IN ('Unmapped', 'Pending', '')
            ORDER BY punch_time ASC, id ASC
            FOR UPDATE
            """,
            (device_code, device_user_id),
        )
        pending_punches = cursor.fetchall()

        for punch_id, punch_time, punch_type in pending_punches:
            status, error, action, attendance_updated = _process_mapped_punch_with_lock(
                cursor, user_id, punch_time, punch_type
            )
            cursor.execute(
                """
                UPDATE biometric_punches
                SET mapped_user_id = %s,
                    processing_status = %s,
                    error_message = %s
                WHERE id = %s
                """,
                (user_id, status, error, punch_id),
            )
            reprocessed += 1
            if attendance_updated:
                attendance_updates += 1

        # Also attach any other raw rows that have no mapping, without changing
        # their processing status unless they were part of the reprocessing set.
        cursor.execute(
            """
            UPDATE biometric_punches
            SET mapped_user_id = %s,
                error_message = NULL
            WHERE device_code = %s
              AND device_user_id = %s
              AND mapped_user_id IS NULL
            """,
            (user_id, device_code, device_user_id),
        )

        conn.commit()
        return {
            "success": True,
            "message": "Employee mapping saved and historical punches reprocessed",
            "reprocessed_punches": reprocessed,
            "attendance_updates": attendance_updates,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        if cursor:
            cursor.close()
        conn.close()


def get_punch_monitoring():
    """Return biometric punch statistics and recent punch records."""
    conn = get_db_connection()
    if conn is None:
        raise RuntimeError("Database connection failed")

    cursor = None
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(processing_status = 'Processed') AS processed,
                SUM(processing_status = 'Pending') AS pending,
                SUM(processing_status = 'Ignored') AS ignored,
                SUM(processing_status = 'Failed') AS failed,
                SUM(mapped_user_id IS NULL) AS unmapped
            FROM biometric_punches
            """
        )
        row = cursor.fetchone()
        statistics = {
            "total": row[0] or 0,
            "processed": row[1] or 0,
            "pending": row[2] or 0,
            "ignored": row[3] or 0,
            "failed": row[4] or 0,
            "unmapped": row[5] or 0,
        }

        cursor.execute(
            """
            SELECT p.id, p.device_code, p.device_user_id, p.mapped_user_id,
                   u.username, p.punch_time, p.punch_type,
                   p.processing_status, p.error_message
            FROM biometric_punches p
            LEFT JOIN users u ON u.id = p.mapped_user_id
            ORDER BY p.id DESC
            LIMIT 100
            """
        )
        punches = [
            {
                "id": r[0],
                "device_code": r[1],
                "device_user_id": r[2],
                "mapped_user_id": r[3],
                "username": r[4],
                "punch_time": r[5].isoformat() if r[5] else None,
                "punch_type": r[6],
                "processing_status": r[7],
                "error_message": r[8],
            }
            for r in cursor.fetchall()
        ]
        return {"statistics": statistics, "punches": punches}
    finally:
        if cursor:
            cursor.close()
        conn.close()
