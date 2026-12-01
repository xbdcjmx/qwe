"""Persistent job runner, progress bus, web-socket sync hub and idempotency."""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable

from fastapi import WebSocket
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from config import IdempotencyConflictError, account_id_ctx, settings
from database import AsyncSessionLocal, IdempotencyKey, IngestionJob
from schemas import IdempotencyOutcome

logger = logging.getLogger("scholarpulse.jobs")

TERMINAL = {"succeeded", "partial", "failed"}


def _now() -> datetime:
    """内部辅助：处理now。"""
    return datetime.now(timezone.utc)


def _scoped_id(value: str) -> tuple[str | None, str]:
    """内部辅助：处理scopedid。"""
    return (account_id_ctx.get(), value)


class SyncHub:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self._connections: dict[tuple[str | None, str], set[WebSocket]] = {}
        self._session_connections: dict[tuple[str | None, str], set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    def reset(self) -> None:
        """重置reset。"""
        self._connections.clear()
        self._session_connections.clear()
        self._lock = asyncio.Lock()

    async def connect(self, user_id: str, websocket: WebSocket) -> None:
        """处理connect。"""
        async with self._lock:
            self._connections.setdefault(_scoped_id(user_id), set()).add(websocket)

    async def disconnect(self, user_id: str, websocket: WebSocket) -> None:
        """处理disconnect。"""
        async with self._lock:
            key = _scoped_id(user_id)
            bucket = self._connections.get(key)
            if bucket:
                bucket.discard(websocket)
                if not bucket:
                    self._connections.pop(key, None)
            await self._disconnect_session_locked(websocket)

    async def broadcast(
        self, user_id: str, message: dict[str, Any], exclude: WebSocket | None = None
    ) -> int:
        """处理broadcast。"""
        async with self._lock:
            targets = list(self._connections.get(_scoped_id(user_id), set()))
        delivered = 0
        for websocket in targets:
            if websocket is exclude:
                continue
            try:
                await websocket.send_json(message)
                delivered += 1
            except Exception:
                logger.debug("Dropping stale sync connection for %s", user_id)
        return delivered

    async def broadcast_all(self, message: dict[str, Any]) -> int:
        """处理broadcastall。"""
        async with self._lock:
            users = [user_id for account_id, user_id in self._connections if account_id == account_id_ctx.get()]
        delivered = 0
        for user_id in users:
            delivered += await self.broadcast(user_id, message)
        return delivered

    async def connect_session(self, session_id: str, websocket: WebSocket) -> None:
        """处理connect课堂实录。"""
        async with self._lock:
            self._session_connections.setdefault(_scoped_id(session_id), set()).add(websocket)

    async def _disconnect_session_locked(self, websocket: WebSocket) -> None:
        """内部辅助：处理disconnect课堂实录locked。"""
        for session_id in list(self._session_connections):
            bucket = self._session_connections[session_id]
            bucket.discard(websocket)
            if not bucket:
                self._session_connections.pop(session_id, None)

    async def disconnect_session(self, session_id: str, websocket: WebSocket) -> None:
        """处理disconnect课堂实录。"""
        async with self._lock:
            key = _scoped_id(session_id)
            bucket = self._session_connections.get(key)
            if bucket:
                bucket.discard(websocket)
                if not bucket:
                    self._session_connections.pop(key, None)

    async def broadcast_session(self, session_id: str, message: dict[str, Any]) -> int:
        """处理broadcast课堂实录。"""
        async with self._lock:
            targets = list(self._session_connections.get(_scoped_id(session_id), set()))
        delivered = 0
        for websocket in targets:
            try:
                await websocket.send_json(message)
                delivered += 1
            except Exception:
                logger.debug("Dropping stale session connection for %s", session_id)
        return delivered

    def connection_count(self) -> int:
        """处理connection统计数量。"""
        return sum(len(bucket) for bucket in self._connections.values())

    def session_connection_count(self) -> int:
        """处理课堂实录connection统计数量。"""
        return sum(len(bucket) for bucket in self._session_connections.values())


sync_hub = SyncHub()


class ProgressBus:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self._subscribers: dict[tuple[str | None, str], set[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()

    def reset(self) -> None:
        """重置reset。"""
        self._subscribers.clear()
        self._lock = asyncio.Lock()

    async def subscribe(self, job_id: str) -> asyncio.Queue:
        """处理subscribe。"""
        queue: asyncio.Queue = asyncio.Queue()
        async with self._lock:
            self._subscribers.setdefault(_scoped_id(job_id), set()).add(queue)
        return queue

    async def unsubscribe(self, job_id: str, queue: asyncio.Queue) -> None:
        """处理unsubscribe。"""
        async with self._lock:
            key = _scoped_id(job_id)
            bucket = self._subscribers.get(key)
            if bucket:
                bucket.discard(queue)
                if not bucket:
                    self._subscribers.pop(key, None)

    async def publish(self, job_id: str, event: dict[str, Any]) -> None:
        """处理publish。"""
        async with self._lock:
            queues = list(self._subscribers.get(_scoped_id(job_id), set()))
        for queue in queues:
            await queue.put(event)

    def subscriber_count(self, job_id: str | None = None) -> int:
        """处理subscriber统计数量。"""
        if job_id is not None:
            return len(self._subscribers.get(_scoped_id(job_id), set()))
        return sum(len(bucket) for bucket in self._subscribers.values())

    async def cleanup_subscriptions(self) -> None:
        """清理subscriptions。"""
        async with self._lock:
            self._subscribers.clear()


progress_bus = ProgressBus()


# ---------------------------------------------------------------------------
# Job persistence helpers
# ---------------------------------------------------------------------------
async def get_job(job_id: str) -> IngestionJob | None:
    """获取后台任务。"""
    async with AsyncSessionLocal() as db:
        return await db.get(IngestionJob, job_id)


async def _publish_values(
    job_id: str, session_id: str, percent: int, status: str
) -> None:
    """内部辅助：处理publishvalues。"""
    event = {
        "type": "progress",
        "jobId": job_id,
        "sessionId": session_id,
        "percent": int(percent),
        "status": status,
    }
    await progress_bus.publish(job_id, event)
    if session_id:
        await sync_hub.broadcast_session(
            session_id,
            {
                "type": "job_progress",
                "jobId": job_id,
                "sessionId": session_id,
                "percent": int(percent),
                "status": status,
            },
        )


async def _set_job(job_id: str, **fields: Any) -> None:
    """内部辅助：设置后台任务。"""
    async with AsyncSessionLocal() as db:
        job = await db.get(IngestionJob, job_id)
        if job is None:
            return
        if job.status in TERMINAL and "status" in fields and fields["status"] not in TERMINAL:
            return
        for key, value in fields.items():
            setattr(job, key, value)
        job.updated_at = _now()
        await db.commit()


def _event(job: IngestionJob) -> dict[str, Any]:
    """内部辅助：处理课堂事件。"""
    return {
        "type": "progress",
        "jobId": job.id,
        "sessionId": job.session_id,
        "percent": int(job.progress_pct or 0),
        "status": job.status,
    }


async def publish_progress(job: IngestionJob) -> None:
    """处理publishprogress。"""
    event = _event(job)
    await progress_bus.publish(job.id, event)
    if job.session_id:
        await sync_hub.broadcast_session(
            job.session_id,
            {
                "type": "job_progress",
                "jobId": job.id,
                "sessionId": job.session_id,
                "percent": int(job.progress_pct or 0),
                "status": job.status,
            },
        )


# ---------------------------------------------------------------------------
# Job runner
# ---------------------------------------------------------------------------
ItemProcessor = Callable[[Any, int], Awaitable[Any]]


class JobRunner:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self.semaphore = asyncio.Semaphore(settings.job_concurrency)
        self.processor: ItemProcessor | None = None
        self._tasks: dict[tuple[str | None, str], asyncio.Task] = {}
        self._lock = asyncio.Lock()

    def configure_processor(self, processor: ItemProcessor | None) -> None:
        """处理configureprocessor。"""
        self.processor = processor

    async def submit_job(self, job_id: str) -> bool:
        """处理submit后台任务。"""
        async with self._lock:
            key = _scoped_id(job_id)
            existing = self._tasks.get(key)
            if existing and not existing.done():
                return False
            job = await get_job(job_id)
            if job is None or job.status in TERMINAL:
                return False
            task = asyncio.create_task(self._run(job_id))
            self._tasks[key] = task
            task.add_done_callback(lambda completed: self._forget_task(key, completed))
            return True

    def _forget_task(self, key: tuple[str | None, str], task: asyncio.Task) -> None:
        """内部辅助：处理forgettask。"""
        if self._tasks.get(key) is task:
            self._tasks.pop(key)

    async def wait(self, job_id: str, timeout: float = 5.0) -> IngestionJob | None:
        """处理wait。"""
        deadline = asyncio.get_running_loop().time() + timeout
        while True:
            job = await get_job(job_id)
            if job is None or job.status in TERMINAL:
                return job
            if asyncio.get_running_loop().time() >= deadline:
                return job
            await asyncio.sleep(0.02)

    async def reset(self) -> None:
        """重置reset。"""
        async with self._lock:
            tasks = list(self._tasks.values())
            self._tasks.clear()
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        # Recreate loop-bound primitives: tests may run each case on a new loop.
        self.semaphore = asyncio.Semaphore(settings.job_concurrency)
        self._lock = asyncio.Lock()

    async def _run(self, job_id: str) -> None:
        """内部辅助：执行_run。"""
        job = await get_job(job_id)
        if job is None or job.status in TERMINAL:
            return
        if job.status == "queued":
            await _set_job(
                job_id,
                status="running",
                heartbeat_at=_now(),
                updated_at=_now(),
                error_message=None,
            )
        payload = job.payload or {}
        if payload.get("fatalError"):
            await _set_job(
                job_id,
                status="failed",
                error_message=str(payload["fatalError"])[:300],
                progress_pct=0,
                heartbeat_at=_now(),
                updated_at=_now(),
            )
            terminal = await get_job(job_id)
            if terminal:
                await publish_progress(terminal)
            return
        items = payload.get("items")
        if items is None:
            items = list(range(max(1, int(job.total_items or 1))))
        total = max(1, len(items))

        completed = 0
        failed: list[dict[str, Any]] = []
        last_progress = 0
        counter_lock = asyncio.Lock()
        checkpoint_lock = asyncio.Lock()
        checkpoint_tasks: list[asyncio.Task] = []

        async def checkpoint(values: dict[str, Any]) -> None:
            """处理checkpoint。"""
            async with checkpoint_lock:
                await _set_job(job_id, **values)

        async def run_item(index: int, item: Any) -> None:
            """执行条目。"""
            nonlocal completed, last_progress
            last_error: Exception | None = None
            for _attempt in range(2):
                try:
                    if self.processor is not None:
                        await self.processor(item, index + 1)
                    last_error = None
                    break
                except Exception as exc:
                    last_error = exc
            async with counter_lock:
                if last_error is None:
                    completed += 1
                else:
                    failed.append(
                        {
                            "itemIndex": index + 1,
                            "pageNum": index + 1,
                            "reason": f"{type(last_error).__name__}: {str(last_error)[:180]}",
                        }
                    )
                processed = completed + len(failed)
                progress = int(100 * processed / total)
                if processed >= total and last_error is not None:
                    progress = 99
                last_progress = max(last_progress, progress)
                checkpoint_tasks.append(
                    asyncio.create_task(
                        checkpoint(
                            {
                                "completed_items": completed,
                                "progress_pct": last_progress,
                                "heartbeat_at": _now(),
                                "updated_at": _now(),
                            }
                        )
                    )
                )
                await _publish_values(job_id, job.session_id, last_progress, "running")

        async def guarded(index: int, item: Any) -> None:
            """处理guarded。"""
            async with self.semaphore:
                await run_item(index, item)

        try:
            await asyncio.gather(*(guarded(index, item) for index, item in enumerate(items)))
            if checkpoint_tasks:
                await asyncio.gather(*checkpoint_tasks, return_exceptions=True)
        except Exception as exc:
            for task in checkpoint_tasks:
                task.cancel()
            await _set_job(
                job_id,
                status="failed",
                error_message=f"{type(exc).__name__}: {str(exc)[:300]}",
                heartbeat_at=_now(),
                updated_at=_now(),
            )
            terminal = await get_job(job_id)
            if terminal:
                await publish_progress(terminal)
            return

        if completed == total:
            status = "succeeded"
            progress = 100
            error_message = None
        elif completed > 0:
            status = "partial"
            progress = max(last_progress, 99)
            error_message = "部分条目失败，已保留成功结果。"
        else:
            status = "failed"
            progress = last_progress
            error_message = "全部条目处理失败。"

        result = {"failedItems": failed} if failed else None
        await _set_job(
            job_id,
            status=status,
            progress_pct=progress,
            completed_items=completed,
            total_items=total,
            heartbeat_at=_now(),
            updated_at=_now(),
            result_json=json.dumps(result, ensure_ascii=False) if result else None,
            error_message=error_message,
        )
        terminal = await get_job(job_id)
        if terminal:
            await publish_progress(terminal)


job_runner = JobRunner()


# ---------------------------------------------------------------------------
# Watchdog, requeue and idempotency
# ---------------------------------------------------------------------------
async def sweep_zombies(now: datetime | None = None) -> int:
    """巡检回收僵尸任务。"""
    moment = now or _now()
    cutoff = moment - timedelta(seconds=settings.job_stale_seconds)
    async with AsyncSessionLocal() as db:
        result = await db.execute(
            update(IngestionJob)
            .where(
                IngestionJob.status == "running",
                IngestionJob.heartbeat_at.is_not(None),
                IngestionJob.heartbeat_at < cutoff,
            )
            .values(
                status="failed",
                error_message="工作进程中断或心跳过期",
                updated_at=moment,
            )
        )
        await db.commit()
        return int(result.rowcount or 0)


async def requeue_queued_jobs(runner: JobRunner | None = None) -> int:
    """重新入队queued后台任务列表。"""
    runner = runner or job_runner
    async with AsyncSessionLocal() as db:
        ids = list(
            (
                await db.execute(
                    select(IngestionJob.id).where(IngestionJob.status == "queued")
                )
            ).scalars()
        )
    submitted = 0
    for job_id in ids:
        if await runner.submit_job(job_id):
            submitted += 1
    return submitted


@dataclass
class IdempotencyDecision:
    outcome: IdempotencyOutcome
    response: dict[str, Any] | None = None


async def resolve_idempotency(
    db,
    *,
    endpoint: str,
    key: str,
    request_hash: str,
) -> IdempotencyDecision:
    """解析定位幂等键。"""
    if key:
        row = await db.get(IdempotencyKey, (key, endpoint))
        if row is not None:
            if row.request_hash != request_hash:
                raise IdempotencyConflictError(
                    "同一 Idempotency-Key 对应的请求内容不同，拒绝复用。"
                )
            return IdempotencyDecision(
                IdempotencyOutcome.HIT, json.loads(row.response_json or "{}")
            )
    row = await db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.endpoint == endpoint,
            IdempotencyKey.request_hash == request_hash,
        ).limit(1)
    )
    if row is not None:
        return IdempotencyDecision(IdempotencyOutcome.HIT, json.loads(row.response_json or "{}"))
    return IdempotencyDecision(IdempotencyOutcome.MISS)


async def reserve_idempotency(
    db,
    *,
    endpoint: str,
    key: str,
    request_hash: str,
    content_dedup: bool = True,
) -> IdempotencyDecision:
    """处理reserve幂等键（Atomically claim a key before any external call or business write.）。"""
    if not key:
        return IdempotencyDecision(IdempotencyOutcome.MISS)

    own = await db.get(IdempotencyKey, (key[:128], endpoint[:128]))
    if own is not None:
        if own.request_hash != request_hash:
            raise IdempotencyConflictError(
                "同一 Idempotency-Key 对应的请求内容不同，拒绝复用。"
            )
        if own.response_json:
            return IdempotencyDecision(
                IdempotencyOutcome.HIT, json.loads(own.response_json or "{}")
            )
        return IdempotencyDecision(IdempotencyOutcome.EXECUTING)

    content = None
    if content_dedup:
        content = await db.scalar(
            select(IdempotencyKey)
            .where(
                IdempotencyKey.endpoint == endpoint[:128],
                IdempotencyKey.request_hash == request_hash,
            )
            .order_by(IdempotencyKey.key.asc())
            .limit(1)
        )
    if content is not None:
        if content.response_json:
            return IdempotencyDecision(
                IdempotencyOutcome.HIT, json.loads(content.response_json or "{}")
            )
        return IdempotencyDecision(IdempotencyOutcome.EXECUTING)

    record = IdempotencyKey(
        key=key[:128],
        endpoint=endpoint[:128],
        request_hash=request_hash,
        response_json="",
    )
    db.add(record)
    try:
        await db.flush()
        return IdempotencyDecision(IdempotencyOutcome.MISS)
    except IntegrityError:
        await db.rollback()

    existing = await db.get(IdempotencyKey, (key[:128], endpoint[:128]))
    if existing is None:
        return IdempotencyDecision(IdempotencyOutcome.MISS)
    if existing.request_hash != request_hash:
        raise IdempotencyConflictError(
            "同一 Idempotency-Key 对应的请求内容不同，拒绝复用。"
        )
    if existing.response_json:
        return IdempotencyDecision(
            IdempotencyOutcome.HIT, json.loads(existing.response_json or "{}")
        )
    return IdempotencyDecision(IdempotencyOutcome.EXECUTING)


async def store_idempotency(
    db,
    *,
    endpoint: str,
    key: str,
    request_hash: str,
    response: dict[str, Any],
) -> None:
    """处理store幂等键。"""
    row = await db.get(IdempotencyKey, (key[:128], endpoint[:128]))
    payload = json.dumps(response, ensure_ascii=False)
    if row is None:
        db.add(
            IdempotencyKey(
                key=key[:128],
                endpoint=endpoint[:128],
                request_hash=request_hash,
                response_json=payload,
            )
        )
    else:
        row.response_json = payload
        row.request_hash = request_hash
    await db.flush()
