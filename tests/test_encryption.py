from cryptography.fernet import Fernet

from features.encryption import _build_fernet


def test_generated_encryption_secret_round_trips_sensitive_values():
    encryption_secret = "a-stable-generated-deployment-secret"
    fernet = _build_fernet("", encryption_secret)
    encrypted_value = fernet.encrypt(b"sensitive value")

    restarted_fernet = _build_fernet("", encryption_secret)

    assert encrypted_value != b"sensitive value"
    assert restarted_fernet.decrypt(encrypted_value) == b"sensitive value"


def test_explicit_fernet_key_takes_precedence_over_generated_secret():
    key = Fernet.generate_key().decode()
    fernet = _build_fernet(key, "unused-generated-secret")
    encrypted_value = fernet.encrypt(b"sensitive value")

    restarted_fernet = _build_fernet(key, "unused-generated-secret")

    assert restarted_fernet.decrypt(encrypted_value) == b"sensitive value"
