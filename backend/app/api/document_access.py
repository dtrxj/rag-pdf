import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.models import Document


async def require_document(
    session: AsyncSession,
    document_id: uuid.UUID,
    owner_id: uuid.UUID,
    *,
    for_update: bool = False,
) -> Document:
    doc = await session.get(Document, document_id, with_for_update=for_update)
    if doc is None or doc.owner_id != owner_id:
        raise AppError(404, "NOT_FOUND", "文档不存在")
    return doc
