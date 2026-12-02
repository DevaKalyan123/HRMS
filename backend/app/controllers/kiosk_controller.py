from app.services import kiosk_auth_service
from app.services import kiosk_attendance_service


class KioskController:

    @staticmethod
    def login():
        return kiosk_auth_service.kiosk_login()

    @staticmethod
    def mark_attendance():
        return kiosk_attendance_service.process_kiosk_attendance()