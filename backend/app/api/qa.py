"""问答相关 API：SSE 流式问答、历史问答查询。"""

import asyncio
import logging
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.document_access import require_document
from app.core.auth import protect_write, require_account, require_processing_account
from app.core.budget import release_answer, reserve_answer
from app.core.database import async_session_factory, get_db
from app.core.exceptions import AppError
from app.models import Account, Document, DocumentStatus, QaRecord, QaSessionState
from app.schemas.qa import (
    AskDoneEvent,
    AskErrorEvent,
    AskRequest,
    QaDeletionRequest,
    QaRecordResponse,
)
from app.services.embedding import Embedder
from app.services.generator import AnswerGenerator
from app.services.retriever import Retriever

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/documents", tags=["qa"], dependencies=[Depends(protect_write)], max_body_size=65536)
_LEGACY_SESSION = "legacy"


@router.post("/{document_id}/ask")
async def ask(
    document_id: uuid.UUID,
    body: AskRequest,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> StreamingResponse:
    """SSE 流式问答。

    事件序列：meta → (chunk)* → citation → done；异常时 error。
    前端用 fetch（ReadableStream）消费 POST 流式响应；完成后落库 qa_records。
    """
    doc = await require_document(session, document_id, account.id)
    require_processing_account(account)
    if doc.status != DocumentStatus.READY:
        raise AppError(409, "NOT_READY", "文档尚未解析完成，请稍后再试")

    owner_id = account.id
    started_at = datetime.now(timezone.utc)
    session_key = (document_id, body.session_id or _LEGACY_SESSION)
    state = await session.get(QaSessionState, session_key) if body.session_id else None
    if state and state.deleted_at:
        raise AppError(409, "QA_SESSION_DELETED", "此会话已删除，请新建会话")
    lease = await reserve_answer(session, account)
    try:
        if body.session_id:
            await require_document(session, document_id, owner_id, for_update=True)
            state = await session.get(QaSessionState, session_key, populate_existing=True)
            if state and state.deleted_at:
                raise AppError(409, "QA_SESSION_DELETED", "此会话已删除，请新建会话")
            if state is None:
                session.add(QaSessionState(document_id=document_id, session_id=body.session_id))
            await session.commit()
        async with asyncio.timeout(25):
            retrieved = await Retriever(session, Embedder()).retrieve(document_id, body.question)
    except BaseException:
        await asyncio.shield(release_answer(owner_id, lease))
        raise

    async def event_stream():
        try:
            async with asyncio.timeout(80):
                async for event in AnswerGenerator().stream(document_id, body.question, body.history, retrieved):
                    if isinstance(event, AskDoneEvent):
                        async with async_session_factory.begin() as db:
                            exists = await db.scalar(select(Document.id).where(
                                Document.id == document_id, Document.owner_id == owner_id
                            ).with_for_update())
                            removed = await db.get(QaSessionState, session_key)
                            if exists is None or (removed and removed.deleted_at and (
                                body.session_id or removed.deleted_at >= started_at
                            )):
                                raise AppError(409, "QA_SESSION_DELETED", "文档或会话已删除")
                            db.add(QaRecord(
                                document_id=document_id, session_id=body.session_id,
                                question=body.question, answer=event.answer,
                                citations=[c.model_dump(mode="json") for c in event.citations] or None,
                                rejected=event.rejected,
                            ))

                    yield f"data: {event.model_dump_json()}\n\n"

                    if isinstance(event, (AskDoneEvent, AskErrorEvent)):
                        break

        except AppError as error:
            yield "data: " + AskErrorEvent(message=error.message).model_dump_json() + "\n\n"
        except Exception:
            logger.exception("流式问答异常")
            yield "data: " + AskErrorEvent(message="问答服务暂时不可用").model_dump_json() + "\n\n"
        finally:
            await asyncio.shield(release_answer(owner_id, lease))

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/qa/delete")
async def delete_qa(
    body: QaDeletionRequest,
    db: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> dict:
    owners_docs = set(await db.scalars(select(Document.id).where(
        Document.id.in_({item.document_id for item in body.sessions}),
        Document.owner_id == account.id,
    ).order_by(Document.id).with_for_update()))
    now = datetime.now(timezone.utc)
    for document_id, session_id in {(item.document_id, item.session_id) for item in body.sessions}:
        if document_id not in owners_docs:
            continue
        if session_id and await db.get(QaSessionState, (document_id, session_id)) is None:
            continue
        await db.execute(insert(QaSessionState).values(
            document_id=document_id, session_id=session_id or _LEGACY_SESSION, deleted_at=now,
        ).on_conflict_do_update(
            index_elements=[QaSessionState.document_id, QaSessionState.session_id],
            set_={"deleted_at": now},
        ))
        await db.execute(delete(QaRecord).where(
            QaRecord.document_id == document_id, QaRecord.session_id == session_id,
        ))
    await db.commit()
    return {"ok": True}


@router.get("/{document_id}/qa", response_model=list[QaRecordResponse])
async def list_qa(
    document_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    account: Account = Depends(require_account),
) -> list[QaRecord]:
    """查询该文档历史问答记录（按时间倒序）。"""
    await require_document(session, document_id, account.id)

    result = await session.execute(
        select(QaRecord)
        .where(QaRecord.document_id == document_id)
        .order_by(QaRecord.created_at.desc())
    )
    return list(result.scalars().all())
