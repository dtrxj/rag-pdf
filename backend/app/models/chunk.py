"""分片表（chunks）ORM 模型，含向量列。"""

import uuid

from sqlalchemy import ForeignKey, Index, Integer, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column
from pgvector.sqlalchemy import Vector

from app.core.config import settings
from app.core.database import Base


class Chunk(Base):
    """文档切分后的文本分片，附页码、向量与 token 数。

    字段严格对齐 DDL：
        id / document_id / page_number / content / embedding / token_count

    索引：
    - `ix_chunks_document_id`：按文档过滤分片（常规 btree）。
    - 向量 hnsw 索引 `ix_chunks_embedding_hnsw`：在 `database.init_db` 中以
      原生 SQL 创建（`vector_cosine_ops`），ORM 无法直接表达。
    """

    __tablename__ = "chunks"
    __table_args__ = (
        Index("ix_chunks_document_id", "document_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # 向量维度固定 1024，随 embedding 模型；parse 阶段先为 NULL，embed 阶段回填。
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector(settings.embedding_dim), nullable=True
    )
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
