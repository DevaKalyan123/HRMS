import os
import hashlib
from datetime import datetime
from zoneinfo import ZoneInfo

from flask import Blueprint, request, Response
from app.services import biometric_service

adms_bp = Blueprint("adms", __name__)

# Keep this value aligned with biometric_employee_mapping.device_code.
# For current Postman testing, the default matches the test mapping.
ESSL_DEVICE_CODE = os.getenv("ESSL_DEVICE_CODE", "ESSL_X2008_TEST")


def validate_device():
    expected_serial = os.getenv("ESSL_DEVICE_SERIAL", "")
    supplied_serial = request.args.get("SN", "")
    return bool(expected_serial) and supplied_serial == expected_serial


def map_attendance_status(status_value):
    """
    Provisional ZKTeco-compatible status mapping:
      0 = Check-In
      1 = Check-Out

    Confirm these codes against the actual eSSL X2008 firmware before
    enabling production attendance processing.
    """
    status_value = str(status_value).strip()

    if status_value == "0":
        return "IN"
    if status_value == "1":
        return "OUT"

    return "ADMS_UNKNOWN"


@adms_bp.route("/iclock/cdata", methods=["GET", "POST"])
@adms_bp.route("/iclock/cdata.aspx", methods=["GET", "POST"])
def adms_cdata():
    if not validate_device():
        return Response("Invalid device", status=403, content_type="text/plain")

    serial = request.args.get("SN", "")

    # Device registration / handshake.
    if request.method == "GET":
        response_text = (
            f"GET OPTION FROM: {serial}\n"
            "ErrorDelay=60\n"
            "Delay=30\n"
            "TransTimes=00:00;14:05\n"
            "TransInterval=1\n"
            "TransFlag=AttLog\n"
            "Realtime=1\n"
            "Encrypt=0\n"
            "TimeZone=+05:30\n"
            "Timeout=60\n"
            "SyncTime=3600\n"
            "ServerVer=1.0\n"
            "ATTLOGStamp=0\n"
            "OK\n"
        )
        return Response(
            response_text,
            status=200,
            content_type="text/plain; charset=utf-8"
        )

    table = request.args.get("table", "").upper()
    if table != "ATTLOG":
        return Response("OK", status=200, content_type="text/plain")

    body = request.get_data(as_text=True)
    processed = 0

    for line_number, raw_line in enumerate(body.splitlines(), start=1):
        line = raw_line.strip()
        if not line:
            continue

        fields = line.split("\t")

        # Expected common layout:
        # PIN <TAB> DateTime <TAB> Status <TAB> VerifyType <TAB> WorkCode
        if len(fields) < 3:
            return Response(
                f"Invalid ATTLOG record at line {line_number}",
                status=400,
                content_type="text/plain"
            )

        device_user_id = fields[0].replace("PIN=", "").strip()
        timestamp_text = fields[1].strip()
        status_value = fields[2].strip()

        if not device_user_id:
            return Response(
                f"Missing device user ID at line {line_number}",
                status=400,
                content_type="text/plain"
            )

        try:
            device_time = datetime.strptime(
                timestamp_text,
                "%Y-%m-%d %H:%M:%S"
            )
        except ValueError:
            return Response(
                f"Invalid attendance timestamp at line {line_number}",
                status=400,
                content_type="text/plain"
            )

        # Device timestamps are interpreted as India local time.
        punch_time = device_time.replace(
            tzinfo=ZoneInfo("Asia/Kolkata")
        ).isoformat()

        punch_type = map_attendance_status(status_value)

        # Stable ID prevents the same device record being applied twice.
        record_id = hashlib.sha256(
            f"{serial}|{line}".encode("utf-8")
        ).hexdigest()

        data = {
            "device_code": ESSL_DEVICE_CODE,
            "device_user_id": device_user_id,
            "punch_time": punch_time,
            "punch_type": punch_type,
            "record_id": record_id,
            "raw_adms_record": line,
            "adms_status_code": status_value
        }

        biometric_service.receive_punch(data)
        processed += 1

    # Acknowledge accepted upload. The exact response should be verified
    # with the physical device/firmware before production deployment.
    return Response("OK", status=200, content_type="text/plain")
