"""异步任务表（tasks）ORM 模型 —— 自研 DB 租约队列的载体。"""

import uuid
from datetime import datetime

from sqlalchemy import Index, Integer, Text
from sqlalchemy.dialects.postgresql import TIMESTAMP, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class TaskType:
    """tasks.type 的合法取值。"""

    PARSE = "parse"
    EMBED = "embed"


class TaskStatus:
    """tasks.status 的合法取值。"""

    PENDING = "pending"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


class Task(Base):
    """后台任务（解析 / 向量化）。

    字段严格对齐 DDL：
        id / document_id / type / status / lease_owner /
        lease_expires / retry_count / error

    租约语义（自研队列，禁止引入 Celery/RQ 等）：
    - worker 领取：CAS 将 pending → running，写入 lease_owner + lease_expires；
    - 租约过期（lease_expires < now）后，其他 worker 可回收重领；
    - 失败按 retry_count 重回 pending，超过 max_retry_count 置 failed 并写 error。
    """

    __tablename__ = "tasks"
    __table_args__ = (
        # 加速「领取 pending 且租约可抢」的轮询查询。
        Index("ix_tasks_status_lease", "status", "lease_expires"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )
    type: Mapped[str] = mapped_column(Text, nullable=False)  # parse / embed
    status: Mapped[str] = mapped_column(
        Text, nullable=False, default=TaskStatus.PENDING
    )
    lease_owner: Mapped[str | None] = mapped_column(Text, nullable=True)
    lease_expires: Mapped[datetime | None] = mapped_column(
        TIMESTAMP(timezone=True), nullable=True
    )
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
