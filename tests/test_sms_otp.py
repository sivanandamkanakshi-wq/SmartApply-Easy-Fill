import os
import sqlite3

import app as smartapply_app


def post_login(client, data):
    client.get("/login")
    with client.session_transaction() as session:
        data = {**data, "csrf_token": session["csrf_token"]}
    return client.post("/login", data=data, follow_redirects=True)


def test_send_sms_otp_returns_false_when_no_provider_is_configured(monkeypatch):
    monkeypatch.delenv("OTP_DEMO_MODE", raising=False)
    monkeypatch.delenv("TWILIO_ACCOUNT_SID", raising=False)
    monkeypatch.delenv("TWILIO_AUTH_TOKEN", raising=False)
    monkeypatch.delenv("TWILIO_PHONE_NUMBER", raising=False)
    monkeypatch.delenv("TEXTBELT_API_KEY", raising=False)

    assert smartapply_app.send_sms_otp("+919999999999", "123456") is False


def test_login_succeeds_for_registered_user(monkeypatch, tmp_path):
    db_path = tmp_path / "smartapply.db"
    monkeypatch.setattr(smartapply_app, "app", smartapply_app.app)
    monkeypatch.setattr(smartapply_app.app, "config", {**smartapply_app.app.config, "DATABASE_PATH": str(db_path)})

    smartapply_app.init_db()

    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO users (full_name, email, password, mobile_number) VALUES (?, ?, ?, ?)",
        ("Test User", "user@example.com", smartapply_app.generate_password_hash("pass123"), "+919999999999"),
    )
    conn.commit()
    conn.close()

    client = smartapply_app.app.test_client()
    response = post_login(client, {"email": "user@example.com", "password": "pass123"})

    assert response.status_code == 200
    with client.session_transaction() as session:
        assert session["user_id"] == 1


def test_send_sms_otp_accepts_normalized_indian_mobile_number(monkeypatch):
    monkeypatch.delenv("OTP_DEMO_MODE", raising=False)
    monkeypatch.setenv("SMS_PROVIDER", "email")
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.setenv("SMTP_USERNAME", "user@example.com")
    monkeypatch.setenv("SMTP_PASSWORD", "secret")
    monkeypatch.setenv("SMTP_FROM", "user@example.com")
    monkeypatch.delenv("OTP_RECIPIENT_NUMBER", raising=False)
    monkeypatch.setenv("OTP_RECIPIENT_NUMBER_OVERRIDE", "false")

    monkeypatch.setattr(smartapply_app, "send_email_otp", lambda *args, **kwargs: True)

    assert smartapply_app.send_sms_otp("+919999999999", "123456") is True


def test_login_does_not_depend_on_otp_delivery(monkeypatch, tmp_path):
    db_path = tmp_path / "smartapply.db"
    monkeypatch.setattr(smartapply_app, "app", smartapply_app.app)
    monkeypatch.setattr(smartapply_app.app, "config", {**smartapply_app.app.config, "DATABASE_PATH": str(db_path)})

    smartapply_app.init_db()

    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO users (full_name, email, password, mobile_number) VALUES (?, ?, ?, ?)",
        ("Test User", "user@example.com", smartapply_app.generate_password_hash("pass123"), "+919999999999"),
    )
    conn.commit()
    conn.close()

    def unexpected_otp_delivery(*args, **kwargs):
        raise AssertionError("Password login should not send an OTP.")

    monkeypatch.setattr(smartapply_app, "send_sms_otp", unexpected_otp_delivery)
    monkeypatch.setattr(smartapply_app, "send_email_otp", unexpected_otp_delivery)
    client = smartapply_app.app.test_client()
    response = post_login(client, {"email": "user@example.com", "password": "pass123"})

    assert response.status_code == 200
    with client.session_transaction() as session:
        assert session["user_id"] == 1


def test_demo_mode_allows_otp_delivery_without_provider_credentials(monkeypatch):
    monkeypatch.setenv("OTP_DEMO_MODE", "true")
    monkeypatch.delenv("TWILIO_ACCOUNT_SID", raising=False)
    monkeypatch.delenv("TWILIO_AUTH_TOKEN", raising=False)
    monkeypatch.delenv("TWILIO_PHONE_NUMBER", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_PORT", raising=False)
    monkeypatch.delenv("SMTP_USERNAME", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)
    monkeypatch.delenv("SMTP_FROM", raising=False)

    assert smartapply_app.send_sms_otp("+919999999999", "123456") is True
    assert smartapply_app.send_email_otp("user@example.com", "123456") is True
