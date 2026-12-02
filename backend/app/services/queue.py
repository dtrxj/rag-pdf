"""自研 PostgreSQL 租约队列：领取 / 续期 / 回收 / 重试。

基于 tasks 表实现，不依赖 Celery / RQ / Redis 等任何第三方任务队列。

租约语义：
- 领取：CAS 将 pending → running，写入 lease_owner + lease_expires；
- 续期：长任务执行期间周期性刷新 lease_expires；
- 回收：租约过期的 running 任务被重置回 pending，供其他 worker 领取；
- 重试：失败且未达最大重试次数时重回 pending，否则置 failed 并写 error。
"""

import logging
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Document, DocumentStatus, Task, TaskStatus

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def create_task(
    session: AsyncSession, document_id: uuid.UUID, task_type: str
) -> Task:
    """创建一条 pending 任务（不提交，由调用方在事务内统一 commit）。

    Args:
        session: 数据库会话。
        document_id: 关联文档 id。
        task_type: TaskType.PARSE / TaskType.EMBED。
    """
    task = Task(document_id=document_id, type=task_type, status=TaskStatus.PENDING)
    session.add(task)
    await session.flush()
    return task


async def claim_next(
    session: AsyncSession, worker_id: str, lease_duration_seconds: int, max_retries: int
) -> Task | None:
    """领取一个可执行任务（原子 CAS）。

    单事务流程：
    1. 回收并计入重试，达到上限的任务与文档标记失败；
    2. `FOR UPDATE SKIP LOCKED` 抢占一个 pending 任务，置 running 并写入租约。

    Returns:
        领取到的任务；无可执行任务时返回 None。
    """
    now = _utcnow()
    async with session.begin():
        expired = (Task.status == TaskStatus.RUNNING, Task.lease_expires <= now)
        # 文档删除也先锁文档，再更新任务。
        expired_docs = list(await session.scalars(select(Document.id).where(
            Document.id.in_(select(Task.document_id).where(*expired))
        ).order_by(Document.id).with_for_update(skip_locked=True)))
        exhausted = Task.retry_count >= max_retries
        reaped = await session.execute(
            update(Task)
            .where(*expired, Task.document_id.in_(expired_docs))
            .values(
                status=case((exhausted, TaskStatus.FAILED), else_=TaskStatus.PENDING),
                retry_count=case((exhausted, Task.retry_count), else_=Task.retry_count + 1),
                error="Worker lease expired",
                lease_owner=None,
                lease_expires=None,
            ).returning(Task.document_id, Task.status)
        )
        failed_docs = {doc_id for doc_id, status in reaped if status == TaskStatus.FAILED}
        if failed_docs:
            await session.execute(update(Document).where(Document.id.in_(failed_docs))
                                  .values(status=DocumentStatus.FAILED))

        # 2) 抢占一个 pending 任务。
        result = await session.execute(
            select(Task)
            .where(Task.status == TaskStatus.PENDING)
            .order_by(Task.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        task = result.scalar_one_or_none()
        if task is None:
            return None

        task.status = TaskStatus.RUNNING
        task.lease_owner = worker_id
        task.lease_expires = now + timedelta(seconds=lease_duration_seconds)
        await session.flush()
        return task


async def renew_lease(
    session: AsyncSession,
    task_id: uuid.UUID,
    worker_id: str,
    lease_duration_seconds: int,
) -> bool:
    """续期任务租约（长任务执行期间由 worker 周期性调用）。"""
    now = _utcnow()
    async with session.begin():
        result = await session.execute(
            update(Task)
            .where(Task.id == task_id, Task.lease_owner == worker_id,
                   Task.status == TaskStatus.RUNNING, Task.lease_expires > now)
            .values(
                lease_expires=now + timedelta(seconds=lease_duration_seconds)
            )
        )
        return result.rowcount > 0


async def complete(
    session: AsyncSession, task_id: uuid.UUID, worker_id: str
) -> bool:
    """与处理结果在同一事务中提交，仅当前有效租约可完成任务。"""
    result = await session.execute(
            update(Task)
            .where(Task.id == task_id, Task.lease_owner == worker_id,
                   Task.status == TaskStatus.RUNNING, Task.lease_expires > _utcnow())
            .values(
                status=TaskStatus.DONE,
                lease_owner=None,
                lease_expires=None,
            )
    )
    return result.rowcount > 0


async def fail(
    session: AsyncSession,
    task_id: uuid.UUID,
    worker_id: str,
    error: str,
    max_retries: int,
) -> str:
    """任务失败处理：未达最大重试次数则重回 pending，否则标记 failed。

    Returns:
        最终状态（TaskStatus.PENDING 或 TaskStatus.FAILED）。
    """
    async with session.begin():
        task = await session.get(Task, task_id, with_for_update=True)
        if task is None or task.lease_owner != worker_id:
            # 任务已不存在或已被其他 worker 回收，跳过处理。
            return ""

        if task.retry_count >= max_retries:
            task.status = TaskStatus.FAILED
            task.error = error
            task.lease_owner = None
            task.lease_expires = None
            return TaskStatus.FAILED

        task.status = TaskStatus.PENDING
        task.retry_count += 1
        task.error = error
        task.lease_owner = None
        task.lease_expires = None
        return TaskStatus.PENDING
