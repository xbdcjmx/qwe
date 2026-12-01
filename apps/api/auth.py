"""Local account credentials, email verification codes, profile persistence and server-side sessions."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import re
import secrets
import shutil
import smtplib
import time
import uuid
from collections import OrderedDict, deque
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
from typing import Literal
from urllib.parse import parse_qs

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import Field
from sqlalchemy import Boolean, ForeignKey, Integer, String, delete, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from starlette.datastructures import Headers, MutableHeaders

from config import ScholarPulseError, account_id_ctx, get_settings, settings
from database import (
    account_scope,
    dispose_account_workspace,
    engine,
    legacy_sessions,
    prepare_account_workspace,
)
from schemas import ApiModel

logger = logging.getLogger("scholarpulse.auth")

SESSION_SECONDS = 7 * 24 * 60 * 60
EMAIL_CODE_TTL_SECONDS = 600
EMAIL_CODE_COOLDOWN_SECONDS = 60
EMAIL_CODE_MAX_ATTEMPTS = 5
_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_ACCOUNT = re.compile(r"[a-z0-9][a-z0-9._@+-]{2,79}")
_EMAIL = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$")
_WS_PROTOCOL = "scholarpulse"
_hash_slots = asyncio.Semaphore(4)
_login_attempts: OrderedDict[str, deque[float]] = OrderedDict()
_live_sockets: dict[str, set[asyncio.Event]] = {}

CodePurpose = Literal["register", "login", "reset_password", "bind_email"]


class AuthBase(DeclarativeBase):
    pass


class Account(AuthBase):
    __tablename__ = "accounts"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    username: Mapped[str] = mapped_column(String(120), unique=True)
    email: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    nickname: Mapped[str] = mapped_column(String(80), default="")
    school: Mapped[str] = mapped_column(String(120), default="")
    major: Mapped[str] = mapped_column(String(120), default="")
    grade: Mapped[str] = mapped_column(String(40), default="")
    student_no: Mapped[str] = mapped_column(String(64), default="")
    bio: Mapped[str] = mapped_column(String(300), default="")
    avatar_url: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[int] = mapped_column(Integer, default=lambda: int(time.time()))
    salt: Mapped[str] = mapped_column(String(32))
    password_hash: Mapped[str] = mapped_column(String(64))


class LoginSession(AuthBase):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    media_hash: Mapped[str] = mapped_column(String(64), unique=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[int] = mapped_column(Integer, index=True)


class EmailVerificationCode(AuthBase):
    __tablename__ = "email_verification_codes"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    email: Mapped[str] = mapped_column(String(120), index=True)
    purpose: Mapped[str] = mapped_column(String(24), index=True)
    code_hash: Mapped[str] = mapped_column(String(128))
    expires_at: Mapped[int] = mapped_column(Integer, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    consumed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[int] = mapped_column(Integer, index=True)


class ShareLinkIndex(AuthBase):
    """Cross-workspace lookup table mapping public meeting share tokens to owner workspace."""

    __tablename__ = "share_link_index"
    share_token: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    session_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    expires_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, default=lambda: int(time.time()))


@dataclass(frozen=True)
class Identity:
    account_id: str
    username: str
    token_hash: str
    expires_at: int


identity_ctx: ContextVar[Identity | None] = ContextVar("login_identity", default=None)


class AuthRequired(ScholarPulseError):
    status_code = 401
    error_code = "AUTH_REQUIRED"
    code = "auth_required"
    title = "Authentication required"


class AccountExists(ScholarPulseError):
    status_code = 409
    error_code = "ACCOUNT_EXISTS"
    code = "account_exists"
    title = "Account exists"


class AuthRateLimit(ScholarPulseError):
    status_code = 429
    error_code = "AUTH_RATE_LIMITED"
    code = "auth_rate_limited"
    title = "Too many attempts"
    retry_after = 60


class Credentials(ApiModel):
    email: str | None = Field(default=None, max_length=120)
    username: str | None = Field(default=None, max_length=120)
    # Password whitespace is significant.
    password: str = Field(min_length=1, max_length=128)
    model_config = {**ApiModel.model_config, "str_strip_whitespace": False}


class RegisterIn(ApiModel):
    email: str | None = Field(default=None, max_length=120)
    username: str | None = Field(default=None, max_length=120)
    password: str = Field(min_length=1, max_length=128)
    code: str | None = Field(default=None, max_length=12)
    nickname: str = Field(default="", max_length=80)
    school: str = Field(default="", max_length=120)
    major: str = Field(default="", max_length=120)
    grade: str = Field(default="", max_length=40)
    model_config = {**ApiModel.model_config, "str_strip_whitespace": False}


class SendCodeIn(ApiModel):
    email: str = Field(min_length=3, max_length=120)
    purpose: CodePurpose = "register"


class SendCodeOut(ApiModel):
    sent: bool
    email: str
    purpose: CodePurpose
    delivery: Literal["smtp", "dev_preview"]
    expires_in_sec: int
    cooldown_sec: int
    debug_code: str | None = None


class CodeLoginIn(ApiModel):
    email: str = Field(min_length=3, max_length=120)
    code: str = Field(min_length=4, max_length=12)


class ResetPasswordIn(ApiModel):
    email: str = Field(min_length=3, max_length=120)
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=1, max_length=128)
    model_config = {**ApiModel.model_config, "str_strip_whitespace": False}


class ProfileUpdateIn(ApiModel):
    nickname: str | None = Field(default=None, max_length=80)
    email: str | None = Field(default=None, max_length=120)
    code: str | None = Field(default=None, max_length=12)
    school: str | None = Field(default=None, max_length=120)
    major: str | None = Field(default=None, max_length=120)
    grade: str | None = Field(default=None, max_length=40)
    student_no: str | None = Field(default=None, max_length=64)
    bio: str | None = Field(default=None, max_length=300)
    avatar_url: str | None = Field(default=None, max_length=255)


class AccountOut(ApiModel):
    id: str
    username: str
    email: str | None = None
    email_verified: bool = False
    nickname: str = ""
    school: str = ""
    major: str = ""
    grade: str = ""
    student_no: str = ""
    bio: str = ""
    avatar_url: str = ""


class LoginOut(ApiModel):
    account: AccountOut
    token: str
    media_token: str
    expires_at: datetime


auth_router = APIRouter(prefix="/auth", tags=["auth"])


def _account_out(account: Account) -> AccountOut:
    """内部辅助：处理账号输出模型。"""
    display_email = account.email or (account.username if "@" in (account.username or "") else None)
    return AccountOut(
        id=account.id,
        username=account.username,
        email=display_email,
        email_verified=bool(account.email_verified),
        nickname=account.nickname or "",
        school=account.school or "",
        major=account.major or "",
        grade=account.grade or "",
        student_no=account.student_no or "",
        bio=account.bio or "",
        avatar_url=account.avatar_url or "",
    )


async def _ensure_auth_columns(conn) -> None:
    """内部辅助：确保初始化身份认证columns。"""
    cols = {
        row[1]
        for row in (await conn.execute(text("PRAGMA table_info(accounts)"))).fetchall()
    }
    alter_stmts = {
        "email": "ALTER TABLE accounts ADD COLUMN email VARCHAR(120)",
        "email_verified": "ALTER TABLE accounts ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT 0",
        "nickname": "ALTER TABLE accounts ADD COLUMN nickname VARCHAR(80) NOT NULL DEFAULT ''",
        "school": "ALTER TABLE accounts ADD COLUMN school VARCHAR(120) NOT NULL DEFAULT ''",
        "major": "ALTER TABLE accounts ADD COLUMN major VARCHAR(120) NOT NULL DEFAULT ''",
        "grade": "ALTER TABLE accounts ADD COLUMN grade VARCHAR(40) NOT NULL DEFAULT ''",
        "student_no": "ALTER TABLE accounts ADD COLUMN student_no VARCHAR(64) NOT NULL DEFAULT ''",
        "bio": "ALTER TABLE accounts ADD COLUMN bio VARCHAR(300) NOT NULL DEFAULT ''",
        "avatar_url": "ALTER TABLE accounts ADD COLUMN avatar_url VARCHAR(255) NOT NULL DEFAULT ''",
        "updated_at": "ALTER TABLE accounts ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0",
    }
    for col, stmt in alter_stmts.items():
        if col not in cols:
            await conn.execute(text(stmt))
    await conn.execute(
        text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_accounts_email_unique "
            "ON accounts(email) WHERE email IS NOT NULL"
        )
    )
    await conn.execute(
        text(
            "UPDATE accounts SET email = username "
            "WHERE email IS NULL AND username LIKE '%@%'"
        )
    )


async def initialize_auth() -> None:
    """初始化身份认证。"""
    global _hash_slots
    _hash_slots = asyncio.Semaphore(4)
    _login_attempts.clear()
    now = int(time.time())
    async with engine.begin() as conn:
        await conn.run_sync(AuthBase.metadata.create_all)
        await _ensure_auth_columns(conn)
    async with legacy_sessions() as db:
        await db.execute(delete(LoginSession).where(LoginSession.expires_at <= now))
        await db.execute(
            delete(EmailVerificationCode).where(
                (EmailVerificationCode.expires_at <= now)
                | (EmailVerificationCode.consumed.is_(True))
            )
        )
        await db.commit()


async def account_ids() -> list[str]:
    """处理账号ids。"""
    async with legacy_sessions() as db:
        return list((await db.scalars(select(Account.id))).all())


async def register_meeting_share_token(
    share_token: str,
    session_id: str,
    account_id: str | None = None,
    expires_at: int | None = None,
) -> None:
    """注册小组会议分享协作Token。"""
    resolved_account = account_id if account_id is not None else account_id_ctx.get()
    async with legacy_sessions() as db:
        row = await db.get(ShareLinkIndex, share_token)
        if row is None:
            row = ShareLinkIndex(
                share_token=share_token,
                account_id=resolved_account,
                session_id=session_id,
                is_active=True,
                expires_at=expires_at,
                created_at=int(time.time()),
            )
            db.add(row)
        else:
            row.account_id = resolved_account
            row.session_id = session_id
            row.is_active = True
            row.expires_at = expires_at
        await db.commit()


async def revoke_meeting_share_token(share_token: str) -> None:
    """撤销小组会议分享协作Token。"""
    async with legacy_sessions() as db:
        row = await db.get(ShareLinkIndex, share_token)
        if row is not None:
            row.is_active = False
            await db.commit()


async def resolve_meeting_share_token(share_token: str) -> ShareLinkIndex | None:
    """解析定位小组会议分享协作Token。"""
    clean = (share_token or "").strip()
    if not clean or len(clean) < 12 or len(clean) > 64:
        return None
    now = int(time.time())
    async with legacy_sessions() as db:
        row = await db.get(ShareLinkIndex, clean)
        if row is None or not row.is_active:
            return None
        if row.expires_at is not None and row.expires_at <= now:
            return None
        return row


async def _password_hash(password: str, salt: str) -> str:
    """内部辅助：处理密码计算哈希。"""
    async with _hash_slots:
        digest = await asyncio.to_thread(
            hashlib.pbkdf2_hmac, "sha256", password.encode(), bytes.fromhex(salt), 600_000,
        )
    return digest.hex()


def _token_hash(token: str) -> str:
    """内部辅助：处理Token计算哈希。"""
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def _check_rate_limit(client: str) -> None:
    """内部辅助：检查ratelimit。"""
    now = time.monotonic()
    while _login_attempts:
        oldest = next(iter(_login_attempts))
        attempts = _login_attempts[oldest]
        if attempts[-1] > now - 60:
            break
        _login_attempts.popitem(last=False)
    attempts = _login_attempts.setdefault(client, deque())
    while attempts and attempts[0] <= now - 60:
        attempts.popleft()
    if len(attempts) >= 12:
        raise AuthRateLimit("登录尝试过于频繁，请稍后重试。")
    attempts.append(now)
    _login_attempts.move_to_end(client)
    if len(_login_attempts) > 4096:
        _login_attempts.popitem(last=False)


async def _start_session(db, account: Account) -> LoginOut:
    """内部辅助：启动课堂实录。"""
    token = secrets.token_urlsafe(32)
    media_token = secrets.token_urlsafe(32)
    expires = int(time.time()) + SESSION_SECONDS
    db.add(LoginSession(
        account_id=account.id,
        token_hash=_token_hash(token),
        media_hash=_token_hash(media_token),
        expires_at=expires,
    ))
    await db.commit()
    return LoginOut(
        account=_account_out(account),
        token=token,
        media_token=media_token,
        expires_at=datetime.fromtimestamp(expires, timezone.utc),
    )


def _normalize_email(raw: str) -> str:
    """内部辅助：规范化邮箱。"""
    from config import ValidationError

    email = raw.strip().casefold()
    if len(email) > 120 or not _EMAIL.fullmatch(email):
        raise ValidationError("请输入有效的邮箱地址。")
    return email


def _code_digest(salt: str, email: str, purpose: str, code: str) -> str:
    """内部辅助：处理验证码学习周报摘要。"""
    payload = f"{salt}:{email}:{purpose}:{code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _make_code_hash(email: str, purpose: str, code: str) -> str:
    """内部辅助：生成验证码计算哈希。"""
    salt = secrets.token_hex(8)
    return f"{salt}:{_code_digest(salt, email, purpose, code)}"


def _verify_code_hash(stored: str, email: str, purpose: str, code: str) -> bool:
    """内部辅助：验证验证码计算哈希。"""
    if ":" not in stored:
        return False
    salt, expected = stored.split(":", 1)
    actual = _code_digest(salt, email, purpose, code)
    return hmac.compare_digest(actual, expected)


def _send_smtp_email_sync(to_email: str, code: str, purpose: CodePurpose) -> None:
    """内部辅助：发送smtp邮箱同步。"""
    purpose_labels = {
        "register": "注册账号",
        "login": "邮箱登录",
        "reset_password": "重置密码",
        "bind_email": "绑定邮箱",
    }
    action = purpose_labels.get(purpose, "身份验证")
    msg = EmailMessage()
    from_addr = (settings.smtp_from_email or settings.smtp_user or "").strip()
    from_name = (settings.smtp_from_name or "ScholarPulse").strip()
    msg["Subject"] = f"【{from_name}】{action}验证码：{code}"
    msg["From"] = f"{from_name} <{from_addr}>"
    msg["To"] = to_email
    msg.set_content(
        f"您好！\n\n"
        f"您正在通过邮箱进行「{action}」，验证码为：{code}\n"
        f"验证码 10 分钟内有效，请勿泄露给他人。\n\n"
        f"如非本人操作，请忽略此邮件。\n"
        f"—— {from_name}"
    )

    host = (settings.smtp_host or "").strip()
    port = int(settings.smtp_port or 465)
    user = (settings.smtp_user or "").strip()
    password = (settings.smtp_password or "").strip()

    if settings.smtp_use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=15) as server:
            server.login(user, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            if settings.smtp_use_starttls:
                server.starttls()
            server.login(user, password)
            server.send_message(msg)


async def _dispatch_email_code(to_email: str, code: str, purpose: CodePurpose) -> Literal["smtp", "dev_preview"]:
    """内部辅助：分发邮箱验证码。"""
    if settings.smtp_configured:
        try:
            await asyncio.to_thread(_send_smtp_email_sync, to_email, code, purpose)
            return "smtp"
        except Exception as exc:
            logger.exception("SMTP send failed for %s", to_email)
            raise ScholarPulseError(
                f"邮件验证码发送失败：{exc}",
                hint="请检查服务器 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD 配置。",
            ) from exc
    logger.info("[dev-preview] Email verification code for %s (%s): %s", to_email, purpose, code)
    return "dev_preview"


async def _consume_email_code(db, email: str, purpose: CodePurpose, code: str) -> None:
    """内部辅助：核销消费邮箱验证码。"""
    from config import ValidationError

    cleaned = code.strip()
    if not cleaned:
        raise ValidationError("请输入 6 位邮箱验证码。")
    now = int(time.time())
    record = await db.scalar(
        select(EmailVerificationCode)
        .where(
            EmailVerificationCode.email == email,
            EmailVerificationCode.purpose == purpose,
            EmailVerificationCode.consumed.is_(False),
            EmailVerificationCode.expires_at > now,
        )
        .order_by(EmailVerificationCode.created_at.desc())
        .limit(1)
    )
    if record is None or record.attempts >= EMAIL_CODE_MAX_ATTEMPTS:
        raise ValidationError("邮箱验证码已过期或不存在，请重新获取。")
    if not _verify_code_hash(record.code_hash, email, purpose, cleaned):
        record.attempts += 1
        if record.attempts >= EMAIL_CODE_MAX_ATTEMPTS:
            record.consumed = True
        await db.commit()
        raise ValidationError("邮箱验证码不正确，请核对后重试。")
    record.consumed = True


@auth_router.post("/send-code", response_model=SendCodeOut)
async def send_email_code(payload: SendCodeIn, request: Request) -> SendCodeOut:
    """发送邮箱验证码（生产环境未配置 SMTP 时拒绝向公网回显明文调试验证码）。"""
    from config import ConfigurationError, ValidationError

    client_host = (request.client.host if request.client else "") or ""
    forwarded_for = (request.headers.get("x-forwarded-for") or "").strip()
    real_ip = (request.headers.get("x-real-ip") or "").strip()
    is_loopback = (
        not forwarded_for
        and not real_ip
        and client_host in {"127.0.0.1", "::1", "localhost", "testclient"}
    )
    if not settings.smtp_configured and not (settings.allow_dev_code_preview or is_loopback):
        raise ConfigurationError(
            "服务端尚未配置 SMTP 邮件通道，已拒绝向非本机客户端回显验证码。",
            hint="请在服务器环境变量中配置 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD。",
        )

    email = _normalize_email(payload.email)
    purpose: CodePurpose = payload.purpose
    now = int(time.time())

    async with legacy_sessions() as db:
        existing = await db.scalar(
            select(Account).where(or_(Account.email == email, Account.username == email))
        )
        if purpose == "register" and existing is not None:
            raise AccountExists("该邮箱已注册，请直接登录。")
        if purpose == "bind_email" and existing is not None:
            raise AccountExists("该邮箱已被其他账号绑定。")
        if purpose in {"login", "reset_password"} and existing is None:
            raise ValidationError("该邮箱尚未注册，请先使用邮箱注册账号。")

        latest = await db.scalar(
            select(EmailVerificationCode)
            .where(
                EmailVerificationCode.email == email,
                EmailVerificationCode.purpose == purpose,
                EmailVerificationCode.consumed.is_(False),
            )
            .order_by(EmailVerificationCode.created_at.desc())
            .limit(1)
        )
        if latest is not None and (now - latest.created_at) < EMAIL_CODE_COOLDOWN_SECONDS:
            wait_sec = EMAIL_CODE_COOLDOWN_SECONDS - (now - latest.created_at)
            raise AuthRateLimit(f"验证码发送过于频繁，请在 {wait_sec} 秒后再试。")

    code = f"{secrets.randbelow(1_000_000):06d}"
    delivery = await _dispatch_email_code(email, code, purpose)

    async with legacy_sessions() as db:
        await db.execute(
            delete(EmailVerificationCode).where(
                EmailVerificationCode.email == email,
                EmailVerificationCode.purpose == purpose,
                EmailVerificationCode.expires_at <= now,
            )
        )
        db.add(
            EmailVerificationCode(
                id=uuid.uuid4().hex,
                email=email,
                purpose=purpose,
                code_hash=_make_code_hash(email, purpose, code),
                expires_at=now + EMAIL_CODE_TTL_SECONDS,
                attempts=0,
                consumed=False,
                created_at=now,
            )
        )
        await db.commit()

    return SendCodeOut(
        sent=True,
        email=email,
        purpose=purpose,
        delivery=delivery,
        expires_in_sec=EMAIL_CODE_TTL_SECONDS,
        cooldown_sec=EMAIL_CODE_COOLDOWN_SECONDS,
        debug_code=code if delivery == "dev_preview" else None,
    )


@auth_router.post("/register", response_model=LoginOut, status_code=201)
async def register(payload: RegisterIn) -> LoginOut:
    """接口 POST /register：注册register。"""
    from config import ValidationError

    raw_email = (payload.email or "").strip()
    raw_user = (payload.username or "").strip()

    email: str | None = None
    if raw_email:
        email = _normalize_email(raw_email)
        username = email
    elif raw_user:
        if "@" in raw_user:
            email = _normalize_email(raw_user)
            username = email
        else:
            username = raw_user.casefold()
            if not _ACCOUNT.fullmatch(username):
                raise ValidationError("请输入有效的邮箱地址。")
    else:
        raise ValidationError("请填写注册邮箱。")

    if len(payload.password) < 8:
        raise ValidationError("密码至少需要 8 个字符。")
    if settings.auth_require_email_code and not (payload.code and payload.code.strip()):
        raise ValidationError("当前服务要求邮箱验证码验证，请先获取并输入验证码。")

    salt = secrets.token_hex(16)
    pwd_hash = await _password_hash(payload.password, salt)
    now = int(time.time())
    default_nickname = payload.nickname.strip() or (email.split("@", 1)[0] if email else username)

    async with legacy_sessions() as db:
        email_verified = False
        if payload.code and payload.code.strip():
            if not email:
                raise ValidationError("仅邮箱注册支持验证码验证。")
            await _consume_email_code(db, email, "register", payload.code)
            email_verified = True

        account = Account(
            id=uuid.uuid4().hex,
            username=username,
            email=email,
            email_verified=email_verified,
            nickname=default_nickname[:80],
            school=payload.school.strip()[:120],
            major=payload.major.strip()[:120],
            grade=payload.grade.strip()[:40],
            updated_at=now,
            salt=salt,
            password_hash=pwd_hash,
        )
        db.add(account)
        try:
            await db.flush()
        except IntegrityError as exc:
            raise AccountExists("该邮箱已注册，请直接登录。") from exc
        return await _start_session(db, account)


@auth_router.post("/login", response_model=LoginOut)
async def login(payload: Credentials) -> LoginOut:
    """接口 POST /login：登录login。"""
    identifier = (payload.email or payload.username or "").strip().casefold()
    if not identifier:
        raise AuthRequired("请输入登录邮箱。")
    async with legacy_sessions() as db:
        account = await db.scalar(
            select(Account).where(or_(Account.email == identifier, Account.username == identifier))
        )
    digest = await _password_hash(payload.password, account.salt if account else "0" * 32)
    if account is None or not hmac.compare_digest(digest, account.password_hash):
        raise AuthRequired("邮箱或密码错误。")
    async with legacy_sessions() as db:
        return await _start_session(db, account)


@auth_router.post("/login-code", response_model=LoginOut)
async def login_with_code(payload: CodeLoginIn) -> LoginOut:
    """接口 POST /login-code：登录验证码。"""
    email = _normalize_email(payload.email)
    async with legacy_sessions() as db:
        await _consume_email_code(db, email, "login", payload.code)
        account = await db.scalar(
            select(Account).where(or_(Account.email == email, Account.username == email))
        )
        if account is None:
            raise AuthRequired("该邮箱尚未注册，请先注册账号。")
        account.email = email
        account.email_verified = True
        account.updated_at = int(time.time())
        return await _start_session(db, account)


@auth_router.post("/reset-password")
async def reset_password(payload: ResetPasswordIn) -> dict[str, bool]:
    """接口 POST /reset-password：重置密码。"""
    from config import ValidationError

    email = _normalize_email(payload.email)
    if len(payload.new_password) < 8:
        raise ValidationError("新密码至少需要 8 个字符。")
    async with legacy_sessions() as db:
        await _consume_email_code(db, email, "reset_password", payload.code)
        account = await db.scalar(
            select(Account).where(or_(Account.email == email, Account.username == email))
        )
        if account is None:
            raise AuthRequired("该邮箱尚未注册。")
        salt = secrets.token_hex(16)
        account.salt = salt
        account.password_hash = await _password_hash(payload.new_password, salt)
        account.email = email
        account.email_verified = True
        account.updated_at = int(time.time())
        revoked_hashes = list(
            (
                await db.scalars(
                    select(LoginSession.token_hash).where(LoginSession.account_id == account.id)
                )
            ).all()
        )
        await db.execute(delete(LoginSession).where(LoginSession.account_id == account.id))
        await db.commit()
    for tok_hash in revoked_hashes:
        for connection in _live_sockets.get(tok_hash, ()):
            connection.set()
    return {"reset": True}


@auth_router.get("/me", response_model=AccountOut)
async def me() -> AccountOut:
    """接口 GET /me：处理me。"""
    identity = identity_ctx.get()
    if identity is None:
        raise AuthRequired("请先登录。")
    async with legacy_sessions() as db:
        account = await db.get(Account, identity.account_id)
    if account is None:
        raise AuthRequired("账号不存在或已失效，请重新登录。")
    return _account_out(account)


@auth_router.get("/profile", response_model=AccountOut)
async def get_profile() -> AccountOut:
    """接口 GET /profile：获取个人资料。"""
    return await me()


@auth_router.put("/profile", response_model=AccountOut)
async def update_profile(payload: ProfileUpdateIn) -> AccountOut:
    """接口 PUT /profile：更新个人资料。"""
    from config import ValidationError

    identity = identity_ctx.get()
    if identity is None:
        raise AuthRequired("请先登录。")

    async with legacy_sessions() as db:
        account = await db.get(Account, identity.account_id)
        if account is None:
            raise AuthRequired("账号不存在，请重新登录。")

        if payload.nickname is not None:
            account.nickname = payload.nickname.strip()[:80]
        if payload.school is not None:
            account.school = payload.school.strip()[:120]
        if payload.major is not None:
            account.major = payload.major.strip()[:120]
        if payload.grade is not None:
            account.grade = payload.grade.strip()[:40]
        if payload.student_no is not None:
            account.student_no = payload.student_no.strip()[:64]
        if payload.bio is not None:
            account.bio = payload.bio.strip()[:300]
        if payload.avatar_url is not None:
            account.avatar_url = payload.avatar_url.strip()[:255]

        if payload.email is not None:
            next_email = _normalize_email(payload.email)
            current_email = (account.email or "").strip().casefold()
            if next_email != current_email or not account.email_verified:
                conflict = await db.scalar(
                    select(Account).where(
                        or_(Account.email == next_email, Account.username == next_email),
                        Account.id != account.id,
                    )
                )
                if conflict is not None:
                    raise AccountExists("该邮箱已被其他账号使用。")
                if payload.code and payload.code.strip():
                    await _consume_email_code(db, next_email, "bind_email", payload.code)
                    account.email_verified = True
                elif settings.auth_require_email_code:
                    raise ValidationError("绑定或更换邮箱需要填写邮箱验证码。")
                elif next_email != current_email:
                    account.email_verified = False
                account.email = next_email
                if "@" in (account.username or ""):
                    account.username = next_email

        account.updated_at = int(time.time())
        await db.commit()
        await db.refresh(account)
        return _account_out(account)


@auth_router.post("/logout", status_code=204)
async def logout() -> Response:
    """接口 POST /logout：登出logout。"""
    identity = identity_ctx.get()
    if identity is not None:
        async with legacy_sessions() as db:
            await db.execute(delete(LoginSession).where(LoginSession.token_hash == identity.token_hash))
            await db.commit()
        for connection in _live_sockets.get(identity.token_hash, ()):
            connection.set()
    return Response(status_code=204)


@auth_router.delete("/account")
async def delete_current_account() -> dict[str, object]:
    """接口 DELETE /account：删除current账号（Permanently delete the authenticated account, revoke all sessions, and purge workspace ...）。"""
    identity = identity_ctx.get()
    if identity is None:
        raise AuthRequired("请先登录后再注销账号。")
    account_id = identity.account_id
    token_hashes: list[str] = []
    async with legacy_sessions() as db:
        account = await db.get(Account, account_id)
        token_hashes = list(
            (
                await db.scalars(
                    select(LoginSession.token_hash).where(LoginSession.account_id == account_id)
                )
            ).all()
        )
        await db.execute(delete(LoginSession).where(LoginSession.account_id == account_id))
        await db.execute(delete(ShareLinkIndex).where(ShareLinkIndex.account_id == account_id))
        if account is not None and account.email:
            await db.execute(
                delete(EmailVerificationCode).where(EmailVerificationCode.email == account.email)
            )
        if account is not None:
            await db.delete(account)
        await db.commit()

    for th in token_hashes:
        for connection in list(_live_sockets.get(th, ())):
            connection.set()

    await dispose_account_workspace(account_id)

    try:
        accounts_base = get_settings().accounts_path.resolve()
        account_root = (accounts_base / uuid.UUID(account_id).hex).resolve()
        if account_root.parent == accounts_base and account_root.exists():
            await asyncio.to_thread(shutil.rmtree, account_root, True)
    except Exception:
        logger.warning("Failed to completely remove workspace dir for account %s", account_id)

    return {"deleted": True, "accountId": account_id}


async def _identify(token: str, *, media: bool) -> Identity | None:
    """内部辅助：处理identify。"""
    if not _TOKEN.fullmatch(token):
        return None
    verifier = LoginSession.media_hash if media else LoginSession.token_hash
    async with legacy_sessions() as db:
        row = (await db.execute(
            select(LoginSession, Account.username)
            .join(Account, Account.id == LoginSession.account_id)
            .where(verifier == _token_hash(token), LoginSession.expires_at > int(time.time()))
        )).one_or_none()
    if row is None:
        return None
    session, username = row
    return Identity(session.account_id, username, session.token_hash, session.expires_at)


class AccountMiddleware:
    def __init__(self, app):
        """初始化实例状态与内部属性。"""
        self.app = app

    async def __call__(self, scope, receive, send):
        """实现可调用对象入口，拦截并处理调用流程。"""
        kind = scope["type"]
        if kind not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "")
        media_path = path.startswith("/media/")
        suffix = None
        for prefix in ("/api/v1", settings.api_prefix):
            if path == prefix or path.startswith(f"{prefix}/"):
                suffix = path[len(prefix):]
                break
        if suffix is None and not media_path and not path.startswith("/ws/"):
            await self.app(scope, receive, send)
            return

        async def private_send(message):
            """处理private发送。"""
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "private, no-store"
                headers["Referrer-Policy"] = "no-referrer"
            await send(message)

        headers = Headers(scope=scope)
        public_health = (
            kind == "http"
            and scope.get("method") in {"GET", "HEAD"}
            and (suffix == "/health" or (suffix is not None and suffix.startswith("/app/update/")))
        )
        if public_health and not headers.get("authorization"):
            await self.app(scope, receive, send)
            return

        # Public token-scoped meeting collaboration share links (no login required for teammates)
        if kind == "http" and suffix and suffix.startswith("/share/meetings/"):
            rest = suffix[len("/share/meetings/"):]
            share_token = rest.split("/", 1)[0]
            share_row = await resolve_meeting_share_token(share_token)
            if share_row is None:
                await JSONResponse(
                    {"detail": "该会议分享链接不存在或已被主理人关闭。", "errorCode": "NOT_FOUND"},
                    status_code=404,
                )(scope, receive, private_send)
                return
            if share_row.account_id:
                await prepare_account_workspace(share_row.account_id)
                with account_scope(share_row.account_id):
                    await self.app(scope, receive, private_send)
            else:
                await self.app(scope, receive, private_send)
            return
        client = (scope.get("client") or ("unknown", 0))[0]
        if (
            kind == "http"
            and scope.get("method") == "POST"
            and suffix in {
                "/auth/login",
                "/auth/login-code",
                "/auth/register",
                "/auth/send-code",
                "/auth/reset-password",
            }
        ):
            try:
                _check_rate_limit(client)
            except AuthRateLimit as exc:
                await JSONResponse(
                    {"detail": exc.message, "errorCode": exc.error_code}, status_code=429,
                    headers={"Retry-After": "60"},
                )(scope, receive, private_send)
                return
            await self.app(scope, receive, private_send)
            return

        authorization = headers.get("authorization", "")
        token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""
        use_media_token = False
        is_portal_proxy = suffix == "/import/portal-proxy"
        if not token and (is_portal_proxy or (media_path and scope.get("method") in {"GET", "HEAD"})):
            token = parse_qs(scope.get("query_string", b"").decode("latin-1")).get("mediaToken", [""])[0]
            use_media_token = bool(token)
        protocols = scope.get("subprotocols", [])
        if kind == "websocket" and not token and _WS_PROTOCOL in protocols:
            token = next((p for p in protocols if _TOKEN.fullmatch(p)), "")
        origin = headers.get("origin")
        if kind == "websocket" and origin and origin not in settings.cors_origin_list:
            await send({"type": "websocket.close", "code": 1008})
            return

        identity = await _identify(token, media=use_media_token) if token else None
        if identity is None:
            if public_health or (
                settings.allow_legacy_access and not (token or authorization) and client in {"127.0.0.1", "::1"}
            ):
                await self.app(scope, receive, send)
            elif kind == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await JSONResponse(
                    {"detail": "请登录后访问，或重新登录。", "errorCode": "AUTH_REQUIRED"},
                    status_code=401, headers={"WWW-Authenticate": "Bearer"},
                )(scope, receive, private_send)
            return
        await prepare_account_workspace(identity.account_id)
        identity_token = identity_ctx.set(identity)
        try:
            with account_scope(identity.account_id):
                if kind == "websocket":
                    await self._serve_websocket(scope, receive, send, identity)
                else:
                    await self.app(scope, receive, private_send)
        finally:
            identity_ctx.reset(identity_token)

    async def _serve_websocket(self, scope, receive, send, identity: Identity) -> None:
        """内部辅助：处理serveWebSocket连接。"""
        revoked = asyncio.Event()
        connections = _live_sockets.setdefault(identity.token_hash, set())
        connections.add(revoked)
        revoke_task = asyncio.create_task(revoked.wait())
        is_closed = False

        async def send_message(message):
            """发送消息。"""
            nonlocal is_closed
            if is_closed:
                return
            if message["type"] == "websocket.accept" and _WS_PROTOCOL in scope.get("subprotocols", []):
                message = {**message, "subprotocol": _WS_PROTOCOL}
            if message["type"] == "websocket.close":
                is_closed = True
            await send(message)

        async def receive_message():
            """处理receive消息。"""
            incoming = asyncio.create_task(receive())
            try:
                done, _ = await asyncio.wait(
                    (incoming, revoke_task), return_when=asyncio.FIRST_COMPLETED,
                    timeout=max(0, identity.expires_at - time.time()),
                )
                if incoming in done and not revoked.is_set():
                    return incoming.result()
            finally:
                if not incoming.done():
                    incoming.cancel()
            await send_message({"type": "websocket.close", "code": 1008})
            return {"type": "websocket.disconnect", "code": 1008}

        try:
            async with legacy_sessions() as db:
                if await db.get(LoginSession, identity.token_hash) is None:
                    revoked.set()
            await self.app(scope, receive_message, send_message)
        finally:
            revoke_task.cancel()
            connections.discard(revoked)
            if not connections:
                _live_sockets.pop(identity.token_hash, None)


def authenticated_sync_user(legacy_user: str) -> str:
    """处理authenticated同步user。"""
    return account_id_ctx.get() or legacy_user
