import hmac
import logging
import secrets
import smtplib
import ssl
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, BackgroundTasks, Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.auth import UserResponse, hash_new_password, user_response, verify
from app.api.profile import require_member
from app.core.auth import protect_write, signed_in_account
from app.core.budget import charge_budget
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import Account, BrowserSession, EmailChallenge

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth/email", tags=["auth"], max_body_size=8192,
                   dependencies=[Depends(protect_write)])


class EmailInput(BaseModel):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, address: str) -> str:
        try:
            return validate_email(address.strip(), check_deliverability=False,
                                  allow_smtputf8=False).ascii_email.lower()
        except EmailNotValidError:
            raise ValueError("邮箱格式无效") from None


class BindStart(EmailInput):
    password: str = Field(min_length=1, max_length=128)


class CodeInput(EmailInput):
    code: str = Field(pattern=r"^[0-9]{8}$")


class ResetVerify(CodeInput):
    new_password: str = Field(min_length=1, max_length=128)


def require_mail() -> None:
    if not settings.email_enabled:
        raise AppError(503, "EMAIL_UNAVAILABLE", "邮箱服务尚未配置")


def deliver_code(email: str, code: str, purpose: str) -> None:
    action = "绑定邮箱" if purpose == "bind" else "重置密码"
    message = EmailMessage()
    message["Subject"] = f"页舟 · {action}验证码"
    message["From"] = settings.smtp_from
    message["To"] = email
    message.set_content(f"你的{action}验证码为 {code}，10 分钟内有效。若由他人发起，请忽略这封邮件。")
    context = ssl.create_default_context()
    try:
        if settings.smtp_port == 465:
            connection = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=10, context=context)
        else:
            connection = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)
        with connection as smtp:
            if settings.smtp_port != 465:
                smtp.starttls(context=context)
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password)
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException, ValueError):
        logger.warning("发送邮箱验证码失败，请检查 SMTP 配置")


def code_digest(account: Account, challenge: EmailChallenge, code: str) -> str:
    payload = f"{account.id}:{challenge.purpose}:{challenge.email}:{code}"
    return hmac.digest(settings.email_code_secret.encode(), payload.encode(), "sha256").hex()


async def issue_code(db: AsyncSession, account: Account, email: str, purpose: str,
                     tasks: BackgroundTasks) -> None:
    now = datetime.now(timezone.utc)
    challenge = await db.get(EmailChallenge, (account.id, purpose))
    if challenge and now - challenge.issued_at < timedelta(seconds=60):
        if purpose == "reset":
            return
        raise AppError(429, "EMAIL_COOLDOWN", "请等 60 秒后再发送验证码")
    await charge_budget(db, "email", 100)
    if challenge is None:
        challenge = EmailChallenge(account_id=account.id, purpose=purpose)
        db.add(challenge)
    code = f"{secrets.randbelow(100_000_000):08d}"
    challenge.email = email
    challenge.digest = code_digest(account, challenge, code)
    challenge.issued_at = now
    challenge.attempts_left = 5
    await db.commit()
    tasks.add_task(deliver_code, email, code, purpose)


async def consume_code(db: AsyncSession, account: Account | None, body: CodeInput, purpose: str) -> None:
    challenge = await db.get(EmailChallenge, (account.id, purpose)) if account else None
    if challenge and challenge.attempts_left and (
        datetime.now(timezone.utc) - challenge.issued_at < timedelta(minutes=10)
    ):
        if challenge.email == body.email and hmac.compare_digest(challenge.digest, code_digest(account, challenge, body.code)):
            # Retain the cooldown after a successful verification.
            challenge.attempts_left = 0
            return
        challenge.attempts_left -= 1
        await db.commit()
    raise AppError(400, "INVALID_EMAIL_CODE", "验证码无效或已过期，请重新获取")


async def lock_member(request: Request, account: Account = Depends(require_member),
                      db: AsyncSession = Depends(get_db)) -> Account:
    await db.refresh(account, with_for_update=True)
    if await signed_in_account(request, db) is None:
        raise AppError(401, "LOGIN_REQUIRED", "请先登录")
    return account


@router.post("/bind/start", dependencies=[Depends(require_mail)])
async def start_binding(body: BindStart, tasks: BackgroundTasks, account: Account = Depends(lock_member),
                        db: AsyncSession = Depends(get_db)) -> dict:
    if not await run_in_threadpool(verify, body.password, account.password_hash):
        raise AppError(400, "BAD_PASSWORD", "当前密码错误")
    await issue_code(db, account, body.email, "bind", tasks)
    return {"ok": True}


@router.post("/bind/verify", response_model=UserResponse, dependencies=[Depends(require_mail)])
async def verify_binding(body: CodeInput, account: Account = Depends(lock_member),
                         db: AsyncSession = Depends(get_db)) -> UserResponse:
    await consume_code(db, account, body, "bind")
    await db.execute(delete(EmailChallenge).where(EmailChallenge.account_id == account.id,
                                                  EmailChallenge.purpose == "reset"))
    account.email = body.email
    try:
        await db.commit()
    except IntegrityError:
        raise AppError(409, "EMAIL_TAKEN", "该邮箱已绑定其他账号") from None
    return user_response(account)


@router.post("/reset/start", dependencies=[Depends(require_mail)])
async def start_reset(body: EmailInput, tasks: BackgroundTasks, db: AsyncSession = Depends(get_db)) -> dict:
    account = await db.scalar(select(Account).where(Account.email == body.email).with_for_update())
    if account:
        try:
            await issue_code(db, account, body.email, "reset", tasks)
        except AppError as error:
            if error.code != "DAILY_BUDGET":
                raise
    return {"ok": True}


@router.post("/reset/verify", dependencies=[Depends(require_mail)])
async def verify_reset(body: ResetVerify, db: AsyncSession = Depends(get_db)) -> dict:
    password_hash = await hash_new_password(body.new_password)
    account = await db.scalar(select(Account).where(Account.email == body.email).with_for_update())
    await consume_code(db, account, body, "reset")
    account.password_hash = password_hash
    await db.execute(delete(BrowserSession).where(BrowserSession.account_id == account.id))
    await db.execute(delete(EmailChallenge).where(EmailChallenge.account_id == account.id,
                                                  EmailChallenge.purpose == "bind"))
    await db.commit()
    return {"ok": True}
