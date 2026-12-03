"""文档 API 的重新索引与会话隔离测试。"""

import asyncio
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

import pymupdf as fitz
from fastapi.testclient import TestClient

from app.api import documents as documents_api
from app.api import reader_insights
from app.core.auth import require_account
from app.core.database import get_db
from app.core.exceptions import AppError
from app.main import app
from app.models import Account, Document, DocumentStatus, TaskType


class _FakeSession:
    def __init__(self, doc: Document) -> None:
        self.doc = doc
        self.tasks = []
        self.statements = []
        self.commits = 0

    async def execute(self, statement):
        self.statements.append(str(statement))

    async def get(self, model, document_id, *, with_for_update=False):
        return self.doc if self.doc.id == document_id else None

    async def scalar(self, statement):
        return 1

    def add(self, task) -> None:
        self.tasks.append(task)

    async def flush(self) -> None:
        return None

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        pass


def _make_doc(status: str) -> Document:
    return Document(
        id=uuid.uuid4(),
        filename="paper.pdf",
        owner_id=uuid.uuid4(),
        size_bytes=0,
        status=status,
        page_count=10,
        created_at=datetime.now(timezone.utc),
    )


def test_reindex_failed_document_queues_fresh_parse(monkeypatch, tmp_path):
    monkeypatch.setattr(documents_api.settings, "production", True)

    async def run() -> None:
        doc = _make_doc(DocumentStatus.FAILED)
        session = _FakeSession(doc)
        (tmp_path / f"{doc.id}.pdf").write_bytes(b"%PDF-1.7")
        monkeypatch.setattr(documents_api, "_ensure_storage", lambda: Path(tmp_path))

        response = await documents_api.reindex_document(doc.id, session, Account(id=doc.owner_id))

        assert response.document_id == doc.id
        assert doc.status == DocumentStatus.UPLOADING
        assert doc.page_count is None
        assert len(session.tasks) == 1
        assert session.tasks[0].type == TaskType.PARSE
        assert session.commits == 1
        assert any("DELETE FROM chunks" in sql for sql in session.statements)
        assert any("DELETE FROM tasks" in sql for sql in session.statements)

    asyncio.run(run())


def test_reindex_active_document_does_not_queue_again(monkeypatch, tmp_path):
    async def run() -> None:
        doc = _make_doc(DocumentStatus.PARSING)
        session = _FakeSession(doc)
        monkeypatch.setattr(documents_api, "_ensure_storage", lambda: Path(tmp_path))

        response = await documents_api.reindex_document(doc.id, session, Account(id=doc.owner_id))

        assert response.document_id == doc.id
        assert doc.status == DocumentStatus.PARSING
        assert session.tasks == []
        assert session.commits == 0

    asyncio.run(run())


def test_reindex_ready_document_is_rejected(monkeypatch, tmp_path):
    async def run() -> None:
        doc = _make_doc(DocumentStatus.READY)
        session = _FakeSession(doc)
        monkeypatch.setattr(documents_api, "_ensure_storage", lambda: Path(tmp_path))

        try:
            await documents_api.reindex_document(doc.id, session, Account(id=doc.owner_id))
        except AppError as exc:
            assert exc.status_code == 409
            assert exc.code == "NOT_REINDEXABLE"
        else:
            raise AssertionError("ready 文档不应允许重新索引")

    asyncio.run(run())


def test_document_endpoints_require_an_authenticated_owner(monkeypatch):
    doc = _make_doc(DocumentStatus.READY)
    session = _FakeSession(doc)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: session)
    client = TestClient(app)
    path = f"/api/documents/{doc.id}"
    assert client.get(path).status_code == 401
    assert client.get(path, headers={"X-Guest-Session": str(uuid.uuid4())}).status_code == 401

    other = Account(id=uuid.uuid4())
    monkeypatch.setitem(app.dependency_overrides, require_account, lambda: other)
    assert client.get(path).status_code == 404
    assert client.get(f"{path}/file").status_code == 404
    assert client.get(f"{path}/pages/1").status_code == 404
    assert client.get(f"{path}/qa").status_code == 404
    headers = {"X-RAG-Request": "1"}
    assert client.post(f"{path}/ask", json={"question": "问题"}, headers=headers).status_code == 404
    assert client.post(f"{path}/insights", json={"kind": "overview"}, headers=headers).status_code == 404
    assert client.post(f"{path}/export", json={"format": "docx", "pages": [{"number": 1}]}, headers=headers).status_code == 404
    assert client.post(f"{path}/reindex", headers=headers).status_code == 404
    assert client.delete(path, headers=headers).status_code == 404

    owner = Account(id=doc.owner_id)
    monkeypatch.setitem(app.dependency_overrides, require_account, lambda: owner)
    assert client.get(path).status_code == 200
    assert client.delete(path).status_code == 403
    assert client.delete(path, headers={**headers, "Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post(f"{path}/ask", json={"question": "a" * 1201}, headers=headers).status_code == 422
    assert session.commits == 0


def test_pdf_endpoint_reports_missing_original_and_serves_available_bytes(monkeypatch, tmp_path):
    doc = _make_doc(DocumentStatus.READY)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: _FakeSession(doc))
    monkeypatch.setitem(app.dependency_overrides, require_account, lambda: Account(id=doc.owner_id))
    monkeypatch.setattr(documents_api.settings, "storage_dir", str(tmp_path))
    client = TestClient(app)
    path = f"/api/documents/{doc.id}"

    assert client.get(path).json()["file_available"] is False
    missing = client.get(f"{path}/file")
    assert missing.status_code == 404
    assert missing.json()["code"] == "FILE_MISSING"

    pdf_content = b"%PDF-1.7\nfixture\n%%EOF\n"
    (tmp_path / f"{doc.id}.pdf").write_bytes(pdf_content)

    assert client.get(path).json()["file_available"] is True
    pdf = client.get(f"{path}/file")
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content == pdf_content


def test_word_export_downloads_editable_text_for_selected_pages(monkeypatch, tmp_path):
    doc = _make_doc(DocumentStatus.READY)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: _FakeSession(doc))
    monkeypatch.setitem(app.dependency_overrides, require_account, lambda: Account(id=doc.owner_id))
    monkeypatch.setattr(documents_api.settings, "storage_dir", str(tmp_path))
    with fitz.open() as pdf:
        for number in range(1, 23):
            page = pdf.new_page()
            page.insert_text((35, 85), f"文本 <{number}> & 内容", fontname="china-s")
        pdf.save(tmp_path / f"{doc.id}.pdf")

    result = TestClient(app).post(f"/api/documents/{doc.id}/export", headers={"X-RAG-Request": "1"},
        json={"format": "docx", "pages": [{"number": number} for number in range(22, 1, -1)]})
    assert result.status_code == 200
    assert result.headers["content-type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    assert result.headers["content-disposition"].endswith(".docx")
    with ZipFile(BytesIO(result.content)) as archive:
        assert archive.testzip() is None
        root = ElementTree.fromstring(archive.read("word/document.xml"))
    lines = [element.text for element in root.findall(".//{*}t") if element.text]
    assert lines[:2] == ["—— 原第 22 页 ——", "文本 <22> & 内容"]
    assert lines[-2:] == ["—— 原第 2 页 ——", "文本 <2> & 内容"]
    assert len(lines) == 42


def test_reader_insights_use_scoped_page_material_and_shared_budget(monkeypatch):
    monkeypatch.setattr(documents_api.settings, "production", True)
    doc = _make_doc(DocumentStatus.READY)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: _FakeSession(doc))
    monkeypatch.setitem(app.dependency_overrides, require_account, lambda: Account(id=doc.owner_id))
    reservations = []
    releases = []

    async def overview(db, document_id):
        assert document_id == doc.id
        return "[第2页] 测试素材", [2]

    async def page(db, document_id, number):
        assert document_id == doc.id and number == 2
        return "这一页的原文"

    async def reserve(db, account):
        reservations.append(account.id)
        return "lease"

    async def release(owner_id, lease):
        assert lease == "lease"
        releases.append(owner_id)

    async def fake_model(self, instruction, context, *, max_tokens, structured):
        if structured:
            assert context == "[第2页] 测试素材"
            return '{"title":"主题","branches":[{"title":"要点","items":["内容"]}]}'
        if "英语" in instruction:
            assert context == "这一页的原文"
            return "Page translation"
        return "概览 [第2页]"

    monkeypatch.setattr(reader_insights, "overview_material", overview)
    monkeypatch.setattr(reader_insights, "page_material", page)
    monkeypatch.setattr(reader_insights, "reserve_answer", reserve)
    monkeypatch.setattr(reader_insights, "release_answer", release)
    monkeypatch.setattr(reader_insights.AnswerGenerator, "reader_insight", fake_model)
    client = TestClient(app)
    url = f"/api/documents/{doc.id}/insights"
    headers = {"X-RAG-Request": "1"}

    assert client.post(url, headers=headers, json={"kind": "translation", "page": 11}).status_code == 400
    assert not reservations
    overview_response = client.post(url, headers=headers, json={"kind": "overview"}).json()
    assert overview_response == {"text": "概览 [第2页]", "mindmap": None, "pages": [2]}
    translation = client.post(url, headers=headers, json={"kind": "translation", "page": 2}).json()
    assert translation["text"] == "Page translation"
    mindmap = client.post(url, headers=headers, json={"kind": "mindmap"}).json()
    assert mindmap["mindmap"]["branches"][0]["items"] == ["内容"]
    assert reservations == releases == [doc.owner_id] * 3
