"""文档相关请求 / 响应模型。"""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class DocumentUploadResponse(BaseModel):
    """`POST /api/documents` 上传成功后的响应：仅返回 document_id，
    后续解析在后台任务中异步推进，前端轮询状态接口。
    """

    document_id: uuid.UUID


class DocumentResponse(BaseModel):
    """`GET /api/documents/{id}` 文档元数据与解析状态。

    注意：`error` 字段并非 documents 表列，而是由 API 层从关联的
    失败任务（tasks.error）聚合而来，仅在解析失败时非空。
    """

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    status: str  # uploading / parsing / ready / failed
    file_available: bool
    size_bytes: int
    page_count: int | None = None
    error: str | None = None
    created_at: datetime


class PageTextResponse(BaseModel):
    """`GET /api/documents/{id}/pages/{n}` 指定页提取出的文本。"""

    document_id: uuid.UUID
    page_number: int
    content: str
