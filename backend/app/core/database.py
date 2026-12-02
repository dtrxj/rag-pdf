"""数据库连接与初始化模块。

- 基于 SQLAlchemy 2.0 异步引擎 + psycopg3 驱动。
- 提供会话工厂、FastAPI 依赖注入 `get_db`，以及启动时的建表/扩展初始化逻辑。
"""

from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.core.config import settings

# 异步引擎：pool_pre_ping 用于探测并回收失效连接，避免容器/网络抖动导致的僵尸连接。
engine = create_async_engine(
    settings.database_url,
    echo=settings.debug,
    pool_pre_ping=True,
)

# 会话工厂：expire_on_commit=False，避免异步上下文下提交后属性立即过期引发隐式 IO。
async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    """ORM 声明式基类，所有模型（Document/Chunk/QaRecord/Task）继承自此。"""


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI 依赖注入：为单个请求提供独立会话，请求结束自动关闭并归还连接池。"""
    async with async_session_factory() as session:
        yield session


async def init_db() -> None:
    """初始化数据库：启用 pgvector 扩展 → 建表 → 创建向量索引。

    幂等：所有语句均带 `IF NOT EXISTS` / create_all 自校验，可安全地在每次
    启动时调用（首次 `docker compose up` 即完成建表与扩展启用）。

    注意顺序：必须先启用 `vector` 扩展，再创建含 `vector(1024)` 列的表。
    """
    # API 和 worker 可能同时启动，串行执行建表与旧数据库迁移。
    from app import models  # noqa: F401

    async with engine.begin() as conn:
        await conn.execute(text("SELECT pg_advisory_xact_lock(308391001)"))
        await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text(
            "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS display_name varchar(32), "
            "ADD COLUMN IF NOT EXISTS bio varchar(200), ADD COLUMN IF NOT EXISTS email varchar(254), "
            "ADD COLUMN IF NOT EXISTS avatar_png bytea, ADD COLUMN IF NOT EXISTS avatar_updated_at timestamptz"
        ))
        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_accounts_email ON accounts (email)"))
        await conn.execute(text(
            "DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns "
            "WHERE table_schema = current_schema() AND table_name = 'daily_usage' "
            "AND column_name = 'action' AND character_maximum_length < 48) THEN "
            "ALTER TABLE daily_usage ALTER COLUMN action TYPE varchar(48); END IF; END $$"
        ))
        await conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS guest_session uuid"))
        await conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES accounts(id)"))
        await conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS size_bytes bigint NOT NULL DEFAULT 0"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_documents_owner_id ON documents (owner_id)"))
        await conn.execute(text("ALTER TABLE qa_records ADD COLUMN IF NOT EXISTS session_id varchar(80)"))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_qa_records_document_session ON qa_records (document_id, session_id)"
        ))

        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chunks_embedding_hnsw "
                "ON chunks USING hnsw (embedding vector_cosine_ops)"
            )
        )
