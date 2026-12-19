import app as smartapply_app


def test_registration_then_login(monkeypatch, tmp_path):
    db_path = tmp_path / "smartapply.db"
    monkeypatch.setattr(
        smartapply_app.app,
        "config",
        {**smartapply_app.app.config, "DATABASE_PATH": str(db_path)},
    )
    smartapply_app.init_db()

    client = smartapply_app.app.test_client()
    client.get("/register")
    with client.session_transaction() as session:
        csrf_token = session["csrf_token"]

    registration = client.post(
        "/register",
        data={
            "csrf_token": csrf_token,
            "full_name": "Test User",
            "email": "user@example.com",
            "mobile_number": "9876543210",
            "password": "test-password",
            "confirm": "test-password",
        },
    )
    assert registration.status_code == 302
    assert registration.headers["Location"].endswith("/login")

    client.get("/login")
    with client.session_transaction() as session:
        csrf_token = session["csrf_token"]
    login = client.post(
        "/login",
        data={
            "csrf_token": csrf_token,
            "email": "user@example.com",
            "password": "test-password",
        },
        follow_redirects=True,
    )

    assert login.status_code == 200
    assert login.request.path == "/dashboard"
    with client.session_transaction() as session:
        assert session["user_id"] == 1
