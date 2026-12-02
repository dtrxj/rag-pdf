"""ORM 模型统一出口。

`app.core.database.init_db` 通过 `from app import models` 导入本包，
确保所有表注册到 `Base.metadata` 后再执行建表。
"""

from app.models.account import Account, BrowserSession, DailyUsage, EmailChallenge
from app.models.chunk import Chunk
from app.models.document import Document, DocumentStatus
from app.models.qa_record import QaRecord, QaSessionState
from app.models.task import Task, TaskStatus, TaskType

__all__ = [
    "Account",
    "BrowserSession",
    "DailyUsage",
    "EmailChallenge",
    "Chunk",
    "Document",
    "DocumentStatus",
    "QaRecord",
    "QaSessionState",
    "Task",
    "TaskStatus",
    "TaskType",
]
