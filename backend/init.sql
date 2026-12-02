-- =============================================================================
-- RAG-PDF 文档问答系统 数据库初始化 DDL
-- 目标：PostgreSQL 16 + pgvector 0.7（镜像 pgvector/pgvector:pg16）
--
-- 说明：
--   1. 本脚本初始化基础文档、向量和队列表。账号、会话及归属迁移由后端启动执行。
--      基础脚本幂等（IF NOT EXISTS），可重复执行。
--   2. 建表前必须先启用 vector 扩展，否则含 vector 列的表无法创建。
--   3. 时间字段统一 timestamptz，默认 now()。
--   4. 主键统一 uuid；应用层（ORM）负责生成 uuid.uuid4()，故此处不设默认值。
--   5. 可挂载到 postgres 容器 /docker-entrypoint-initdb.d/ 在首次启动时自动执行。
-- =============================================================================

-- 启用 pgvector 扩展（必须在建表之前）
CREATE EXTENSION IF NOT EXISTS vector;

-- -----------------------------------------------------------------------------
-- 文档表
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
    id          uuid PRIMARY KEY,
    filename    text NOT NULL,
    status      text NOT NULL DEFAULT 'uploading',  -- uploading / parsing / ready / failed
    page_count  int,
    created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS guest_session uuid;

-- -----------------------------------------------------------------------------
-- 分片表（含向量）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chunks (
    id           uuid PRIMARY KEY,
    document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number  int NOT NULL,
    content      text NOT NULL,
    embedding    vector(1024),
    token_count  int NOT NULL DEFAULT 0
);

-- 按 document_id 查询分片的 btree 索引
CREATE INDEX IF NOT EXISTS ix_chunks_document_id ON chunks (document_id);

-- 向量 hnsw 索引（pgvector 0.7 语法），用于余弦相似度召回
CREATE INDEX IF NOT EXISTS ix_chunks_embedding_hnsw
    ON chunks USING hnsw (embedding vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- 问答记录表
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_records (
    id          uuid PRIMARY KEY,
    document_id uuid NOT NULL,
    question    text NOT NULL,
    answer      text NOT NULL,
    citations   jsonb,                        -- [{page: 3, chunk_id: ..., snippet: ...}]
    rejected    boolean NOT NULL DEFAULT false,  -- 是否因无证据而拒答
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 异步任务表（自研 DB 租约队列，禁止引入 Celery / RQ / Redis 队列）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
    id            uuid PRIMARY KEY,
    document_id   uuid NOT NULL,
    type          text NOT NULL,                      -- parse / embed
    status        text NOT NULL DEFAULT 'pending',    -- pending / running / done / failed
    lease_owner   text,                               -- 租约持有者（worker 标识）
    lease_expires timestamptz,                        -- 租约到期时间
    retry_count   int NOT NULL DEFAULT 0,
    error         text
);

-- 加速「领取 status=pending 且租约可抢」的轮询查询
CREATE INDEX IF NOT EXISTS ix_tasks_status_lease ON tasks (status, lease_expires);
