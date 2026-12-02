import os
import hmac

from flask import request, jsonify, current_app
from werkzeug.security import check_password_hash
from itsdangerous import (
    URLSafeTimedSerializer,
    BadSignature,
    SignatureExpired
)


def get_kiosk_serializer():
    return URLSafeTimedSerializer(
        current_app.config["SECRET_KEY"],
        salt="hrms-kiosk-auth"
    )


def kiosk_login():
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    kiosk_id = data.get("kiosk_id")
    password = data.get("password")

    if not isinstance(kiosk_id, str) or not isinstance(password, str):
        return jsonify({
            "success": False,
            "message": "Kiosk ID and password are required"
        }), 400

    configured_id = os.getenv("KIOSK_ID", "")
    password_hash = os.getenv("KIOSK_PASSWORD_HASH", "")

    if not configured_id or not password_hash:
        return jsonify({
            "success": False,
            "message": "Kiosk authentication is not configured"
        }), 500

    id_valid = hmac.compare_digest(
        kiosk_id.strip(),
        configured_id
    )

    try:
        password_valid = check_password_hash(
            password_hash,
            password
        )
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Kiosk authentication configuration error"
        }), 500

    if not (id_valid and password_valid):
        return jsonify({
            "success": False,
            "message": "Invalid Kiosk ID or password"
        }), 401

    token = get_kiosk_serializer().dumps({
        "kiosk_id": configured_id,
        "purpose": "attendance_kiosk"
    })

    return jsonify({
        "success": True,
        "message": "Kiosk login successful",
        "token": token
    }), 200


def verify_kiosk_token():
    auth_header = request.headers.get("Authorization", "")

    if not auth_header.startswith("Bearer "):
        return None

    token = auth_header.split(" ", 1)[1].strip()

    if not token:
        return None

    try:
        payload = get_kiosk_serializer().loads(
            token,
            max_age=8 * 60 * 60
        )

        if (
            payload.get("purpose") != "attendance_kiosk"
            or payload.get("kiosk_id") != os.getenv("KIOSK_ID")
        ):
            return None

        return payload

    except (BadSignature, SignatureExpired, TypeError, ValueError):
        return None