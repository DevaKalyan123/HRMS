import datetime
import io

import numpy as np
from PIL import Image
from flask import request, jsonify

from utils import get_db_connection

from app.services.attendance_service import (
    decode_base64_image,
    preprocess_image,
    _save_photo,
    FACE_RECOGNITION_AVAILABLE
)
# Employee face encoding cache
EMPLOYEE_FACE_CACHE = None
if FACE_RECOGNITION_AVAILABLE:
    import face_recognition


def load_employee_face_cache():
    global EMPLOYEE_FACE_CACHE

    if EMPLOYEE_FACE_CACHE is not None:
        return EMPLOYEE_FACE_CACHE

    if not FACE_RECOGNITION_AVAILABLE:
        return []

    conn = get_db_connection()
    if not conn:
        return []

    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT id, username, face_image
            FROM users
            WHERE face_image IS NOT NULL
        """)
        employees = cursor.fetchall()
    finally:
        cursor.close()
        conn.close()

    cached_faces = []

    for employee in employees:
        try:
            profile_image = np.array(
                Image.open(
                    io.BytesIO(bytes(employee["face_image"]))
                ).convert("RGB")
            )

            profile_image = preprocess_image(profile_image)

            locations = face_recognition.face_locations(
                profile_image,
                model="hog",
                number_of_times_to_upsample=1
            )

            if len(locations) != 1:
                continue

            encodings = face_recognition.face_encodings(
                profile_image,
                locations,
                num_jitters=1
            )

            if encodings:
                cached_faces.append({
                    "id": employee["id"],
                    "username": employee["username"],
                    "encoding": encodings[0]
                })

        except Exception as error:
            print(
                f"[KIOSK CACHE] Skipping employee "
                f"{employee['id']}: {error}"
            )

    EMPLOYEE_FACE_CACHE = cached_faces

    print(
        f"[KIOSK CACHE] Loaded {len(cached_faces)} employee faces."
    )

    return EMPLOYEE_FACE_CACHE




def identify_employee(captured_images):
    """
    Identify an employee across multiple live frames.
    Accept only when the same employee matches consistently.
    """

    if not FACE_RECOGNITION_AVAILABLE:
        return None, "Face recognition is unavailable."

    if not isinstance(captured_images, list):
        captured_images = [captured_images]

    if len(captured_images) < 3:
        return None, "Please capture more face frames."

    if len(captured_images) > 7:
        return None, "Too many face frames."

    cached_faces = load_employee_face_cache()

    if not cached_faces:
        return None, "No registered employee face encodings available."

    known_encodings = [item["encoding"] for item in cached_faces]

    frame_matches = []

    for frame_number, captured_image in enumerate(captured_images, start=1):
        try:
            processed = preprocess_image(captured_image)

            locations = face_recognition.face_locations(
    processed,
    model="hog",
    number_of_times_to_upsample=0
)

            if len(locations) != 1:
                print(
                    f"[KIOSK MATCH] Frame {frame_number}: "
                    f"Expected one face, found {len(locations)}"
                )
                continue

            live_encodings = face_recognition.face_encodings(
                processed,
                locations,
                num_jitters=1
            )

            if not live_encodings:
                continue

            distances = face_recognition.face_distance(
                known_encodings,
                live_encodings[0]
            )

            ranked = sorted(
                zip(distances, cached_faces),
                key=lambda item: item[0]
            )

            best_distance, best_employee = ranked[0]

            second_distance = (
                float(ranked[1][0])
                if len(ranked) > 1
                else 1.0
            )

            margin = second_distance - float(best_distance)

            print(
                f"[KIOSK MATCH] Frame {frame_number}: "
                f"Employee={best_employee['id']} "
                f"Distance={best_distance:.4f} "
                f"Margin={margin:.4f}"
            )

            # Provisional per-frame acceptance limits
            if best_distance <= 0.55 and margin >= 0.015:
                frame_matches.append(best_employee["id"])

        except Exception as error:
            print(
                f"[KIOSK MATCH] Frame {frame_number} error: {error}"
            )

    # Require at least 3 consistent matches
    if len(frame_matches) < 3:
        return None, "Face not recognized. Please try again."

    from collections import Counter

    counts = Counter(frame_matches)
    employee_id, votes = counts.most_common(1)[0]

    if votes < 3:
        return None, "Face match is inconsistent. Please try again."

    # Reject if another employee also received 3 or more votes
    if len(counts) > 1:
        second_votes = counts.most_common(2)[1][1]

        if second_votes >= 3:
            return None, "Ambiguous face match. Please try again."

    employee = next(
        (
            item for item in cached_faces
            if item["id"] == employee_id
        ),
        None
    )

    if not employee:
        return None, "Employee not found."

    print(
        f"[KIOSK MATCH] ACCEPTED Employee ID={employee_id}, "
        f"Votes={votes}/{len(captured_images)}"
    )

    return {
        "id": employee["id"],
        "username": employee["username"]
    }, "Face identified successfully."



def process_kiosk_attendance():
    import uuid
    # 1. Verify kiosk authentication
    from app.services.kiosk_auth_service import verify_kiosk_token

    if not verify_kiosk_token():
        return jsonify({
            "success": False,
            "message": "Kiosk authentication required."
        }), 401

    # 2. Validate request
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data."
        }), 400

    
    image_data = data.get("images")

    if not isinstance(image_data, list) or not 3 <= len(image_data) <= 7:
        return jsonify({
            "success": False,
            "message": "Please provide 3 to 7 face frames."
        }), 400

    try:
        captured_images = [
            decode_base64_image(item)
            for item in image_data
        ]
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid face image."
        }), 400

    employee, message = identify_employee(captured_images)

    if not employee:
        return jsonify({
            "success": False,
            "message": message
        }), 200

    # Use the last captured frame for attendance photo
    captured_image = captured_images[-1]




    user_id = employee["id"]
    today = datetime.date.today()
    now = datetime.datetime.now()

    # 4. Validate GPS coordinates (optional)
    try:
        latitude = data.get("latitude")
        longitude = data.get("longitude")

        latitude = float(latitude) if latitude is not None else None
        longitude = float(longitude) if longitude is not None else None

        if latitude is not None and not -90 <= latitude <= 90:
            raise ValueError()

        if longitude is not None and not -180 <= longitude <= 180:
            raise ValueError()

    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid GPS coordinates."
        }), 400

    # 5. Database transaction
    conn = get_db_connection()

    if not conn:
        return jsonify({
            "success": False,
            "message": "Database connection failed."
        }), 500

    cursor = conn.cursor(dictionary=True)

    try:
        # Lock employee row to prevent concurrent attendance updates
        cursor.execute(
            "SELECT id FROM users WHERE id = %s FOR UPDATE",
            (user_id,)
        )

        if not cursor.fetchone():
            conn.rollback()
            return jsonify({
                "success": False,
                "message": "Employee not found."
            }), 404

        # Get latest attendance record for today
        cursor.execute(
            """
            SELECT id, login_time, logout_time
            FROM attendance
            WHERE user_id = %s
              AND DATE(login_time) = %s
            ORDER BY login_time DESC, id DESC
            LIMIT 1
            FOR UPDATE
            """,
            (user_id, today)
        )

        attendance = cursor.fetchone()

        # Unique photo filename
        photo_id = uuid.uuid4().hex

        # CASE 1: No attendance record -> LOGIN
        if not attendance:
            photo_path = _save_photo(
                captured_image,
                f"kiosk_{user_id}_{photo_id}_IN"
            )

            cursor.execute(
                """
                INSERT INTO attendance (
                    user_id,
                    login_time,
                    login_photo_path,
                    login_latitude,
                    login_longitude,
                    attendance_status,
                    login_source
                )
                VALUES (%s, %s, %s, %s, %s, 'Present', 'KIOSK')
                """,
                (
                    user_id,
                    now,
                    photo_path,
                    latitude,
                    longitude
                )
            )

            conn.commit()

            return jsonify({
                "success": True,
                "action": "LOGIN",
                "user_id": user_id,
                "username": employee["username"],
                "message": "Login attendance marked successfully."
            }), 200

        # CASE 2: IN exists, OUT is empty -> LOGOUT
        if attendance["logout_time"] is None:

            # Prevent accidental immediate second scan
            elapsed = (
                now - attendance["login_time"]
            ).total_seconds()

            if elapsed < 30:
                conn.rollback()
                return jsonify({
                    "success": False,
                    "action": "WAIT",
                    "message": "Please wait before marking logout."
                }), 429

            photo_path = _save_photo(
                captured_image,
                f"kiosk_{user_id}_{photo_id}_OUT"
            )

            cursor.execute(
                """
                UPDATE attendance
                SET logout_time = %s,
                    logout_photo_path = %s,
                    logout_latitude = %s,
                    logout_longitude = %s,
                    logout_source = 'KIOSK'
                WHERE id = %s
                  AND logout_time IS NULL
                """,
                (
                    now,
                    photo_path,
                    latitude,
                    longitude,
                    attendance["id"]
                )
            )

            if cursor.rowcount != 1:
                conn.rollback()
                return jsonify({
                    "success": False,
                    "message": "Attendance was already updated. Please scan again."
                }), 409

            conn.commit()

            return jsonify({
                "success": True,
                "action": "LOGOUT",
                "user_id": user_id,
                "username": employee["username"],
                "message": "Logout attendance marked successfully."
            }), 200

        # CASE 3: Both IN and OUT already exist
        conn.rollback()

        return jsonify({
            "success": True,
            "action": "COMPLETED",
            "user_id": user_id,
            "username": employee["username"],
            "message": "Today's attendance is already completed."
        }), 200

    except Exception as e:
        conn.rollback()
        print("[KIOSK ATTENDANCE ERROR]", str(e))

        return jsonify({
            "success": False,
            "message": "Unable to process attendance. Please try again."
        }), 500

    finally:
        cursor.close()
        conn.close()

def identify_kiosk_employee():
    """Identify an employee without creating or updating attendance."""

    from app.services.kiosk_auth_service import verify_kiosk_token

    if not verify_kiosk_token():
        return jsonify({
            "success": False,
            "message": "Kiosk authentication required."
        }), 401

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data."
        }), 400

    
    image_data = data.get("images")

    if not isinstance(image_data, list) or not 3 <= len(image_data) <= 7:
        return jsonify({
            "success": False,
            "message": "Please provide 3 to 7 face frames."
        }), 400

    try:
        captured_images = [
            decode_base64_image(item)
            for item in image_data
        ]
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid face image."
        }), 400

    employee, message = identify_employee(captured_images)


    if not employee:
        return jsonify({
            "success": False,
            "identified": False,
            "message": message
        }), 200

    return jsonify({
        "success": True,
        "identified": True,
        "user_id": employee["id"],
        "username": employee["username"],
        "message": "Employee identified successfully. No attendance was changed."
    }), 200
