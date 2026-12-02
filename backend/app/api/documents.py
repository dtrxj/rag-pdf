"""文档相关 API：上传、列表、状态查询、单页文本、删除。"""

import asyncio
import logging
import shutil
import uuid
from pathlib import Path
from typing import BinaryIO
from urllib.parse import quote

from anyio import fail_after, to_process
from fastapi import APIRouter, Depends, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.document_access import require_document
from app.core.auth import protect_write, require_account, require_processing_account
from app.core.budget import charge_index
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import (
    Account,
    Chunk,
    Document,
    DocumentStatus,
    QaRecord,
    Task,
    TaskStatus,
    TaskType,
)
from app.schemas.document import (
    DocumentResponse,
    DocumentUploadResponse,
    PageTextResponse,
)
from app.services import parser as parser_service
from app.services.pdf_export import ExportRequest, PdfExportError, export_document
from app.services.queue import create_task

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/documents", tags=["documents"], dependencies=[Depends(protect_write)])

_PDF_MAGIC = b"%PDF-"
_PARSE_ERROR = "处理文档失败，请检查 PDF 格式和大小后重试。"
_export_slot = asyncio.Semaphore(1)
_export_media_types = {
    "pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg",
    "txt": "text/plain", "zip": "application/zip",
}


def _ensure_storage() -> Path:
    """确保上传目录存在并返回其 Path。"""
    path = Path(settings.storage_dir)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _pdf_path(document_id: uuid.UUID) -> Path:
    return Path(settings.storage_dir) / f"{document_id}.pdf"


def _document_response(doc: Document, error: str | None) -> DocumentResponse:
    return DocumentResponse(
        id=doc.id,
        filename=doc.filename,
        status=doc.status,
        file_available=_pdf_path(doc.id).is_file(),
        size_bytes=doc.size_bytes,
        page_count=doc.page_count,
        error=error,
        created_at=doc.created_at,
    )


def _copy_pdf(source: BinaryIO, destination: Path) -> None:
    with destination.open("xb") as output:
        shutil.copyfileobj(source, output, length=256 * 1024)


@router.post("", response_model=DocumentUploadResponse, status_code=202,
             form_limits={"max_files": 1, "max_fields": 0})
async def upload_document(
    file: UploadFile,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> DocumentUploadResponse:
    """上传 PDF：校验 → 落盘 → 写 documents + parse 任务，返回 document_id。

    解析与向量化在后台 worker 中异步推进，前端轮询状态。
    """
    require_processing_account(account)
    size = file.size
    if size is None or size > settings.max_pdf_bytes:
        raise AppError(413, "PDF_TOO_LARGE", "PDF 超过允许的大小")
    if await file.read(len(_PDF_MAGIC)) != _PDF_MAGIC:
        raise AppError(400, "INVALID_FILE", "仅支持上传 PDF 文件")
    await file.seek(0)

    # Serialize quota checks for simultaneous uploads by the same account.
    await session.get(Account, account.id, with_for_update=True)
    usage = await session.execute(
        select(func.count(Document.id), func.coalesce(func.sum(Document.size_bytes), 0))
        .where(Document.owner_id == account.id)
    )
    count, used = usage.one()
    file_limit, storage_limit = (5, 50) if account.is_guest else (50, 500)
    if count >= file_limit or used + size > storage_limit * 1024 * 1024:
        raise AppError(409, "STORAGE_QUOTA", "文档数量或存储空间已达上限")

    document_id = uuid.uuid4()
    dest = _ensure_storage() / f"{document_id}.pdf"
    filename = (file.filename or "untitled.pdf").replace("\\", "/").rsplit("/", 1)[-1]
    try:
        await run_in_threadpool(_copy_pdf, file.file, dest)
        await charge_index(session, account)
        session.add(Document(id=document_id, filename=filename[:255] or "untitled.pdf",
                             owner_id=account.id, size_bytes=size, status=DocumentStatus.UPLOADING))
        await create_task(session, document_id, TaskType.PARSE)
        await session.commit()
    except Exception:
        dest.unlink(missing_ok=True)
        raise

    logger.info("文档 %s 已上传并入队 parse 任务", document_id)
    return DocumentUploadResponse(document_id=document_id)


@router.post(
    "/{document_id}/reindex",
    response_model=DocumentUploadResponse,
    status_code=202,
)
async def reindex_document(
    document_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> DocumentUploadResponse:
    """重新解析失败文档：清理旧分片和任务，再提交新的 parse 任务。"""
    require_processing_account(account)
    doc = await require_document(
        session, document_id, account.id, for_update=True
    )

    # 已有任务正在排队 / 执行时直接返回，避免重复入队。
    if doc.status in (DocumentStatus.UPLOADING, DocumentStatus.PARSING):
        return DocumentUploadResponse(document_id=document_id)
    if doc.status != DocumentStatus.FAILED:
        raise AppError(409, "NOT_REINDEXABLE", "仅失败的文档可以重新索引")

    path = _ensure_storage() / f"{document_id}.pdf"
    if not path.exists():
        raise AppError(404, "FILE_MISSING", "文档文件不存在")

    await charge_index(session, account)
    await session.execute(delete(Chunk).where(Chunk.document_id == document_id))
    await session.execute(delete(Task).where(Task.document_id == document_id))
    doc.status = DocumentStatus.UPLOADING
    doc.page_count = None
    await create_task(session, document_id, TaskType.PARSE)
    await session.commit()

    logger.info("文档 %s 已重新提交 parse 任务", document_id)
    return DocumentUploadResponse(document_id=document_id)


@router.get("", response_model=list[DocumentResponse])
async def list_documents(
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> list[DocumentResponse]:
    """列出当前会话可见的文档，并聚合失败信息。"""
    docs_result = await session.execute(
        select(Document)
        .where(Document.owner_id == account.id)
        .order_by(Document.created_at.desc())
    )
    docs = list(docs_result.scalars().all())

    # 聚合失败文档的 error（每个文档取最近一条失败任务）。
    error_map: dict[uuid.UUID, str] = {}
    failed_result = await session.execute(
        select(Task.document_id, Task.error)
        .where(
            Task.document_id.in_([doc.id for doc in docs]),
            Task.status == TaskStatus.FAILED,
            Task.error.is_not(None),
        )
        .order_by(Task.id.desc())
    )
    for doc_id, _ in failed_result.all():
        error_map.setdefault(doc_id, _PARSE_ERROR)

    return [_document_response(doc, error_map.get(doc.id)) for doc in docs]


@router.get("/{document_id}", response_model=DocumentResponse)
async def get_document(
    document_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> DocumentResponse:
    """查询文档元数据与解析状态（含失败任务聚合的错误信息）。"""
    doc = await require_document(session, document_id, account.id)

    error: str | None = None
    if doc.status == DocumentStatus.FAILED:
        result = await session.execute(
            select(Task.error)
            .where(
                Task.document_id == document_id,
                Task.status == TaskStatus.FAILED,
            )
            .limit(1)
        )
        if result.scalar_one_or_none():
            error = _PARSE_ERROR

    return _document_response(doc, error)


@router.get("/{document_id}/file", response_class=FileResponse)
async def get_document_file(
    document_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> FileResponse:
    """读取 PDF 原件，沿用文档访问范围。"""
    await require_document(session, document_id, account.id)
    path = _pdf_path(document_id)
    if not path.is_file():
        raise AppError(404, "FILE_MISSING", "原始 PDF 已不存在")
    return FileResponse(
        path,
        media_type="application/pdf",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/{document_id}/export", max_body_size=65536)
async def download_export(
    document_id: uuid.UUID,
    body: ExportRequest,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> Response:
    doc = await require_document(session, document_id, account.id)
    path = _pdf_path(doc.id).resolve()
    if not path.is_file():
        raise AppError(404, "FILE_MISSING", "原始 PDF 文件不存在")
    stem = Path(doc.filename).stem
    await session.rollback()
    if _export_slot.locked():
        raise AppError(429, "EXPORT_BUSY", "正在处理其他导出，请稍后重试")
    try:
        async with _export_slot:
            with fail_after(30):
                data, extension = await to_process.run_sync(export_document, path, body, cancellable=True)
    except PdfExportError as error:
        raise AppError(422, "EXPORT_FAILED", str(error)) from None
    except TimeoutError:
        raise AppError(504, "EXPORT_TIMEOUT", "导出超时，请减少页数后重试") from None
    suffix = "编辑版" if extension == "pdf" else "导出"
    filename = quote(f"{stem}-{suffix}.{extension}", safe="")
    return Response(data, media_type=_export_media_types[extension], headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


@router.delete("/{document_id}")
async def delete_document(
    document_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> dict:
    """删除文档：级联删除分片、问答记录、任务与落盘 PDF。"""
    doc = await require_document(session, document_id, account.id, for_update=True)

    # 显式删除关联记录（qa_records / tasks 无外键级联，chunks 一并显式删除更稳）。
    await session.execute(delete(Chunk).where(Chunk.document_id == document_id))
    await session.execute(delete(QaRecord).where(QaRecord.document_id == document_id))
    await session.execute(delete(Task).where(Task.document_id == document_id))
    await session.delete(doc)
    await session.commit()

    # 删除落盘 PDF。
    path = _ensure_storage() / f"{doc.id}.pdf"
    try:
        path.unlink(missing_ok=True)
    except OSError:  # noqa: BLE001
        logger.warning("删除文档文件失败：%s", path)

    logger.info("文档 %s 已删除", document_id)
    return {"document_id": str(document_id), "deleted": True}


@router.get("/{document_id}/pages/{page_number}", response_model=PageTextResponse)
async def get_page_text(
    document_id: uuid.UUID,
    page_number: int,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> PageTextResponse:
    """获取指定页提取出的文本内容。"""
    doc = await require_document(session, document_id, account.id)
    path = _ensure_storage() / f"{doc.id}.pdf"
    if not path.exists():
        raise AppError(404, "FILE_MISSING", "文档文件不存在")

    try:
        # PyMuPDF 为阻塞调用，放入线程池执行。
        content = await asyncio.to_thread(
            parser_service.extract_page_text, path, page_number
        )
    except ValueError as exc:
        raise AppError(400, "PAGE_OUT_OF_RANGE", str(exc)) from exc

    return PageTextResponse(
        document_id=document_id, page_number=page_number, content=content
    )
