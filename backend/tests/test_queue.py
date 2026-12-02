"""租约队列单元测试骨架。

claim_next / renew_lease 依赖 `FOR UPDATE SKIP LOCKED` 与真实事务，需在
PostgreSQL 测试库做集成验证；此处先对可脱离数据库的 `fail` 重试 / 终态
逻辑做单元测试。

TODO(集成测试)：在测试库中补充
  1. claim_next 领取 pending 任务后置 running + lease_owner + lease_expires；
  2. 租约过期的 running 任务被重置 pending 后可被再次领取；
  3. 并发领取时同一任务仅被一个 worker 抢占。
"""

import asyncio
import uuid
from datetime import datetime, timezone

from app.models import Task, TaskStatus
from app.services.queue import fail


class _FakeSession:
    """最小化异步会话替身，仅支撑 fail() 的 get/begin 调用。"""

    def __init__(self, task: Task) -> None:
        self._task = task

    async def get(self, model, pk, *, with_for_update):
        return self._task

    def begin(self):
        class _Ctx:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

        return _Ctx()


def _make_task(retry_count: int = 0) -> Task:
    return Task(
        id=uuid.uuid4(),
        document_id=uuid.uuid4(),
        type="parse",
        status=TaskStatus.RUNNING,
        lease_owner="worker-1",
        lease_expires=datetime.now(timezone.utc),
        retry_count=retry_count,
    )


def test_fail_retries_when_under_max():
    async def run() -> None:
        task = _make_task(retry_count=1)
        status = await fail(
            _FakeSession(task), task.id, "worker-1", "boom", max_retries=3
        )
        assert status == TaskStatus.PENDING
        assert task.retry_count == 2

    asyncio.run(run())


def test_fail_marks_failed_at_max():
    async def run() -> None:
        task = _make_task(retry_count=3)
        status = await fail(
            _FakeSession(task), task.id, "worker-1", "boom", max_retries=3
        )
        assert status == TaskStatus.FAILED
        assert task.error == "boom"
        assert task.lease_owner is None

    asyncio.run(run())
