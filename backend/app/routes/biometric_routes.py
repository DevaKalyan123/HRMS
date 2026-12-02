
from flask import Blueprint

from app.controllers.biometric_controller import BiometricController

biometric_bp = Blueprint("biometric", __name__)


@biometric_bp.route("/health", methods=["GET"])
def biometric_health():
    return BiometricController.health()


@biometric_bp.route("/punches", methods=["POST"])
def receive_biometric_punch():
    return BiometricController.receive_punch()


@biometric_bp.route("/mappings", methods=["GET"])
def get_biometric_mappings():
    return BiometricController.get_mappings()


@biometric_bp.route("/mappings", methods=["POST"])
def save_biometric_mapping():
    return BiometricController.save_mapping()
@biometric_bp.route("/monitoring", methods=["GET"])
def get_biometric_monitoring():
    return BiometricController.get_punch_monitoring()