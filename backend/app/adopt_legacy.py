"""Assign named, previously shared documents to a verified account locally."""

import argparse
import asyncio
from pathlib import Path
from uuid import UUID

from sqlalchemy import select

from app.core.config import settings
from app.core.database import async_session_factory
from app.models import Account, Document


async def adopt(username: str, ids: list[UUID]) -> None:
    async with async_session_factory.begin() as db:
        owner = await db.scalar(select(Account.id).where(Account.username == username.casefold()))
        if owner is None:
            raise SystemExit("没有找到这个后端账号。")
        for doc_id in dict.fromkeys(ids):
            doc = await db.get(Document, doc_id, with_for_update=True)
            if doc is None or doc.owner_id is not None or doc.guest_session is not None:
                raise SystemExit(f"{doc_id} 不是可分配的旧共享文档。")
            path = Path(settings.storage_dir) / f"{doc_id}.pdf"
            if not path.is_file():
                raise SystemExit(f"{doc_id} 的原件已缺失。")
            doc.owner_id = owner
            doc.size_bytes = path.stat().st_size
    print(f"已将 {len(set(ids))} 份旧文档分配给 {username}。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("username")
    parser.add_argument("document_ids", type=UUID, nargs="+")
    args = parser.parse_args()
    asyncio.run(adopt(args.username, args.document_ids))
