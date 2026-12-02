"""问答相关请求 / 响应模型，含 SSE 事件负载。"""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

SessionId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{8,80}$")]


class HistoryTurn(BaseModel):
    """单轮会话历史。"""

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=3000)


class AskRequest(BaseModel):
    """`POST /api/documents/{id}/ask` 请求体。

    - question：用户问题
    - history：可选会话历史（最近若干轮），用于多轮对话
    """

    question: str = Field(min_length=1, max_length=1200)
    history: list[HistoryTurn] | None = Field(default=None, max_length=10)
    session_id: SessionId | None = None


class QaSessionRef(BaseModel):
    document_id: uuid.UUID
    session_id: SessionId | None


class QaDeletionRequest(BaseModel):
    sessions: list[QaSessionRef] = Field(min_length=1, max_length=100)


class Citation(BaseModel):
    """回答中的一条引用。

    - page：PDF 页码（1 起）
    - chunk_id：命中分片 id
    - snippet：命中分片的文本片段（用于前端展示/高亮定位）
    """

    page: int
    chunk_id: uuid.UUID
    snippet: str | None = None


# ---------------------------------------------------------------------------
# SSE 事件负载：后端按事件类型依次推送，前端按 type 分流渲染。
# ---------------------------------------------------------------------------

class AskMetaEvent(BaseModel):
    """`meta`：回答开始，携带元信息与拒答预判。"""

    type: Literal["meta"] = "meta"
    document_id: uuid.UUID
    rejected_hint: bool = False  # 检索预判是否可能拒答


class AskChunkEvent(BaseModel):
    """`chunk`：回答正文片段（流式逐段推送）。"""

    type: Literal["chunk"] = "chunk"
    text: str


class AskCitationEvent(BaseModel):
    """`citation`：本轮回答的引用列表。"""

    type: Literal["citation"] = "citation"
    citations: list[Citation]


class AskDoneEvent(BaseModel):
    """`done`：回答结束，携带完整回答、引用与拒答标志。"""

    type: Literal["done"] = "done"
    answer: str
    citations: list[Citation]
    rejected: bool


class AskErrorEvent(BaseModel):
    """`error`：异常事件，携带可读错误信息（不含敏感信息）。"""

    type: Literal["error"] = "error"
    message: str


class QaRecordResponse(BaseModel):
    """`GET /api/documents/{id}/qa` 单条历史问答记录。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    question: str
    session_id: str | None = None
    answer: str
    citations: list[Citation] | None = None
    rejected: bool
    created_at: datetime
