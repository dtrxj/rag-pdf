"""Document overview, page translation and a structured mind map."""

import asyncio
import logging
import uuid
from collections import defaultdict
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.document_access import require_document
from app.core.auth import protect_write, require_account, require_processing_account
from app.core.budget import release_answer, reserve_answer
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import Account, Chunk, DocumentStatus
from app.services.generator import AnswerGenerator
from app.services.parser import extract_page_text

router = APIRouter(prefix="/documents", tags=["reader"], dependencies=[Depends(protect_write)], max_body_size=8192)
logger = logging.getLogger(__name__)

MAX_SAMPLE_PAGES = 16
MAX_TRANSLATION_CHARS = 3600
LANGUAGES = {"en": "英语", "zh": "简体中文", "ja": "日语"}
OVERVIEW_PROMPT = "用简体中文写一段文档概览，概括主题和主要事实。最多六条，每条注明来源页码，格式为 [第X页]。使用纯文本。"
MAP_PROMPT = (
    '用简体中文生成思维导图。按主题组织，给出 2 到 5 个分支，每个分支 1 到 4 项。'
    '只返回 JSON，例如 {"title":"阅读计划","branches":[{"title":"安排","items":["按章阅读","记录疑问"]}]}。'
)


class InsightRequest(BaseModel):
    kind: Literal["overview", "translation", "mindmap"]
    page: int | None = Field(default=None, ge=1)
    language: Literal["en", "zh", "ja"] = "en"


ShortText = Annotated[str, Field(min_length=1, max_length=90)]


class MindMapBranch(BaseModel):
    title: ShortText
    items: list[ShortText] = Field(min_length=1, max_length=4)


class MindMap(BaseModel):
    title: ShortText
    branches: list[MindMapBranch] = Field(min_length=1, max_length=5)


class InsightResponse(BaseModel):
    text: str = ""
    mindmap: MindMap | None = None
    pages: list[int]


async def overview_material(db: AsyncSession, document_id: uuid.UUID) -> tuple[str, list[int]]:
    ranked = select(
        Chunk.page_number, Chunk.content,
        func.row_number().over(partition_by=Chunk.page_number, order_by=(func.length(Chunk.content).desc(), Chunk.id)).label("position"),
    ).where(Chunk.document_id == document_id).subquery()
    result = await db.execute(select(ranked.c.page_number, ranked.c.content)
                              .where(ranked.c.position <= 2)
                              .order_by(ranked.c.page_number, ranked.c.position))
    by_page: dict[int, list[str]] = defaultdict(list)
    for page, content in result:
        by_page[page].append(content)
    pages = list(by_page)
    if len(pages) > MAX_SAMPLE_PAGES:
        pages = [pages[i * (len(pages) - 1) // (MAX_SAMPLE_PAGES - 1)] for i in range(MAX_SAMPLE_PAGES)]
    return "\n\n".join(f"[第{page}页] {' '.join(by_page[page])[:1000]}" for page in pages), pages


async def page_material(db: AsyncSession, document_id: uuid.UUID, page: int) -> str:
    path = Path(settings.storage_dir) / f"{document_id}.pdf"
    if not path.is_file():
        raise AppError(404, "FILE_MISSING", "原始 PDF 已不存在")
    try:
        text = await asyncio.to_thread(extract_page_text, path, page)
    except ValueError:
        raise AppError(400, "PAGE_UNAVAILABLE", "无法读取所选页面") from None
    if text.strip():
        return text
    # Optional OCR contributes indexed text even if the original page has no text layer.
    fragments = await db.scalars(select(Chunk.content).where(
        Chunk.document_id == document_id, Chunk.page_number == page
    ).order_by(Chunk.id).limit(12))
    return "\n".join(fragments)


@router.post("/{document_id}/insights", response_model=InsightResponse)
async def generate_insight(
    document_id: uuid.UUID, body: InsightRequest,
    db: AsyncSession = Depends(get_db), account: Account = Depends(require_account),
) -> InsightResponse:
    doc = await require_document(db, document_id, account.id)
    require_processing_account(account)
    if doc.status != DocumentStatus.READY:
        raise AppError(409, "NOT_READY", "文档处理完成后才能使用 AI 工具")

    if body.kind == "translation":
        if body.page is None or body.page > (doc.page_count or 0):
            raise AppError(400, "PAGE_OUT_OF_RANGE", "请选择文档中的有效页码")
        context = await page_material(db, document_id, body.page)
        if len(context) > MAX_TRANSLATION_CHARS:
            raise AppError(422, "PAGE_TOO_LONG", "这一页文本超过 3600 字，无法进行整页翻译")
        pages = [body.page]
        instruction = f"将下方这一页完整翻译为{LANGUAGES[body.language]}，保留原文分段和数字。只返回译文。"
        limit = 3600
    else:
        context, pages = await overview_material(db, document_id)
        instruction = MAP_PROMPT if body.kind == "mindmap" else OVERVIEW_PROMPT
        limit = 1400
    if not context.strip():
        raise AppError(422, "NO_TEXT", "没有可用文本。扫描页需要先通过 OCR 提取文字")

    owner_id = account.id
    lease = await reserve_answer(db, account)
    try:
        async with asyncio.timeout(80):
            answer = await AnswerGenerator().reader_insight(
                instruction, context, max_tokens=limit, structured=body.kind == "mindmap"
            )
        if not answer:
            raise AppError(502, "EMPTY_INSIGHT", "模型未返回完整内容，请重试")
        if body.kind == "mindmap":
            return InsightResponse(mindmap=MindMap.model_validate_json(answer), pages=pages)
        return InsightResponse(text=answer, pages=pages)
    except ValidationError:
        raise AppError(502, "INVALID_MINDMAP", "导图格式生成失败，请重试") from None
    except AppError:
        raise
    except Exception as exc:
        logger.warning("阅读工具 %s 请求失败 (%s)", body.kind, type(exc).__name__)
        raise AppError(502, "INSIGHT_UNAVAILABLE", "模型暂时不可用，请稍后重试") from None
    finally:
        await asyncio.shield(release_answer(owner_id, lease))
