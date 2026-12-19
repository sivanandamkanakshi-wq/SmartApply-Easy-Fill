import sqlite3

import app as smartapply_app


def test_extension_profile_api_requires_token_and_returns_profile(monkeypatch, tmp_path):
    db_path = tmp_path / "smartapply.db"
    monkeypatch.setattr(
        smartapply_app.app,
        "config",
        {**smartapply_app.app.config, "DATABASE_PATH": str(db_path)},
    )
    smartapply_app.init_db()

    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO users (full_name, email, password, api_token) VALUES (?, ?, ?, ?)",
        ("Test User", "user@example.com", "unused", "test-api-token"),
    )
    conn.commit()
    conn.close()

    client = smartapply_app.app.test_client()
    unauthorized = client.get("/api/profile-data")
    response = client.get(
        "/api/profile-data",
        headers={"Authorization": "Bearer test-api-token"},
    )

    assert unauthorized.status_code == 401
    assert response.status_code == 200
    assert response.json["full_name"] == "Test User"
    assert response.json["email"] == "user@example.com"
