import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import async_session_factory
from app.core.exceptions import AppError
from app.models import Account, DailyUsage


async def charge_budget(db: AsyncSession, action: str, limit: int) -> None:
    current = await db.scalar(
        insert(DailyUsage)
        .values(action=action, day=datetime.now(timezone.utc).date(), used=1)
        .on_conflict_do_update(index_elements=[DailyUsage.action, DailyUsage.day],
                               set_={"used": DailyUsage.used + 1}, where=DailyUsage.used < limit)
        .returning(DailyUsage.used)
    )
    if current is None:
        raise AppError(429, "DAILY_BUDGET", "服务今日额度已用完，请明天再试")


async def charge_index(db: AsyncSession, account: Account) -> None:
    await charge_budget(db, f"index:{account.id}", settings.daily_account_index_budget)
    await charge_budget(db, "index", settings.daily_index_budget)


async def reserve_answer(db: AsyncSession, account: Account) -> datetime:
    now = datetime.now(timezone.utc)
    locked = await db.get(Account, account.id, with_for_update=True, populate_existing=True)
    if locked.qa_until and locked.qa_until > now:
        raise AppError(429, "ANSWER_IN_PROGRESS", "请等当前 AI 任务结束后再试")
    if locked.qa_day != now.date():
        locked.qa_day = now.date()
        locked.qa_count = 0
    if locked.qa_count >= (10 if locked.is_guest else 60):
        raise AppError(429, "QA_QUOTA", "今日 AI 用量已达上限")
    await charge_budget(db, "question", settings.daily_question_budget)
    lease = now + timedelta(seconds=120)
    locked.qa_until = lease
    locked.qa_count += 1
    await db.commit()
    return lease


async def release_answer(owner_id: uuid.UUID, lease: datetime) -> None:
    async with async_session_factory.begin() as db:
        await db.execute(update(Account).where(Account.id == owner_id, Account.qa_until == lease)
                         .values(qa_until=None))
