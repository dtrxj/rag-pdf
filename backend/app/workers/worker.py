"""后台任务 worker：消费自研 DB 租约队列（parse / embed）。"""

import asyncio
import logging
import uuid
from pathlib import Path

from anyio import to_process
from sqlalchemy import select

from app.core.config import settings
from app.core.database import async_session_factory, init_db
from app.models import Chunk, Document, DocumentStatus, Task, TaskStatus, TaskType
from app.services import chunker
from app.services import parser as parser_service
from app.services.embedding import Embedder
from app.services.queue import (
    claim_next,
    complete,
    create_task,
    fail,
    renew_lease,
)

logger = logging.getLogger(__name__)

# 单批向量化的 chunk 数量。
_EMBED_BATCH_SIZE = 32
_lease_owner = f"{settings.worker_id}-{uuid.uuid4().hex}"
_heartbeat = Path("/tmp/rag-worker-heartbeat")


async def _with_lease(task: Task, coro) -> None:
    """执行 coro，期间用独立会话周期性续约租约（防止长任务租约过期被回收）。"""
    stop = asyncio.Event()

    async def renewer() -> None:
        async with async_session_factory() as rs:
            while not stop.is_set():
                await asyncio.sleep(settings.lease_duration_seconds / 2)
                if stop.is_set():
                    break
                if not await renew_lease(
                    rs,
                    task.id,
                    _lease_owner,
                    settings.lease_duration_seconds,
                ):
                    return
                _heartbeat.touch()

    renew_task = asyncio.create_task(renewer())
    try:
        await coro
    finally:
        stop.set()
        renew_task.cancel()
        try:
            await renew_task
        except asyncio.CancelledError:
            pass


async def _handle_parse(session, task: Task) -> None:
    """处理 parse 任务：解析 PDF → 切分 → 写 chunks → 创建 embed 任务。"""
    document_id = task.document_id
    path = Path(settings.storage_dir) / f"{document_id}.pdf"
    if not path.exists():
        raise FileNotFoundError(f"文档文件不存在: {path}")

    # 解析（阻塞，放线程池）与切分。
    pages = await to_process.run_sync(parser_service.parse_pdf, path, cancellable=True)
    drafts = chunker.chunk_pages(
        pages, settings.chunk_size, settings.chunk_overlap
    )
    doc = await session.get(Document, document_id, with_for_update=True)
    if doc is None or not await complete(session, task.id, _lease_owner):
        return
    doc.status = DocumentStatus.PARSING

    for d in drafts:
        session.add(
            Chunk(
                document_id=document_id,
                page_number=d.page_number,
                content=d.content,
                token_count=d.token_count,
            )
        )
    doc.page_count = len(pages)

    # 创建 embed 任务（与上面改动同事务提交）。
    await create_task(session, document_id, TaskType.EMBED)
    await session.commit()

    logger.info(
        "文档 %s 解析完成：%d 页，%d 个 chunk",
        document_id,
        len(pages),
        len(drafts),
    )


async def _handle_embed(session, task: Task) -> None:
    """处理 embed 任务：对未向量化的 chunk 批量向量化并回填，完成后置文档 ready。"""
    document_id = task.document_id
    embedder = Embedder()

    while True:
        result = await session.execute(
            select(Chunk)
            .where(
                Chunk.document_id == document_id,
                Chunk.embedding.is_(None),
            )
            .limit(_EMBED_BATCH_SIZE)
        )
        batch = result.scalars().all()
        if not batch:
            break

        vectors = await embedder.embed_documents([c.content for c in batch])
        if len(vectors) != len(batch):
            raise ValueError("embedding 返回数量与输入不一致")
        if vectors and len(vectors[0]) != settings.embedding_dim:
            raise ValueError(
                f"embedding 维度 {len(vectors[0])} 与数据库 "
                f"vector({settings.embedding_dim}) 不一致"
            )

        for chunk, vec in zip(batch, vectors):
            chunk.embedding = vec
        await session.commit()

    # 全部 chunk 已向量化（含无 chunk 的文档），文档就绪。
    doc = await session.get(Document, document_id, with_for_update=True)
    if doc is not None and await complete(session, task.id, _lease_owner):
        doc.status = DocumentStatus.READY
        await session.commit()

    logger.info("文档 %s 向量化完成，状态 ready", document_id)


async def _dispatch(task: Task) -> None:
    """按任务类型分发处理（使用独立会话）。"""
    async with async_session_factory() as session:
        if task.type == TaskType.PARSE:
            await _handle_parse(session, task)
        elif task.type == TaskType.EMBED:
            await _handle_embed(session, task)
        else:
            raise ValueError(f"未知任务类型: {task.type}")


async def _process_task(task: Task) -> None:
    """处理单个任务：成功置 done，失败按重试策略处理。"""
    try:
        async with asyncio.timeout(420):
            await _with_lease(task, _dispatch(task))
        logger.info("任务 %s (%s) 完成", task.id, task.type)
    except Exception as exc:  # noqa: BLE001
        logger.exception("任务 %s (%s) 失败", task.id, task.type)
        async with async_session_factory() as session:
            final_status = await fail(
                session,
                task.id,
                _lease_owner,
                str(exc)[:2000],
                settings.max_retry_count,
            )
            # 任务最终失败时，将文档标记为 failed。
            if final_status == TaskStatus.FAILED:
                doc = await session.get(Document, task.document_id)
                if doc is not None:
                    doc.status = DocumentStatus.FAILED
                    await session.commit()


async def run_forever() -> None:
    """主循环：持续领取并处理任务。"""
    logger.info("worker %s 启动", settings.worker_id)
    while True:
        try:
            async with async_session_factory() as session:
                task = await claim_next(
                    session, _lease_owner, settings.lease_duration_seconds, settings.max_retry_count
                )
            _heartbeat.touch()
            if task is not None:
                await _process_task(task)
            else:
                await asyncio.sleep(settings.worker_poll_interval_seconds)
        except asyncio.CancelledError:
            logger.info("worker 停止")
            break
        except Exception:  # noqa: BLE001
            logger.exception("worker 循环异常，稍后重试")
            await asyncio.sleep(settings.worker_poll_interval_seconds)


async def main() -> None:
    """worker 入口：初始化数据库后进入主循环。"""
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    await init_db()
    if settings.embedding_mode == "api" and (
        not settings.embedding_base_url or not settings.embedding_api_key
    ):
        logger.warning(
            "Embedding API 未完整配置（EMBEDDING_BASE_URL / EMBEDDING_API_KEY 为空），"
            "文档向量化将失败，请检查 .env 中的 Embedding 配置。"
        )
    await run_forever()


if __name__ == "__main__":
    asyncio.run(main())
