"""ScholarPulse flat backend configuration, domain errors and local storage.

Flat-layout module 1: settings, runtime overrides, provider presets, typed
domain errors, path safety and file persistence live in one module so every
other flat module depends on it without cycles.
"""

from __future__ import annotations

import re
import uuid
from contextvars import ContextVar
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]

# Populated by the pure-ASGI middleware in main.py, read by gateway telemetry.
request_id_ctx: ContextVar[str] = ContextVar("request_id", default="")
account_id_ctx: ContextVar[str | None] = ContextVar("account_id", default=None)

# Built-in provider presets for one-tap in-App model configuration.
PROVIDER_PRESETS: list[dict[str, Any]] = [
    {
        "id": "deepseek-official",
        "name": "DeepSeek 官方",
        "provider": "deepseek",
        "baseUrl": "https://api.deepseek.com",
        "reasoningModel": "deepseek-v4-pro",
        "fastModel": "deepseek-flash",
        "description": "推荐用于深度推理、笔记整理、问答与苏格拉底辅导",
    },
    {
        "id": "dashscope-official",
        "name": "阿里云百炼 DashScope",
        "provider": "dashscope",
        "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "visionModel": "qwen-vl-max-latest",
        "asrRealtimeModel": "paraformer-realtime-v2",
        "asrFileModel": "paraformer-v2",
        "embeddingModel": "text-embedding-v3",
        "rerankModel": "gte-rerank-v2",
        "description": "推荐用于语音转写、板书/PPT 识别、向量检索与重排",
    },
    {
        "id": "siliconflow",
        "name": "硅基流动 SiliconFlow",
        "provider": "deepseek",
        "baseUrl": "https://api.siliconflow.cn/v1",
        "reasoningModel": "deepseek-ai/DeepSeek-V4-Pro",
        "fastModel": "deepseek-ai/DeepSeek-Flash",
        "description": "国内高速 OpenAI 兼容聚合接口，支持一键切换 DeepSeek-V4 系列",
    },
    {
        "id": "ollama-local",
        "name": "本地 Ollama（完全离线零费用）",
        "provider": "deepseek",
        "baseUrl": "http://127.0.0.1:11434/v1",
        "reasoningModel": "qwen3:14b",
        "fastModel": "qwen3:8b",
        "description": "连接本机或局域网 Ollama，离线整理 90 分钟课堂录音与问答",
    },
    {
        "id": "openai-compatible",
        "name": "自定义 OpenAI 兼容接口",
        "provider": "deepseek",
        "baseUrl": "",
        "reasoningModel": "",
        "fastModel": "",
        "description": "填写任意兼容 OpenAI Chat Completions 的 Base URL 与密钥",
    },
]

# Full multi-provider catalog with pre-reserved official Base URLs & latest 2026 model lists.
API_PROVIDER_CATALOG: list[dict[str, Any]] = [
    {
        "id": "deepseek",
        "name": "DeepSeek",
        "protocol": "openai",
        "baseUrl": "https://api.deepseek.com",
        "domain": "api.deepseek.com",
        "requiresKey": True,
        "description": "DeepSeek V4 旗舰推理与 V4.1-Flash 多模态高速接口",
        "defaultModels": [
            {"id": "deepseek-v4-pro", "label": "DeepSeek-V4 Pro 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "deepseek-flash", "label": "DeepSeek-V4.1 Flash", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
        ],
    },
    {
        "id": "openai",
        "name": "OpenAI",
        "protocol": "openai",
        "baseUrl": "https://api.openai.com/v1",
        "domain": "api.openai.com",
        "requiresKey": True,
        "description": "OpenAI GPT-6 系列旗舰推理与多模态对话接口",
        "defaultModels": [
            {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "gpt-6.2-sol", "label": "GPT-6.2 Sol", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "gpt-6.1-terra", "label": "GPT-6.1 Terra", "kind": "chat", "enabled": False, "supportsThinking": False, "supportsVision": True},
            {"id": "gpt-6-luna", "label": "GPT-6 Luna 高速", "kind": "chat", "enabled": False, "supportsThinking": False, "supportsVision": False},
        ],
    },
    {
        "id": "claude",
        "name": "Claude",
        "protocol": "anthropic",
        "baseUrl": "https://api.anthropic.com/v1",
        "domain": "api.anthropic.com",
        "requiresKey": True,
        "description": "Anthropic Claude 5.5 原生 Messages 接口",
        "defaultModels": [
            {"id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "claude-opus-5-5", "label": "Claude Opus 5.5", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "claude-fable-5-2", "label": "Claude Fable 5.2", "kind": "reasoning", "enabled": False, "supportsThinking": True, "supportsVision": True},
            {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "kind": "chat", "enabled": False, "supportsThinking": False, "supportsVision": True},
        ],
    },
    {
        "id": "gemini",
        "name": "Gemini",
        "protocol": "openai",
        "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
        "domain": "generativelanguage.googleapis.com",
        "requiresKey": True,
        "description": "Google Gemini 4 / 3.8 OpenAI 兼容多模态接口",
        "defaultModels": [
            {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "gemini-4-argon", "label": "Gemini 4 Argon", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
        ],
    },
    {
        "id": "zhipu",
        "name": "智谱 / Z.ai",
        "protocol": "openai",
        "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
        "domain": "open.bigmodel.cn",
        "requiresKey": True,
        "description": "智谱开放平台 GLM-5 系列旗舰大模型",
        "defaultModels": [
            {"id": "glm-5.4", "label": "GLM-5.4 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "glm-5.3", "label": "GLM-5.3", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "glm-5.3-flash", "label": "GLM-5.3 Flash", "kind": "chat", "enabled": False, "supportsThinking": True, "supportsVision": False},
        ],
    },
    {
        "id": "kimi",
        "name": "Kimi",
        "protocol": "openai",
        "baseUrl": "https://api.moonshot.cn/v1",
        "domain": "api.moonshot.cn",
        "requiresKey": True,
        "description": "月之暗面 Kimi K3.1 百万上下文与多模态推理模型",
        "defaultModels": [
            {"id": "kimi-k3.1-pro", "label": "Kimi K3.1 Pro", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "kimi-k3.1-pro-highspeed", "label": "Kimi K3.1 Pro 高速版", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "kimi-k3", "label": "Kimi K3", "kind": "chat", "enabled": False, "supportsThinking": True, "supportsVision": False},
        ],
    },
    {
        "id": "dashscope",
        "name": "阿里云百炼",
        "protocol": "openai",
        "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "domain": "dashscope.aliyuncs.com",
        "requiresKey": True,
        "description": "通义千问 Qwen4 / Qwen3.8 多模态与视觉大模型",
        "defaultModels": [
            {"id": "qwen4-max", "label": "Qwen4-Max 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "qwen3.8-max", "label": "Qwen3.8-Max", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "qwen3.8-flash", "label": "Qwen3.8-Flash", "kind": "chat", "enabled": False, "supportsThinking": True, "supportsVision": True},
            {"id": "qwen-vl-max-latest", "label": "Qwen-VL-Max 视觉", "kind": "vision", "enabled": True, "supportsThinking": False, "supportsVision": True},
        ],
    },
    {
        "id": "volcengine",
        "name": "火山方舟",
        "protocol": "openai",
        "baseUrl": "https://ark.cn-beijing.volces.com/api/v3",
        "domain": "ark.cn-beijing.volces.com",
        "requiresKey": True,
        "description": "字节跳动火山引擎豆包 Seed 2.1 系列（支持接入点 ID）",
        "defaultModels": [
            {"id": "doubao-seed-2-1-pro", "label": "Doubao Seed 2.1 Pro", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "doubao-seed-2-1-lite", "label": "Doubao Seed 2.1 Lite", "kind": "chat", "enabled": True, "supportsThinking": False, "supportsVision": True},
            {"id": "doubao-seed-code", "label": "Doubao Seed Code", "kind": "reasoning", "enabled": False, "supportsThinking": True, "supportsVision": True},
        ],
    },
    {
        "id": "xiaomi",
        "name": "小米 MiMo",
        "protocol": "openai",
        "baseUrl": "https://api.xiaomimimo.com/v1",
        "domain": "api.xiaomimimo.com",
        "requiresKey": True,
        "description": "小米 MiMo v2.6 全模态推理与高速模型平台",
        "defaultModels": [
            {"id": "mimo-v2.6-pro", "label": "MiMo-v2.6 Pro", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "mimo-v2.6-flash", "label": "MiMo-v2.6 Flash", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "mimo-v2.6-pro-ultraspeed", "label": "MiMo-v2.6 UltraSpeed", "kind": "chat", "enabled": False, "supportsThinking": False, "supportsVision": False},
        ],
    },
    {
        "id": "minimax",
        "name": "MiniMax",
        "protocol": "openai",
        "baseUrl": "https://api.minimaxi.com/v1",
        "domain": "api.minimaxi.com",
        "requiresKey": True,
        "description": "MiniMax M3 / M3.1-Flash 百万上下文开放平台",
        "defaultModels": [
            {"id": "MiniMax-M3", "label": "MiniMax-M3 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "MiniMax-M3.1-Flash", "label": "MiniMax-M3.1 Flash", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
        ],
    },
    {
        "id": "grok",
        "name": "Grok",
        "protocol": "openai",
        "baseUrl": "https://api.x.ai/v1",
        "domain": "api.x.ai",
        "requiresKey": True,
        "description": "xAI Grok 4.7 系列大模型",
        "defaultModels": [
            {"id": "grok-4.7", "label": "Grok 4.7 旗舰", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "grok-4.6", "label": "Grok 4.6", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "grok-4.1-fast", "label": "Grok 4.1 Fast", "kind": "chat", "enabled": False, "supportsThinking": False, "supportsVision": False},
        ],
    },
    {
        "id": "openrouter",
        "name": "OpenRouter",
        "protocol": "openai",
        "baseUrl": "https://openrouter.ai/api/v1",
        "domain": "openrouter.ai",
        "requiresKey": True,
        "description": "OpenRouter 多模型统一聚合路由",
        "defaultModels": [
            {"id": "anthropic/claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "google/gemini-4-carbon", "label": "Gemini 4 Carbon", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": True},
            {"id": "openai/gpt-6.2-astra", "label": "GPT-6.2 Astra", "kind": "reasoning", "enabled": False, "supportsThinking": True, "supportsVision": True},
            {"id": "deepseek/deepseek-v4-pro", "label": "DeepSeek-V4 Pro", "kind": "reasoning", "enabled": False, "supportsThinking": True, "supportsVision": True},
        ],
    },
    {
        "id": "siliconflow",
        "name": "硅基流动",
        "protocol": "openai",
        "baseUrl": "https://api.siliconflow.cn/v1",
        "domain": "api.siliconflow.cn",
        "requiresKey": True,
        "description": "硅基流动高性能开源大模型云端托管",
        "defaultModels": [
            {"id": "deepseek-ai/DeepSeek-V4-Pro", "label": "DeepSeek-V4 Pro", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "deepseek-ai/DeepSeek-Flash", "label": "DeepSeek-V4.1 Flash", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "Qwen/Qwen3.8-Max", "label": "Qwen3.8-Max", "kind": "chat", "enabled": False, "supportsThinking": True, "supportsVision": False},
        ],
    },
    {
        "id": "opencode",
        "name": "OpenCode",
        "protocol": "openai",
        "baseUrl": "https://opencode.ai/zen/v1",
        "domain": "opencode.ai",
        "requiresKey": True,
        "description": "OpenCode Zen 代码与通用模型聚合入口",
        "defaultModels": [
            {"id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "qwen4-max", "label": "Qwen4-Max", "kind": "chat", "enabled": False, "supportsThinking": True, "supportsVision": False},
        ],
    },
    {
        "id": "ollama",
        "name": "Ollama 本地",
        "protocol": "openai",
        "baseUrl": "http://127.0.0.1:11434/v1",
        "domain": "127.0.0.1:11434",
        "requiresKey": False,
        "description": "本机或局域网 Ollama 离线大模型服务",
        "defaultModels": [
            {"id": "qwen3:14b", "label": "Qwen3 14B", "kind": "reasoning", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "qwen3:8b", "label": "Qwen3 8B", "kind": "chat", "enabled": True, "supportsThinking": True, "supportsVision": False},
            {"id": "deepseek-r1:14b", "label": "DeepSeek-R1 14B", "kind": "reasoning", "enabled": False, "supportsThinking": True, "supportsVision": False},
        ],
    },
    {
        "id": "custom",
        "name": "自定义服务商",
        "protocol": "openai",
        "baseUrl": "",
        "domain": "",
        "requiresKey": True,
        "description": "接入任意 OpenAI 兼容或 Anthropic 协议中转站",
        "defaultModels": [],
    },
]

# ---------------------------------------------------------------------------
# Vendor model pricing catalog & BYOK cost estimator (per 1M tokens)
# ---------------------------------------------------------------------------
DEFAULT_USD_TO_CNY = 7.25

PROVIDER_DISPLAY_NAMES: dict[str, str] = {
    "deepseek": "DeepSeek",
    "openai": "OpenAI",
    "claude": "Claude",
    "anthropic": "Claude",
    "gemini": "Gemini",
    "dashscope": "阿里云百炼",
    "zhipu": "智谱 / Z.ai",
    "kimi": "Kimi",
    "moonshot": "Kimi",
    "volcengine": "火山方舟",
    "xiaomi": "小米 MiMo",
    "minimax": "MiniMax",
    "grok": "xAI Grok",
    "openrouter": "OpenRouter",
    "siliconflow": "硅基流动",
    "opencode": "OpenCode",
    "ollama": "Ollama 本地",
    "lmstudio": "本地模型",
    "local": "本地模型",
    "custom": "自定义服务商",
}

# Each rule: (id, provider, provider_name, display_name, patterns, currency, input_per_1m, cached_input_per_1m, output_per_1m, note)
MODEL_PRICING_CATALOG: list[dict[str, Any]] = [
    # DeepSeek (CNY / 1M tokens)
    {
        "id": "deepseek-v4-pro",
        "provider": "deepseek",
        "providerName": "DeepSeek",
        "displayName": "DeepSeek-V4 Pro / Reasoner / R1",
        "patterns": ["deepseek-v4-pro", "deepseek-reasoner", "deepseek-r1"],
        "currency": "CNY",
        "inputPer1M": 4.0,
        "cachedInputPer1M": 1.0,
        "outputPer1M": 16.0,
        "note": "DeepSeek 深度推理官方标准价（缓存命中 ¥1/M）",
    },
    {
        "id": "deepseek-flash",
        "provider": "deepseek",
        "providerName": "DeepSeek",
        "displayName": "DeepSeek-V4.1 Flash / Chat / V3",
        "patterns": ["deepseek-flash", "deepseek-v4-flash", "deepseek-chat", "deepseek-v3", "deepseek-v4"],
        "currency": "CNY",
        "inputPer1M": 2.0,
        "cachedInputPer1M": 0.5,
        "outputPer1M": 8.0,
        "note": "DeepSeek 通用高速官方标准价（缓存命中 ¥0.5/M）",
    },
    # OpenAI (USD / 1M tokens)
    {
        "id": "gpt-6.2-astra",
        "provider": "openai",
        "providerName": "OpenAI",
        "displayName": "GPT-6.2 Astra / GPT-5 / o3 / GPT-4o",
        "patterns": ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-5", "gpt-4o", "o3", "o1"],
        "currency": "USD",
        "inputPer1M": 2.5,
        "cachedInputPer1M": 1.25,
        "outputPer1M": 10.0,
        "note": "OpenAI 旗舰多模态与推理定价（Prompt Cache 5 折）",
    },
    {
        "id": "gpt-6.1-terra",
        "provider": "openai",
        "providerName": "OpenAI",
        "displayName": "GPT-6.1 Terra / GPT-4.1",
        "patterns": ["gpt-6.1-terra", "gpt-4.1"],
        "currency": "USD",
        "inputPer1M": 2.0,
        "cachedInputPer1M": 0.5,
        "outputPer1M": 8.0,
        "note": "OpenAI 长上下文标准定价",
    },
    {
        "id": "gpt-6-luna",
        "provider": "openai",
        "providerName": "OpenAI",
        "displayName": "GPT-6 Luna / 4o-mini / 4.1-mini / o4-mini",
        "patterns": ["gpt-6-luna", "gpt-4o-mini", "gpt-4.1-mini", "gpt-5-mini", "o3-mini", "o4-mini", "mini"],
        "currency": "USD",
        "inputPer1M": 0.15,
        "cachedInputPer1M": 0.075,
        "outputPer1M": 0.6,
        "note": "OpenAI 轻量高速档官方定价",
    },
    # Anthropic Claude (USD / 1M tokens)
    {
        "id": "claude-opus-5-5",
        "provider": "claude",
        "providerName": "Claude",
        "displayName": "Claude Opus 5.5 / Opus 4",
        "patterns": ["claude-opus-5-5", "claude-opus-4", "claude-3-opus", "claude-opus"],
        "currency": "USD",
        "inputPer1M": 15.0,
        "cachedInputPer1M": 1.5,
        "outputPer1M": 75.0,
        "note": "Anthropic Opus 旗舰定价（缓存读取 1 折）",
    },
    {
        "id": "claude-sonnet-5-5",
        "provider": "claude",
        "providerName": "Claude",
        "displayName": "Claude Sonnet 5.5 / Fable 5.2 / Sonnet 4",
        "patterns": ["claude-sonnet-5-5", "claude-fable-5-2", "claude-sonnet-4", "claude-3-7-sonnet", "claude-3-5-sonnet", "claude-sonnet"],
        "currency": "USD",
        "inputPer1M": 3.0,
        "cachedInputPer1M": 0.3,
        "outputPer1M": 15.0,
        "note": "Anthropic Sonnet 主力定价（缓存读取 1 折）",
    },
    {
        "id": "claude-haiku-5-5",
        "provider": "claude",
        "providerName": "Claude",
        "displayName": "Claude Haiku 5.5 / Haiku 3.5",
        "patterns": ["claude-haiku-5-5", "claude-3-5-haiku", "claude-haiku"],
        "currency": "USD",
        "inputPer1M": 0.8,
        "cachedInputPer1M": 0.08,
        "outputPer1M": 4.0,
        "note": "Anthropic Haiku 轻量高速定价",
    },
    # Google Gemini (USD / 1M tokens)
    {
        "id": "gemini-4-carbon",
        "provider": "gemini",
        "providerName": "Gemini",
        "displayName": "Gemini 4 Carbon / Argon / 2.5 Pro",
        "patterns": ["gemini-4-carbon", "gemini-4-argon", "gemini-2.5-pro", "gemini-1.5-pro", "gemini-pro"],
        "currency": "USD",
        "inputPer1M": 1.25,
        "cachedInputPer1M": 0.31,
        "outputPer1M": 10.0,
        "note": "Google Gemini Pro 旗舰档官方定价",
    },
    {
        "id": "gemini-3.8-flash",
        "provider": "gemini",
        "providerName": "Gemini",
        "displayName": "Gemini 3.8 Flash / 2.5 Flash",
        "patterns": ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash"],
        "currency": "USD",
        "inputPer1M": 0.15,
        "cachedInputPer1M": 0.0375,
        "outputPer1M": 0.6,
        "note": "Google Gemini Flash 高性价比档定价",
    },
    # 阿里云百炼 DashScope / Qwen (CNY / 1M tokens)
    {
        "id": "qwen4-max",
        "provider": "dashscope",
        "providerName": "阿里云百炼",
        "displayName": "Qwen4-Max / Qwen3.8-Max / Qwen-Max",
        "patterns": ["qwen4-max", "qwen3.8-max", "qwen-max"],
        "currency": "CNY",
        "inputPer1M": 2.4,
        "cachedInputPer1M": 0.6,
        "outputPer1M": 9.6,
        "note": "通义千问 Max 旗舰官方按量定价",
    },
    {
        "id": "qwen-vl-max-latest",
        "provider": "dashscope",
        "providerName": "阿里云百炼",
        "displayName": "Qwen-VL-Max / Qwen-VL-Plus 视觉",
        "patterns": ["qwen-vl-max", "qwen-vl-plus", "qwen2.5-vl", "qwen-vl"],
        "currency": "CNY",
        "inputPer1M": 3.0,
        "cachedInputPer1M": 0.75,
        "outputPer1M": 9.0,
        "note": "百炼多模态板书/PPT 视觉解析定价",
    },
    {
        "id": "qwen-plus",
        "provider": "dashscope",
        "providerName": "阿里云百炼",
        "displayName": "Qwen-Plus / Qwen3-Plus",
        "patterns": ["qwen-plus", "qwen3-plus", "qwen3.8-plus"],
        "currency": "CNY",
        "inputPer1M": 0.8,
        "cachedInputPer1M": 0.2,
        "outputPer1M": 2.0,
        "note": "通义千问 Plus 均衡档官方定价",
    },
    {
        "id": "qwen3.8-flash",
        "provider": "dashscope",
        "providerName": "阿里云百炼",
        "displayName": "Qwen3.8-Flash / Qwen-Turbo",
        "patterns": ["qwen3.8-flash", "qwen-flash", "qwen-turbo"],
        "currency": "CNY",
        "inputPer1M": 0.3,
        "cachedInputPer1M": 0.075,
        "outputPer1M": 0.6,
        "note": "通义千问 Flash/Turbo 极速档定价",
    },
    {
        "id": "text-embedding-v3",
        "provider": "dashscope",
        "providerName": "阿里云百炼",
        "displayName": "Text-Embedding-v3 / Rerank",
        "patterns": ["text-embedding-v3", "text-embedding", "gte-rerank"],
        "currency": "CNY",
        "inputPer1M": 0.5,
        "cachedInputPer1M": 0.5,
        "outputPer1M": 0.0,
        "note": "百炼向量索引与重排定价",
    },
    # 智谱 GLM (CNY / 1M tokens)
    {
        "id": "glm-5.4",
        "provider": "zhipu",
        "providerName": "智谱 / Z.ai",
        "displayName": "GLM-5.4 / GLM-4-Plus",
        "patterns": ["glm-5.4", "glm-4-plus", "glm-4.5"],
        "currency": "CNY",
        "inputPer1M": 5.0,
        "cachedInputPer1M": 1.0,
        "outputPer1M": 15.0,
        "note": "智谱旗舰推理官方按量定价",
    },
    {
        "id": "glm-5.3",
        "provider": "zhipu",
        "providerName": "智谱 / Z.ai",
        "displayName": "GLM-5.3 / GLM-4-Air",
        "patterns": ["glm-5.3", "glm-4-air"],
        "currency": "CNY",
        "inputPer1M": 1.0,
        "cachedInputPer1M": 0.25,
        "outputPer1M": 3.0,
        "note": "智谱标准均衡档定价",
    },
    {
        "id": "glm-5.3-flash",
        "provider": "zhipu",
        "providerName": "智谱 / Z.ai",
        "displayName": "GLM-5.3 Flash / GLM-4-Flash",
        "patterns": ["glm-5.3-flash", "glm-4-flash"],
        "currency": "CNY",
        "inputPer1M": 0.0,
        "cachedInputPer1M": 0.0,
        "outputPer1M": 0.0,
        "note": "智谱 Flash 免费普惠档",
    },
    # Kimi / Moonshot (CNY / 1M tokens)
    {
        "id": "kimi-k3.1-pro-highspeed",
        "provider": "kimi",
        "providerName": "Kimi",
        "displayName": "Kimi K3.1 Pro 高速版",
        "patterns": ["kimi-k3.1-pro-highspeed", "kimi-k2-turbo"],
        "currency": "CNY",
        "inputPer1M": 12.0,
        "cachedInputPer1M": 3.0,
        "outputPer1M": 48.0,
        "note": "月之暗面高速推理档定价",
    },
    {
        "id": "kimi-k3.1-pro",
        "provider": "kimi",
        "providerName": "Kimi",
        "displayName": "Kimi K3.1 Pro / K3 / Moonshot",
        "patterns": ["kimi-k3.1-pro", "kimi-k3", "kimi-k2", "moonshot-v1"],
        "currency": "CNY",
        "inputPer1M": 4.0,
        "cachedInputPer1M": 1.0,
        "outputPer1M": 16.0,
        "note": "月之暗面标准长上下文定价",
    },
    # 火山方舟 Doubao (CNY / 1M tokens)
    {
        "id": "doubao-seed-2-1-pro",
        "provider": "volcengine",
        "providerName": "火山方舟",
        "displayName": "Doubao Seed 2.1 Pro / Code",
        "patterns": ["doubao-seed-2-1-pro", "doubao-seed-code", "doubao-1-5-pro", "doubao-pro"],
        "currency": "CNY",
        "inputPer1M": 0.8,
        "cachedInputPer1M": 0.16,
        "outputPer1M": 2.0,
        "note": "字节火山方舟豆包主力定价",
    },
    {
        "id": "doubao-seed-2-1-lite",
        "provider": "volcengine",
        "providerName": "火山方舟",
        "displayName": "Doubao Seed 2.1 Lite",
        "patterns": ["doubao-seed-2-1-lite", "doubao-1-5-lite", "doubao-lite"],
        "currency": "CNY",
        "inputPer1M": 0.3,
        "cachedInputPer1M": 0.06,
        "outputPer1M": 0.6,
        "note": "字节火山方舟轻量档定价",
    },
    # 小米 MiMo (CNY / 1M tokens)
    {
        "id": "mimo-v2.6-pro",
        "provider": "xiaomi",
        "providerName": "小米 MiMo",
        "displayName": "MiMo-v2.6 Pro / UltraSpeed",
        "patterns": ["mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed"],
        "currency": "CNY",
        "inputPer1M": 2.0,
        "cachedInputPer1M": 0.5,
        "outputPer1M": 8.0,
        "note": "小米 MiMo Pro 推理定价",
    },
    {
        "id": "mimo-v2.6-flash",
        "provider": "xiaomi",
        "providerName": "小米 MiMo",
        "displayName": "MiMo-v2.6 Flash",
        "patterns": ["mimo-v2.6-flash"],
        "currency": "CNY",
        "inputPer1M": 0.5,
        "cachedInputPer1M": 0.12,
        "outputPer1M": 2.0,
        "note": "小米 MiMo Flash 轻量定价",
    },
    # MiniMax (CNY / 1M tokens)
    {
        "id": "minimax-m3",
        "provider": "minimax",
        "providerName": "MiniMax",
        "displayName": "MiniMax-M3",
        "patterns": ["minimax-m3", "minimax-text"],
        "currency": "CNY",
        "inputPer1M": 2.0,
        "cachedInputPer1M": 0.5,
        "outputPer1M": 8.0,
        "note": "MiniMax 旗舰按量定价",
    },
    {
        "id": "minimax-m3.1-flash",
        "provider": "minimax",
        "providerName": "MiniMax",
        "displayName": "MiniMax-M3.1 Flash",
        "patterns": ["minimax-m3.1-flash"],
        "currency": "CNY",
        "inputPer1M": 0.6,
        "cachedInputPer1M": 0.15,
        "outputPer1M": 2.4,
        "note": "MiniMax 高速档定价",
    },
    # xAI Grok (USD / 1M tokens)
    {
        "id": "grok-4.7",
        "provider": "grok",
        "providerName": "xAI Grok",
        "displayName": "Grok 4.7 / 4.6 / Grok 3",
        "patterns": ["grok-4.7", "grok-4.6", "grok-3"],
        "currency": "USD",
        "inputPer1M": 3.0,
        "cachedInputPer1M": 0.75,
        "outputPer1M": 15.0,
        "note": "xAI Grok 旗舰定价",
    },
    {
        "id": "grok-4.1-fast",
        "provider": "grok",
        "providerName": "xAI Grok",
        "displayName": "Grok 4.1 Fast / Grok 3 Mini",
        "patterns": ["grok-4.1-fast", "grok-3-mini"],
        "currency": "USD",
        "inputPer1M": 0.3,
        "cachedInputPer1M": 0.075,
        "outputPer1M": 0.5,
        "note": "xAI Grok Fast 极速档定价",
    },
    # Ollama / Local (CNY ¥0)
    {
        "id": "ollama-local",
        "provider": "ollama",
        "providerName": "Ollama 本地",
        "displayName": "本地部署模型（Ollama / LM Studio）",
        "patterns": ["ollama"],
        "currency": "CNY",
        "inputPer1M": 0.0,
        "cachedInputPer1M": 0.0,
        "outputPer1M": 0.0,
        "note": "完全离线本地推理，API 费用为 ¥0",
    },
]

_PROVIDER_FALLBACK_RATES: dict[str, tuple[str, float, float, float, str]] = {
    "deepseek": ("CNY", 2.0, 0.5, 8.0, "DeepSeek 参考均价"),
    "dashscope": ("CNY", 1.2, 0.3, 4.0, "阿里云百炼参考均价"),
    "zhipu": ("CNY", 1.5, 0.3, 5.0, "智谱参考均价"),
    "kimi": ("CNY", 4.0, 1.0, 16.0, "Kimi 参考均价"),
    "moonshot": ("CNY", 4.0, 1.0, 16.0, "Kimi 参考均价"),
    "volcengine": ("CNY", 0.8, 0.16, 2.0, "火山方舟参考均价"),
    "xiaomi": ("CNY", 1.0, 0.25, 4.0, "小米 MiMo 参考均价"),
    "minimax": ("CNY", 1.2, 0.3, 4.8, "MiniMax 参考均价"),
    "siliconflow": ("CNY", 2.0, 0.5, 8.0, "硅基流动参考均价"),
    "openai": ("USD", 2.0, 0.5, 8.0, "OpenAI 参考均价"),
    "claude": ("USD", 3.0, 0.3, 15.0, "Claude 参考均价"),
    "anthropic": ("USD", 3.0, 0.3, 15.0, "Claude 参考均价"),
    "gemini": ("USD", 0.5, 0.12, 2.0, "Gemini 参考均价"),
    "grok": ("USD", 2.0, 0.5, 10.0, "xAI Grok 参考均价"),
    "openrouter": ("USD", 2.0, 0.5, 8.0, "OpenRouter 参考均价"),
    "opencode": ("USD", 2.0, 0.5, 8.0, "OpenCode 参考均价"),
    "ollama": ("CNY", 0.0, 0.0, 0.0, "本地部署零费用"),
    "lmstudio": ("CNY", 0.0, 0.0, 0.0, "本地部署零费用"),
    "local": ("CNY", 0.0, 0.0, 0.0, "本地部署零费用"),
}


def resolve_model_pricing(
    provider: str,
    model: str,
    custom_prices: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """解析定位大模型模型定价（Resolve official, local-free, custom-override, or fallback pricing for a (provider, mod...）。"""
    prov = (provider or "custom").strip().lower()
    raw_model = (model or "").strip()
    norm_model = raw_model.lower()
    stripped_model = norm_model.split("/", 1)[-1] if "/" in norm_model else norm_model

    # 1. User custom price overrides take highest priority
    if custom_prices:
        for candidate in (f"{prov}:{norm_model}", norm_model, stripped_model):
            hit = custom_prices.get(candidate)
            if isinstance(hit, dict):
                cur = str(hit.get("currency") or "CNY").upper()
                if cur not in {"CNY", "USD"}:
                    cur = "CNY"
                inp = max(0.0, float(hit.get("inputPer1M", hit.get("input_per_1m", 0.0)) or 0.0))
                out = max(0.0, float(hit.get("outputPer1M", hit.get("output_per_1m", 0.0)) or 0.0))
                cached = hit.get("cachedInputPer1M", hit.get("cached_input_per_1m"))
                cached_val = max(0.0, float(cached)) if cached is not None else round(inp * 0.25, 4)
                return {
                    "currency": cur,
                    "input_per_1m": inp,
                    "cached_input_per_1m": cached_val,
                    "output_per_1m": out,
                    "pricing_source": "custom_override",
                    "pricing_label": "自定义单价",
                }

    # 2. Local / Ollama models are always free
    if prov in {"ollama", "lmstudio", "local"} or ":" in stripped_model:
        return {
            "currency": "CNY",
            "input_per_1m": 0.0,
            "cached_input_per_1m": 0.0,
            "output_per_1m": 0.0,
            "pricing_source": "local_free",
            "pricing_label": "本地零费用",
        }

    # 3. Exact or longest-pattern match against official vendor catalog
    best_rule: dict[str, Any] | None = None
    best_score = -1
    for rule in MODEL_PRICING_CATALOG:
        if rule["provider"] == "ollama":
            continue
        for pat in rule["patterns"]:
            p = pat.lower()
            matched = False
            score = 0
            if stripped_model == p or norm_model == p:
                matched = True
                score = 1000 + len(p)
            elif stripped_model.startswith(p) or p in stripped_model:
                matched = True
                score = 500 + len(p)
            if matched:
                # Bonus if provider also matches (or aggregator routing to underlying vendor)
                if rule["provider"] == prov or (prov == "anthropic" and rule["provider"] == "claude") or (prov == "moonshot" and rule["provider"] == "kimi"):
                    score += 200
                if score > best_score:
                    best_score = score
                    best_rule = rule

    if best_rule is not None:
        source = "official" if best_score >= 1000 else "family_fallback"
        label = (
            f"{best_rule['providerName']} 官方定价"
            if source == "official"
            else f"{best_rule['providerName']} 同系定价"
        )
        return {
            "currency": best_rule["currency"],
            "input_per_1m": float(best_rule["inputPer1M"]),
            "cached_input_per_1m": float(best_rule["cachedInputPer1M"]),
            "output_per_1m": float(best_rule["outputPer1M"]),
            "pricing_source": source,
            "pricing_label": label,
        }

    # 4. Provider default fallback
    cur, inp, cached_inp, out, label = _PROVIDER_FALLBACK_RATES.get(
        prov, ("CNY", 2.0, 0.5, 8.0, "通用参考估算")
    )
    return {
        "currency": cur,
        "input_per_1m": inp,
        "cached_input_per_1m": cached_inp,
        "output_per_1m": out,
        "pricing_source": "provider_default",
        "pricing_label": label,
    }


def estimate_usage_cost(
    provider: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    cached_tokens: int = 0,
    *,
    custom_prices: dict[str, dict[str, Any]] | None = None,
    usd_to_cny: float = DEFAULT_USD_TO_CNY,
) -> dict[str, Any]:
    """估算AI用量与费用费用（Compute native, CNY, USD estimated cost and prompt-cache savings.）。"""
    pricing = resolve_model_pricing(provider, model, custom_prices=custom_prices)
    pt = max(0, int(prompt_tokens or 0))
    ct = max(0, int(completion_tokens or 0))
    cached = max(0, min(pt, int(cached_tokens or 0)))
    uncached_pt = max(0, pt - cached)

    inp_rate = pricing["input_per_1m"]
    cached_rate = pricing["cached_input_per_1m"]
    out_rate = pricing["output_per_1m"]

    cost_native = (uncached_pt * inp_rate + cached * cached_rate + ct * out_rate) / 1_000_000.0
    saved_native = (cached * max(0.0, inp_rate - cached_rate)) / 1_000_000.0
    rate = max(1.0, float(usd_to_cny or DEFAULT_USD_TO_CNY))

    if pricing["currency"] == "USD":
        cost_usd = cost_native
        cost_cny = cost_native * rate
        saved_usd = saved_native
        saved_cny = saved_native * rate
    else:
        cost_cny = cost_native
        cost_usd = cost_native / rate
        saved_cny = saved_native
        saved_usd = saved_native / rate

    return {
        **pricing,
        "estimated_cost_native": round(cost_native, 6),
        "estimated_cost_cny": round(cost_cny, 6),
        "estimated_cost_usd": round(cost_usd, 6),
        "cache_saved_cny": round(saved_cny, 6),
        "cache_saved_usd": round(saved_usd, 6),
    }


def classify_usage_task(task: str) -> tuple[str, str]:
    """分类AI用量与费用task（Map low-level gateway telemetry task names to student-friendly scenario buckets.）。"""
    t = (task or "").strip().lower()
    if any(k in t for k in ("agent", "rag", "ask", "chat", "socratic", "question")):
        return "assistant", "AI 助教问答"
    if any(k in t for k in ("compile", "note", "proof", "bilingual", "translate", "audit", "meeting")):
        return "notes", "课堂笔记与纪要"
    if any(k in t for k in ("vision", "ppt", "board", "handwriting", "ocr", "courseware")):
        return "vision", "板书与课件识别"
    if any(k in t for k in ("flashcard", "mastery", "quiz", "sprint", "homework", "event")):
        return "review", "闪卡与测验辅导"
    if any(k in t for k in ("report", "topic", "graph", "knowledge", "term", "eval")):
        return "synthesis", "图谱与报告合成"
    if any(k in t for k in ("embed", "rerank", "asr", "audio", "transcribe")):
        return "retrieval", "语音与检索索引"
    return "other", "其他模型调用"

RUNTIME_SETTING_FIELDS = {
    "deepseek_api_key",
    "deepseek_base_url",
    "deepseek_reasoning_model",
    "deepseek_fast_model",
    "dashscope_api_key",
    "dashscope_base_url",
    "qwen_vl_model",
    "asr_realtime_model",
    "asr_file_model",
    "embedding_model",
    "rerank_model",
    "enable_rerank",
    "asr_mode",
    "local_asr_model_dir",
    "local_whisper_model",
    "vad_enabled",
    "deepseek_tested_ok",
    "deepseek_last_latency",
    "deepseek_tested_at",
    "dashscope_tested_ok",
    "dashscope_last_latency",
    "dashscope_tested_at",
    "disabled_models",
}


def mask_secret(value: str | None) -> str | None:
    """脱敏掩码secret（Return a display-safe masked key like ``sk-ab****ef12`` without leaking secrets.）。"""
    if not value or not value.strip():
        return None
    raw = value.strip()
    if len(raw) <= 8:
        return "*" * len(raw)
    return f"{raw[:4]}****{raw[-4:]}"


def _resolve(path_value: str) -> Path:
    """内部辅助：解析定位_resolve（Resolve a possibly-relative path against the repository root.）。"""
    p = Path(path_value).expanduser()
    return p if p.is_absolute() else (REPO_ROOT / p).resolve()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(REPO_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "ScholarPulse API"
    app_version: str = "1.0.0"
    api_prefix: str = "/api"

    # --- Model providers ------------------------------------------------------
    deepseek_api_key: str | None = None
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_reasoning_model: str = "deepseek-v4-pro"
    deepseek_fast_model: str = "deepseek-flash"

    dashscope_api_key: str | None = None
    dashscope_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    qwen_vl_model: str = "qwen-vl-max-latest"
    asr_realtime_model: str = "paraformer-realtime-v2"
    asr_file_model: str = "paraformer-v2"
    asr_mode: str = "auto"
    local_asr_model_dir: str = "./data/models/sensevoice"
    local_whisper_model: str = "small"
    vad_enabled: bool = True
    audio_chunk_seconds: int = 300
    embedding_model: str = "text-embedding-v3"
    rerank_model: str = "gte-rerank-v2"
    enable_rerank: bool = True
    deepseek_tested_ok: bool = False
    deepseek_last_latency: float | None = None
    deepseek_tested_at: str | None = None
    dashscope_tested_ok: bool = False
    dashscope_last_latency: float | None = None
    dashscope_tested_at: str | None = None
    disabled_models: str = ""

    # --- Storage --------------------------------------------------------------
    database_url: str = "sqlite+aiosqlite:///./data/scholarpulse.db"
    chroma_dir: str | None = None
    upload_dir: str | None = None
    chroma_persist_dir: str = "./data/chroma"
    storage_dir: str = "./data/storage"
    ota_dir: str = "./data/ota"

    # --- Alignment / verification --------------------------------------------
    low_confidence_threshold: float = 0.82
    evidence_window_ms: int = 6000

    # --- Resilience / streaming (Phase 2) ------------------------------------
    circuit_failure_threshold: int = 5
    circuit_cooldown_seconds: float = 30.0
    retry_max_attempts: int = 3
    retry_max_retry_after_s: float = 15.0
    stream_chunk_timeout_s: float = 90.0
    sse_ping_interval_s: float = 10.0
    structured_max_retries: int = 2

    # --- Persistent jobs / uploads (Phase 3) ---------------------------------
    job_concurrency: int = 5
    job_stale_seconds: int = 900
    job_watchdog_interval_s: float = 60.0
    compile_async_threshold: int = 12
    upload_max_pdf_bytes: int = 80 * 1024 * 1024
    upload_max_ppt_pages: int = 40
    audio_target_max_minutes: int = 90

    # --- Retrieval fusion / rerank / grounding (Phase 4) ----------------------
    rrf_k: int = 60
    rrf_weights: tuple[float, float, float] = (1.0, 0.8, 0.6)
    lexical_top_n: int = 20
    dense_top_n: int = 20
    graph_top_n: int = 15
    rerank_candidates: int = 16
    rerank_timeout_s: float = 2.0
    low_relevance_threshold: float = 0.35
    citation_repair_attempts: int = 1
    citation_repair_max_tokens: int = 600

    # --- Knowledge graph / audit / benchmark (Phase 5) -----------------------
    knowledge_extract_block_limit: int = 40
    knowledge_extract_retries: int = 2
    knowledge_extract_text_limit: int = 1200
    audit_confidence_threshold: float = 0.75
    audit_batch_limit: int = 8
    audit_text_limit: int = 1500
    concurrency_benchmark_width: int = 20
    benchmark_p95_budget_ms: float = 50.0
    benchmark_warmup_rounds: int = 1

    # --- Frontend / CORS (Web + Capacitor Android/iOS) ------------------------
    cors_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost,capacitor://localhost,ionic://localhost,https://localhost"
    )
    allow_legacy_access: bool = False
    enable_api_docs: bool = False
    account_data_dir: str | None = None
    allowed_model_origins: str = ""

    # --- Email / SMTP / Auth Verification (Cloud Deployment Ready) -----------
    smtp_host: str | None = None
    smtp_port: int = 465
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str | None = None
    smtp_from_name: str = "ScholarPulse 智脉笔记"
    smtp_use_ssl: bool = True
    smtp_use_starttls: bool = False
    auth_require_email_code: bool = False
    allow_dev_code_preview: bool = False

    @property
    def smtp_configured(self) -> bool:
        """属性：处理smtpconfigured。"""
        return bool(
            self.smtp_host
            and self.smtp_host.strip()
            and self.smtp_user
            and self.smtp_user.strip()
            and self.smtp_password
            and self.smtp_password.strip()
        )

    @property
    def accounts_path(self) -> Path:
        """属性：处理账号列表路径。"""
        if self.account_data_dir:
            return _resolve(self.account_data_dir)
        parent = self.db_path.parent if self.db_path != REPO_ROOT else REPO_ROOT / "data"
        return parent / "accounts"

    @property
    def db_path(self) -> Path:
        """属性：处理数据库路径（Filesystem path of the SQLite database (or repo root for non-sqlite).）。"""
        url = self.database_url
        if url.startswith("sqlite"):
            raw = url.split("///", 1)[-1] if "///" in url else ""
            if raw and raw != ":memory:":
                return _resolve(raw)
        return REPO_ROOT

    @property
    def chroma_path(self) -> Path:
        """属性：处理Chroma向量库路径。"""
        return _resolve(self.chroma_dir or self.chroma_persist_dir)

    @property
    def storage_path(self) -> Path:
        """属性：处理本地存储路径。"""
        return _resolve(self.upload_dir or self.storage_dir)

    @property
    def ota_path(self) -> Path:
        """属性：返回移动端 OTA 热更新包与清单目录路径。"""
        return _resolve(self.ota_dir)

    @property
    def cors_origin_list(self) -> list[str]:
        """属性：处理corsorigin列出。"""
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def deepseek_configured(self) -> bool:
        """属性：处理deepseekconfigured。"""
        return bool(self.deepseek_api_key and self.deepseek_api_key.strip())

    @property
    def official_deepseek(self) -> bool:
        """属性：处理officialdeepseek。"""
        return self.deepseek_base_url.rstrip("/") in {"https://api.deepseek.com", "https://api.deepseek.com/v1"}

    @property
    def dashscope_configured(self) -> bool:
        """属性：处理dashscopeconfigured。"""
        return bool(self.dashscope_api_key and self.dashscope_api_key.strip())

    def ensure_directories(self) -> None:
        """确保初始化directories。"""
        for path in (self.storage_path, self.chroma_path):
            path.mkdir(parents=True, exist_ok=True)
        if self.database_url.startswith("sqlite") and self.db_path != REPO_ROOT:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)

    def apply_runtime_overrides(self, overrides: dict[str, Any]) -> None:
        """处理applyruntimeoverrides（Hot-apply persisted in-App model settings without restarting the server.）。"""
        for key, value in overrides.items():
            if key not in RUNTIME_SETTING_FIELDS:
                continue
            if key in {"enable_rerank", "vad_enabled", "deepseek_tested_ok", "dashscope_tested_ok"}:
                if isinstance(value, bool):
                    setattr(self, key, value)
                elif isinstance(value, str):
                    setattr(self, key, value.strip().lower() in {"1", "true", "yes", "on"})
                continue
            if key in {"deepseek_last_latency", "dashscope_last_latency"}:
                try:
                    setattr(self, key, float(value) if value is not None and str(value).strip() else None)
                except (ValueError, TypeError):
                    setattr(self, key, None)
                continue
            if value is None:
                if key in {"deepseek_api_key", "dashscope_api_key"}:
                    setattr(self, key, None)
                continue
            text = str(value).strip()
            if key in {"deepseek_api_key", "dashscope_api_key"}:
                setattr(self, key, text or None)
            elif text or key == "disabled_models":
                setattr(self, key, text)
        if self.official_deepseek:
            aliases = {
                "deepseek-chat": "deepseek-flash",
                "deepseek-v4-flash": "deepseek-flash",
                "deepseek-reasoner": "deepseek-v4-pro",
            }
            self.deepseek_fast_model = aliases.get(self.deepseek_fast_model, self.deepseek_fast_model)
            self.deepseek_reasoning_model = aliases.get(self.deepseek_reasoning_model, self.deepseek_reasoning_model)
            disabled_ids = [model.strip() for model in self.disabled_models.split(",") if model.strip()]
            self.disabled_models = ",".join(dict.fromkeys(aliases.get(model.casefold(), model) for model in disabled_ids))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """获取系统设置。"""
    return Settings()


account_settings_ctx: ContextVar[Settings | None] = ContextVar("account_settings", default=None)


class ScopedSettings:
    __slots__ = ()

    def __getattr__(self, name: str) -> Any:
        """内部辅助：处理getattr。"""
        return getattr(account_settings_ctx.get() or get_settings(), name)

    def __setattr__(self, name: str, value: Any) -> None:
        """内部辅助：处理setattr。"""
        setattr(account_settings_ctx.get() or get_settings(), name, value)

    def __delattr__(self, name: str) -> None:
        """内部辅助：处理delattr。"""
        delattr(account_settings_ctx.get() or get_settings(), name)


settings = ScopedSettings()


# ---------------------------------------------------------------------------
# Domain errors (legacy class names and codes preserved)
# ---------------------------------------------------------------------------
class ScholarPulseError(Exception):
    """Base class for domain errors surfaced to API clients."""

    status_code = 500
    code = "internal_error"
    error_code = "INTERNAL_ERROR"
    title = "Internal Server Error"
    retry_after: int | None = None

    def __init__(
        self,
        message: str,
        *,
        hint: str | None = None,
        retry_after: int | None = None,
    ):
        """初始化实例状态与内部属性。"""
        super().__init__(message)
        self.message = message
        self.hint = hint
        if retry_after is not None:
            self.retry_after = retry_after


class ConfigurationError(ScholarPulseError):
    """A required credential or dependency is missing. Never fall back to mocks."""

    status_code = 503
    code = "configuration_required"
    error_code = "AI_PROVIDER_UNCONFIGURED"
    title = "AI provider unconfigured"


class ModelCallError(ScholarPulseError):
    """The upstream model call failed after retries."""

    status_code = 502
    code = "model_call_failed"
    error_code = "UPSTREAM_UNAVAILABLE"
    title = "Upstream model unavailable"


class ModelOutputError(ScholarPulseError):
    """The model returned output that violates the strict contract."""

    status_code = 502
    code = "model_output_invalid"
    error_code = "MODEL_OUTPUT_INVALID"
    title = "Invalid model output"


class NotFoundError(ScholarPulseError):
    status_code = 404
    code = "not_found"
    error_code = "RESOURCE_NOT_FOUND"
    title = "Resource not found"


class ValidationError(ScholarPulseError):
    status_code = 422
    code = "validation_error"
    error_code = "VALIDATION_FAILED"
    title = "Validation failed"


class CircuitOpenError(ScholarPulseError):
    status_code = 503
    code = "upstream_circuit_open"
    error_code = "UPSTREAM_CIRCUIT_OPEN"
    title = "Upstream circuit open"


class UpstreamRateLimitError(ScholarPulseError):
    status_code = 429
    code = "upstream_rate_limited"
    error_code = "UPSTREAM_RATE_LIMITED"
    title = "Upstream rate limited"


class StreamInterruptedError(ScholarPulseError):
    status_code = 502
    code = "stream_interrupted"
    error_code = "STREAM_INTERRUPTED"
    title = "Stream interrupted"


class InvalidMediaError(ScholarPulseError):
    status_code = 415
    code = "invalid_media_format"
    error_code = "INVALID_MEDIA_FORMAT"
    title = "Invalid media format"


class IdempotencyConflictError(ScholarPulseError):
    status_code = 409
    code = "idempotency_key_conflict"
    error_code = "IDEMPOTENCY_KEY_CONFLICT"
    title = "Idempotency key conflict"


class JobHeartbeatExpiredError(ScholarPulseError):
    status_code = 409
    code = "job_heartbeat_expired"
    error_code = "JOB_HEARTBEAT_EXPIRED"
    title = "Job heartbeat expired"


class JobConflictError(ScholarPulseError):
    """The job cannot be retried in its current state."""

    status_code = 409
    code = "job_not_retryable"
    error_code = "JOB_NOT_RETRYABLE"
    title = "Job not retryable"


class CitationGroundingError(ScholarPulseError):
    status_code = 422
    code = "citation_grounding_failed"
    error_code = "CITATION_GROUNDING_FAILED"
    title = "Citation grounding failed"


# ---------------------------------------------------------------------------
# Local static storage
# ---------------------------------------------------------------------------
_CATEGORIES = {"audio", "snapshots", "ppt", "handwriting", "courseware"}
_ALLOWED_SUFFIXES = {
    ".wav",
    ".mp3",
    ".m4a",
    ".webm",
    ".ogg",
    ".opus",
    ".aac",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".pdf",
    ".pptx",
    ".ppt",
}
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _safe_part(value: str) -> str:
    """内部辅助：处理safepart。"""
    if not _SAFE_ID.match(value):
        raise ValidationError(f"非法的资源路径片段: {value!r}")
    return value


def safe_storage_path(base: Path, relative: str) -> Path:
    """处理safe本地存储路径（Resolve ``relative`` under ``base`` and reject path traversal.）。"""
    candidate = (base / relative).resolve()
    root = base.resolve()
    if not candidate.is_relative_to(root):
        raise InvalidMediaError(f"非法的存储路径: {relative!r}")
    return candidate


def validate_magic_bytes(data: bytes, allowed: set[str]) -> str:
    """校验magicbytes（Return the detected media type or raise InvalidMediaError(415).）。"""
    if not data:
        raise InvalidMediaError("上传内容为空。")
    detected: str | None = None
    if data.startswith(b"%PDF-"):
        detected = "pdf"
    elif data.startswith(b"PK\x03\x04") or data.startswith(b"PK\x05\x06"):
        if b"ppt/" in data or b"[Content_Types].xml" in data:
            detected = "pptx"
        else:
            detected = "zip"
    elif data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        detected = "ppt"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        detected = "png"
    elif data.startswith(b"\xff\xd8\xff"):
        detected = "jpeg"
    elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        detected = "webp"
    elif data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        detected = "wav"
    elif data.startswith(b"ID3") or (
        len(data) >= 2 and data[0] == 0xFF and data[1] in {0xFB, 0xF3, 0xF2}
    ):
        detected = "mp3"
    elif len(data) >= 12 and data[4:8] == b"ftyp":
        detected = "m4a"
    elif data.startswith(b"\x1a\x45\xdf\xa3"):
        detected = "webm"
    elif data.startswith(b"OggS"):
        detected = "opus" if b"OpusHead" in data[:128] else "ogg"
        if detected == "opus" and "opus" not in allowed and "ogg" in allowed:
            detected = "ogg"
    elif len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xF6) == 0xF0:
        detected = "aac"
    if detected is None or detected not in allowed:
        raise InvalidMediaError(
            f"文件内容与声明的格式不匹配（detected={detected or 'unknown'}）。"
        )
    return detected


def save_bytes(session_id: str, category: str, data: bytes, suffix: str) -> tuple[Path, str]:
    """保存bytes。"""
    if category not in _CATEGORIES:
        raise ValidationError(f"不支持的上传类别: {category}")
    suffix = suffix.lower()
    if suffix not in _ALLOWED_SUFFIXES:
        raise ValidationError(f"不支持的文件类型: {suffix}")
    settings.ensure_directories()
    relative = f"{_safe_part(session_id)}/{_safe_part(category)}"
    directory = safe_storage_path(settings.storage_path, relative)
    directory.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{suffix}"
    path = directory / filename
    path.write_bytes(data)
    return path, f"/media/{relative}/{filename}"


def save_png(session_id: str, category: str, data: bytes, stem: str) -> tuple[Path, str]:
    """保存png。"""
    if category not in _CATEGORIES:
        raise ValidationError(f"不支持的上传类别: {category}")
    settings.ensure_directories()
    relative = f"{_safe_part(session_id)}/{_safe_part(category)}"
    directory = safe_storage_path(settings.storage_path, relative)
    directory.mkdir(parents=True, exist_ok=True)
    safe_stem = re.sub(r"[^A-Za-z0-9_-]", "-", stem)[:40] or "page"
    filename = f"{safe_stem}-{uuid.uuid4().hex[:8]}.png"
    path = directory / filename
    path.write_bytes(data)
    return path, f"/media/{relative}/{filename}"


def validate_provider_base_url(raw_url: str, *, allow_local: bool = True) -> str:
    """校验模型服务商base网址（Validate an AI provider API base URL against scheme/credential/metadata SSRF.）。"""
    import ipaddress
    from urllib.parse import urlsplit

    cleaned = raw_url.strip().rstrip("/")
    if not cleaned:
        raise ValidationError("请输入服务商 API 地址（Base URL）。")
    try:
        parsed = urlsplit(cleaned)
    except ValueError as exc:
        raise ValidationError("服务商 API 地址格式不正确。") from exc
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValidationError("服务商 API 地址必须以 http:// 或 https:// 开头。")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValidationError("服务商 API 地址中不可包含账号凭据、查询参数或锚点。")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValidationError("服务商 API 地址缺少有效域名。")
    if host in {"metadata.google.internal", "metadata.goog", "169.254.169.254", "100.100.100.200"}:
        raise ValidationError("禁止访问云元数据保留地址。")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            raise ValidationError("禁止使用链路本地或保留网段地址。")
        if (ip.is_loopback or ip.is_private) and not allow_local:
            raise ValidationError("当前策略不允许配置内网服务地址。")
    except ValueError:
        if host in {"localhost"} and not allow_local:
            raise ValidationError("当前策略不允许配置本机服务地址。")
    return cleaned
