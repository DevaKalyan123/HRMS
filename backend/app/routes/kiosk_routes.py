from flask import Blueprint
from app.controllers.kiosk_controller import KioskController
from app.services import kiosk_attendance_service

kiosk_bp = Blueprint("kiosk", __name__)


@kiosk_bp.route("/login", methods=["POST"])
def kiosk_login():
    return KioskController.login()


@kiosk_bp.route("/mark_attendance", methods=["POST"])
def kiosk_mark_attendance():
    return KioskController.mark_attendance()

@kiosk_bp.route("/identify", methods=["POST"])
def kiosk_identify_employee():
    return kiosk_attendance_service.identify_kiosk_employee()
