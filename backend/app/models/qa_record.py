"""问答记录表（qa_records）ORM 模型。"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, TIMESTAMP, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class QaRecord(Base):
    """单轮问答记录（含引用与拒答标记）。

    字段严格对齐 DDL：
        id / document_id / question / answer / citations / rejected / created_at

    citations 为 jsonb，结构示例：
        [{"page": 3, "chunk_id": "xxx", "snippet": "..."}]
    """

    __tablename__ = "qa_records"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )
    session_id: Mapped[str | None] = mapped_column(String(80))
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    citations: Mapped[list[dict] | None] = mapped_column(JSONB, nullable=True)
    # 是否因无证据而拒答。
    rejected: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    created_at: Mapped[datetime] = mapped_column(
        TIMESTAMP(timezone=True), server_default=func.now(), nullable=False
    )


class QaSessionState(Base):
    __tablename__ = "qa_session_states"

    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    session_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    deleted_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True))
