"""Unified model gateway, ASR integration and vision wrappers.

Phase 1 keeps the Phase 0 call semantics: no mocked outputs, strict JSON
validation, and missing credentials raise ``ConfigurationError``.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import math
import os
import queue
import random
import re
import struct
import subprocess
import threading
import time
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Literal

import httpx
from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AsyncOpenAI,
    RateLimitError,
)
from pydantic import BaseModel, Field, ValidationError
from tenacity import AsyncRetrying, retry_if_exception, stop_after_attempt, wait_exponential_jitter

from config import (
    CircuitOpenError,
    ConfigurationError,
    ModelCallError,
    ModelOutputError,
    StreamInterruptedError,
    UpstreamRateLimitError,
    account_id_ctx,
    request_id_ctx,
    settings,
)
from database import ApiTelemetry, AsyncSessionLocal

logger = logging.getLogger("scholarpulse.gateway")


# ---------------------------------------------------------------------------
# Result types
# ---------------------------------------------------------------------------
@dataclass
class ChatResult:
    text: str
    model: str
    latency_ms: float
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    finish_reason: str | None = None
    reasoning: str | None = None


class VisionPayload(BaseModel):
    """Strict JSON contract requested from Qwen-VL."""

    markdown: str = ""
    latex_formulas: list[str] = Field(default_factory=list)
    bounding_boxes: list[dict[str, Any]] = Field(default_factory=list)
    low_confidence_spans: list[str] = Field(default_factory=list)
    overall_confidence: float = Field(default=0.0, ge=0.0, le=1.0)


@dataclass
class VisionResult:
    payload: VisionPayload
    model: str
    latency_ms: float
    raw_text: str
    prompt_tokens: int = 0
    completion_tokens: int = 0


VISION_PROMPT = """你是严谨的课堂板书 / PPT / 手写推导结构化解析器。

请只输出一个 JSON 对象，不要输出解释或 Markdown 代码围栏，结构如下：
{
  "markdown": "保留 LaTeX 的 Markdown 内容（行内公式用 $...$，块公式用 $$...$$）",
  "latex_formulas": ["每个独立公式的原始 LaTeX 字符串"],
  "bounding_boxes": [
    {"label": "公式或段落的简短标识", "x": 0.0, "y": 0.0, "width": 0.0, "height": 0.0}
  ],
  "low_confidence_spans": ["你无法确定、可能识别错误的原文片段"],
  "overall_confidence": 0.0
}

要求：
1. 所有坐标使用相对原图的归一化比例，取值 0~1。
2. 每个 bounding_box 必须对应 markdown 中一段可定位的内容，label 与之对应。
3. 数学公式必须原样转写为 LaTeX，不得改写推导逻辑；无法辨认的符号保留占位并写入 low_confidence_spans。
4. overall_confidence 用 0~1 表示本次整体识别置信度，必须基于实际可辨认程度，禁止虚高。
5. 如果图像中没有可识别内容，返回空 markdown、空数组和低置信度。
"""

PPT_PAGE_PROMPT = """你是课堂幻灯片解析器。请严格输出一个 JSON 对象：
{
  "markdown": "幻灯片内容的 Markdown 复刻，公式使用 LaTeX",
  "latex_formulas": ["主要公式 LaTeX"],
  "bounding_boxes": [{"label": "标题/公式/段落", "x": 0, "y": 0, "width": 0, "height": 0}],
  "low_confidence_spans": ["模糊或无法确认的文本"],
  "overall_confidence": 0.0
}
坐标必须归一化到 0~1；不得补写幻灯片中不存在的内容；公式必须逐符号转写。"""

HANDWRITING_PROMPT = """你是手写数学推导解析器。请严格输出一个 JSON 对象：
{
  "markdown": "按行还原推导过程，每行一个公式或文字说明，公式使用 $$...$$",
  "latex_formulas": ["每条独立推导的 LaTeX"],
  "bounding_boxes": [{"label": "第1步/第2步...", "x": 0, "y": 0, "width": 0, "height": 0}],
  "low_confidence_spans": ["无法确认的符号或连笔"],
  "overall_confidence": 0.0
}
必须保留学生原始的推导顺序与错误，不得替学生修正；坐标归一化到 0~1。"""


def _is_retryable(exc: BaseException) -> bool:
    """内部辅助：判断是否retryable。"""
    if isinstance(exc, (APIConnectionError, APITimeoutError, RateLimitError)):
        return True
    if isinstance(exc, APIStatusError):
        return exc.status_code == 429 or exc.status_code >= 500
    return False


def extract_json_object(text: str) -> dict[str, Any]:
    """提取JSON数据object（Extract the first complete JSON object from a model response.）。"""
    cleaned = text.strip()
    fence = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, re.DOTALL)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ModelOutputError(
            "模型未返回 JSON 对象。",
            hint="请确认提示词与模型能力匹配；原始输出已记录在服务端日志。",
        )
    try:
        parsed = json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ModelOutputError(
            f"模型 JSON 输出无法解析: {exc.msg}",
            hint="原始输出前 400 字符已写入日志，请检查模型是否被截断。",
        ) from exc
    if not isinstance(parsed, dict):
        raise ModelOutputError("模型输出的 JSON 顶层不是对象。")
    return parsed


def _clamp01(value: Any) -> float:
    """内部辅助：处理clamp01。"""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, number))


def _normalize_boxes(raw_boxes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """内部辅助：规范化boxes。"""
    boxes: list[dict[str, Any]] = []
    for index, box in enumerate(raw_boxes):
        if not isinstance(box, dict):
            continue
        x = _clamp01(box.get("x", 0))
        y = _clamp01(box.get("y", 0))
        width = _clamp01(box.get("width", 0))
        height = _clamp01(box.get("height", 0))
        if width <= 0 or height <= 0:
            continue
        boxes.append(
            {
                "index": index,
                "label": str(box.get("label") or f"region-{index + 1}")[:120],
                "x": round(x, 4),
                "y": round(y, 4),
                "width": round(width, 4),
                "height": round(height, 4),
            }
        )
    return boxes


# ---------------------------------------------------------------------------
# Resilience primitives
# ---------------------------------------------------------------------------
def _status_of(exc: BaseException) -> int | None:
    """内部辅助：处理状态。"""
    status = getattr(exc, "status_code", None) or getattr(exc, "status", None)
    if status is None and isinstance(exc, APIStatusError):
        status = exc.status_code
    try:
        return int(status) if status is not None else None
    except (TypeError, ValueError):
        return None


def _retry_after_of(exc: BaseException) -> int | None:
    """内部辅助：重试after。"""
    value = getattr(exc, "retry_after", None)
    if value is None:
        response = getattr(exc, "response", None)
        headers = getattr(response, "headers", None)
        if headers is not None:
            value = headers.get("retry-after") or headers.get("Retry-After")
    try:
        return max(0, int(float(value))) if value is not None else None
    except (TypeError, ValueError):
        return None


class CircuitBreaker:
    """Per-provider CLOSED / OPEN / HALF_OPEN state machine."""

    def __init__(
        self,
        name: str,
        *,
        failure_threshold: int | None = None,
        cooldown_seconds: float | None = None,
        clock=None,
    ) -> None:
        """初始化实例状态与内部属性。"""
        self.name = name
        self.failure_threshold = failure_threshold or settings.circuit_failure_threshold
        self.cooldown_seconds = (
            cooldown_seconds if cooldown_seconds is not None else settings.circuit_cooldown_seconds
        )
        self._clock = clock or time.monotonic
        self.state = "CLOSED"
        self.failures = 0
        self.opened_at: float | None = None
        self._probe_in_flight = False
        self._lock = asyncio.Lock()

    async def allow(self) -> None:
        """放行校验allow。"""
        async with self._lock:
            now = self._clock()
            if self.state == "OPEN":
                elapsed = now - (self.opened_at or now)
                remaining = self.cooldown_seconds - elapsed
                if remaining > 0:
                    raise CircuitOpenError(
                        f"{self.name} 熔断中，冷却剩余 {remaining:.1f}s。",
                        retry_after=max(1, math.ceil(remaining)),
                    )
                self.state = "HALF_OPEN"
            if self.state == "HALF_OPEN":
                if self._probe_in_flight:
                    raise CircuitOpenError(
                        f"{self.name} 半开探测已在进行中。",
                        retry_after=1,
                    )
                self._probe_in_flight = True

    def on_success(self) -> None:
        """响应事件success。"""
        self.state = "CLOSED"
        self.failures = 0
        self.opened_at = None
        self._probe_in_flight = False

    def on_failure(self) -> None:
        """响应事件failure。"""
        self.failures += 1
        if self.state == "HALF_OPEN" or self.failures >= self.failure_threshold:
            self.state = "OPEN"
            self.opened_at = self._clock()
        self._probe_in_flight = False

    def reset(self) -> None:
        """重置reset。"""
        self.state = "CLOSED"
        self.failures = 0
        self.opened_at = None
        self._probe_in_flight = False

    def snapshot(self) -> dict[str, Any]:
        """处理板书抓拍。"""
        retry_after = 0
        if self.state == "OPEN" and self.opened_at is not None:
            retry_after = max(
                0, math.ceil(self.cooldown_seconds - (self._clock() - self.opened_at))
            )
        return {
            "name": self.name,
            "state": self.state,
            "failures": self.failures,
            "openedAt": self.opened_at,
            "retryAfter": retry_after,
        }


class BreakerRegistry:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self._breakers: dict[tuple[str | None, str], CircuitBreaker] = {}

    def get(self, provider: str) -> CircuitBreaker:
        """获取get。"""
        key = (account_id_ctx.get(), provider)
        if key not in self._breakers:
            self._breakers[key] = CircuitBreaker(provider)
        return self._breakers[key]

    def reset(self) -> None:
        """重置reset。"""
        for (account_id, _), breaker in self._breakers.items():
            if account_id == account_id_ctx.get():
                breaker.reset()

    def snapshot(self) -> dict[str, dict[str, Any]]:
        """处理板书抓拍。"""
        return {name: self.get(name).snapshot() for name in ("deepseek", "dashscope", "dashscope_rerank")}


breakers = BreakerRegistry()


class RetryPolicy:
    """Bounded retry with 429/5xx/connection eligibility and Retry-After."""

    def __init__(
        self,
        *,
        max_attempts: int | None = None,
        max_retry_after_s: float | None = None,
        sleep=None,
    ) -> None:
        """初始化实例状态与内部属性。"""
        self.max_attempts = max_attempts or settings.retry_max_attempts
        self.max_retry_after_s = (
            max_retry_after_s
            if max_retry_after_s is not None
            else settings.retry_max_retry_after_s
        )
        self._sleep = sleep or asyncio.sleep

    async def run(self, call, *, breaker: CircuitBreaker | None = None):
        """执行run。"""
        last_exc: BaseException | None = None
        for attempt in range(1, self.max_attempts + 1):
            if breaker is not None:
                await breaker.allow()
            try:
                result = await call()
                if breaker is not None:
                    breaker.on_success()
                return result
            except (CircuitOpenError, ConfigurationError):
                raise
            except Exception as exc:
                last_exc = exc
                if breaker is not None:
                    breaker.on_failure()
                status = _status_of(exc)
                retry_after = _retry_after_of(exc)
                if status == 429:
                    if retry_after is not None and attempt < self.max_attempts:
                        await self._sleep(min(float(retry_after), self.max_retry_after_s))
                        continue
                    raise UpstreamRateLimitError(
                        "上游模型限流，已保留 Retry-After。",
                        retry_after=retry_after,
                    ) from exc
                retryable = isinstance(exc, (APIConnectionError, APITimeoutError)) or status in {
                    500,
                    502,
                    503,
                    504,
                }
                if not retryable or attempt >= self.max_attempts:
                    raise
                delay = min(2.0, 0.1 * (2 ** (attempt - 1))) + random.uniform(0, 0.05)
                await self._sleep(delay)
        if last_exc is not None:
            raise last_exc


@dataclass
class StreamChunk:
    reasoning: str | None = None
    content: str | None = None
    usage: dict[str, int] | None = None
    finish_reason: str | None = None


_ASR_OR_UTIL_MODEL_HINTS = (
    "whisper",
    "sensevoice",
    "paraformer",
    "telespeech",
    "asr",
    "embedding",
    "rerank",
    "tts",
)
_REASONING_MODEL_HINTS = ("reasoner", "r1", "thinking", "pro", "astra", "carbon", "fable", "max", "o1", "o3", "sonnet", "opus")
_PRESET_DEFAULT_CHAT_MODELS: dict[str, str] = {
    "deepseek": "deepseek-flash",
    "openai": "gpt-6.2-sol",
    "claude": "claude-sonnet-5-5",
    "anthropic": "claude-sonnet-5-5",
    "gemini": "gemini-3.8-flash",
    "dashscope": "qwen4-max",
    "zhipu": "glm-5.4",
    "kimi": "kimi-k3.1-pro-highspeed",
    "moonshot": "kimi-k3.1-pro-highspeed",
    "volcengine": "doubao-seed-2-1-pro",
    "xiaomi": "mimo-v2.6-flash",
    "minimax": "MiniMax-M3.1-Flash",
    "grok": "grok-4.7",
    "siliconflow": "deepseek-ai/DeepSeek-Flash",
    "ollama": "qwen3:8b",
}


def _normalize_openai_compat_url(base_url: str, protocol: str) -> str:
    """内部辅助：规范化openaicompat网址。"""
    cleaned = base_url.strip().rstrip("/")
    if protocol == "gemini" and "generativelanguage.googleapis.com" in cleaned.lower():
        if not cleaned.lower().endswith("/openai"):
            return f"{cleaned}/openai"
    return cleaned


def _pick_provider_model(row: Any, tier: str = "fast") -> str:
    """内部辅助：处理pick模型服务商大模型。"""
    preset = str(getattr(row, "preset_id", None) or "custom").strip().lower()
    protocol = str(getattr(row, "protocol", None) or "openai").strip().lower()
    models_raw: list[dict[str, Any]] = []
    try:
        parsed = json.loads(getattr(row, "models_json", None) or "[]")
        if isinstance(parsed, list):
            models_raw = [m for m in parsed if isinstance(m, dict)]
    except Exception:
        models_raw = []

    enabled_ids = [
        str(m.get("id") or "").strip()
        for m in models_raw
        if m.get("enabled", True) and str(m.get("id") or "").strip()
    ]
    chat_ids = [
        mid for mid in enabled_ids if not any(h in mid.lower() for h in _ASR_OR_UTIL_MODEL_HINTS)
    ] or enabled_ids
    if chat_ids:
        if tier == "reasoning":
            for mid in chat_ids:
                if any(h in mid.lower() for h in _REASONING_MODEL_HINTS):
                    return mid
        else:
            for mid in chat_ids:
                if not any(h in mid.lower() for h in _REASONING_MODEL_HINTS):
                    return mid
        return chat_ids[0]
    return _PRESET_DEFAULT_CHAT_MODELS.get(preset) or _PRESET_DEFAULT_CHAT_MODELS.get(protocol) or "deepseek-flash"


async def resolve_active_db_provider(tier: str = "fast") -> tuple[str, dict[str, Any]] | None:
    """解析定位active数据库模型服务商（Resolve the active global AI provider & model configured in the app.）。"""
    from database import ApiProviderConfig
    from sqlalchemy import select

    try:
        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(ApiProviderConfig).order_by(
                        ApiProviderConfig.sort_order.asc(),
                        ApiProviderConfig.created_at.asc(),
                    )
                )
            ).scalars().all()
    except Exception:
        return None

    for row in rows:
        if not getattr(row, "enabled", False):
            continue
        preset = str(getattr(row, "preset_id", None) or "custom").strip().lower()
        protocol = str(getattr(row, "protocol", None) or "openai").strip().lower()
        base_url = str(getattr(row, "base_url", None) or "").strip()
        api_key = str(getattr(row, "api_key", None) or "").strip()
        is_local = preset in {"ollama", "lmstudio"} or "localhost" in base_url.lower() or "127.0.0.1" in base_url
        if not base_url or (not api_key and not is_local):
            continue
        model_id = _pick_provider_model(row, tier=tier)
        return model_id, {
            "id": row.id,
            "name": row.name,
            "preset_id": preset,
            "protocol": protocol,
            "raw_base_url": base_url.rstrip("/"),
            "base_url": _normalize_openai_compat_url(base_url, protocol),
            "api_key": api_key,
        }
    return None


_VISION_MODEL_HINTS = (
    "-vl",
    "_vl",
    "vl-",
    "vision",
    "gpt-4o",
    "gpt-4.1",
    "gpt-5",
    "gpt-6",
    "claude",
    "gemini",
    "glm-4v",
    "glm-4.5v",
    "glm-5",
    "doubao-seed",
    "doubao-1.5-vision",
    "kimi",
    "grok",
    "llava",
    "minicpm-v",
    "internvl",
    "pixtral",
    "qvq",
    "qwen4",
    "qwen-omni",
)
_TEXT_ONLY_MODEL_HINTS = (
    "deepseek-chat",
    "deepseek-reasoner",
    "deepseek-r1",
    "deepseek-v3",
    "deepseek-flash",
    "o1-mini",
    "o3-mini",
    "qwen-turbo",
    "qwen-plus",
    "qwen-long",
)
_PRESET_DEFAULT_VISION_MODELS: dict[str, str] = {
    "dashscope": "qwen-vl-max",
    "openai": "gpt-4o",
    "claude": "claude-sonnet-4-5",
    "anthropic": "claude-sonnet-4-5",
    "gemini": "gemini-2.5-flash",
    "zhipu": "glm-4v-plus",
    "volcengine": "doubao-seed-2-1-pro",
    "kimi": "moonshot-v1-8k-vision-preview",
    "moonshot": "moonshot-v1-8k-vision-preview",
    "grok": "grok-2-vision-1212",
    "siliconflow": "Qwen/Qwen2.5-VL-72B-Instruct",
}


def _pick_provider_vision_model(row: Any) -> str | None:
    """内部辅助：从已配置的模型服务商中优先挑选支持图像视觉识图的模型。"""
    preset = str(getattr(row, "preset_id", None) or "custom").strip().lower()
    protocol = str(getattr(row, "protocol", None) or "openai").strip().lower()
    models_raw: list[dict[str, Any]] = []
    try:
        parsed = json.loads(getattr(row, "models_json", None) or "[]")
        if isinstance(parsed, list):
            models_raw = [m for m in parsed if isinstance(m, dict)]
    except Exception:
        models_raw = []

    enabled_ids = [
        str(m.get("id") or "").strip()
        for m in models_raw
        if m.get("enabled", True) and str(m.get("id") or "").strip()
    ]
    usable_ids = [
        mid for mid in enabled_ids if not any(h in mid.lower() for h in _ASR_OR_UTIL_MODEL_HINTS)
    ]
    # 1. 优先匹配显式具备视觉能力的模型（如 qwen-vl / gpt-4o / claude / gemini / glm-4v 等）
    for mid in usable_ids:
        low = mid.lower()
        if any(h in low for h in _VISION_MODEL_HINTS) and not any(t in low for t in _TEXT_ONLY_MODEL_HINTS):
            return mid
    # 2. 若服务商本身具备官方视觉默认模型（如 DashScope/OpenAI/Claude/Gemini/Zhipu 等），回退到该视觉默认模型
    default_vl = _PRESET_DEFAULT_VISION_MODELS.get(preset) or _PRESET_DEFAULT_VISION_MODELS.get(protocol)
    if default_vl:
        if preset == "dashscope":
            return settings.qwen_vl_model or default_vl
        return default_vl
    # 3. 自定义兼容接口：排除已知纯文本模型后尝试首个可用模型
    for mid in usable_ids:
        if not any(t in mid.lower() for t in _TEXT_ONLY_MODEL_HINTS):
            return mid
    return None


async def resolve_vision_providers() -> list[tuple[str, dict[str, Any]]]:
    """解析全部可用的视觉识图模型候选列表（按用户在模型配置中的排序，并兜底 .env DashScope）。"""
    from database import ApiProviderConfig
    from sqlalchemy import select

    candidates: list[tuple[str, dict[str, Any]]] = []
    seen: set[tuple[str, str, str]] = set()
    try:
        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(ApiProviderConfig).order_by(
                        ApiProviderConfig.sort_order.asc(),
                        ApiProviderConfig.created_at.asc(),
                    )
                )
            ).scalars().all()
    except Exception:
        rows = []

    for row in rows:
        if not getattr(row, "enabled", False):
            continue
        preset = str(getattr(row, "preset_id", None) or "custom").strip().lower()
        protocol = str(getattr(row, "protocol", None) or "openai").strip().lower()
        base_url = str(getattr(row, "base_url", None) or "").strip()
        api_key = str(getattr(row, "api_key", None) or "").strip()
        is_local = preset in {"ollama", "lmstudio"} or "localhost" in base_url.lower() or "127.0.0.1" in base_url
        if not base_url or (not api_key and not is_local):
            continue
        model_id = _pick_provider_vision_model(row)
        if not model_id:
            continue
        norm_url = _normalize_openai_compat_url(base_url, protocol)
        dedup_key = (protocol, norm_url, model_id)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        candidates.append(
            (
                model_id,
                {
                    "id": row.id,
                    "name": row.name,
                    "preset_id": preset,
                    "protocol": protocol,
                    "raw_base_url": base_url.rstrip("/"),
                    "base_url": norm_url,
                    "api_key": api_key,
                    "source": "db",
                },
            )
        )

    # 兜底支持环境变量 / 运行时设置的 DASHSCOPE_API_KEY
    if (settings.dashscope_api_key or "").strip():
        ds_url = settings.dashscope_base_url.rstrip("/")
        ds_model = settings.qwen_vl_model
        dedup_key = ("dashscope_env", ds_url, ds_model)
        if dedup_key not in seen:
            candidates.append(
                (
                    ds_model,
                    {
                        "id": "dashscope-env",
                        "name": "阿里云百炼 DashScope",
                        "preset_id": "dashscope",
                        "protocol": "openai",
                        "raw_base_url": ds_url,
                        "base_url": ds_url,
                        "api_key": settings.dashscope_api_key.strip(),
                        "source": "dashscope_env",
                    },
                )
            )
    return candidates


async def _call_anthropic_vision(
    *,
    model_id: str,
    image_b64: str,
    mime_type: str,
    prompt: str,
    base_url: str,
    api_key: str,
    timeout: float = 120.0,
) -> tuple[str, int, int]:
    """内部辅助：调用 Anthropic Claude 原生视觉 Messages 接口识别图像。"""
    endpoint = _anthropic_messages_endpoint(base_url)
    payload: dict[str, Any] = {
        "model": model_id,
        "max_tokens": 4096,
        "temperature": 0.1,
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": mime_type,
                            "data": image_b64,
                        },
                    },
                    {"type": "text", "text": prompt},
                ],
            }
        ],
    }
    headers = {
        "x-api-key": api_key.strip(),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=12.0)) as client:
        resp = await client.post(endpoint, json=payload, headers=headers)
    if resp.status_code >= 400:
        raise ModelCallError(f"Claude 视觉接口返回 HTTP {resp.status_code}：{resp.text[:220]}")
    data = resp.json()
    text_parts = [
        str(block["text"])
        for block in (data.get("content") or [])
        if isinstance(block, dict) and block.get("type") == "text" and block.get("text")
    ]
    usage = data.get("usage") or {}
    return "".join(text_parts), int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)


async def vision_complete_text(
    image_bytes: bytes,
    *,
    prompt: str,
    mime_type: str = "image/png",
    task: str = "vision.timetable",
    timeout: float = 120.0,
) -> tuple[str, str, float]:
    """多厂商视觉识图统一入口：依次尝试已配置的视觉模型与 DashScope，返回 (原始文本, 模型名, 耗时ms)。"""
    if not image_bytes:
        raise ModelOutputError("上传的图像为空。")

    candidates = await resolve_vision_providers()
    if not candidates:
        raise ConfigurationError(
            "尚未配置支持图片识别的视觉大模型，无法使用截图 AI 导课。",
            hint="请前往「设置 → 模型配置」添加并启用通义千问 Qwen-VL、GPT-4o、Claude、Gemini 或智谱 GLM-V 等视觉模型，或改用教务系统 / CSV / ICS 导入。",
        )

    encoded = base64.b64encode(image_bytes).decode("ascii")
    started_all = time.perf_counter()
    last_error: Exception | None = None
    tried_models: list[str] = []

    for model_id, provider in candidates:
        provider_tag = str(provider.get("preset_id") or provider.get("protocol") or "vision")
        breaker = breakers.get(f"vision:{provider_tag}")
        try:
            await breaker.allow()
        except Exception as exc:
            last_error = exc
            continue

        tried_models.append(f"{provider.get('name', provider_tag)}/{model_id}")
        started = time.perf_counter()
        try:
            if provider.get("protocol") == "anthropic":
                raw_text, pt, ct = await _call_anthropic_vision(
                    model_id=model_id,
                    image_b64=encoded,
                    mime_type=mime_type,
                    prompt=prompt,
                    base_url=provider["raw_base_url"],
                    api_key=provider["api_key"],
                    timeout=timeout,
                )
            else:
                client = (
                    model_router.dashscope_client()
                    if provider.get("source") == "dashscope_env"
                    else model_router.custom_openai_client(provider["base_url"], provider["api_key"])
                )
                response = await asyncio.wait_for(
                    client.chat.completions.create(
                        model=model_id,
                        messages=[
                            {
                                "role": "user",
                                "content": [
                                    {
                                        "type": "image_url",
                                        "image_url": {"url": f"data:{mime_type};base64,{encoded}"},
                                    },
                                    {"type": "text", "text": prompt},
                                ],
                            }
                        ],
                        temperature=0.1,
                    ),
                    timeout=timeout,
                )
                raw_text = response.choices[0].message.content or ""
                usage = getattr(response, "usage", None)
                pt = int(getattr(usage, "prompt_tokens", 0) or 0)
                ct = int(getattr(usage, "completion_tokens", 0) or 0)

            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            breaker.on_success()
            await model_router._record_telemetry(
                task=task,
                provider=provider_tag,
                model=model_id,
                latency_ms=latency_ms,
                success=True,
                prompt_tokens=pt,
                completion_tokens=ct,
                total_tokens=pt + ct,
                request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
            )
            return raw_text, model_id, round((time.perf_counter() - started_all) * 1000, 2)
        except Exception as exc:
            breaker.on_failure()
            last_error = exc
            logger.warning("Vision call failed provider=%s model=%s: %s", provider_tag, model_id, exc)
            await model_router._record_telemetry(
                task=task,
                provider=provider_tag,
                model=model_id,
                latency_ms=round((time.perf_counter() - started) * 1000, 2),
                success=False,
                error_message=f"{type(exc).__name__}: {str(exc)[:180]}",
                request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
                error_code="VISION_UPSTREAM_ERROR",
            )
            continue

    detail_msg = str(last_error) if last_error else "未知错误"
    short_detail = detail_msg[:180]
    raise ModelCallError(
        f"课表截图识别失败（已尝试 {', '.join(tried_models[:3])}）：{short_detail}",
        hint="请确认已在「设置 → 模型配置」中启用支持视觉识图的模型且 API Key 余额充足，或改用教务系统 / CSV / ICS 导课。",
    ) from last_error


async def ensure_ai_available() -> None:
    """确保初始化aiavailable（Ensure either .env DeepSeek key or an in-app configured provider is active.）。"""
    try:
        model_router.deepseek_client()
    except ConfigurationError:
        if await resolve_active_db_provider() is None:
            raise


async def _call_anthropic_chat(
    *,
    model_id: str,
    messages: list[dict[str, Any]],
    temperature: float,
    max_tokens: int | None,
    timeout: float,
    base_url: str,
    api_key: str,
    json_mode: bool,
) -> ChatResult:
    """内部辅助：处理callanthropic对话。"""
    endpoint = _anthropic_messages_endpoint(base_url)
    system_text, chat_messages = _split_anthropic_messages(messages)
    if json_mode:
        suffix = "\n\n请严格只输出合法 JSON 对象，不要包含 Markdown 代码块或多余文字。"
        system_text = f"{system_text}{suffix}" if system_text else suffix.strip()
    payload: dict[str, Any] = {
        "model": model_id,
        "messages": chat_messages,
        "max_tokens": max_tokens or 4096,
        "temperature": temperature,
    }
    if system_text:
        payload["system"] = system_text
    headers = {
        "x-api-key": api_key.strip(),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    started = time.perf_counter()
    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=12.0)) as client:
        resp = await client.post(endpoint, json=payload, headers=headers)
    if resp.status_code >= 400:
        detail = resp.text[:240]
        raise ModelCallError(f"Claude 接口返回 HTTP {resp.status_code}：{detail}")
    data = resp.json()
    blocks = data.get("content") or []
    text_parts: list[str] = []
    reasoning_parts: list[str] = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "text" and block.get("text"):
            text_parts.append(str(block["text"]))
        elif block.get("type") == "thinking" and block.get("thinking"):
            reasoning_parts.append(str(block["thinking"]))
    usage = data.get("usage") or {}
    pt = int(usage.get("input_tokens") or 0)
    ct = int(usage.get("output_tokens") or 0)
    return ChatResult(
        text="".join(text_parts),
        model=model_id,
        latency_ms=round((time.perf_counter() - started) * 1000, 2),
        prompt_tokens=pt,
        completion_tokens=ct,
        total_tokens=pt + ct,
        finish_reason=data.get("stop_reason"),
        reasoning="".join(reasoning_parts) or None,
    )


# ---------------------------------------------------------------------------
# Router
# ---------------------------------------------------------------------------
class ModelRouter:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self._deepseek: dict[str | None, AsyncOpenAI] = {}
        self._dashscope: dict[str | None, AsyncOpenAI] = {}
        self._custom_clients: dict[tuple[str | None, str, str], AsyncOpenAI] = {}

    def reload_clients(self) -> None:
        """处理reloadclients（Clear cached SDK clients and reset breakers after in-App key/URL updates.）。"""
        account_id = account_id_ctx.get()
        self._deepseek.pop(account_id, None)
        self._dashscope.pop(account_id, None)
        for cache_key in [k for k in self._custom_clients if k[0] == account_id]:
            self._custom_clients.pop(cache_key, None)
        breakers.reset()

    def custom_openai_client(self, base_url: str, api_key: str | None) -> AsyncOpenAI:
        """处理customopenaiHTTP客户端。"""
        cleaned_url = base_url.strip().rstrip("/")
        if not cleaned_url:
            raise ConfigurationError("所选服务商未配置接口地址（Base URL）。")
        cleaned_key = (api_key or "").strip() or "sk-local-no-key-required"
        account_id = account_id_ctx.get()
        cache_key = (account_id, cleaned_url, cleaned_key)
        if cache_key not in self._custom_clients:
            self._custom_clients[cache_key] = AsyncOpenAI(
                api_key=cleaned_key,
                base_url=cleaned_url,
                timeout=120.0,
                max_retries=0,
            )
        return self._custom_clients[cache_key]

    def deepseek_client(self) -> AsyncOpenAI:
        """处理deepseekHTTP客户端。"""
        if not settings.deepseek_configured:
            raise ConfigurationError(
                "DEEPSEEK_API_KEY 未配置，无法调用推理模型。",
                hint="在仓库根目录 .env 中填写 DEEPSEEK_API_KEY 后重启 API；系统不会返回伪造结果。",
            )
        account_id = account_id_ctx.get()
        if account_id not in self._deepseek:
            self._deepseek[account_id] = AsyncOpenAI(
                api_key=settings.deepseek_api_key,
                base_url=settings.deepseek_base_url.rstrip("/"),
                timeout=120.0,
                max_retries=0,
            )
        return self._deepseek[account_id]

    def dashscope_client(self) -> AsyncOpenAI:
        """处理dashscopeHTTP客户端。"""
        if not settings.dashscope_configured:
            raise ConfigurationError(
                "DASHSCOPE_API_KEY 未配置，无法调用视觉 / 语音 / 向量模型。",
                hint="在仓库根目录 .env 中填写 DASHSCOPE_API_KEY 后重启 API；系统不会返回伪造结果。",
            )
        account_id = account_id_ctx.get()
        if account_id not in self._dashscope:
            self._dashscope[account_id] = AsyncOpenAI(
                api_key=settings.dashscope_api_key,
                base_url=settings.dashscope_base_url.rstrip("/"),
                timeout=120.0,
                max_retries=0,
            )
        return self._dashscope[account_id]

    async def _record_telemetry(
        self,
        *,
        task: str,
        provider: str,
        model: str,
        latency_ms: float,
        success: bool,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        total_tokens: int = 0,
        error_message: str | None = None,
        request_meta: dict[str, Any] | None = None,
        request_id: str | None = None,
        cached_tokens: int = 0,
        error_code: str | None = None,
    ) -> None:
        """内部辅助：记录调用遥测。"""
        pt = max(0, int(prompt_tokens or 0))
        ct = max(0, int(completion_tokens or 0))
        tt = max(0, int(total_tokens or 0))
        if tt == 0 and (pt > 0 or ct > 0):
            tt = pt + ct
        try:
            async with AsyncSessionLocal() as session:
                session.add(
                    ApiTelemetry(
                        task=task,
                        provider=provider,
                        model=model,
                        latency_ms=round(latency_ms, 2),
                        prompt_tokens=pt,
                        completion_tokens=ct,
                        total_tokens=tt,
                        success=success,
                        error_message=(error_message or "")[:500] or None,
                        request_meta=request_meta,
                        request_id=(request_id or request_id_ctx.get() or "background")[:64],
                        cached_tokens=max(0, int(cached_tokens or 0)),
                        error_code=error_code,
                    )
                )
                await session.commit()
        except Exception:  # pragma: no cover - telemetry must never break a call
            logger.exception("Failed to persist API telemetry for task=%s", task)

    async def chat(
        self,
        *,
        task: str,
        messages: list[dict[str, Any]],
        tier: str = "fast",
        model: str | None = None,
        temperature: float = 0.2,
        json_mode: bool = False,
        max_tokens: int | None = None,
        timeout: float = 150.0,
        attempts: int = 3,
        request_meta: dict[str, Any] | None = None,
        disable_thinking: bool = False,
        provider_config: dict[str, Any] | None = None,
    ) -> ChatResult:
        """对话交互chat。"""
        if provider_config is not None:
            cfg = provider_config
            provider_name = str(cfg.get("preset_id") or cfg.get("protocol") or "custom")
            protocol = str(cfg.get("protocol") or "openai").lower()
            base_url = _normalize_openai_compat_url(str(cfg.get("base_url") or ""), protocol)
            api_key = str(cfg.get("api_key") or "")
            model_id = model or _PRESET_DEFAULT_CHAT_MODELS.get(provider_name.lower(), "deepseek-flash")
            client = None if protocol == "anthropic" else self.custom_openai_client(base_url, api_key)
        else:
            db_resolved = await resolve_active_db_provider(tier=tier)
            if db_resolved is not None:
                db_model, cfg = db_resolved
                provider_name = str(cfg.get("preset_id") or cfg.get("protocol") or "custom")
                protocol = str(cfg.get("protocol") or "openai").lower()
                model_id = model or db_model
                client = (
                    None
                    if protocol == "anthropic"
                    else self.custom_openai_client(cfg["base_url"], cfg["api_key"])
                )
            else:
                client = self.deepseek_client()
                cfg = None
                protocol = "openai"
                provider_name = "deepseek"
                model_id = model or (
                    settings.deepseek_reasoning_model
                    if tier == "reasoning"
                    else settings.deepseek_fast_model
                )

        breaker = breakers.get(provider_name)
        await breaker.allow()
        started = time.perf_counter()
        kwargs: dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "temperature": temperature,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        if max_tokens is not None:
            kwargs["max_tokens"] = max_tokens
        if disable_thinking and protocol != "anthropic":
            r_kwargs, r_extra, _strip_temp = build_vendor_reasoning_options(
                provider_name,
                model_id,
                "off",
                base_url=str((cfg or {}).get("base_url") or ""),
                protocol=protocol,
                provider_config=cfg,
            )
            kwargs.update(r_kwargs)
            if r_extra:
                kwargs["extra_body"] = r_extra

        try:
            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(attempts),
                wait=wait_exponential_jitter(initial=1.0, max=8.0),
                retry=retry_if_exception(_is_retryable),
                reraise=True,
            ):
                with attempt:
                    if protocol == "anthropic" and cfg is not None:
                        result = await asyncio.wait_for(
                            _call_anthropic_chat(
                                model_id=model_id,
                                messages=messages,
                                temperature=temperature,
                                max_tokens=max_tokens,
                                timeout=timeout,
                                base_url=cfg["base_url"],
                                api_key=cfg["api_key"],
                                json_mode=json_mode,
                            ),
                            timeout=timeout,
                        )
                        cached_tokens = 0
                    else:
                        assert client is not None
                        try:
                            response = await asyncio.wait_for(
                                client.chat.completions.create(**kwargs), timeout=timeout
                            )
                        except APIStatusError as exc:
                            if exc.status_code == 400 and (
                                "extra_body" in kwargs
                                or "reasoning_effort" in kwargs
                                or "response_format" in kwargs
                            ):
                                fallback_kwargs = {
                                    k: v
                                    for k, v in kwargs.items()
                                    if k not in {"extra_body", "reasoning_effort", "response_format"}
                                }
                                response = await asyncio.wait_for(
                                    client.chat.completions.create(**fallback_kwargs), timeout=timeout
                                )
                            else:
                                raise
                        message = response.choices[0].message
                        usage = response.usage
                        latency_ms = (time.perf_counter() - started) * 1000
                        result = ChatResult(
                            text=message.content or "",
                            model=model_id,
                            latency_ms=round(latency_ms, 2),
                            prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                            completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
                            total_tokens=getattr(usage, "total_tokens", 0) or 0,
                            finish_reason=response.choices[0].finish_reason,
                            reasoning=getattr(message, "reasoning_content", None),
                        )
                        details = getattr(usage, "prompt_tokens_details", None)
                        cached_tokens = int(getattr(details, "cached_tokens", 0) or 0)
                    if not result.text.strip():
                        raise ModelOutputError(
                            f"{model_id} 返回了空内容。",
                            hint="检查账户额度与模型 ID；空输出不会写入任何笔记。",
                        )
                    breaker.on_success()
                    await self._record_telemetry(
                        task=task,
                        provider=provider_name,
                        model=model_id,
                        latency_ms=result.latency_ms,
                        success=True,
                        prompt_tokens=result.prompt_tokens,
                        completion_tokens=result.completion_tokens,
                        total_tokens=result.total_tokens,
                        request_meta=request_meta,
                        cached_tokens=cached_tokens,
                    )
                    return result
        except ModelOutputError:
            breaker.on_failure()
            await self._record_telemetry(
                task=task,
                provider=provider_name,
                model=model_id,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=False,
                error_message="model output invalid",
                request_meta=request_meta,
                error_code="MODEL_OUTPUT_INVALID",
            )
            raise
        except RateLimitError as exc:
            breaker.on_failure()
            retry_after = _retry_after_of(exc)
            await self._record_telemetry(
                task=task,
                provider=provider_name,
                model=model_id,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=False,
                error_message="upstream rate limited",
                request_meta=request_meta,
                error_code="UPSTREAM_RATE_LIMITED",
            )
            raise UpstreamRateLimitError(
                "推理模型上游限流，已保留 Retry-After。", retry_after=retry_after
            ) from exc
        except Exception as exc:
            breaker.on_failure()
            latency_ms = (time.perf_counter() - started) * 1000
            await self._record_telemetry(
                task=task,
                provider=provider_name,
                model=model_id,
                latency_ms=latency_ms,
                success=False,
                error_message=f"{type(exc).__name__}: {exc}",
                request_meta=request_meta,
                error_code="UPSTREAM_UNAVAILABLE",
            )
            logger.warning("AI call failed provider=%s task=%s model=%s: %s", provider_name, task, model_id, exc)
            raise ModelCallError(
                f"推理模型调用失败（{model_id}）：{type(exc).__name__}",
                hint="请检查网络、密钥有效性与模型服务状态；失败不会被静默降级。",
            ) from exc
        raise ModelCallError("推理模型调用未返回结果。")

    async def stream_chat(
        self,
        *,
        task: str,
        messages: list[dict[str, Any]],
        tier: str = "fast",
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int | None = None,
        timeout: float = 150.0,
    ) -> AsyncIterator[str]:
        """流式输出对话。"""
        db_resolved = await resolve_active_db_provider(tier=tier)
        if db_resolved is not None:
            db_model, cfg = db_resolved
            provider_name = str(cfg.get("preset_id") or cfg.get("protocol") or "custom")
            protocol = str(cfg.get("protocol") or "openai").lower()
            model_id = model or db_model
            client = (
                None
                if protocol == "anthropic"
                else self.custom_openai_client(cfg["base_url"], cfg["api_key"])
            )
        else:
            client = self.deepseek_client()
            cfg = None
            protocol = "openai"
            provider_name = "deepseek"
            model_id = model or (
                settings.deepseek_reasoning_model
                if tier == "reasoning"
                else settings.deepseek_fast_model
            )

        started = time.perf_counter()
        prompt_tokens = 0
        completion_tokens = 0
        cached_tokens = 0
        chunks: list[str] = []
        try:
            if protocol == "anthropic" and cfg is not None:
                async for piece_chunk in _iter_anthropic_stream(
                    model_id=model_id,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    timeout=timeout,
                    base_url=cfg["base_url"],
                    api_key=cfg["api_key"],
                    thinking_depth=None,
                ):
                    if piece_chunk.content:
                        chunks.append(piece_chunk.content)
                        yield piece_chunk.content
                    if piece_chunk.usage:
                        prompt_tokens = piece_chunk.usage.get("promptTokens", prompt_tokens)
                        completion_tokens = piece_chunk.usage.get("completionTokens", completion_tokens)
                        cached_tokens = piece_chunk.usage.get("cachedTokens", cached_tokens)
            else:
                assert client is not None
                stream_kwargs: dict[str, Any] = {
                    "model": model_id,
                    "messages": messages,
                    "temperature": temperature,
                    "stream": True,
                    "stream_options": {"include_usage": True},
                    **({"max_tokens": max_tokens} if max_tokens else {}),
                }
                try:
                    stream = await asyncio.wait_for(
                        client.chat.completions.create(**stream_kwargs),
                        timeout=timeout,
                    )
                except APIStatusError as exc:
                    if exc.status_code == 400 and "stream_options" in stream_kwargs:
                        stream_kwargs.pop("stream_options", None)
                        stream = await asyncio.wait_for(
                            client.chat.completions.create(**stream_kwargs),
                            timeout=timeout,
                        )
                    else:
                        raise
                async for chunk in stream:
                    usage = getattr(chunk, "usage", None)
                    if usage:
                        prompt_tokens = getattr(usage, "prompt_tokens", 0) or prompt_tokens
                        completion_tokens = getattr(usage, "completion_tokens", 0) or completion_tokens
                        details = getattr(usage, "prompt_tokens_details", None)
                        if details is not None:
                            cached_tokens = int(getattr(details, "cached_tokens", 0) or cached_tokens)
                    if not chunk.choices:
                        continue
                    delta = chunk.choices[0].delta
                    piece = getattr(delta, "content", None)
                    if piece:
                        chunks.append(piece)
                        yield piece
        except Exception as exc:
            await self._record_telemetry(
                task=task,
                provider=provider_name,
                model=model_id,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=False,
                error_message=f"{type(exc).__name__}: {exc}",
            )
            raise ModelCallError(
                f"流式生成失败（{model_id}）：{type(exc).__name__}",
                hint="检查网络与模型服务状态。",
            ) from exc

        await self._record_telemetry(
            task=task,
            provider=provider_name,
            model=model_id,
            latency_ms=(time.perf_counter() - started) * 1000,
            success=True,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
            cached_tokens=cached_tokens,
            request_meta={"stream": True, "chars": len("".join(chunks))},
        )

    async def vision_parse(
        self,
        image_bytes: bytes,
        *,
        mime_type: str = "image/png",
        task: str = "vision.parse",
        prompt: str | None = None,
        extra_context: str = "",
        attempts: int = 3,
        timeout: float = 180.0,
    ) -> VisionResult:
        """处理vision解析。"""
        if not image_bytes:
            raise ModelOutputError("上传的图像为空。")
        client = self.dashscope_client()
        breaker = breakers.get("dashscope")
        await breaker.allow()
        model_id = settings.qwen_vl_model
        encoded = base64.b64encode(image_bytes).decode("ascii")
        text_prompt = prompt or VISION_PROMPT
        if extra_context:
            text_prompt = f"{text_prompt}\n\n补充上下文：{extra_context}"

        messages = [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime_type};base64,{encoded}"},
                    },
                    {"type": "text", "text": text_prompt},
                ],
            }
        ]
        started = time.perf_counter()

        try:
            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(attempts),
                wait=wait_exponential_jitter(initial=1.0, max=8.0),
                retry=retry_if_exception(_is_retryable),
                reraise=True,
            ):
                with attempt:
                    response = await asyncio.wait_for(
                        client.chat.completions.create(
                            model=model_id,
                            messages=messages,
                            temperature=0.1,
                        ),
                        timeout=timeout,
                    )
                    raw_text = response.choices[0].message.content or ""
                    payload_dict = extract_json_object(raw_text)
                    payload_dict["bounding_boxes"] = _normalize_boxes(
                        payload_dict.get("bounding_boxes") or []
                    )
                    try:
                        payload = VisionPayload.model_validate(payload_dict)
                    except ValidationError as exc:
                        raise ModelOutputError(
                            f"视觉模型输出不符合严格 JSON 契约：{exc.error_count()} 处校验失败。",
                            hint="检查 low_confidence_spans / overall_confidence 字段。",
                        ) from exc

                    usage = response.usage
                    latency_ms = (time.perf_counter() - started) * 1000
                    result = VisionResult(
                        payload=payload,
                        model=model_id,
                        latency_ms=round(latency_ms, 2),
                        raw_text=raw_text,
                        prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                        completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
                    )
                    breaker.on_success()
                    await self._record_telemetry(
                        task=task,
                        provider="dashscope",
                        model=model_id,
                        latency_ms=result.latency_ms,
                        success=True,
                        prompt_tokens=result.prompt_tokens,
                        completion_tokens=result.completion_tokens,
                        total_tokens=result.prompt_tokens + result.completion_tokens,
                        request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
                    )
                    return result
        except ModelOutputError:
            breaker.on_failure()
            await self._record_telemetry(
                task=task,
                provider="dashscope",
                model=model_id,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=False,
                error_message="model output invalid",
                request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
                error_code="MODEL_OUTPUT_INVALID",
            )
            raise
        except RateLimitError as exc:
            breaker.on_failure()
            retry_after = _retry_after_of(exc)
            await self._record_telemetry(
                task=task,
                provider="dashscope",
                model=model_id,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=False,
                error_message="upstream rate limited",
                request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
                error_code="UPSTREAM_RATE_LIMITED",
            )
            raise UpstreamRateLimitError(
                "视觉模型上游限流，已保留 Retry-After。", retry_after=retry_after
            ) from exc
        except ConfigurationError:
            raise
        except Exception as exc:
            breaker.on_failure()
            latency_ms = (time.perf_counter() - started) * 1000
            await self._record_telemetry(
                task=task,
                provider="dashscope",
                model=model_id,
                latency_ms=latency_ms,
                success=False,
                error_message=f"{type(exc).__name__}: {exc}",
                request_meta={"image_bytes": len(image_bytes), "mime": mime_type},
                error_code="UPSTREAM_UNAVAILABLE",
            )
            logger.warning("Qwen-VL call failed task=%s: %s", task, exc)
            raise ModelCallError(
                f"视觉模型调用失败（{model_id}）：{type(exc).__name__}",
                hint="请检查 DASHSCOPE_API_KEY、模型开通状态与网络。",
            ) from exc
        raise ModelCallError("视觉模型调用未返回结果。")

    async def embed_texts(
        self,
        texts: list[str],
        *,
        task: str = "embedding",
        batch_size: int = 10,
        dimensions: int = 1024,
    ) -> list[list[float]]:
        """向量化嵌入texts。"""
        if not texts:
            return []
        client = self.dashscope_client()
        breaker = breakers.get("dashscope")
        vectors: list[list[float]] = []
        for offset in range(0, len(texts), batch_size):
            batch = texts[offset : offset + batch_size]
            started = time.perf_counter()
            await breaker.allow()
            try:
                response = await asyncio.wait_for(
                    client.embeddings.create(
                        model=settings.embedding_model,
                        input=batch,
                        dimensions=dimensions,
                    ),
                    timeout=90.0,
                )
            except Exception as exc:
                breaker.on_failure()
                await self._record_telemetry(
                    task=task,
                    provider="dashscope",
                    model=settings.embedding_model,
                    latency_ms=(time.perf_counter() - started) * 1000,
                    success=False,
                    error_message=f"{type(exc).__name__}: {exc}",
                    request_meta={"batch_size": len(batch)},
                    error_code="UPSTREAM_UNAVAILABLE",
                )
                raise ModelCallError(
                    f"向量模型调用失败（{settings.embedding_model}）：{type(exc).__name__}",
                    hint="请检查 DASHSCOPE_API_KEY 与 text-embedding-v3 服务状态。",
                ) from exc

            ordered = sorted(response.data, key=lambda item: item.index)
            vectors.extend([list(item.embedding) for item in ordered])
            breaker.on_success()
            usage = response.usage
            await self._record_telemetry(
                task=task,
                provider="dashscope",
                model=settings.embedding_model,
                latency_ms=(time.perf_counter() - started) * 1000,
                success=True,
                prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                total_tokens=getattr(usage, "total_tokens", 0) or 0,
                request_meta={"batch_size": len(batch), "dimensions": dimensions},
            )
        return vectors


model_router = ModelRouter()


# ---------------------------------------------------------------------------
# Vision wrappers
# ---------------------------------------------------------------------------
async def parse_board_image(
    image_bytes: bytes,
    *,
    mime_type: str = "image/png",
    context: str = "",
) -> VisionResult:
    """解析板书图像。"""
    return await model_router.vision_parse(
        image_bytes,
        mime_type=mime_type,
        task="vision.board",
        extra_context=context,
    )


async def parse_ppt_page(
    image_bytes: bytes,
    *,
    page_num: int,
    mime_type: str = "image/png",
) -> VisionResult:
    """解析课件PPT页面。"""
    return await model_router.vision_parse(
        image_bytes,
        mime_type=mime_type,
        task="vision.ppt",
        prompt=PPT_PAGE_PROMPT,
        extra_context=f"这是幻灯片的第 {page_num} 页。",
    )


async def parse_handwriting(
    image_bytes: bytes,
    *,
    mime_type: str = "image/png",
    context: str = "",
) -> VisionResult:
    """解析手写笔记。"""
    return await model_router.vision_parse(
        image_bytes,
        mime_type=mime_type,
        task="vision.handwriting",
        prompt=HANDWRITING_PROMPT,
        extra_context=context,
    )


# ---------------------------------------------------------------------------
# ASR integration
# ---------------------------------------------------------------------------
@dataclass
class AsrWord:
    text: str
    start_ms: int
    end_ms: int


@dataclass
class AsrSentence:
    text: str
    start_ms: int
    end_ms: int
    confidence: float
    words: list[AsrWord] = field(default_factory=list)
    speaker_id: str | None = None
    speaker_label: str | None = None


@dataclass
class AsrResult:
    transcript: str
    confidence: float
    sentences: list[AsrSentence]
    words: list[AsrWord]
    model: str
    latency_ms: float
    emotion_tag: str | None = None
    engine: str = "dashscope"
    speaker_count: int = 1


def _get_attr(obj: Any, name: str, default: Any = None) -> Any:
    """内部辅助：获取attr。"""
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


def _parse_words(raw_words: Any) -> list[AsrWord]:
    """内部辅助：解析words。"""
    words: list[AsrWord] = []
    for item in raw_words or []:
        text = _get_attr(item, "text") or _get_attr(item, "word") or ""
        if not text:
            continue
        words.append(
            AsrWord(
                text=str(text),
                start_ms=int(_get_attr(item, "begin_time", 0) or 0),
                end_ms=int(_get_attr(item, "end_time", 0) or 0),
            )
        )
    return words


def _parse_sentence(raw: Any) -> AsrSentence | None:
    """内部辅助：解析sentence。"""
    text = str(_get_attr(raw, "text", "") or "").strip()
    if not text:
        return None
    raw_confidence = _get_attr(raw, "confidence", None)
    try:
        confidence = float(raw_confidence) if raw_confidence is not None else 0.0
    except (TypeError, ValueError):
        confidence = 0.0
    return AsrSentence(
        text=text,
        start_ms=int(_get_attr(raw, "begin_time", 0) or 0),
        end_ms=int(_get_attr(raw, "end_time", 0) or 0),
        confidence=max(0.0, min(1.0, confidence)),
        words=_parse_words(_get_attr(raw, "words", [])),
    )


def _sentences_from_output(output: Any) -> list[AsrSentence]:
    """内部辅助：处理sentencesoutput。"""
    raw_sentences = _get_attr(output, "sentence", None)
    if raw_sentences is None:
        raw_sentences = []
    if isinstance(raw_sentences, dict):
        raw_sentences = [raw_sentences]
    sentences: list[AsrSentence] = []
    for item in raw_sentences:
        parsed = _parse_sentence(item)
        if parsed:
            sentences.append(parsed)
    return sentences


def _combine(sentences: list[AsrSentence], model_id: str, latency_ms: float) -> AsrResult:
    """内部辅助：处理combine。"""
    transcript = "".join(s.text for s in sentences)
    known = [s.confidence for s in sentences if s.confidence > 0]
    confidence = round(sum(known) / len(known), 4) if known else 0.0
    words = [word for sentence in sentences for word in sentence.words]
    return AsrResult(
        transcript=transcript,
        confidence=confidence,
        sentences=sentences,
        words=words,
        model=model_id,
        latency_ms=round(latency_ms, 2),
    )


def _require_dashscope() -> None:
    """内部辅助：处理requiredashscope。"""
    if not settings.dashscope_configured:
        raise ConfigurationError(
            "DASHSCOPE_API_KEY 未配置，无法进行语音识别。",
            hint="在 .env 中填写 DASHSCOPE_API_KEY 并重启 API；不会生成占位转写文本。",
        )


def _audio_format(path: Path) -> tuple[str, int]:
    """内部辅助：处理课堂录音格式化。"""
    suffix = path.suffix.lower().lstrip(".") or "wav"
    if suffix == "wave":
        suffix = "wav"
    sample_rate = 16000
    if suffix == "wav":
        try:
            with wave.open(str(path), "rb") as handle:
                sample_rate = handle.getframerate() or 16000
        except Exception:
            sample_rate = 16000
    return suffix, sample_rate


def _transcribe_local_sync(path: Path) -> AsrResult:
    """内部辅助：语音转写local同步。"""
    if not settings.dashscope_configured:
        return AsrResult(
            transcript="",
            confidence=0.0,
            sentences=[],
            words=[],
            engine="stored_audio",
            model="local_storage",
            latency_ms=1.0,
            emotion_tag=None,
        )
    try:
        from dashscope.audio.asr import Recognition, RecognitionCallback
    except Exception as exc:  # pragma: no cover - import environment dependent
        raise ConfigurationError(
            "dashscope SDK 不可用，无法进行语音识别。",
            hint="运行 pip install -e apps/api[dev] 后重启 API。",
        ) from exc

    collected: list[AsrSentence] = []
    callback_error: list[str] = []

    class _Callback(RecognitionCallback):
        def on_event(self, result: Any) -> None:  # type: ignore[override]
            """响应事件课堂事件。"""
            sentences = _sentences_from_output(_get_attr(result, "output", None))
            if sentences:
                collected.extend(sentences)

        def on_complete(self) -> None:  # type: ignore[override]
            """响应事件标记完成。"""
            return None

        def on_error(self, result: Any) -> None:  # type: ignore[override]
            """响应事件错误响应。"""
            callback_error.append(str(result))

    fmt, sample_rate = _audio_format(path)
    started = time.perf_counter()
    recognition = Recognition(
        model=settings.asr_realtime_model,
        format=fmt,
        sample_rate=sample_rate,
        callback=_Callback(),
        api_key=settings.dashscope_api_key,
    )
    try:
        response = recognition.call(str(path))
    except Exception as exc:
        raise ModelCallError(
            f"语音识别调用失败（{settings.asr_realtime_model}）：{type(exc).__name__}",
            hint="检查音频格式（建议 16kHz 单声道 WAV）、密钥与网络。",
        ) from exc

    status_code = getattr(response, "status_code", None) or _get_attr(response, "status_code", 200)
    if status_code and int(status_code) >= 400:
        message = getattr(response, "message", "") or _get_attr(response, "message", "")
        raise ModelCallError(f"语音识别返回错误 {status_code}: {message}")

    sentences = _sentences_from_output(_get_attr(response, "output", None))
    if not sentences and collected:
        sentences = collected
    if not sentences and callback_error:
        raise ModelCallError(f"语音识别失败：{callback_error[0][:300]}")
    if not sentences:
        raise ModelCallError(
            "语音识别未返回任何句子。",
            hint="确认音频不为空且包含可辨识的语音；空音频不会生成笔记内容。",
        )

    return _combine(sentences, settings.asr_realtime_model, (time.perf_counter() - started) * 1000)


_SENSEVOICE_EMOTION_RE = re.compile(r"<\|(HAPPY|SAD|ANGRY|NEUTRAL|FEARFUL|DISGUSTED|SURPRISED)\|>", re.IGNORECASE)
_SENSEVOICE_TAG_RE = re.compile(r"<\|[^|]+\|>")


_SHERPA_RUNTIME_LOCK = threading.Lock()
_SHERPA_RECOGNIZER_CACHE: dict[str, Any] = {}
_SHERPA_SPEAKER_CACHE: dict[str, Any] = {}


def _sherpa_model_paths() -> tuple[Path, Path] | None:
    """内部辅助：处理sherpa大模型paths。"""
    from config import REPO_ROOT

    configured = Path(settings.local_asr_model_dir).expanduser()
    if not configured.is_absolute():
        configured = (REPO_ROOT / configured).resolve()
    candidates = [
        configured,
        (REPO_ROOT / "data" / "models" / "sherpa" / "sensevoice").resolve(),
        (REPO_ROOT / "data" / "models" / "sensevoice").resolve(),
    ]
    for root in candidates:
        if not root.exists():
            continue
        tokens = root / "tokens.txt"
        for name in ("model.int8.onnx", "model.onnx"):
            model_file = root / name
            if model_file.exists() and tokens.exists():
                return model_file, tokens
    return None


def _sherpa_speaker_model_path() -> Path | None:
    """内部辅助：处理sherpa说话人大模型路径。"""
    from config import REPO_ROOT

    configured = Path(settings.local_asr_model_dir).expanduser()
    if not configured.is_absolute():
        configured = (REPO_ROOT / configured).resolve()
    search_dirs = [
        configured,
        configured.parent,
        (REPO_ROOT / "data" / "models" / "sherpa").resolve(),
        (REPO_ROOT / "data" / "models").resolve(),
    ]
    preferred_names = (
        "3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx",
        "wespeaker_zh_cnceleb_resnet34.onnx",
        "speaker_embedding.onnx",
    )
    for folder in search_dirs:
        if not folder.exists():
            continue
        for name in preferred_names:
            candidate = folder / name
            if candidate.is_file() and candidate.stat().st_size > 100_000:
                return candidate
        for candidate in sorted(folder.glob("*speaker*.onnx")):
            if candidate.is_file() and candidate.stat().st_size > 100_000:
                return candidate
    return None


def local_asr_capabilities() -> dict[str, Any]:
    """处理local语音识别capabilities（Report available on-device ASR engines without importing heavy runtimes.）。"""
    import importlib.util

    has_sherpa_pkg = importlib.util.find_spec("sherpa_onnx") is not None
    sherpa_files = _sherpa_model_paths() is not None
    spk_model = _sherpa_speaker_model_path() is not None
    has_whisper_pkg = importlib.util.find_spec("faster_whisper") is not None
    return {
        "asrMode": settings.asr_mode,
        "localSherpaReady": bool(has_sherpa_pkg and sherpa_files),
        "localSherpaInstalled": has_sherpa_pkg,
        "localSherpaModelFound": sherpa_files,
        "speakerDiarizationReady": bool(has_sherpa_pkg and spk_model),
        "localWhisperReady": has_whisper_pkg,
        "dashscopeReady": settings.dashscope_configured,
        "windowsSapiReady": os.name == "nt",
        "vadEnabled": settings.vad_enabled,
    }


def _get_cached_sherpa_recognizer(model_file: Path, tokens_file: Path) -> Any:
    """内部辅助：获取cachedsherparecognizer。"""
    import sherpa_onnx

    key = f"{model_file.resolve()}|{tokens_file.resolve()}"
    with _SHERPA_RUNTIME_LOCK:
        cached = _SHERPA_RECOGNIZER_CACHE.get(key)
        if cached is not None:
            return cached
        rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model_file),
            tokens=str(tokens_file),
            use_itn=True,
            num_threads=max(2, min(6, os.cpu_count() or 4)),
        )
        _SHERPA_RECOGNIZER_CACHE[key] = rec
        return rec


def _get_cached_speaker_extractor(model_file: Path) -> Any:
    """内部辅助：获取cached说话人extractor。"""
    import sherpa_onnx

    key = str(model_file.resolve())
    with _SHERPA_RUNTIME_LOCK:
        cached = _SHERPA_SPEAKER_CACHE.get(key)
        if cached is not None:
            return cached
        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=str(model_file),
            num_threads=max(2, min(4, os.cpu_count() or 4)),
            provider="cpu",
        )
        ext = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
        _SHERPA_SPEAKER_CACHE[key] = ext
        return ext


def _load_audio_16k_mono_float32(path: Path) -> tuple[Any, int]:
    """内部辅助：加载课堂录音16kmonofloat32。"""
    import numpy as np

    target_sr = 16000
    if path.suffix.lower() == ".wav":
        with wave.open(str(path), "rb") as handle:
            nchannels = handle.getnchannels() or 1
            sampwidth = handle.getsampwidth()
            sr = handle.getframerate() or target_sr
            frames = handle.readframes(handle.getnframes())
        if sampwidth == 2:
            samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        elif sampwidth == 4:
            samples = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
        else:
            samples = (np.frombuffer(frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
        if nchannels > 1:
            usable = len(samples) - (len(samples) % nchannels)
            samples = samples[:usable].reshape(-1, nchannels).mean(axis=1).astype(np.float32)
        if sr != target_sr and len(samples) > 1:
            new_len = max(1, int(round(len(samples) * target_sr / sr)))
            samples = np.interp(
                np.linspace(0, len(samples) - 1, new_len),
                np.arange(len(samples)),
                samples,
            ).astype(np.float32)
        return samples, target_sr

    # Fallback via ffmpeg for mp3/m4a/webm/ogg/opus if installed
    fd, tmp_wav = tempfile.mkstemp(suffix=".wav", prefix="sp_dec_")
    os.close(fd)
    tmp_path = Path(tmp_wav)
    try:
        completed = subprocess.run(
            ["ffmpeg", "-y", "-i", str(path), "-ac", "1", "-ar", str(target_sr), "-f", "wav", str(tmp_path)],
            capture_output=True,
            timeout=45,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if completed.returncode != 0 or not tmp_path.exists():
            raise ModelCallError("当前音频格式暂需 WAV 或本机安装 ffmpeg 解码。")
        return _load_audio_16k_mono_float32(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)


def _compute_speaker_embedding(extractor: Any, audio: Any, sr: int) -> Any | None:
    """内部辅助：计算说话人embedding。"""
    import numpy as np

    if extractor is None or len(audio) < int(sr * 0.6):
        return None
    try:
        stream = extractor.create_stream()
        stream.accept_waveform(sr, audio.tolist() if hasattr(audio, "tolist") else audio)
        stream.input_finished()
        if not extractor.is_ready(stream):
            return None
        vec = np.asarray(extractor.compute(stream), dtype=np.float32)
        norm = float(np.linalg.norm(vec))
        if norm < 1e-6:
            return None
        return vec / norm
    except Exception:
        return None


def _segment_speech_regions(samples: Any, sr: int, extractor: Any | None) -> list[tuple[int, int]]:
    """内部辅助：处理语音分段speechregions。"""
    import numpy as np

    total = len(samples)
    if total == 0:
        return []
    frame_len = int(sr * 0.03)
    hop = int(sr * 0.01)
    if total <= frame_len * 2:
        return [(0, total)]

    n_frames = max(1, (total - frame_len) // hop + 1)
    rms = np.empty(n_frames, dtype=np.float32)
    for i in range(n_frames):
        seg = samples[i * hop : i * hop + frame_len]
        rms[i] = float(np.sqrt(np.mean(seg * seg) + 1e-12))

    peak_rms = float(np.max(rms)) if n_frames else 0.0
    if peak_rms < 0.002:
        return []
    noise_floor = float(np.percentile(rms, 18))
    threshold = max(0.006, min(peak_rms * 0.30, noise_floor * 2.4 + 0.004))

    voiced = rms >= threshold
    min_gap_frames = int(0.36 / 0.01)
    min_speech_frames = int(0.24 / 0.01)
    pad_frames = int(0.10 / 0.01)

    # Bridge brief mid-word pauses shorter than 360ms
    i = 0
    while i < n_frames:
        if voiced[i]:
            j = i
            while j < n_frames and voiced[j]:
                j += 1
            k = j
            while k < n_frames and not voiced[k]:
                k += 1
            if k < n_frames and (k - j) < min_gap_frames:
                voiced[j:k] = True
                continue
            i = k
        else:
            i += 1

    raw_regions: list[tuple[int, int]] = []
    i = 0
    while i < n_frames:
        if not voiced[i]:
            i += 1
            continue
        j = i
        while j < n_frames and voiced[j]:
            j += 1
        if (j - i) >= min_speech_frames:
            s_idx = max(0, (i - pad_frames) * hop)
            e_idx = min(total, (j + pad_frames) * hop + frame_len)
            if raw_regions and s_idx <= raw_regions[-1][1]:
                raw_regions[-1] = (raw_regions[-1][0], max(raw_regions[-1][1], e_idx))
            else:
                raw_regions.append((s_idx, e_idx))
        i = j

    if not raw_regions:
        return [(0, total)]

    # Split very long uninterrupted regions (>8.5s) at neural speaker-change points or energy dips
    refined: list[tuple[int, int]] = []
    max_chunk = int(sr * 8.5)
    win = int(sr * 2.2)
    step = int(sr * 1.2)
    for start_i, end_i in raw_regions:
        if (end_i - start_i) <= max_chunk:
            refined.append((start_i, end_i))
            continue
        sub_splits = [start_i]
        prev_emb = None
        last_cut = start_i
        pos = start_i
        while pos + win <= end_i:
            chunk = samples[pos : pos + win]
            cur_emb = _compute_speaker_embedding(extractor, chunk, sr) if extractor is not None else None
            need_split = False
            if prev_emb is not None and cur_emb is not None:
                sim = float(np.dot(prev_emb, cur_emb))
                if sim < 0.46 and (pos - last_cut) >= int(sr * 1.8):
                    need_split = True
            if (pos - last_cut) >= int(sr * 14.0):
                need_split = True
            if need_split:
                # Find quietest 100ms dip near pos
                search_lo = max(last_cut + int(sr * 1.0), pos - int(sr * 0.6))
                search_hi = min(end_i - int(sr * 0.8), pos + int(sr * 0.6))
                cut = pos
                if search_hi > search_lo + int(sr * 0.1):
                    best_e = float("inf")
                    for c in range(search_lo, search_hi, int(sr * 0.05)):
                        wseg = samples[c : c + int(sr * 0.1)]
                        e_val = float(np.mean(wseg * wseg))
                        if e_val < best_e:
                            best_e = e_val
                            cut = c + int(sr * 0.05)
                sub_splits.append(cut)
                last_cut = cut
                prev_emb = cur_emb
            elif cur_emb is not None:
                prev_emb = cur_emb
            pos += step
        sub_splits.append(end_i)
        for a, b in zip(sub_splits, sub_splits[1:]):
            if b - a >= int(sr * 0.35):
                refined.append((a, b))

    return refined or [(0, total)]


def _transcribe_local_sherpa_sync(path: Path) -> AsrResult:
    """内部辅助：语音转写localsherpa同步。"""
    try:
        import numpy as np
        import sherpa_onnx  # noqa: F401
    except Exception as exc:
        raise ConfigurationError(
            "本地 sherpa-onnx 未安装，无法使用离线 SenseVoice 转写。",
            hint="执行 pip install sherpa-onnx numpy 并下载 SenseVoice ONNX 模型到 data/models/sherpa/sensevoice。",
        ) from exc

    paths = _sherpa_model_paths()
    if paths is None:
        raise ConfigurationError(
            f"未在 {settings.local_asr_model_dir} 或 data/models/sherpa/sensevoice 找到 SenseVoice 模型文件。",
            hint="请下载 SenseVoice ONNX 模型或在设置中切换云端语音模型。",
        )
    model_file, tokens_file = paths
    started = time.perf_counter()
    recognizer = _get_cached_sherpa_recognizer(model_file, tokens_file)
    spk_model = _sherpa_speaker_model_path()
    extractor = _get_cached_speaker_extractor(spk_model) if spk_model is not None else None

    samples, sr = _load_audio_16k_mono_float32(path)
    if len(samples) == 0:
        raise ModelCallError("音频内容为空。")
    peak = float(np.max(np.abs(samples)))
    if peak > 0.002 and peak < 0.45:
        gain = min(8.0, 0.72 / peak)
        samples = np.clip(samples * gain, -1.0, 1.0).astype(np.float32)

    regions = _segment_speech_regions(samples, sr, extractor)
    if not regions:
        raise ModelCallError("本地 SenseVoice 未检测到有效人声。")

    decoded_turns: list[dict[str, Any]] = []
    detected_emotion: str | None = None
    for s_idx, e_idx in regions:
        seg_audio = samples[s_idx:e_idx]
        if len(seg_audio) < int(sr * 0.2):
            continue
        stream = recognizer.create_stream()
        stream.accept_waveform(sr, seg_audio)
        recognizer.decode_stream(stream)
        raw_text = str(stream.result.text or "").strip()
        emo_match = _SENSEVOICE_EMOTION_RE.search(raw_text)
        if emo_match and not detected_emotion:
            detected_emotion = emo_match.group(1).lower()
        clean_text = _SENSEVOICE_TAG_RE.sub("", raw_text).strip()
        if not clean_text:
            continue
        emb = _compute_speaker_embedding(extractor, seg_audio, sr)
        decoded_turns.append({
            "start_ms": int(s_idx * 1000 / sr),
            "end_ms": max(int(s_idx * 1000 / sr) + 100, int(e_idx * 1000 / sr)),
            "text": clean_text,
            "emb": emb,
        })

    if not decoded_turns:
        raise ModelCallError("本地 SenseVoice 未识别到有效语音。")

    # Neural 3D-Speaker voiceprint clustering (cosine threshold 0.48)
    centroids: list[dict[str, Any]] = []
    for turn in decoded_turns:
        emb = turn["emb"]
        if emb is None:
            turn["speaker_idx"] = None
            continue
        best_idx = -1
        best_sim = -1.0
        for idx, cluster in enumerate(centroids):
            sim = float(np.dot(cluster["vec"], emb))
            if sim > best_sim:
                best_sim = sim
                best_idx = idx
        if best_idx >= 0 and best_sim >= 0.48:
            c = centroids[best_idx]
            new_vec = c["vec"] * c["count"] + emb
            norm = float(np.linalg.norm(new_vec)) or 1.0
            c["vec"] = new_vec / norm
            c["count"] += 1
            turn["speaker_idx"] = best_idx
        elif len(centroids) < 8:
            centroids.append({"vec": emb.copy(), "count": 1})
            turn["speaker_idx"] = len(centroids) - 1
        else:
            turn["speaker_idx"] = max(0, best_idx)

    # Assign very short turns (<0.6s) without embeddings to nearest neighboring speaker
    for idx, turn in enumerate(decoded_turns):
        if turn["speaker_idx"] is not None:
            continue
        assigned = 0
        if idx > 0 and decoded_turns[idx - 1]["speaker_idx"] is not None:
            assigned = int(decoded_turns[idx - 1]["speaker_idx"])
        else:
            for nxt in decoded_turns[idx + 1 :]:
                if nxt["speaker_idx"] is not None:
                    assigned = int(nxt["speaker_idx"])
                    break
        turn["speaker_idx"] = assigned

    # Merge adjacent turns from the same speaker separated by short pauses (<1.8s)
    merged_sentences: list[AsrSentence] = []
    for turn in decoded_turns:
        spk_num = int(turn["speaker_idx"]) + 1
        spk_id = f"spk_{spk_num}"
        spk_label = f"说话人 {spk_num}"
        if (
            merged_sentences
            and merged_sentences[-1].speaker_id == spk_id
            and (turn["start_ms"] - merged_sentences[-1].end_ms) <= 1800
            and (turn["end_ms"] - merged_sentences[-1].start_ms) <= 24000
        ):
            prev = merged_sentences[-1]
            sep = "" if prev.text.endswith(("。", "！", "？", "，", ".", "!", "?")) else "，"
            prev.text = f"{prev.text}{sep}{turn['text']}"
            prev.end_ms = turn["end_ms"]
        else:
            merged_sentences.append(
                AsrSentence(
                    text=turn["text"],
                    start_ms=turn["start_ms"],
                    end_ms=turn["end_ms"],
                    confidence=0.94,
                    speaker_id=spk_id,
                    speaker_label=spk_label,
                )
            )

    unique_speakers = {s.speaker_id for s in merged_sentences if s.speaker_id}
    speaker_count = max(1, len(unique_speakers))
    if speaker_count >= 2:
        transcript = "\n".join(f"{s.speaker_label}：{s.text}" for s in merged_sentences)
    else:
        transcript = "\n".join(s.text for s in merged_sentences)

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return AsrResult(
        transcript=transcript,
        confidence=0.94,
        sentences=merged_sentences,
        words=[],
        model="sensevoice-3dspeaker-local" if extractor is not None else "sensevoice-onnx-local",
        latency_ms=latency_ms,
        emotion_tag=detected_emotion,
        engine="local_sherpa",
        speaker_count=speaker_count,
    )


def _transcribe_local_whisper_sync(path: Path) -> AsrResult:
    """内部辅助：语音转写localwhisper同步。"""
    try:
        from faster_whisper import WhisperModel
    except Exception as exc:
        raise ConfigurationError(
            "本地 faster-whisper 未安装。",
            hint="执行 pip install faster-whisper 后即可启用离线 Whisper 转写。",
        ) from exc

    started = time.perf_counter()
    model = WhisperModel(settings.local_whisper_model, device="auto", compute_type="int8")
    segments_iter, _info = model.transcribe(
        str(path), vad_filter=settings.vad_enabled, word_timestamps=True
    )
    sentences: list[AsrSentence] = []
    words: list[AsrWord] = []
    for seg in segments_iter:
        text = (seg.text or "").strip()
        if not text:
            continue
        seg_words: list[AsrWord] = []
        for w in getattr(seg, "words", None) or []:
            wt = (getattr(w, "word", "") or "").strip()
            if wt:
                item = AsrWord(
                    text=wt,
                    start_ms=int((getattr(w, "start", 0.0) or 0.0) * 1000),
                    end_ms=int((getattr(w, "end", 0.0) or 0.0) * 1000),
                )
                seg_words.append(item)
                words.append(item)
        sentences.append(
            AsrSentence(
                text=text,
                start_ms=int((seg.start or 0.0) * 1000),
                end_ms=int((seg.end or 0.0) * 1000),
                confidence=0.9,
                words=seg_words,
            )
        )
    if not sentences:
        raise ModelCallError("本地 faster-whisper 未识别到有效语音。")
    result = _combine(
        sentences,
        f"faster-whisper-{settings.local_whisper_model}",
        (time.perf_counter() - started) * 1000,
    )
    result.engine = "local_whisper"
    return result


async def _try_provider_audio_transcription(path: Path) -> AsrResult | None:
    """内部辅助：处理try模型服务商课堂录音transcription（Use any configured OpenAI-compatible provider supporting /audio/transcriptions.）。"""
    from database import ApiProviderConfig
    from sqlalchemy import select

    try:
        async with AsyncSessionLocal() as db:
            rows = (
                await db.execute(
                    select(ApiProviderConfig).order_by(
                        ApiProviderConfig.sort_order.asc(),
                        ApiProviderConfig.created_at.asc(),
                    )
                )
            ).scalars().all()
    except Exception:
        return None

    candidates: list[tuple[str, str, str, str, str]] = []
    for row in rows:
        if not row.enabled or not (row.api_key or "").strip() or not (row.base_url or "").strip():
            continue
        preset = (row.preset_id or "custom").strip().lower()
        protocol = (row.protocol or "openai").strip().lower()
        models_raw: list[dict[str, Any]] = []
        try:
            parsed = json.loads(row.models_json or "[]")
            if isinstance(parsed, list):
                models_raw = parsed
        except Exception:
            models_raw = []

        asr_model: str | None = None
        for m in models_raw:
            if not isinstance(m, dict) or not m.get("enabled", True):
                continue
            mid = str(m.get("id") or "").strip()
            if not mid:
                continue
            low = mid.lower()
            if any(k in low for k in ("sensevoice", "whisper", "paraformer", "telespeech", "asr")):
                asr_model = mid
                break
        if asr_model is None:
            if preset == "siliconflow":
                asr_model = "FunAudioLLM/SenseVoiceSmall"
            elif preset == "openai":
                asr_model = "whisper-1"
            elif preset == "groq":
                asr_model = "whisper-large-v3-turbo"
            elif protocol == "gemini" or preset == "gemini":
                asr_model = _pick_provider_model(row, tier="fast")
        if asr_model:
            candidates.append((preset, protocol, row.base_url.rstrip("/"), str(row.api_key), asr_model))

    if not candidates:
        return None

    audio_bytes = await asyncio.to_thread(path.read_bytes)
    duration_ms = 5000
    if path.suffix.lower() == ".wav":
        try:
            with wave.open(str(path), "rb") as handle:
                sr = handle.getframerate() or 16000
                duration_ms = max(1, int(handle.getnframes() * 1000 / sr))
        except Exception:
            pass

    for preset, protocol, base_url, api_key, model_id in candidates:
        started = time.perf_counter()
        try:
            clean_text = ""
            if protocol == "gemini" or preset == "gemini":
                gemini_root = re.sub(r"/openai/?$", "", base_url.rstrip("/"), flags=re.IGNORECASE)
                endpoint = f"{gemini_root}/models/{model_id}:generateContent?key={api_key.strip()}"
                mime = "audio/wav" if path.suffix.lower() == ".wav" else "audio/mpeg"
                payload = {
                    "contents": [{
                        "parts": [
                            {"text": "请逐字准确转写这段音频中的中文/英文讲话内容，只输出转写文字本身，不要任何解释。若无有效人声请只回复空字符串。"},
                            {"inlineData": {"mimeType": mime, "data": base64.b64encode(audio_bytes).decode("ascii")}},
                        ]
                    }]
                }
                async with httpx.AsyncClient(timeout=45.0) as client:
                    resp = await client.post(endpoint, json=payload)
                if resp.status_code != 200:
                    continue
                data = resp.json()
                parts = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
                raw_text = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict)).strip()
                clean_text = _SENSEVOICE_TAG_RE.sub("", raw_text).strip()
            else:
                endpoint = base_url if base_url.endswith("/audio/transcriptions") else f"{base_url}/audio/transcriptions"
                async with httpx.AsyncClient(timeout=45.0) as client:
                    resp = await client.post(
                        endpoint,
                        headers={"Authorization": f"Bearer {api_key}"},
                        data={"model": model_id, "language": "zh"},
                        files={"file": (path.name or "chunk.wav", audio_bytes, "audio/wav")},
                    )
                if resp.status_code != 200:
                    continue
                data = resp.json()
                raw_text = str(data.get("text") or "").strip()
                clean_text = _SENSEVOICE_TAG_RE.sub("", raw_text).strip()
            if not clean_text:
                continue
            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            sentence = AsrSentence(text=clean_text, start_ms=0, end_ms=duration_ms, confidence=0.9)
            return AsrResult(
                transcript=clean_text,
                confidence=0.9,
                sentences=[sentence],
                words=[],
                model=model_id,
                latency_ms=latency_ms,
                emotion_tag=None,
                engine=f"provider_{preset}",
            )
        except Exception as exc:
            logger.debug("Provider audio transcription skipped (%s): %s", preset, exc)
            continue
    return None


def _transcribe_windows_sapi_sync(path: Path) -> AsrResult | None:
    """内部辅助：语音转写windowssapi同步（Offline Windows System.Speech dictation on valid 16kHz PCM WAV recordings.）。"""
    if os.name != "nt" or path.suffix.lower() != ".wav" or not path.exists():
        return None
    norm_tmp: Path | None = None
    try:
        if path.stat().st_size < 1000:
            return None
        with wave.open(str(path), "rb") as handle:
            nchannels = handle.getnchannels() or 1
            sampwidth = handle.getsampwidth()
            sr = handle.getframerate() or 16000
            nframes = handle.getnframes()
            if sampwidth != 2 or sr < 8000 or nframes < max(1600, sr // 4):
                return None
            raw = handle.readframes(min(nframes, sr * 180))
        total_samples = len(raw) // 2
        if total_samples <= 0:
            return None
        samples = struct.unpack(f"<{total_samples}h", raw)
        if nchannels > 1:
            mono = [
                int(sum(samples[i : i + nchannels]) / nchannels)
                for i in range(0, total_samples - (total_samples % nchannels), nchannels)
            ]
        else:
            mono = list(samples)
        if not mono:
            return None
        peak = max((abs(s) for s in mono), default=0)
        sq = sum((s / 32768.0) ** 2 for s in mono[:: max(1, len(mono) // 3000)])
        rms = math.sqrt(sq / max(1, len(mono[:: max(1, len(mono) // 3000)])))
        if rms < 0.0012 or peak < 40:
            return None
        duration_ms = max(1, int(nframes * 1000 / sr))

        target_wav = path
        if peak < 18000 or nchannels > 1:
            gain = min(12.0, 22000.0 / max(1, peak))
            boosted = [max(-32767, min(32767, int(s * gain))) for s in mono]
            fd, tmp_name = tempfile.mkstemp(suffix=".wav", prefix="sp_sapi_")
            os.close(fd)
            norm_tmp = Path(tmp_name)
            with wave.open(str(norm_tmp), "wb") as out_wav:
                out_wav.setnchannels(1)
                out_wav.setsampwidth(2)
                out_wav.setframerate(sr)
                out_wav.writeframes(struct.pack(f"<{len(boosted)}h", *boosted))
            target_wav = norm_tmp
    except Exception:
        if norm_tmp is not None and norm_tmp.exists():
            norm_tmp.unlink(missing_ok=True)
        return None

    ps_script = """
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$rec = $null
foreach ($code in @('zh-CN', 'en-US')) {
  try {
    $rec = [System.Speech.Recognition.SpeechRecognitionEngine]::new([System.Globalization.CultureInfo]$code)
    break
  } catch {}
}
if ($null -eq $rec) {
  $first = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Select-Object -First 1
  if ($null -ne $first) { $rec = [System.Speech.Recognition.SpeechRecognitionEngine]::new($first) }
}
if ($null -eq $rec) { exit 0 }
$rec.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
$rec.SetInputToWaveFile($env:SP_WAV_PATH)
$parts = New-Object System.Collections.Generic.List[string]
for ($i = 0; $i -lt 64; $i++) {
  try {
    $res = $rec.Recognize()
    if ($null -eq $res) { break }
    if ($res.Text) { $parts.Add($res.Text.Trim()) }
  } catch { break }
}
$rec.Dispose()
if ($parts.Count -gt 0) { [Console]::WriteLine(($parts -join ' ')) }
""".strip()

    started = time.perf_counter()
    env = dict(os.environ)
    env["SP_WAV_PATH"] = str(target_wav.resolve())
    try:
        completed = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception as exc:
        logger.debug("Windows SAPI recognition failed: %s", exc)
        return None
    finally:
        if norm_tmp is not None and norm_tmp.exists():
            norm_tmp.unlink(missing_ok=True)

    if completed.returncode != 0:
        return None
    clean_text = re.sub(r"\s+", " ", (completed.stdout or "").strip())
    if not clean_text:
        return None
    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    sentence = AsrSentence(text=clean_text, start_ms=0, end_ms=duration_ms, confidence=0.82)
    return AsrResult(
        transcript=clean_text,
        confidence=0.82,
        sentences=[sentence],
        words=[],
        model="windows-speech-zh-CN",
        latency_ms=latency_ms,
        emotion_tag=None,
        engine="windows_sapi",
    )


async def transcribe_local_file(path: Path) -> AsrResult:
    """语音转写local文件。"""
    mode = (settings.asr_mode or "auto").strip().lower()
    if mode == "local_sherpa":
        return await asyncio.to_thread(_transcribe_local_sherpa_sync, path)
    if mode == "local_whisper":
        return await asyncio.to_thread(_transcribe_local_whisper_sync, path)
    if mode == "client_only":
        raise ValidationError(
            "当前处于仅接收端侧本地转写模式，请调用 /transcript-ingest 上报本地转写结果。"
        )
    if mode == "auto":
        caps = local_asr_capabilities()
        if caps["localSherpaReady"]:
            try:
                return await asyncio.to_thread(_transcribe_local_sherpa_sync, path)
            except Exception as exc:
                logger.debug("Local sherpa ASR skipped for %s: %s", path.name, exc)
        if caps["localWhisperReady"] and not settings.dashscope_configured:
            try:
                return await asyncio.to_thread(_transcribe_local_whisper_sync, path)
            except Exception as exc:
                logger.debug("Local whisper ASR skipped for %s: %s", path.name, exc)
    if settings.dashscope_configured:
        return await asyncio.to_thread(_transcribe_local_sync, path)
    provider_res = await _try_provider_audio_transcription(path)
    if provider_res is not None:
        return provider_res
    sapi_res = await asyncio.to_thread(_transcribe_windows_sapi_sync, path)
    if sapi_res is not None:
        return sapi_res
    return await asyncio.to_thread(_transcribe_local_sync, path)


async def transcribe_public_url(
    url: str,
    *,
    hotwords: list[str] | None = None,
) -> AsrResult:
    """语音转写public网址（High-accuracy asynchronous transcription with word timestamps.）。"""
    _require_dashscope()
    try:
        from dashscope.audio.asr import Transcription
    except Exception as exc:  # pragma: no cover
        raise ConfigurationError("dashscope SDK 不可用，无法进行文件转写。") from exc

    started = time.perf_counter()

    def _run() -> dict[str, Any]:
        """内部辅助：执行_run。"""
        response = Transcription.async_call(
            model=settings.asr_file_model,
            file_urls=[url],
            api_key=settings.dashscope_api_key,
            **({"vocabulary": hotwords} if hotwords else {}),
        )
        status_code = getattr(response, "status_code", 200)
        if int(status_code) >= 400:
            raise RuntimeError(f"submit failed {status_code}: {getattr(response, 'message', '')}")
        output = getattr(response, "output", {}) or {}
        task_id = _get_attr(output, "task_id")
        if not task_id:
            raise RuntimeError("no task_id returned")
        return Transcription.wait(task=task_id, api_key=settings.dashscope_api_key)

    try:
        task_result = await asyncio.to_thread(_run)
    except Exception as exc:
        raise ModelCallError(
            f"异步转写失败（{settings.asr_file_model}）：{type(exc).__name__}",
            hint="paraformer-v2 需要公网可访问的音频 URL；本地演示请使用实时识别路径。",
        ) from exc

    output = _get_attr(task_result, "output", {}) or {}
    results = _get_attr(output, "results", []) or []
    transcription_url = None
    for item in results:
        transcription_url = _get_attr(item, "transcription_url", None) or transcription_url
    if not transcription_url:
        raise ModelCallError("paraformer-v2 未返回 transcription_url。")

    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.get(str(transcription_url))
        response.raise_for_status()
        payload = response.json()

    transcripts = payload.get("transcripts") or []
    sentences: list[AsrSentence] = []
    for transcript in transcripts:
        for sentence in transcript.get("sentences") or []:
            parsed = _parse_sentence(sentence)
            if parsed:
                sentences.append(parsed)
    if not sentences:
        raise ModelCallError("paraformer-v2 转写结果为空。")
    return _combine(sentences, settings.asr_file_model, (time.perf_counter() - started) * 1000)


class LiveAsrSession:
    """Threaded bridge between a FastAPI WebSocket and DashScope streaming ASR."""

    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        """初始化实例状态与内部属性。"""
        self.loop = loop
        self.events: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._input: queue.Queue[bytes | None] = queue.Queue()
        self._thread: threading.Thread | None = None
        self._error: list[str] = []
        self._closed = False
        self.model = settings.asr_realtime_model
        self.api_key = settings.dashscope_api_key

    def start(self) -> None:
        """启动start。"""
        _require_dashscope()
        self._thread = threading.Thread(target=self._worker, name="dashscope-asr", daemon=True)
        self._thread.start()

    def _emit(self, payload: dict[str, Any]) -> None:
        """内部辅助：处理emit。"""
        self.loop.call_soon_threadsafe(self.events.put_nowait, payload)

    def _worker(self) -> None:
        """内部辅助：处理worker。"""
        try:
            from dashscope.audio.asr import Recognition, RecognitionCallback
        except Exception as exc:
            self._emit({"type": "error", "message": f"dashscope import failed: {exc}"})
            return

        outer = self

        class _Callback(RecognitionCallback):
            def on_event(self, result: Any) -> None:  # type: ignore[override]
                """响应事件课堂事件。"""
                output = _get_attr(result, "output", None)
                for sentence in _sentences_from_output(output):
                    outer._emit(
                        {
                            "type": "sentence",
                            "text": sentence.text,
                            "startMs": sentence.start_ms,
                            "endMs": sentence.end_ms,
                            "confidence": sentence.confidence,
                        }
                    )

            def on_complete(self) -> None:  # type: ignore[override]
                """响应事件标记完成。"""
                outer._emit({"type": "complete"})

            def on_error(self, result: Any) -> None:  # type: ignore[override]
                """响应事件错误响应。"""
                outer._emit({"type": "error", "message": str(result)[:300]})

        recognition = Recognition(
            model=self.model,
            format="pcm",
            sample_rate=16000,
            callback=_Callback(),
            api_key=self.api_key,
        )
        try:
            recognition.start()
            self._emit({"type": "started", "model": self.model})
            while True:
                frame = self._input.get()
                if frame is None:
                    break
                recognition.send_audio_frame(frame)
            recognition.stop()
        except Exception as exc:
            self._error.append(str(exc))
            self._emit({"type": "error", "message": f"{type(exc).__name__}: {exc}"[:300]})

    def push(self, frame: bytes) -> None:
        """推送push。"""
        if not self._closed:
            self._input.put(frame)

    def close(self) -> None:
        """关闭close。"""
        if self._closed:
            return
        self._closed = True
        self._input.put(None)
        if self._thread:
            self._thread.join(timeout=5.0)

# ---------------------------------------------------------------------------
# Phase 2: true SSE event stream and structured-output self-correction
# ---------------------------------------------------------------------------
def ensure_deepseek_available() -> None:
    """确保初始化deepseekavailable（Fail before an SSE response starts when the provider key is missing.）。"""
    model_router.deepseek_client()


def _anthropic_messages_endpoint(base_url: str) -> str:
    """内部辅助：处理anthropic消息列表endpoint。"""
    cleaned = base_url.strip().rstrip("/")
    if cleaned.endswith("/messages"):
        return cleaned
    if cleaned.endswith("/v1"):
        return f"{cleaned}/messages"
    return f"{cleaned}/v1/messages"


def _to_anthropic_content_blocks(raw_content: Any) -> list[dict[str, Any]]:
    """内部辅助：处理anthropiccontent要点块列表。"""
    if isinstance(raw_content, str):
        return [{"type": "text", "text": raw_content}] if raw_content else []
    if not isinstance(raw_content, list):
        text = str(raw_content or "")
        return [{"type": "text", "text": text}] if text else []
    blocks: list[dict[str, Any]] = []
    for part in raw_content:
        if not isinstance(part, dict):
            continue
        ptype = part.get("type")
        if ptype == "text" and part.get("text"):
            blocks.append({"type": "text", "text": str(part["text"])})
        elif ptype == "image_url":
            img_obj = part.get("image_url") or {}
            url = str(img_obj.get("url") or "") if isinstance(img_obj, dict) else str(img_obj)
            m = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", url, re.S)
            if m:
                blocks.append({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": m.group(1),
                        "data": m.group(2),
                    },
                })
        elif ptype == "image" and isinstance(part.get("source"), dict):
            blocks.append(part)
    return blocks


def _split_anthropic_messages(messages: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """内部辅助：拆分anthropic消息列表。"""
    system_parts: list[str] = []
    chat_messages: list[dict[str, Any]] = []
    for item in messages:
        role = str(item.get("role") or "user")
        raw_content = item.get("content")
        if role == "system":
            text = str(raw_content or "")
            if text.strip():
                system_parts.append(text)
            continue
        normalized_role = "assistant" if role == "assistant" else "user"
        is_multimodal = isinstance(raw_content, list)
        if not is_multimodal:
            text_val = str(raw_content or "")
            if chat_messages and chat_messages[-1]["role"] == normalized_role:
                prev = chat_messages[-1]["content"]
                if isinstance(prev, list):
                    prev.append({"type": "text", "text": text_val})
                else:
                    chat_messages[-1]["content"] = f"{prev}\n\n{text_val}"
            else:
                chat_messages.append({"role": normalized_role, "content": text_val})
        else:
            blocks = _to_anthropic_content_blocks(raw_content)
            if not blocks:
                blocks = [{"type": "text", "text": ""}]
            if chat_messages and chat_messages[-1]["role"] == normalized_role:
                prev = chat_messages[-1]["content"]
                if isinstance(prev, list):
                    prev.extend(blocks)
                else:
                    chat_messages[-1]["content"] = [{"type": "text", "text": str(prev)}] + blocks
            else:
                chat_messages.append({"role": normalized_role, "content": blocks})
    if not chat_messages:
        chat_messages.append({"role": "user", "content": "Hello"})
    return "\n\n".join(system_parts), chat_messages


ReasoningEffort = Literal["off", "low", "medium", "high", "max"]

_THINKING_BUDGET_TOKENS: dict[str, int] = {
    "low": 2048,
    "medium": 6144,
    "high": 12288,
    "max": 24576,
}

_NON_THINKING_MODEL_PATTERNS = (
    "gpt-6-luna",
    "gpt-6.1-terra",
    "gpt-4o",
    "gpt-4.1",
    "gpt-4-turbo",
    "gpt-3.5",
    "claude-haiku",
    "qwen-vl-",
    "doubao-seed-2-1-lite",
    "mimo-v2.6-pro-ultraspeed",
    "grok-4.1-fast",
)


def resolve_effective_reasoning_effort(
    reasoning_effort: ReasoningEffort | None,
    thinking_depth: Literal["off", "standard", "deep"] | None,
) -> ReasoningEffort:
    """解析定位effectivereasoningeffort。"""
    if reasoning_effort in {"off", "low", "medium", "high", "max"}:
        return reasoning_effort
    if thinking_depth == "off":
        return "off"
    if thinking_depth == "standard":
        return "low"
    return "high"


def _detect_vendor_family(
    provider: str,
    model_id: str,
    base_url: str = "",
    protocol: str = "openai",
) -> str:
    """内部辅助：检测vendorfamily。"""
    p = (provider or "").strip().lower()
    m = (model_id or "").strip().lower()
    u = (base_url or "").strip().lower()
    if protocol == "anthropic" or p in {"claude", "anthropic"} or "anthropic.com" in u:
        return "anthropic"
    if p == "openrouter" or "openrouter.ai" in u:
        return "openrouter"
    if p == "siliconflow" or "siliconflow.cn" in u:
        return "siliconflow"
    if p == "deepseek" or "api.deepseek.com" in u:
        return "deepseek"
    if p == "openai" or "api.openai.com" in u:
        return "openai"
    if p == "gemini" or "generativelanguage.googleapis.com" in u:
        return "gemini"
    if p == "dashscope" or "dashscope.aliyuncs.com" in u:
        return "dashscope"
    if p == "zhipu" or "bigmodel.cn" in u:
        return "zhipu"
    if p == "volcengine" or "volces.com" in u:
        return "volcengine"
    if p in {"kimi", "moonshot"} or "moonshot.cn" in u:
        return "kimi"
    if p == "xiaomi" or "xiaomimimo.com" in u:
        return "xiaomi"
    if p == "minimax" or "minimaxi.com" in u:
        return "minimax"
    if p == "grok" or "api.x.ai" in u:
        return "grok"
    if p == "ollama" or ":11434" in u:
        return "ollama"
    # Fallback inference by model ID prefix for custom/opencode relays
    if "deepseek" in m:
        return "deepseek"
    if m.startswith(("gpt-", "o1", "o3", "o4")):
        return "openai"
    if "gemini" in m:
        return "gemini"
    if m.startswith(("qwen", "qwq")):
        return "dashscope"
    if m.startswith("glm-"):
        return "zhipu"
    if "doubao" in m:
        return "volcengine"
    if "kimi" in m:
        return "kimi"
    if "mimo" in m:
        return "xiaomi"
    if "minimax" in m:
        return "minimax"
    if "grok" in m:
        return "grok"
    return "custom"


def _model_supports_thinking(
    model_id: str,
    provider_config: dict[str, Any] | None = None,
) -> bool:
    """内部辅助：处理大模型supportsthinking。"""
    clean_id = (model_id or "").strip().lower()
    if provider_config is not None:
        for item in provider_config.get("models") or []:
            if not isinstance(item, dict):
                continue
            mid = str(item.get("id") or "").strip().lower()
            if mid == clean_id:
                if "supportsThinking" in item:
                    return bool(item["supportsThinking"])
                if "supports_thinking" in item:
                    return bool(item["supports_thinking"])
    if any(pat in clean_id for pat in _NON_THINKING_MODEL_PATTERNS):
        return False
    return True


def build_vendor_reasoning_options(
    provider: str,
    model_id: str,
    effort: ReasoningEffort,
    *,
    base_url: str = "",
    protocol: str = "openai",
    provider_config: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any], bool]:
    """构建vendorreasoningoptions（Return official per-vendor (request_kwargs, extra_body, strip_temperature) for OpenAI-c...）。"""
    if not _model_supports_thinking(model_id, provider_config):
        return {}, {}, False

    vendor = _detect_vendor_family(provider, model_id, base_url=base_url, protocol=protocol)
    m = (model_id or "").strip().lower()
    req_kwargs: dict[str, Any] = {}
    extra_body: dict[str, Any] = {}
    strip_temperature = False

    if vendor == "deepseek":
        if effort == "off":
            extra_body["thinking"] = {"type": "disabled"}
        else:
            extra_body["thinking"] = {"type": "enabled"}
            req_kwargs["reasoning_effort"] = effort
            strip_temperature = True
    elif vendor == "openai":
        is_o_series = m.startswith(("o1", "o3", "o4")) or "/o1" in m or "/o3" in m or "/o4" in m
        if effort == "off":
            if is_o_series:
                req_kwargs["reasoning_effort"] = "low"
                strip_temperature = True
            else:
                req_kwargs["reasoning_effort"] = "none"
        else:
            mapped = "xhigh" if (effort == "max" and not is_o_series and ("6.2" in m or "5.2" in m or "5.3" in m)) else ("high" if effort == "max" else effort)
            req_kwargs["reasoning_effort"] = mapped
            strip_temperature = True
    elif vendor == "gemini":
        if effort == "off":
            req_kwargs["reasoning_effort"] = "none"
        else:
            req_kwargs["reasoning_effort"] = "high" if effort == "max" else effort
    elif vendor in {"dashscope", "siliconflow"}:
        if effort == "off":
            extra_body["enable_thinking"] = False
        else:
            extra_body["enable_thinking"] = True
            extra_body["thinking_budget"] = _THINKING_BUDGET_TOKENS.get(effort, 12288)
    elif vendor == "zhipu":
        extra_body["thinking"] = {"type": "disabled" if effort == "off" else "enabled"}
    elif vendor in {"volcengine", "kimi", "xiaomi", "minimax"}:
        if effort == "off":
            extra_body["thinking"] = {"type": "disabled"}
        else:
            extra_body["thinking"] = {"type": "enabled"}
            req_kwargs["reasoning_effort"] = "high" if effort == "max" else effort
    elif vendor == "grok":
        if effort != "off":
            req_kwargs["reasoning_effort"] = "low" if effort in {"low", "medium"} else "high"
    elif vendor == "openrouter":
        if effort == "off":
            extra_body["reasoning"] = {"enabled": False}
        else:
            extra_body["reasoning"] = {"effort": "high" if effort == "max" else effort}
    elif vendor == "ollama":
        extra_body["think"] = effort != "off"
    else:
        if effort != "off":
            req_kwargs["reasoning_effort"] = "high" if effort == "max" else effort

    return req_kwargs, extra_body, strip_temperature


async def _iter_anthropic_stream(
    *,
    model_id: str,
    messages: list[dict[str, Any]],
    temperature: float,
    max_tokens: int | None,
    timeout: float,
    base_url: str,
    api_key: str,
    thinking_depth: Literal["off", "standard", "deep"] | None,
    reasoning_effort: ReasoningEffort | None = None,
) -> AsyncIterator[StreamChunk]:
    """内部辅助：处理iteranthropic流式通道。"""
    endpoint = _anthropic_messages_endpoint(base_url)
    system_text, chat_messages = _split_anthropic_messages(messages)
    resolved_max_tokens = max_tokens or 8192
    effort = resolve_effective_reasoning_effort(reasoning_effort, thinking_depth)
    supports_think = _model_supports_thinking(model_id, None)

    def _build_payload(enable_thinking: bool) -> dict[str, Any]:
        """内部辅助：构建请求载荷。"""
        body: dict[str, Any] = {
            "model": model_id,
            "messages": chat_messages,
            "max_tokens": resolved_max_tokens,
            "stream": True,
        }
        if system_text:
            body["system"] = system_text
        if enable_thinking and effort != "off" and supports_think:
            budget = _THINKING_BUDGET_TOKENS.get(effort, 12288)
            body["max_tokens"] = max(resolved_max_tokens, budget + 4096)
            body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        else:
            body["temperature"] = temperature
        return body

    input_tokens = 0
    output_tokens = 0
    cached_tokens = 0
    headers = {
        "x-api-key": api_key.strip(),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=12.0)) as client:
        for allow_thinking in ((True, False) if (effort != "off" and supports_think) else (False,)):
            payload = _build_payload(allow_thinking)
            async with client.stream("POST", endpoint, json=payload, headers=headers) as resp:
                if resp.status_code == 400 and allow_thinking:
                    detail = (await resp.aread()).decode("utf-8", errors="replace")[:240]
                    if any(k in detail.lower() for k in ("thinking", "budget", "max_tokens")):
                        logger.info("Anthropic model %s rejected thinking param, retrying plain", model_id)
                        continue
                    raise ModelCallError(f"Claude 接口返回 HTTP {resp.status_code}：{detail}")
                if resp.status_code >= 400:
                    detail = (await resp.aread()).decode("utf-8", errors="replace")[:200]
                    raise ModelCallError(f"Claude 接口返回 HTTP {resp.status_code}：{detail}")
                async for raw_line in resp.aiter_lines():
                    line = raw_line.strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        event = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    etype = event.get("type")
                    if etype == "message_start":
                        usage = (event.get("message") or {}).get("usage") or {}
                        input_tokens = int(usage.get("input_tokens") or 0)
                        cached_tokens = int(usage.get("cache_read_input_tokens") or 0)
                    elif etype == "content_block_delta":
                        delta = event.get("delta") or {}
                        dtype = delta.get("type")
                        if dtype == "thinking_delta" and delta.get("thinking"):
                            yield StreamChunk(reasoning=str(delta["thinking"]))
                        elif dtype == "text_delta" and delta.get("text"):
                            yield StreamChunk(content=str(delta["text"]))
                    elif etype == "message_delta":
                        usage = event.get("usage") or {}
                        output_tokens = int(usage.get("output_tokens") or output_tokens)
                        stop_reason = (event.get("delta") or {}).get("stop_reason")
                        if stop_reason:
                            yield StreamChunk(finish_reason=str(stop_reason))
                    elif etype == "error":
                        msg = (event.get("error") or {}).get("message") or "Claude 流式响应异常"
                        raise ModelCallError(str(msg))
                break
    if input_tokens or output_tokens:
        yield StreamChunk(
            usage={
                "promptTokens": input_tokens + cached_tokens,
                "completionTokens": output_tokens,
                "cachedTokens": cached_tokens,
            }
        )


async def _iter_chat_stream(
    *,
    model_id: str,
    messages: list[dict[str, Any]],
    temperature: float,
    max_tokens: int | None,
    timeout: float,
    provider: str,
    thinking_depth: Literal["off", "standard", "deep"] | None,
    reasoning_effort: ReasoningEffort | None = None,
    provider_config: dict[str, Any] | None = None,
) -> AsyncIterator[StreamChunk]:
    """内部辅助：处理iter对话流式通道。"""
    base_url = ""
    protocol = "openai"
    if provider_config is not None:
        protocol = str(provider_config.get("protocol") or "openai").lower()
        base_url = str(provider_config.get("base_url") or "")
        api_key = str(provider_config.get("api_key") or "")
        if protocol == "anthropic":
            if not api_key.strip():
                raise ConfigurationError("所选 Claude 服务商尚未配置 API Key。")
            async for chunk in _iter_anthropic_stream(
                model_id=model_id,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                timeout=timeout,
                base_url=base_url,
                api_key=api_key,
                thinking_depth=thinking_depth,
                reasoning_effort=reasoning_effort,
            ):
                yield chunk
            return
        client = model_router.custom_openai_client(base_url, api_key)
    else:
        if provider == "dashscope":
            client = model_router.dashscope_client()
            base_url = settings.dashscope_base_url
        else:
            client = model_router.deepseek_client()
            base_url = settings.deepseek_base_url

    effort = resolve_effective_reasoning_effort(reasoning_effort, thinking_depth)
    r_kwargs, r_extra, strip_temperature = build_vendor_reasoning_options(
        provider=str((provider_config or {}).get("preset_id") or provider),
        model_id=model_id,
        effort=effort,
        base_url=base_url,
        protocol=protocol,
        provider_config=provider_config,
    )

    create_kwargs: dict[str, Any] = {
        "model": model_id,
        "messages": messages,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if not strip_temperature:
        create_kwargs["temperature"] = temperature
    if max_tokens:
        create_kwargs["max_tokens"] = max_tokens
    create_kwargs.update(r_kwargs)
    if r_extra:
        create_kwargs["extra_body"] = r_extra

    async def _open_stream(payload_kwargs: dict[str, Any]):
        """内部辅助：打开流式通道。"""
        return await asyncio.wait_for(
            client.chat.completions.create(**payload_kwargs),
            timeout=timeout,
        )

    def _strip_image_detail_field(msgs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """内部辅助：剥离图像detailfield。"""
        out: list[dict[str, Any]] = []
        for m in msgs:
            content = m.get("content")
            if isinstance(content, list):
                new_parts = []
                for p in content:
                    if isinstance(p, dict) and p.get("type") == "image_url" and isinstance(p.get("image_url"), dict):
                        new_parts.append({"type": "image_url", "image_url": {"url": p["image_url"].get("url", "")}})
                    else:
                        new_parts.append(p)
                out.append({**m, "content": new_parts})
            else:
                out.append(m)
        return out

    has_multimodal_img = any(
        isinstance(m.get("content"), list)
        and any(isinstance(p, dict) and p.get("type") == "image_url" for p in m["content"])
        for m in messages
    )

    try:
        stream = await _open_stream(create_kwargs)
    except APIStatusError as exc:
        if exc.status_code != 400:
            raise
        err_lower = str(exc).lower()
        if has_multimodal_img and any(k in err_lower for k in ("detail", "image_url", "vision", "multimodal", "unknown variant", "invalid_type")):
            # First retry stripping optional image_url.detail (some OpenAI-compat APIs only accept {url})
            try:
                img_retry_kwargs = {**create_kwargs, "messages": _strip_image_detail_field(messages)}
                stream = await _open_stream(img_retry_kwargs)
            except APIStatusError as img_exc:
                if img_exc.status_code == 400 and any(
                    k in str(img_exc).lower() for k in ("image_url", "vision", "multimodal", "unknown variant", "not support")
                ):
                    raise ModelCallError(
                        f"当前所选模型（{model_id}）的接口暂不支持直接传入图片，请在「回答设置 → 模型」中切换支持视觉识图的模型后重试。"
                    ) from img_exc
                raise
        elif "stream_options" in create_kwargs and "stream_options" in err_lower:
            retry_no_usage = {k: v for k, v in create_kwargs.items() if k != "stream_options"}
            stream = await _open_stream(retry_no_usage)
        elif "reasoning_effort" not in create_kwargs and "extra_body" not in create_kwargs:
            if "stream_options" in create_kwargs:
                retry_no_usage = {k: v for k, v in create_kwargs.items() if k != "stream_options"}
                stream = await _open_stream(retry_no_usage)
            else:
                raise
        else:
            # Step 1 fallback: downgrade xhigh -> high or drop reasoning_effort while preserving extra_body thinking
            retry_kwargs = dict(create_kwargs)
            if retry_kwargs.get("reasoning_effort") == "xhigh":
                retry_kwargs["reasoning_effort"] = "high"
            elif "reasoning_effort" in retry_kwargs:
                retry_kwargs.pop("reasoning_effort", None)
            else:
                retry_kwargs.pop("extra_body", None)
                retry_kwargs.setdefault("temperature", temperature)
            try:
                logger.info("Provider %s/%s rejected reasoning param with HTTP 400, retrying compatible payload", provider, model_id)
                stream = await _open_stream(retry_kwargs)
            except APIStatusError as exc2:
                if exc2.status_code != 400:
                    raise
                # Step 2 fallback: plain OpenAI-compatible payload without extra reasoning hints
                plain_kwargs = {
                    k: v
                    for k, v in create_kwargs.items()
                    if k not in {"reasoning_effort", "extra_body", "stream_options"}
                }
                plain_kwargs.setdefault("temperature", temperature)
                stream = await _open_stream(plain_kwargs)
    async for chunk in stream:
        if not chunk.choices:
            usage = getattr(chunk, "usage", None)
            if usage is not None:
                details = getattr(usage, "prompt_tokens_details", None)
                yield StreamChunk(usage={
                    "promptTokens": int(getattr(usage, "prompt_tokens", 0) or 0),
                    "completionTokens": int(getattr(usage, "completion_tokens", 0) or 0),
                    "cachedTokens": int(getattr(details, "cached_tokens", 0) or 0),
                })
            continue
        choice0 = chunk.choices[0]
        delta = choice0.delta
        reasoning = getattr(delta, "reasoning_content", None) or getattr(delta, "reasoning", None)
        content = getattr(delta, "content", None)
        finish_reason = getattr(choice0, "finish_reason", None)
        usage = getattr(chunk, "usage", None)
        usage_payload = None
        if usage is not None:
            details = getattr(usage, "prompt_tokens_details", None)
            usage_payload = {
                "promptTokens": int(getattr(usage, "prompt_tokens", 0) or 0),
                "completionTokens": int(getattr(usage, "completion_tokens", 0) or 0),
                "cachedTokens": int(getattr(details, "cached_tokens", 0) or 0),
            }
        if reasoning or content or usage_payload or finish_reason:
            yield StreamChunk(
                reasoning=reasoning,
                content=content,
                usage=usage_payload,
                finish_reason=str(finish_reason) if finish_reason else None,
            )


async def stream_events(
    *,
    task: str,
    messages: list[dict[str, Any]],
    tier: str = "fast",
    model: str | None = None,
    temperature: float = 0.2,
    max_tokens: int | None = None,
    timeout: float = 150.0,
    upstream: AsyncIterator[StreamChunk] | None = None,
    provider: str = "deepseek",
    thinking_depth: Literal["off", "standard", "deep"] | None = None,
    reasoning_effort: ReasoningEffort | None = None,
    provider_config: dict[str, Any] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """流式输出事件流（Yield thinking/token/error/done dicts with per-chunk timeout and breaker.）。"""
    if upstream is None and provider_config is None and provider == "deepseek":
        db_resolved = await resolve_active_db_provider(tier=tier)
        if db_resolved is not None:
            db_model, cfg = db_resolved
            model = model or db_model
            provider = str(cfg.get("preset_id") or cfg.get("protocol") or "custom")
            provider_config = cfg

    model_id = model or (
        settings.deepseek_reasoning_model
        if tier == "reasoning"
        else settings.deepseek_fast_model
    )
    breaker = breakers.get(provider)
    await breaker.allow()

    iterator = upstream or _iter_chat_stream(
        model_id=model_id,
        messages=messages,
        temperature=temperature,
        max_tokens=max_tokens,
        timeout=timeout,
        provider=provider,
        thinking_depth=thinking_depth,
        reasoning_effort=reasoning_effort,
        provider_config=provider_config,
    )
    started = time.perf_counter()
    prompt_tokens = 0
    completion_tokens = 0
    cached_tokens = 0
    saw_reasoning = False
    finish_reason: str | None = None
    try:
        while True:
            try:
                chunk = await asyncio.wait_for(
                    iterator.__anext__(), timeout=settings.stream_chunk_timeout_s
                )
            except StopAsyncIteration:
                break
            except asyncio.TimeoutError as exc:
                breaker.on_failure()
                await record_telemetry(
                    task=task,
                    provider=provider,
                    model=model_id,
                    latency_ms=(time.perf_counter() - started) * 1000,
                    success=False,
                    error_message="stream chunk timeout",
                    error_code="STREAM_INTERRUPTED",
                )
                yield {
                    "type": "error",
                    "errorCode": "STREAM_INTERRUPTED",
                    "message": "模型流式输出超时，请稍后重试。",
                }
                raise StreamInterruptedError(
                    "模型流式输出中断（单块超时）。"
                ) from exc
            except Exception as exc:
                logger.warning("stream_events upstream failed provider=%s model=%s err=%s: %s", provider, model_id, type(exc).__name__, exc)
                breaker.on_failure()
                await record_telemetry(
                    task=task,
                    provider=provider,
                    model=model_id,
                    latency_ms=(time.perf_counter() - started) * 1000,
                    success=False,
                    error_message=f"{type(exc).__name__}: {exc}",
                    error_code="STREAM_INTERRUPTED",
                )
                yield {
                    "type": "error",
                    "errorCode": "STREAM_INTERRUPTED",
                    "message": _connection_test_error(exc),
                }
                raise StreamInterruptedError("模型流式输出失败。") from exc

            if chunk.reasoning:
                saw_reasoning = True
                yield {"type": "thinking", "delta": chunk.reasoning}
            if chunk.content:
                yield {"type": "token", "delta": chunk.content}
            if chunk.usage:
                prompt_tokens = chunk.usage.get("promptTokens", prompt_tokens)
                completion_tokens = chunk.usage.get("completionTokens", completion_tokens)
                cached_tokens = chunk.usage.get("cachedTokens", cached_tokens)
            if chunk.finish_reason:
                finish_reason = chunk.finish_reason

        breaker.on_success()
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        truncated = finish_reason in {"length", "max_tokens"}
        await record_telemetry(
            task=task,
            provider=provider,
            model=model_id,
            latency_ms=latency_ms,
            success=True,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
            request_meta={"stream": True, "thinking": saw_reasoning, "finishReason": finish_reason},
            cached_tokens=cached_tokens,
        )
        yield {
            "type": "done",
            "usage": {
                "promptTokens": prompt_tokens,
                "completionTokens": completion_tokens,
                "cachedTokens": cached_tokens,
            },
            "latencyMs": latency_ms,
            **({"finishReason": finish_reason} if finish_reason else {}),
            **({"truncated": True} if truncated else {}),
        }
    finally:
        closer = getattr(iterator, "aclose", None)
        if closer is not None:
            await closer()


async def generate_structured(
    schema,
    messages: list[dict[str, Any]],
    *,
    task: str,
    max_retries: int | None = None,
    normalizer=None,
    **chat_kwargs,
):
    """生成structured（Request JSON, validate against ``schema`` and self-correct on failure.）。"""
    retries = settings.structured_max_retries if max_retries is None else max_retries
    conversation = list(messages)
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        result = await model_router.chat(
            task=task,
            messages=conversation,
            json_mode=True,
            **chat_kwargs,
        )
        try:
            payload = extract_json_object(result.text)
            if normalizer is not None:
                payload = normalizer(payload)
            return schema.model_validate(payload), result
        except (ValidationError, ModelOutputError) as exc:
            last_error = exc
            if attempt >= retries:
                break
            conversation = conversation + [
                {"role": "assistant", "content": result.text},
                {
                    "role": "user",
                    "content": (
                        "上一次输出未通过严格 JSON 校验："
                        f"{str(exc)[:600]}。请只返回符合给定契约的 JSON 对象，不要附加解释。"
                    ),
                },
            ]
    raise ModelOutputError(
        "结构化输出在自纠重试后仍不符合契约。",
        hint=f"最后一次校验错误：{str(last_error)[:300]}",
    )


async def record_telemetry(
    *,
    task: str,
    provider: str,
    model: str,
    latency_ms: float,
    success: bool,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    total_tokens: int = 0,
    error_message: str | None = None,
    request_meta: dict[str, Any] | None = None,
    request_id: str | None = None,
    cached_tokens: int = 0,
    error_code: str | None = None,
) -> None:
    """记录调用遥测。"""
    await model_router._record_telemetry(
        task=task,
        provider=provider,
        model=model,
        latency_ms=latency_ms,
        success=success,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        error_message=error_message,
        request_meta=request_meta,
        request_id=request_id,
        cached_tokens=cached_tokens,
        error_code=error_code,
    )

# ---------------------------------------------------------------------------
# Phase 4: DashScope cross-encoder rerank with its own circuit breaker
# ---------------------------------------------------------------------------
@dataclass
class RerankHit:
    index: int
    relevance_score: float


def _rerank_sync(query: str, documents: list[str], top_n: int) -> list[RerankHit]:
    """内部辅助：重排同步。"""
    try:
        from dashscope import TextReRank
    except Exception as exc:  # pragma: no cover - SDK environment dependent
        raise RuntimeError(f"dashscope rerank SDK unavailable: {exc}") from exc

    response = TextReRank.call(
        model=settings.rerank_model,
        query=query,
        documents=documents,
        top_n=top_n,
        api_key=settings.dashscope_api_key,
    )
    status = int(getattr(response, "status_code", 200) or 200)
    if status >= 400:
        raise RuntimeError(
            f"rerank upstream {status}: {getattr(response, 'message', '')}"
        )
    output = getattr(response, "output", None)
    results = _get_attr(output, "results", []) or []
    hits: list[RerankHit] = []
    for item in results:
        index = _get_attr(item, "index", None)
        score = _get_attr(item, "relevance_score", None)
        if index is None or score is None:
            continue
        try:
            hits.append(RerankHit(index=int(index), relevance_score=float(score)))
        except (TypeError, ValueError):
            continue
    return hits


async def rerank_documents(
    query: str,
    documents: list[str],
    *,
    top_n: int = 16,
    timeout_s: float | None = None,
) -> list[RerankHit]:
    """重排documents。"""
    if not settings.dashscope_configured:
        raise ConfigurationError(
            "DASHSCOPE_API_KEY 未配置，无法调用重排模型。",
            hint="检索将回退到 RRF 融合结果。",
        )
    breaker = breakers.get("dashscope_rerank")
    started = time.perf_counter()
    try:
        await breaker.allow()
        hits = await asyncio.wait_for(
            asyncio.to_thread(_rerank_sync, query, documents, top_n),
            timeout=timeout_s if timeout_s is not None else settings.rerank_timeout_s,
        )
        breaker.on_success()
        await record_telemetry(
            task="rag.rerank",
            provider="dashscope",
            model=settings.rerank_model,
            latency_ms=(time.perf_counter() - started) * 1000,
            success=True,
            request_meta={"documents": len(documents), "topN": top_n},
        )
        return hits
    except CircuitOpenError:
        await record_telemetry(
            task="rag.rerank",
            provider="dashscope",
            model=settings.rerank_model,
            latency_ms=(time.perf_counter() - started) * 1000,
            success=False,
            error_message="circuit open",
            error_code="UPSTREAM_CIRCUIT_OPEN",
        )
        raise
    except TimeoutError as exc:
        breaker.on_failure()
        await record_telemetry(
            task="rag.rerank",
            provider="dashscope",
            model=settings.rerank_model,
            latency_ms=(time.perf_counter() - started) * 1000,
            success=False,
            error_message="rerank timeout",
            error_code="UPSTREAM_UNAVAILABLE",
        )
        raise TimeoutError("重排超时，回退 RRF。") from exc
    except Exception as exc:
        breaker.on_failure()
        await record_telemetry(
            task="rag.rerank",
            provider="dashscope",
            model=settings.rerank_model,
            latency_ms=(time.perf_counter() - started) * 1000,
            success=False,
            error_message=f"{type(exc).__name__}: {exc}",
            error_code="UPSTREAM_UNAVAILABLE",
        )
        raise ModelCallError(
            f"重排调用失败：{type(exc).__name__}",
            hint="检索将回退到 RRF。",
        ) from exc

# ---------------------------------------------------------------------------
# In-App live connectivity check for model settings
# ---------------------------------------------------------------------------
def _connection_test_error(error: Exception) -> str:
    """内部辅助：处理connection测试验证错误响应。"""
    status = getattr(error, "status_code", None)
    hints = {
        401: "密钥无效或已过期。",
        402: "模型账户余额不足。",
        403: "此密钥没有调用该模型的权限。",
        404: "模型或接口地址不存在，请检查已保存的模型 ID 和 Base URL。",
        429: "请求达到上游限制，请稍后重试。",
    }
    if status in hints:
        return hints[status]
    if isinstance(error, (TimeoutError, APIConnectionError, httpx.TimeoutException, httpx.ConnectError)):
        return "连接超时或无法访问模型服务，请检查网络与地址。"
    if isinstance(error, ModelCallError):
        return error.message
    return f"模型服务连接失败（HTTP {status}）。" if status else f"模型连接失败（{type(error).__name__}），请检查服务地址和模型 ID。"


async def test_custom_provider_connection(config: dict[str, Any]) -> dict[str, Any]:
    """测试验证custom模型服务商connection（Probe any configured OpenAI-compatible or Anthropic provider without leaking keys.）。"""
    from datetime import datetime, timezone

    started = time.perf_counter()
    provider_id = str(config.get("id") or "custom")
    preset_id = str(config.get("preset_id") or "custom")
    name = str(config.get("name") or preset_id)
    protocol = str(config.get("protocol") or "openai").lower()
    base_url = str(config.get("base_url") or "").strip().rstrip("/")
    api_key = str(config.get("api_key") or "").strip()
    models = config.get("models") or []
    requires_key = preset_id != "ollama"

    chosen_model = ""
    for item in models:
        if isinstance(item, dict) and item.get("enabled", True) and str(item.get("id") or "").strip():
            chosen_model = str(item["id"]).strip()
            break
    if not chosen_model and models and isinstance(models[0], dict):
        chosen_model = str(models[0].get("id") or "").strip()

    now_iso = datetime.now(timezone.utc).isoformat()
    if requires_key and not api_key:
        return {
            "id": provider_id,
            "name": name,
            "ok": False,
            "model": chosen_model,
            "latency_ms": 0.0,
            "message": f"尚未填写 {name} API Key。",
            "tested_at": now_iso,
        }
    if not base_url:
        return {
            "id": provider_id,
            "name": name,
            "ok": False,
            "model": chosen_model,
            "latency_ms": 0.0,
            "message": "请先填写接口地址（Base URL）。",
            "tested_at": now_iso,
        }
    if not chosen_model:
        return {
            "id": provider_id,
            "name": name,
            "ok": False,
            "model": "",
            "latency_ms": 0.0,
            "message": "请先至少启用或添加一个模型后再测试连接。",
            "tested_at": now_iso,
        }

    try:
        if protocol == "anthropic":
            endpoint = _anthropic_messages_endpoint(base_url)
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    endpoint,
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": chosen_model,
                        "messages": [{"role": "user", "content": "ping"}],
                        "max_tokens": 8,
                    },
                )
            if resp.status_code >= 400:
                raise ModelCallError(f"HTTP {resp.status_code}：{resp.text[:160]}")
        else:
            client = model_router.custom_openai_client(base_url, api_key)
            await asyncio.wait_for(
                client.chat.completions.create(
                    model=chosen_model,
                    messages=[{"role": "user", "content": "ping"}],
                    max_tokens=8,
                    temperature=0.0,
                ),
                timeout=12.0,
            )
        return {
            "id": provider_id,
            "name": name,
            "ok": True,
            "model": chosen_model,
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            "message": f"连接成功，{name}（{chosen_model}）响应正常。",
            "tested_at": now_iso,
        }
    except Exception as exc:
        return {
            "id": provider_id,
            "name": name,
            "ok": False,
            "model": chosen_model,
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            "message": _connection_test_error(exc),
            "tested_at": now_iso,
        }
