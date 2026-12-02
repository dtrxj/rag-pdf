import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.auth import COOKIE_NAME, protect_write, require_account, session_digest, signed_in_account
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import Account, BrowserSession, EmailChallenge

router = APIRouter(prefix="/auth", tags=["auth"], dependencies=[Depends(protect_write)], max_body_size=8192)
hasher = PasswordHasher(time_cost=2, memory_cost=19_456, parallelism=1)
dummy_hash = hasher.hash(secrets.token_urlsafe())


class Credentials(BaseModel):
    username: str = Field(pattern=r"^[A-Za-z0-9_]{4,24}$")
    password: str = Field(min_length=1, max_length=128)


class PasswordChange(BaseModel):
    old_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=1, max_length=128)


class Registration(Credentials):
    upgrade_guest: bool = False
    invite_code: str = Field(default="", max_length=128)


class UserResponse(BaseModel):
    id: uuid.UUID
    username: str
    isGuest: bool
    createdAt: datetime
    displayName: str | None
    bio: str
    email: str | None
    avatarVersion: datetime | None


class AuthState(BaseModel):
    user: UserResponse | None
    guest_allowed: bool
    password_minimum: int
    email_enabled: bool
    registration_open: bool
    invite_required: bool


def user_response(account: Account) -> UserResponse:
    return UserResponse(
        id=account.id,
        username=account.username or "游客",
        isGuest=account.is_guest,
        createdAt=account.created_at,
        displayName=account.display_name,
        bio=account.bio or "",
        email=account.email,
        avatarVersion=account.avatar_updated_at,
    )


def verify(password: str, password_hash: str) -> bool:
    try:
        return hasher.verify(password_hash, password)
    except VerificationError:
        return False


async def hash_new_password(password: str) -> str:
    if len(password) < settings.password_minimum or any(ch.isspace() for ch in password):
        raise AppError(400, "INVALID_PASSWORD", f"密码至少 {settings.password_minimum} 位，且不能含空格")
    return await run_in_threadpool(hasher.hash, password)


async def start_session(db: AsyncSession, request: Request, response: Response, account: Account) -> UserResponse:
    if previous := session_digest(request):
        await db.execute(delete(BrowserSession).where(BrowserSession.token_hash == previous))
    token = secrets.token_urlsafe(32)
    lifetime = timedelta(hours=8) if account.is_guest else timedelta(days=7)
    db.add(BrowserSession(
        token_hash=hashlib.sha256(token.encode()).hexdigest(),
        account_id=account.id,
        expires_at=datetime.now(timezone.utc) + lifetime,
    ))
    await db.commit()
    response.set_cookie(COOKIE_NAME, token, max_age=int(lifetime.total_seconds()),
                        httponly=True, secure=settings.production, samesite="lax")
    return user_response(account)


@router.get("/me", response_model=AuthState)
async def me(request: Request, db: AsyncSession = Depends(get_db)) -> AuthState:
    account = await signed_in_account(request, db)
    return AuthState(user=user_response(account) if account else None,
                     guest_allowed=settings.allow_guest and not settings.production,
                     password_minimum=settings.password_minimum,
                     email_enabled=settings.email_enabled,
                     registration_open=settings.registration_open,
                     invite_required=settings.production)


@router.post("/register", response_model=UserResponse, status_code=201)
async def register(body: Registration, request: Request, response: Response,
                   db: AsyncSession = Depends(get_db)) -> UserResponse:
    if not settings.registration_open:
        raise AppError(403, "REGISTRATION_CLOSED", "暂未开放注册")
    if settings.production and not hmac.compare_digest(body.invite_code.encode(), settings.registration_invite_code.encode()):
        raise AppError(403, "INVALID_INVITE", "邀请码无效")
    password_hash = await hash_new_password(body.password)
    account = await signed_in_account(request, db)
    if account is not None:
        await db.refresh(account, with_for_update=True)
        if not account.is_guest or await signed_in_account(request, db) is None:
            raise AppError(409, "UPGRADE_UNAVAILABLE", "此会话无法注册新账号，请重新打开注册页面")
        await db.execute(delete(BrowserSession).where(BrowserSession.account_id == account.id))
    elif body.upgrade_guest:
        raise AppError(401, "GUEST_EXPIRED", "游客会话已失效，请重新登录后再注册")
    else:
        account = Account()
        db.add(account)
    account.username = body.username.casefold()
    account.password_hash = password_hash
    try:
        await db.flush()
    except IntegrityError:
        raise AppError(409, "USERNAME_TAKEN", "该用户名已被注册") from None
    return await start_session(db, request, response, account)


@router.post("/login", response_model=UserResponse)
async def login(body: Credentials, request: Request, response: Response,
                db: AsyncSession = Depends(get_db)) -> UserResponse:
    account = await db.scalar(select(Account).where(Account.username == body.username.casefold()).with_for_update())
    valid = await run_in_threadpool(verify, body.password, account.password_hash if account else dummy_hash)
    if not account or not valid:
        raise AppError(401, "BAD_CREDENTIALS", "用户名或密码错误")
    return await start_session(db, request, response, account)


@router.post("/guest", response_model=UserResponse, status_code=201)
async def guest(request: Request, response: Response,
                db: AsyncSession = Depends(get_db)) -> UserResponse:
    if settings.production or not settings.allow_guest:
        raise AppError(403, "GUEST_DISABLED", "当前环境已关闭游客登录")
    account = Account()
    db.add(account)
    await db.flush()
    return await start_session(db, request, response, account)


@router.post("/logout")
async def logout(request: Request, response: Response, db: AsyncSession = Depends(get_db)) -> dict:
    if digest := session_digest(request):
        await db.execute(delete(BrowserSession).where(BrowserSession.token_hash == digest))
        await db.commit()
    response.delete_cookie(COOKIE_NAME, httponly=True, secure=settings.production, samesite="lax")
    return {"ok": True}


@router.post("/password")
async def change_password(body: PasswordChange, request: Request,
                          db: AsyncSession = Depends(get_db),
                          account: Account = Depends(require_account)) -> dict:
    locked = await db.get(Account, account.id, with_for_update=True, populate_existing=True)
    if await signed_in_account(request, db) is None:
        raise AppError(401, "LOGIN_REQUIRED", "请先登录")
    if not locked.password_hash or not await run_in_threadpool(verify, body.old_password, locked.password_hash):
        raise AppError(400, "BAD_PASSWORD", "原密码错误")
    locked.password_hash = await hash_new_password(body.new_password)
    await db.execute(delete(EmailChallenge).where(EmailChallenge.account_id == account.id))
    await db.execute(delete(BrowserSession).where(
        BrowserSession.account_id == account.id, BrowserSession.token_hash != session_digest(request)
    ))
    await db.commit()
    return {"ok": True}
