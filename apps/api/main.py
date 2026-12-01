"""Flat FastAPI application entrypoint.

Wires the single routes module under both canonical and legacy prefixes, adds a
pure-ASGI request-id/access-log middleware, and returns RFC 7807 problem bodies.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.datastructures import MutableHeaders

from config import (
    NotFoundError,
    ScholarPulseError,
    request_id_ctx,
    safe_storage_path,
    settings,
)
from auth import AccountMiddleware, account_ids, auth_router, initialize_auth
from database import account_scope, active_account_ids, dispose_db, ensure_schema, load_runtime_settings, prepare_account_workspace
from jobs_and_sync import job_runner, requeue_queued_jobs, sweep_zombies
from schemas import ProblemDetail, ProblemError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("scholarpulse")
access_logger = logging.getLogger("scholarpulse.access")


class RedactMediaQuery(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        """过滤filter。"""
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str) and args[2].startswith("/media/"):
            record.args = (*args[:2], args[2].split("?", 1)[0], *args[3:])
        return True


logging.getLogger("uvicorn.access").addFilter(RedactMediaQuery())

CANONICAL_API_PREFIX = "/api/v1"


class RequestContextMiddleware:
    """Pure ASGI middleware: request id, response header and one-line JSON log."""

    def __init__(self, app):
        """初始化实例状态与内部属性。"""
        self.app = app

    async def __call__(self, scope, receive, send):
        """实现可调用对象入口，拦截并处理调用流程。"""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_id = b""
        for header_name, header_value in scope.get("headers") or []:
            if header_name == b"x-request-id":
                raw_id = header_value
                break
        raw_id = raw_id.decode("latin-1").strip()
        request_id = (raw_id or uuid.uuid4().hex)[:128]
        token = request_id_ctx.set(request_id)
        started = time.perf_counter()
        status_code = 500

        req_path = str(scope.get("path", ""))

        async def send_wrapper(message):
            """发送wrapper。"""
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                response_headers = MutableHeaders(scope=message)
                response_headers["X-Request-ID"] = request_id
                response_headers.setdefault("X-Content-Type-Options", "nosniff")
                response_headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
                response_headers.setdefault("Permissions-Policy", "geolocation=(), payment=()")
                if "/import/portal-proxy" not in req_path:
                    response_headers.setdefault("X-Frame-Options", "DENY")
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            payload = json.dumps(
                {
                    "ts": datetime.now(timezone.utc).isoformat(),
                    "level": "INFO",
                    "requestId": request_id,
                    "method": scope.get("method", ""),
                    "path": scope.get("path", ""),
                    "status": status_code,
                    "durationMs": duration_ms,
                },
                ensure_ascii=False,
            )
            # Emit the access log off the event loop so stream I/O from many
            # concurrent responses does not serialize request completion;
            # awaiting keeps record ordering and caplog visibility deterministic.
            await asyncio.to_thread(access_logger.info, payload)
            request_id_ctx.reset(token)


def _request_id() -> str:
    """内部辅助：处理请求id。"""
    return request_id_ctx.get() or uuid.uuid4().hex


def _problem_response(
    *,
    status: int,
    title: str,
    detail: str,
    error_code: str,
    legacy_code: str,
    hint: str | None = None,
    request_id: str,
    path: str,
    retry_after: int | None = None,
) -> JSONResponse:
    """内部辅助：处理RFC7807问题详情响应。"""
    problem = ProblemDetail(
        type="about:blank",
        title=title,
        status=status,
        detail=detail,
        error_code=error_code,  # type: ignore[arg-type]
        request_id=request_id,
        error=ProblemError(code=legacy_code, message=detail, hint=hint, path=path),
        code=legacy_code,
        message=detail,
        hint=hint,
        path=path,
    )
    headers = {"X-Request-ID": request_id}
    if retry_after is not None:
        headers["Retry-After"] = str(retry_after)
    return JSONResponse(
        status_code=status,
        content=problem.model_dump(by_alias=True),
        media_type="application/problem+json",
        headers=headers,
    )


_watchdog_task: asyncio.Task | None = None


async def _watchdog_loop() -> None:
    """内部辅助：处理任务看门狗loop。"""
    while True:
        await asyncio.sleep(settings.job_watchdog_interval_s)
        try:
            swept = await sweep_zombies()
            if swept:
                logger.warning("Swept %s stale running job(s).", swept)
            for account_id in active_account_ids():
                with account_scope(account_id):
                    await sweep_zombies()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Job watchdog sweep failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """处理应用生命周期。"""
    global _watchdog_task
    settings.ensure_directories()
    schema = await ensure_schema()
    await initialize_auth()
    await load_runtime_settings()
    await sweep_zombies()
    await requeue_queued_jobs(job_runner)
    for account_id in await account_ids():
        if (settings.accounts_path / account_id / "workspace.db").is_file():
            await prepare_account_workspace(account_id)
            with account_scope(account_id):
                await sweep_zombies()
                await requeue_queued_jobs(job_runner)
    if _watchdog_task is not None:
        _watchdog_task.cancel()
        await asyncio.gather(_watchdog_task, return_exceptions=True)
    _watchdog_task = asyncio.create_task(_watchdog_loop())
    logger.info(
        "ScholarPulse API ready | db=%s chroma=%s fts=%s",
        settings.database_url.split("://", 1)[0],
        settings.chroma_path,
        schema.get("ftsAvailable"),
    )
    if not settings.deepseek_configured:
        logger.warning("DEEPSEEK_API_KEY missing - reasoning features will fail loudly.")
    if not settings.dashscope_configured:
        logger.warning("DASHSCOPE_API_KEY missing - ASR/vision features will fail loudly.")
    yield
    if _watchdog_task is not None:
        _watchdog_task.cancel()
        await asyncio.gather(_watchdog_task, return_exceptions=True)
    await job_runner.reset()
    await dispose_db()


def create_app() -> FastAPI:
    """创建FastAPI应用。"""
    from routes import router, ws_router

    settings.ensure_directories()
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Multimodal spatiotemporal verifiable learning engine",
        docs_url="/docs" if settings.enable_api_docs else None,
        redoc_url="/redoc" if settings.enable_api_docs else None,
        openapi_url="/openapi.json" if settings.enable_api_docs else None,
        lifespan=lifespan,
    )
    app.add_middleware(AccountMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID", "X-Idempotent-Replay", "Retry-After"],
    )
    app.add_middleware(RequestContextMiddleware)

    app.include_router(router, prefix=CANONICAL_API_PREFIX)
    app.include_router(router, prefix=settings.api_prefix, include_in_schema=False)
    app.include_router(auth_router, prefix=CANONICAL_API_PREFIX)
    app.include_router(auth_router, prefix=settings.api_prefix, include_in_schema=False)
    app.include_router(ws_router)

    @app.api_route("/media/{relative:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def read_media(relative: str):
        """接口 API_ROUTE /media/{relative:path}：读取媒体文件。"""
        file = safe_storage_path(settings.storage_path, relative)
        if not file.is_file():
            raise NotFoundError("媒体文件不存在。")
        return FileResponse(file, headers={"X-Content-Type-Options": "nosniff"})

    @app.exception_handler(ScholarPulseError)
    async def domain_error_handler(request: Request, exc: ScholarPulseError) -> JSONResponse:
        """全局异常处理：处理domain错误响应handler。"""
        return _problem_response(
            status=exc.status_code,
            title=exc.title,
            detail=exc.message,
            error_code=exc.error_code,
            legacy_code=exc.code,
            hint=exc.hint,
            request_id=_request_id(),
            path=request.url.path,
            retry_after=exc.retry_after,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        """全局异常处理：处理validation错误响应handler。"""
        return _problem_response(
            status=422,
            title="Validation failed",
            detail="请求参数校验失败。",
            error_code="VALIDATION_FAILED",
            legacy_code="validation_error",
            request_id=_request_id(),
            path=request.url.path,
        )

    @app.exception_handler(Exception)
    async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
        """全局异常处理：处理unhandled错误响应handler。"""
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return _problem_response(
            status=500,
            title="Internal Server Error",
            detail="服务器内部错误，请稍后重试。",
            error_code="INTERNAL_ERROR",
            legacy_code="internal_error",
            request_id=_request_id(),
            path=request.url.path,
        )

    @app.get("/")
    async def root() -> dict:
        """返回服务端基础状态、版本号与健康检查入口。"""
        payload = {
            "app": settings.app_name,
            "version": settings.app_version,
            "health": f"{CANONICAL_API_PREFIX}/health",
            "time": datetime.now(timezone.utc).isoformat(),
        }
        if settings.enable_api_docs:
            payload["docs"] = "/docs"
        return payload

    return app


app = create_app()
