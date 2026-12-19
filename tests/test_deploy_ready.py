"""Regression tests for the deploy-readiness fixes.

Runs on SQLite by default. Set TEST_DATABASE_URL (after `flask db upgrade`
against that database) to run the same tests against PostgreSQL.
"""
import io
import os
import uuid

import pytest

import app as smartapply_app
from features.application_tracker import init_tracker_db


@pytest.fixture()
def client(monkeypatch, tmp_path):
    cfg = {**smartapply_app.app.config, "DATABASE_PATH": str(tmp_path / "t.db"),
           "UPLOAD_FOLDER": str(tmp_path / "uploads")}
    pg_url = os.getenv("TEST_DATABASE_URL", "")
    cfg["DATABASE_URL"] = pg_url
    monkeypatch.setattr(smartapply_app.app, "config", cfg)
    if not pg_url:
        smartapply_app.init_db()
        init_tracker_db(smartapply_app.app)
    return smartapply_app.app.test_client()


def _csrf(client, path="/login"):
    client.get(path)
    with client.session_transaction() as s:
        return s["csrf_token"]


def _register_and_login(client):
    tag = uuid.uuid4().hex[:8]
    email = f"u{tag}@example.com"
    mobile = "9" + str(int(tag, 16))[:9].ljust(9, "1")
    client.post("/register", data={"csrf_token": _csrf(client, "/register"), "full_name": "T U",
                "email": email, "mobile_number": mobile, "password": "pw-123456", "confirm": "pw-123456"})
    client.post("/login", data={"csrf_token": _csrf(client), "email": email, "password": "pw-123456"})
    with client.session_transaction() as s:
        return s["user_id"]


def test_healthz_needs_no_login(client):
    r = client.get("/healthz")
    assert r.status_code == 200 and r.get_json() == {"status": "ok"}


def test_tracker_page_and_counts(client):
    _register_and_login(client)
    assert client.get("/applications").status_code == 200  # used to raise KeyError on PostgreSQL
    token = _csrf(client, "/applications")
    r = client.post("/applications/add", data={"csrf_token": token, "job_title": "Dev", "company": "Acme"})
    assert r.status_code == 302
    page = client.get("/applications").get_data(as_text=True)
    assert "Acme" in page


def test_one_click_track_json_and_duplicate_guard(client):
    _register_and_login(client)
    token = _csrf(client, "/applications")
    headers = {"X-Requested-With": "fetch"}
    data = {"csrf_token": token, "job_title": "Dev", "company": "Acme", "notes": "https://x.test/job"}
    first = client.post("/applications/add", data=data, headers=headers).get_json()
    second = client.post("/applications/add", data=data, headers=headers).get_json()
    assert first == {"ok": True, "duplicate": False}
    assert second == {"ok": True, "duplicate": True}
    bad = client.post("/applications/add", data={"csrf_token": token}, headers=headers)
    assert bad.status_code == 400


def test_job_search_requires_login(client):
    assert client.get("/jobs").status_code == 302


def test_auto_apply_prefill_from_job_card(client, monkeypatch):
    _register_and_login(client)
    # Auto Apply needs a saved profile row first.
    _ensure_profile(client)
    monkeypatch.setattr(smartapply_app, "generate_auto_apply_content",
                        lambda *a, **k: ("MATCH ANALYSIS\nok\nCOVER LETTER\nhi", None))
    token = _csrf(client, "/auto-apply")
    r = client.post("/auto-apply", data={"csrf_token": token, "job_title": "Dev", "company": "Acme",
                    "job_description": "Python role", "apply_url": "https://x.test/job"})
    body = r.get_data(as_text=True)
    assert r.status_code == 200
    assert "Open job" in body and "https://x.test/job" in body and "Track this application" in body


def test_javascript_url_is_not_accepted_as_apply_url(client, monkeypatch):
    _register_and_login(client)
    _ensure_profile(client)
    monkeypatch.setattr(smartapply_app, "generate_auto_apply_content", lambda *a, **k: ("text", None))
    token = _csrf(client, "/auto-apply")
    r = client.post("/auto-apply", data={"csrf_token": token, "job_title": "Dev", "company": "A",
                    "job_description": "d", "apply_url": "javascript:alert(1)"})
    assert "javascript:alert" not in r.get_data(as_text=True)


def _ensure_profile(client):
    with smartapply_app.app.app_context():
        smartapply_app.ensure_profile_exists(_uid(client))


def _uid(client):
    with client.session_transaction() as s:
        return s["user_id"]


def test_uploads_are_private_to_their_owner(client):
    uid = _register_and_login(client)
    folder = os.path.join(smartapply_app.app.static_folder, "uploads", str(uid))
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "resume.pdf")
    with open(path, "wb") as fh:
        fh.write(b"%PDF-1.4 test")
    try:
        assert client.get(f"/static/uploads/{uid}/resume.pdf").status_code == 200
        anonymous = smartapply_app.app.test_client()
        assert anonymous.get(f"/static/uploads/{uid}/resume.pdf").status_code == 404
        other = smartapply_app.app.test_client()
        _register_and_login(other)
        assert other.get(f"/static/uploads/{uid}/resume.pdf").status_code == 404
    finally:
        os.remove(path)
        try:
            os.rmdir(folder)
        except OSError:
            pass


def test_logs_do_not_contain_api_keys(client, monkeypatch, caplog):
    import features.job_search as js
    import requests
    _register_and_login(client)
    monkeypatch.setattr(js, "ADZUNA_APP_ID", "id123")
    monkeypatch.setattr(js, "ADZUNA_APP_KEY", "SECRETKEY999")
    js._cache.clear()

    def boom(url, params=None, timeout=None):
        raise requests.exceptions.ConnectionError(f"failed {url}?app_key={params['app_key']}")
    monkeypatch.setattr(js.requests, "get", boom)
    with caplog.at_level("ERROR"):
        r = client.get("/jobs?what=python")
    assert r.status_code == 200
    assert "SECRETKEY999" not in caplog.text


def test_uploads_are_stored_in_database_not_disk(client):
    uid = _register_and_login(client)
    _ensure_profile(client)
    pdf = b"%PDF-1.4 resume-bytes"
    r = client.post("/resume-manager", data={"csrf_token": _csrf(client, "/resume-manager"),
                    "resume": (io.BytesIO(pdf), "cv.pdf", "application/pdf")},
                    content_type="multipart/form-data")
    assert r.status_code == 302
    url = f"/static/uploads/{uid}/resume.pdf"
    on_disk = os.path.join(smartapply_app.app.static_folder, "uploads", str(uid), "resume.pdf")
    assert not os.path.exists(on_disk)                       # nothing written to the (temporary) disk
    owner = client.get(url)
    assert owner.status_code == 200 and owner.data == pdf    # served back from the database
    assert owner.headers["Content-Type"] == "application/pdf"
    assert smartapply_app.app.test_client().get(url).status_code == 404
    other = smartapply_app.app.test_client()
    _register_and_login(other)
    assert other.get(url).status_code == 404
    client.post("/resume-manager", data={"csrf_token": _csrf(client, "/resume-manager"), "remove_resume": "1"})
    assert client.get(url).status_code == 404                # removing deletes it from the database


class _FakeResponse:
    def __init__(self, status, payload):
        self.status_code, self._payload, self.text = status, payload, str(payload)

    def json(self):
        return self._payload


def test_gemini_falls_back_to_next_model_and_never_logs_the_key(monkeypatch, caplog):
    monkeypatch.setattr(smartapply_app, "GEMINI_API_KEY", "SECRETKEY999")
    monkeypatch.setattr(smartapply_app, "GEMINI_FALLBACK_MODELS", ["old-model", "new-model"])
    calls = []

    def fake_post(url, headers=None, json=None, timeout=None):
        calls.append(url)
        if "old-model" in url:
            return _FakeResponse(404, {"error": {"message": "model not found SECRETKEY999"}})
        return _FakeResponse(200, {"candidates": [{"content": {"parts": [{"text": "MATCH ok"}]}}]})

    monkeypatch.setattr(smartapply_app.requests, "post", fake_post)
    with caplog.at_level("ERROR"):
        text, error = smartapply_app.generate_auto_apply_content({}, "Dev", "Acme", "desc")
    assert (text, error) == ("MATCH ok", None) and len(calls) == 2
    assert "SECRETKEY999" not in caplog.text and "HTTP 404" in caplog.text


def test_gemini_bad_key_gives_clear_message_without_trying_other_models(monkeypatch):
    monkeypatch.setattr(smartapply_app, "GEMINI_API_KEY", "bad")
    monkeypatch.setattr(smartapply_app, "GEMINI_FALLBACK_MODELS", ["a", "b"])
    calls = []

    def fake_post(url, **kwargs):
        calls.append(url)
        return _FakeResponse(400, {"error": {"message": "API key not valid. Please pass a valid API key."}})

    monkeypatch.setattr(smartapply_app.requests, "post", fake_post)
    text, error = smartapply_app.generate_auto_apply_content({}, "Dev", "Acme", "desc")
    assert text is None and "GEMINI_API_KEY" in error and len(calls) == 1


def test_extension_download_and_setup_page(client):
    import zipfile
    r = client.get("/extension/download")
    assert r.status_code == 200 and r.mimetype == "application/zip"
    names = zipfile.ZipFile(io.BytesIO(r.data)).namelist()
    assert "manifest.json" in names and "content.js" in names      # files at the top level
    _register_and_login(client)
    page = client.get("/extension").get_data(as_text=True)
    assert "Download extension" in page and "ukuh" not in page
