import hashlib
from datetime import datetime, timezone

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.config import settings
from app.core.exceptions import AppError
from app.models import Account, BrowserSession

COOKIE_NAME = "rag_session"


def session_digest(request: Request) -> str | None:
    token = request.cookies.get(COOKIE_NAME, "")
    if len(token) == 43:
        return hashlib.sha256(token.encode()).hexdigest()
    return None


async def signed_in_account(request: Request, db: AsyncSession) -> Account | None:
    digest = session_digest(request)
    if digest is None:
        return None
    query = (
        select(Account)
        .join(BrowserSession, BrowserSession.account_id == Account.id)
        .where(BrowserSession.token_hash == digest, BrowserSession.expires_at > datetime.now(timezone.utc))
    )
    if settings.production or not settings.allow_guest:
        query = query.where(Account.username.is_not(None))
    return await db.scalar(query)


async def require_account(request: Request, db: AsyncSession = Depends(get_db)) -> Account:
    account = await signed_in_account(request, db)
    if account is None:
        raise AppError(401, "LOGIN_REQUIRED", "请先登录")
    return account


def protect_write(request: Request) -> None:
    # Cross-site pages cannot set this header without a successful CORS preflight.
    if request.method not in ("GET", "HEAD", "OPTIONS") and (
        request.headers.get("X-RAG-Request") != "1"
        or request.headers.get("Sec-Fetch-Site") == "cross-site"
    ):
        raise AppError(403, "INVALID_ORIGIN", "请求来源不受信任")


def require_processing_account(account: Account) -> None:
    if settings.production and not account.email:
        raise AppError(403, "EMAIL_VERIFICATION_REQUIRED", "请先在个人中心绑定并验证邮箱")
