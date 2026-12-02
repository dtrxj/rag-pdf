"""文档表（documents）ORM 模型。"""

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import TIMESTAMP, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class DocumentStatus:
    """documents.status 的合法取值。"""

    UPLOADING = "uploading"
    PARSING = "parsing"
    READY = "ready"
    FAILED = "failed"


class Document(Base):
    """上传的 PDF 文档元数据。

    字段严格对齐 DDL：
        id / filename / guest_session / status / page_count / created_at
    """

    __tablename__ = "documents"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    filename: Mapped[str] = mapped_column(Text, nullable=False)
    guest_session: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("accounts.id"), index=True
    )
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    # uploading / parsing / ready / failed
    status: Mapped[str] = mapped_column(
        Text, nullable=False, default=DocumentStatus.UPLOADING
    )
    # 解析完成后写入页数；解析中/失败时为 None。
    page_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        TIMESTAMP(timezone=True), server_default=func.now(), nullable=False
    )
