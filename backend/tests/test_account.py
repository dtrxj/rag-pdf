import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin

from app.api.email_auth import CodeInput, code_digest, consume_code
from app.api.profile import prepare_avatar
from app.core.exceptions import AppError
from app.core.config import settings
from app.core.database import get_db
from app.main import app
from app.models import Account, BrowserSession, EmailChallenge


def test_production_registration_without_invitation_or_email(monkeypatch):
    monkeypatch.setattr(settings, "production", True)
    monkeypatch.setattr(settings, "smtp_host", "")
    records = []

    class Session:
        def add(self, record):
            records.append(record)

        async def flush(self):
            records[0].id = uuid.uuid4()
            records[0].created_at = datetime.now(timezone.utc)

        async def commit(self):
            pass

    monkeypatch.setitem(app.dependency_overrides, get_db, Session)
    client = TestClient(app, base_url="https://testserver")
    credentials = {"username": "reader_test", "password": "long-test-password"}
    headers = {"X-RAG-Request": "1"}
    state = client.get("/api/auth/me").json()
    assert state["registration_open"] is True
    assert state["invite_required"] is state["email_enabled"] is False
    result = client.post("/api/auth/register", json=credentials, headers=headers)
    assert result.status_code == 201
    assert result.json()["username"] == credentials["username"]
    assert result.json()["email"] is None
    assert isinstance(records[1], BrowserSession) and records[1].account_id == records[0].id
    assert "Secure" in result.headers["set-cookie"]


def test_avatar_is_resized_and_metadata_is_removed():
    source = BytesIO()
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text("comment", "private metadata")
    Image.new("RGB", (512, 256)).save(source, format="PNG", pnginfo=metadata)
    with Image.open(BytesIO(prepare_avatar(source.getvalue()))) as avatar:
        assert avatar.format == "PNG"
        assert avatar.size == (256, 128)
        assert not avatar.info


def test_avatar_rejects_disguised_and_oversized_files():
    source = BytesIO()
    Image.new("RGB", (2049, 1)).save(source, format="PNG")
    for invalid in [b"<svg />", source.getvalue()]:
        with pytest.raises(AppError) as error:
            prepare_avatar(invalid)
        assert error.value.code == "INVALID_AVATAR"


def test_email_code_wrong_attempts_expiry_and_replay(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "email_code_secret", "test" * 12)
    account = Account(id=uuid.uuid4())
    challenge = EmailChallenge(
        account_id=account.id, purpose="reset", email="reader@example.net",
        issued_at=datetime.now(timezone.utc), attempts_left=2,
    )
    challenge.digest = code_digest(account, challenge, "12345678")

    class Session:
        commits = 0

        async def get(self, model, key):
            assert key == (account.id, "reset")
            return challenge

        async def commit(self):
            self.commits += 1

    async def run():
        db = Session()
        wrong = CodeInput(email="not-the-reader@example.net", code="12345678")
        with pytest.raises(AppError):
            await consume_code(db, account, wrong, "reset")
        assert challenge.attempts_left == db.commits == 1

        valid = CodeInput(email=challenge.email, code="12345678")
        challenge.issued_at -= timedelta(minutes=11)
        with pytest.raises(AppError):
            await consume_code(db, account, valid, "reset")
        challenge.issued_at = datetime.now(timezone.utc)
        await consume_code(db, account, valid, "reset")
        with pytest.raises(AppError):
            await consume_code(db, account, valid, "reset")

    asyncio.run(run())
