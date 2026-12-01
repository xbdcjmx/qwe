"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  PlusCircle,
  RefreshCw,
  Sliders,
  Trash2,
} from "lucide-react";

import { ProviderBrandIcon } from "@/components/provider-icons";
import { BottomDrawer, ConfirmDialog } from "@/components/ui/dialog";
import {
  deleteApiProvider,
  errorMessage,
  fetchProvidersOverview,
  testApiProvider,
  typedCall,
  upsertApiProvider,
} from "@/lib/api";
import type {
  ApiProviderCatalogItem,
  ApiProviderConfigOut,
  ApiProviderTestOut,
  ModelSettingsOut,
  ProviderModelEntry,
  ProviderModelKind,
  ProviderProtocol,
  ProvidersOverviewOut,
  UsageStatsOut,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<ProviderModelKind, string> = {
  chat: "对话",
  reasoning: "推理",
  vision: "视觉",
  embedding: "向量",
  rerank: "重排",
  asr: "语音",
};

const PROTOCOL_OPTIONS: Array<{ value: ProviderProtocol; label: string }> = [
  { value: "openai", label: "OpenAI 兼容 (/v1/chat/completions)" },
  { value: "anthropic", label: "Anthropic 原生 (/v1/messages)" },
];

/** Retired legacy model IDs that should be replaced when syncing latest 2026 presets. */
const RETIRED_LEGACY_MODEL_IDS = new Set([
  "deepseek-chat",
  "deepseek-reasoner",
  "glm-4.6",
  "glm-4-plus",
  "glm-4-flash",
  "glm-4v-plus",
  "kimi-k2-0905-preview",
  "kimi-k2-turbo-preview",
  "moonshot-v1-128k",
  "qwen-max",
  "qwen-max-latest",
  "qwen-plus",
  "qwen-plus-latest",
  "qwq-plus",
  "qwen-turbo",
  "mimo-v2-flash",
  "mimo-7b-rl",
  "minimax-m2",
  "minimax-text-01",
  "abab6.5s-chat",
  "doubao-seed-1-6-250615",
  "doubao-1-5-pro-32k-250115",
  "doubao-1-5-lite-32k-250115",
  "claude-sonnet-4-5",
  "claude-opus-4-1",
  "claude-3-7-sonnet-latest",
  "claude-3-5-haiku-latest",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "grok-4",
  "grok-3",
  "grok-3-mini",
  "gpt-4o",
  "gpt-4o-mini",
  "anthropic/claude-sonnet-4",
  "google/gemini-2.5-pro",
  "deepseek/deepseek-r1",
  "openai/gpt-4o",
  "deepseek-ai/deepseek-r1",
  "deepseek-ai/deepseek-v3",
  "qwen/qwen2.5-72b-instruct",
  "claude-sonnet-4",
  "gpt-5-codex",
  "qwen3-coder",
  "qwen2.5:14b",
  "qwen2.5:7b",
]);

/** Fallback catalog (2026 latest models) if backend is older or mocked minimally during unit tests. */
const FALLBACK_CATALOG: ApiProviderCatalogItem[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com",
    domain: "api.deepseek.com",
    requiresKey: true,
    defaultModels: [
      { id: "deepseek-v4-pro", label: "DeepSeek-V4 Pro 旗舰", kind: "reasoning", enabled: true, supportsThinking: true, supportsVision: true },
      { id: "deepseek-flash", label: "DeepSeek-V4.1 Flash", kind: "chat", enabled: true, supportsThinking: true, supportsVision: true },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    domain: "api.openai.com",
    requiresKey: true,
    defaultModels: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra 旗舰", kind: "reasoning", enabled: true },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", kind: "chat", enabled: true },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", kind: "chat", enabled: false },
      { id: "gpt-6-luna", label: "GPT-6 Luna 高速", kind: "chat", enabled: false },
    ],
  },
  {
    id: "claude",
    name: "Claude",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    domain: "api.anthropic.com",
    requiresKey: true,
    defaultModels: [
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", kind: "reasoning", enabled: true },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", kind: "reasoning", enabled: true },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2", kind: "reasoning", enabled: false },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", kind: "chat", enabled: false },
    ],
  },
  {
    id: "gemini",
    name: "Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    domain: "generativelanguage.googleapis.com",
    requiresKey: true,
    defaultModels: [
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", kind: "reasoning", enabled: true },
      { id: "gemini-4-argon", label: "Gemini 4 Argon", kind: "reasoning", enabled: true },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", kind: "chat", enabled: true },
    ],
  },
  {
    id: "zhipu",
    name: "智谱 / Z.ai",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    domain: "open.bigmodel.cn",
    requiresKey: true,
    defaultModels: [
      { id: "glm-5.4", label: "GLM-5.4 旗舰", kind: "reasoning", enabled: true },
      { id: "glm-5.3", label: "GLM-5.3", kind: "reasoning", enabled: true },
      { id: "glm-5.3-flash", label: "GLM-5.3 Flash", kind: "chat", enabled: false },
    ],
  },
  {
    id: "kimi",
    name: "Kimi",
    protocol: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    domain: "api.moonshot.cn",
    requiresKey: true,
    defaultModels: [
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", kind: "reasoning", enabled: true },
      { id: "kimi-k3.1-pro-highspeed", label: "Kimi K3.1 Pro 高速版", kind: "chat", enabled: true },
      { id: "kimi-k3", label: "Kimi K3", kind: "chat", enabled: false },
    ],
  },
  {
    id: "dashscope",
    name: "阿里云百炼",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    domain: "dashscope.aliyuncs.com",
    requiresKey: true,
    defaultModels: [
      { id: "qwen4-max", label: "Qwen4-Max 旗舰", kind: "reasoning", enabled: true },
      { id: "qwen3.8-max", label: "Qwen3.8-Max", kind: "chat", enabled: true },
      { id: "qwen3.8-flash", label: "Qwen3.8-Flash", kind: "chat", enabled: false },
      { id: "qwen-vl-max-latest", label: "Qwen-VL-Max 视觉", kind: "vision", enabled: true },
    ],
  },
  {
    id: "volcengine",
    name: "火山方舟",
    protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    domain: "ark.cn-beijing.volces.com",
    requiresKey: true,
    defaultModels: [
      { id: "doubao-seed-2-1-pro", label: "Doubao Seed 2.1 Pro", kind: "reasoning", enabled: true },
      { id: "doubao-seed-2-1-lite", label: "Doubao Seed 2.1 Lite", kind: "chat", enabled: true },
      { id: "doubao-seed-code", label: "Doubao Seed Code", kind: "reasoning", enabled: false },
    ],
  },
  {
    id: "xiaomi",
    name: "小米 MiMo",
    protocol: "openai",
    baseUrl: "https://api.xiaomimimo.com/v1",
    domain: "api.xiaomimimo.com",
    requiresKey: true,
    defaultModels: [
      { id: "mimo-v2.6-pro", label: "MiMo-v2.6 Pro", kind: "reasoning", enabled: true },
      { id: "mimo-v2.6-flash", label: "MiMo-v2.6 Flash", kind: "chat", enabled: true },
      { id: "mimo-v2.6-pro-ultraspeed", label: "MiMo-v2.6 UltraSpeed", kind: "chat", enabled: false },
    ],
  },
  {
    id: "minimax",
    name: "MiniMax",
    protocol: "openai",
    baseUrl: "https://api.minimaxi.com/v1",
    domain: "api.minimaxi.com",
    requiresKey: true,
    defaultModels: [
      { id: "MiniMax-M3", label: "MiniMax-M3 旗舰", kind: "reasoning", enabled: true },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax-M3.1 Flash", kind: "chat", enabled: true },
    ],
  },
  {
    id: "grok",
    name: "Grok",
    protocol: "openai",
    baseUrl: "https://api.x.ai/v1",
    domain: "api.x.ai",
    requiresKey: true,
    defaultModels: [
      { id: "grok-4.7", label: "Grok 4.7 旗舰", kind: "reasoning", enabled: true },
      { id: "grok-4.6", label: "Grok 4.6", kind: "chat", enabled: true },
      { id: "grok-4.1-fast", label: "Grok 4.1 Fast", kind: "chat", enabled: false },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    domain: "openrouter.ai",
    requiresKey: true,
    defaultModels: [
      { id: "anthropic/claude-sonnet-5-5", label: "Claude Sonnet 5.5", kind: "reasoning", enabled: true },
      { id: "google/gemini-4-carbon", label: "Gemini 4 Carbon", kind: "reasoning", enabled: true },
      { id: "openai/gpt-6.2-astra", label: "GPT-6.2 Astra", kind: "reasoning", enabled: false },
      { id: "deepseek/deepseek-v4-pro", label: "DeepSeek-V4 Pro", kind: "reasoning", enabled: false },
    ],
  },
  {
    id: "siliconflow",
    name: "硅基流动",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    domain: "api.siliconflow.cn",
    requiresKey: true,
    defaultModels: [
      { id: "deepseek-ai/DeepSeek-V4-Pro", label: "DeepSeek-V4 Pro", kind: "reasoning", enabled: true },
      { id: "deepseek-ai/DeepSeek-Flash", label: "DeepSeek-V4.1 Flash", kind: "chat", enabled: true },
      { id: "Qwen/Qwen3.8-Max", label: "Qwen3.8-Max", kind: "chat", enabled: false },
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    protocol: "openai",
    baseUrl: "https://opencode.ai/zen/v1",
    domain: "opencode.ai",
    requiresKey: true,
    defaultModels: [
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", kind: "reasoning", enabled: true },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", kind: "reasoning", enabled: true },
      { id: "qwen4-max", label: "Qwen4-Max", kind: "chat", enabled: false },
    ],
  },
  {
    id: "ollama",
    name: "Ollama 本地",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    domain: "127.0.0.1:11434",
    requiresKey: false,
    defaultModels: [
      { id: "qwen3:14b", label: "Qwen3 14B", kind: "reasoning", enabled: true },
      { id: "qwen3:8b", label: "Qwen3 8B", kind: "chat", enabled: true },
      { id: "deepseek-r1:14b", label: "DeepSeek-R1 14B", kind: "reasoning", enabled: false },
    ],
  },
  {
    id: "custom",
    name: "自定义服务商",
    protocol: "openai",
    baseUrl: "",
    domain: "",
    requiresKey: true,
    defaultModels: [],
  },
];

interface ProviderEditorState {
  id: string | null;
  presetId: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  keyConfigured: boolean;
  keyMasked: string | null;
  enabled: boolean;
  models: ProviderModelEntry[];
}

/** UI 组件：渲染大模型设置form界面与交互。 */
export function ModelSettingsForm({
  initial: _initial,
  initialOverview,
  onSaved,
}: {
  initial: ModelSettingsOut;
  initialOverview?: ProvidersOverviewOut | null;
  onSaved: (next: ModelSettingsOut) => void;
}) {
  const [providers, setProviders] = useState<ApiProviderConfigOut[]>(
    () => initialOverview?.providers ?? [],
  );
  const [catalog, setCatalog] = useState<ApiProviderCatalogItem[]>(() =>
    initialOverview?.catalog?.length ? initialOverview.catalog : FALLBACK_CATALOG,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editor, setEditor] = useState<ProviderEditorState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [newModelId, setNewModelId] = useState("");
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState(false);
  const [providerTestResult, setProviderTestResult] = useState<ApiProviderTestOut | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApiProviderConfigOut | null>(null);
  const [clearUsageConfirmOpen, setClearUsageConfirmOpen] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [showAdvancedConn, setShowAdvancedConn] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);

  const [usageStats, setUsageStats] = useState<UsageStatsOut | null>(null);
  const [clearingUsage, setClearingUsage] = useState(false);

  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialOverview) return;
    fetchProvidersOverview()
      .then((res) => {
        setProviders(res.providers);
        if (res.catalog.length > 0) setCatalog(res.catalog);
      })
      .catch(() => {
        // Keep graceful fallback when offline/mocked
      });
  }, [initialOverview]);

  useEffect(() => {
    typedCall<UsageStatsOut>("/settings/usage")
      .then(setUsageStats)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  /** 重新拉取模型设置与多服务商配置列表并同步表单状态。 */
  async function refreshAllSettings() {
    try {
      const [overview, nextLegacy] = await Promise.all([
        fetchProvidersOverview(),
        typedCall<ModelSettingsOut>("/settings/models"),
      ]);
      setProviders(overview.providers);
      if (overview.catalog.length > 0) setCatalog(overview.catalog);
      onSaved(nextLegacy);
    } catch {
      // ignore background refresh error
    }
  }

  /** 打开已有 API 服务商的编辑弹窗并加载其模型清单与连接参数。 */
  function openExistingProvider(row: ApiProviderConfigOut) {
    setPickerOpen(false);
    setProviderError(null);
    setProviderTestResult(null);
    setShowKey(false);
    setNewModelId("");
    setShowAdvancedConn(row.presetId === "custom");
    setEditorDirty(false);
    setEditor({
      id: row.id,
      presetId: row.presetId,
      name: row.name,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      apiKey: "",
      keyConfigured: row.keyConfigured,
      keyMasked: row.keyMasked ?? null,
      enabled: row.enabled,
      models: row.models.map((m) => ({ ...m })),
    });
  }

  /** 从预置服务商目录选用模板并初始化新服务商编辑表单。 */
  function openFromCatalog(item: ApiProviderCatalogItem) {
    setPickerOpen(false);
    setProviderError(null);
    setProviderTestResult(null);
    setShowKey(false);
    setNewModelId("");
    setShowAdvancedConn(item.id === "custom");
    setEditorDirty(false);

    const existing = item.id !== "custom" ? providers.find((p) => p.presetId === item.id) : null;
    if (existing) {
      openExistingProvider(existing);
      return;
    }

    setEditor({
      id: null,
      presetId: item.id,
      name: item.id === "custom" ? "自定义中转服务" : item.name,
      protocol: item.protocol || "openai",
      baseUrl: item.baseUrl || "",
      apiKey: "",
      keyConfigured: false,
      keyMasked: null,
      enabled: true,
      models: item.defaultModels.map((m) => ({ ...m })),
    });
  }

  /** 向当前编辑中的服务商手动添加自定义模型 ID 与能力标签。 */
  function addCustomModel() {
    const trimmed = newModelId.trim();
    if (!trimmed || !editor) return;
    if (editor.models.some((m) => m.id.toLowerCase() === trimmed.toLowerCase())) {
      setNewModelId("");
      return;
    }
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            models: [
              ...prev.models,
              {
                id: trimmed,
                label: trimmed,
                kind: "chat",
                enabled: true,
              },
            ],
          }
        : null,
    );
    setNewModelId("");
  }

  /** 在服务商编辑弹窗内切换单个模型的启用/停用勾选状态。 */
  function toggleModelEnabled(modelId: string) {
    setEditorDirty(true);
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            models: prev.models.map((m) =>
              m.id === modelId ? { ...m, enabled: m.enabled === false } : m,
            ),
          }
        : null,
    );
  }

  /** 从当前服务商的模型清单中移除指定模型条目。 */
  function removeModelFromEditor(modelId: string) {
    setEditorDirty(true);
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            models: prev.models.filter((m) => m.id !== modelId),
          }
        : null,
    );
  }

  /** 一键将当前服务商的模型清单同步为最新官方预置模型并剔除已下架旧模型。 */
  function syncLatestPresetModels() {
    if (!editor || editor.presetId === "custom") return;
    const cat =
      catalog.find((c) => c.id === editor.presetId) ??
      FALLBACK_CATALOG.find((c) => c.id === editor.presetId);
    if (!cat || cat.defaultModels.length === 0) return;
    setEditorDirty(true);
    setEditor((prev) => {
      if (!prev) return null;
      const latestIds = new Set(cat.defaultModels.map((m) => m.id.toLowerCase()));
      const customKept = prev.models.filter(
        (m) =>
          !RETIRED_LEGACY_MODEL_IDS.has(m.id.toLowerCase()) &&
          !latestIds.has(m.id.toLowerCase()),
      );
      return {
        ...prev,
        models: [...cat.defaultModels.map((m) => ({ ...m })), ...customKept],
      };
    });
  }

  /** 尝试关闭服务商编辑弹窗；若存在未保存改动则触发离开确认提示。 */
  function requestCloseEditor() {
    if (savingProvider || testingProvider) return;
    if (editorDirty || Boolean(editor?.apiKey.trim())) {
      setDiscardConfirmOpen(true);
      return;
    }
    setEditor(null);
  }

  /** 校验并保存 API 服务商配置与启用模型清单至后端。 */
  async function saveProvider(testAfter = false) {
    if (!editor) return;
    setProviderError(null);
    setProviderTestResult(null);
    if (!editor.name.trim()) {
      setProviderError("请填写服务商名称。");
      return;
    }
    if (!editor.baseUrl.trim()) {
      setProviderError("请填写接口地址（Base URL）。");
      return;
    }
    const requiresKey = editor.presetId !== "ollama";
    if (requiresKey && !editor.keyConfigured && !editor.apiKey.trim()) {
      setProviderError("请填写 API Key 密钥后再保存。");
      return;
    }

    setSavingProvider(true);
    try {
      const saved = await upsertApiProvider({
        id: editor.id ?? undefined,
        presetId: editor.presetId,
        name: editor.name.trim(),
        protocol: editor.protocol,
        baseUrl: editor.baseUrl.trim(),
        apiKey: editor.apiKey.trim()
          ? editor.apiKey.trim()
          : editor.id
            ? "__KEEP__"
            : "",
        models: editor.models,
        enabled: editor.enabled,
      });

      setEditor((prev) =>
        prev
          ? {
              ...prev,
              id: saved.id,
              apiKey: "",
              keyConfigured: saved.keyConfigured,
              keyMasked: saved.keyMasked ?? null,
              models: saved.models,
            }
          : null,
      );

      if (testAfter) {
        setEditorDirty(false);
        setTestingProvider(true);
        try {
          const probe = await testApiProvider(saved.id);
          setProviderTestResult(probe);
        } finally {
          setTestingProvider(false);
        }
        await refreshAllSettings();
      } else {
        setEditorDirty(false);
        await refreshAllSettings();
        setEditor(null);
      }
    } catch (err) {
      setProviderError(errorMessage(err).message);
    } finally {
      setSavingProvider(false);
    }
  }

  /** 确认删除指定 API 服务商配置并刷新模型概览。 */
  async function confirmDeleteProvider() {
    if (!deleteTarget) return;
    setSavingProvider(true);
    try {
      await deleteApiProvider(deleteTarget.id);
      if (editor?.id === deleteTarget.id) setEditor(null);
      setDeleteTarget(null);
      await refreshAllSettings();
    } catch (err) {
      setProviderError(errorMessage(err).message);
      setDeleteTarget(null);
    } finally {
      setSavingProvider(false);
    }
  }

  /** 清空当前用户已记录的 AI 调用用量与费用统计数据。 */
  async function handleClearUsage() {
    setClearingUsage(true);
    try {
      await typedCall("/settings/usage?confirm=true", { method: "DELETE" });
      const fresh = await typedCall<UsageStatsOut>("/settings/usage");
      setUsageStats(fresh);
    } finally {
      setClearingUsage(false);
    }
  }

  const catalogWithoutCustom = catalog.filter((item) => item.id !== "custom");
  const totalEnabledModels = providers.reduce(
    (sum, p) => (p.enabled ? sum + p.models.filter((m) => m.enabled !== false).length : sum),
    0,
  );

  return (
    <div className="space-y-5 pb-8">
      {/* 顶部圆形导航 + 大标题 + 右上角悬浮 + 菜单（严格对齐现代化 API 服务商交互） */}
      <div ref={pickerRef} className="relative">
        <div className="flex items-center justify-between">
          <Link
            href="/settings"
            aria-label="返回我的"
            className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            <span>我的</span>
          </Link>

          <button
            type="button"
            data-testid="add-api-provider-btn"
            aria-label="添加 API 服务商"
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((prev) => !prev)}
            className="liquid-glass-btn pressable inline-flex h-10 w-10 items-center justify-center rounded-full text-fg"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex items-baseline justify-between gap-2 px-1">
          <h1 className="heading-hero">API 服务商</h1>
          <span className="text-[12px] font-medium tabular-nums text-fg-subtle">
            {providers.length > 0
              ? `${providers.length} 家 · ${totalEnabledModels} 个模型`
              : "未添加"}
          </span>
        </div>

        {/* + 悬浮选择弹层：自定义服务商 + 全套预设服务商官方品牌图标目录 */}
        {pickerOpen ? (
          <>
            <div aria-hidden className="fixed inset-0 z-30" onClick={() => setPickerOpen(false)} />
            <div
              role="menu"
              data-testid="provider-catalog-menu"
              className="absolute right-0 top-12 z-40 w-[264px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white shadow-[0_12px_36px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 dark:bg-slate-900 dark:ring-white/15"
            >
            <button
              type="button"
              role="menuitem"
              onClick={() =>
                openFromCatalog(
                  catalog.find((c) => c.id === "custom") ?? FALLBACK_CATALOG[FALLBACK_CATALOG.length - 1],
                )
              }
              className="flex w-full items-center gap-3 border-b border-white/35 px-4 py-3.5 text-left text-[14px] font-semibold text-fg transition hover:bg-white/45 dark:border-white/10 dark:hover:bg-white/10"
            >
              <PlusCircle className="h-5 w-5 text-fg" strokeWidth={2} />
              <span>自定义服务商</span>
            </button>

            <div className="max-h-[420px] overflow-y-auto py-1.5">
              {catalogWithoutCustom.map((item) => {
                const alreadyAdded = providers.some((p) => p.presetId === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => openFromCatalog(item)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] font-medium text-fg transition hover:bg-white/45 dark:hover:bg-white/10"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center text-fg">
                      <ProviderBrandIcon presetId={item.id} size={20} variant="mono" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    {alreadyAdded ? (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                        已添加
                      </span>
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          </>
        ) : null}
      </div>

      {/* 已添加的服务商卡片列表 */}
      {providers.length > 0 ? (
        <section
          aria-label="已添加的 API 服务商"
          className="liquid-glass-card divide-y divide-white/35 overflow-hidden !rounded-[24px] dark:divide-white/10"
        >
          {providers.map((provider) => {
            const enabledCount = provider.models.filter((m) => m.enabled !== false).length;
            return (
              <button
                key={provider.id}
                type="button"
                data-testid={`provider-row-${provider.presetId}`}
                onClick={() => openExistingProvider(provider)}
                className="pressable flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-surface-muted/50"
              >
                <span className="liquid-glass-btn flex h-11 w-11 shrink-0 items-center justify-center !rounded-2xl">
                  <ProviderBrandIcon presetId={provider.presetId} size={24} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[15px] font-semibold text-fg">
                      {provider.name}
                    </span>
                    {!provider.enabled ? (
                      <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-fg-subtle">
                        已停用
                      </span>
                    ) : provider.testedOk ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                        <span className="h-1.5 w-1.5 rounded-full bg-success" />
                        {provider.lastLatencyMs ? `${Math.round(provider.lastLatencyMs)}ms` : "可用"}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-[12px] text-fg-subtle">
                    {provider.domain || provider.baseUrl}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="liquid-glass-btn !shadow-none rounded-full px-2.5 py-0.5 text-[12px] font-medium text-fg-muted">
                    {enabledCount}个模型
                  </span>
                  <ChevronRight className="h-4 w-4 text-fg-subtle" />
                </span>
              </button>
            );
          })}
        </section>
      ) : (
        <section className="liquid-glass-card p-6 text-center">
          <h2 className="text-[15px] font-medium text-fg">尚未添加 API 服务商</h2>
          <p className="mt-1 text-[12px] text-fg-subtle">
            点击右上角 + 或选择下方服务商直接配置
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {["deepseek", "openai", "claude", "gemini", "zhipu", "kimi", "dashscope"].map((pid) => {
              const cat = catalog.find((c) => c.id === pid);
              if (!cat) return null;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => openFromCatalog(cat)}
                  className="liquid-glass-btn pressable inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-medium text-fg"
                >
                  <ProviderBrandIcon presetId={cat.id} size={16} />
                  <span>{cat.name}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 本月 AI Token 与费用估算速览卡（直达完整用量看板） */}
      {usageStats ? (
        <section
          data-testid="models-usage-summary-card"
          className="liquid-glass-card space-y-3 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-fg">
              <BrainCircuit className="h-4 w-4 text-primary" />
              <span>{usageStats.monthLabel || "本月"} AI 用量与费用预估</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Link
                href="/settings/usage"
                data-testid="models-open-usage-dashboard"
                className="inline-flex items-center gap-0.5 text-[12px] font-semibold text-primary hover:underline"
              >
                <span>费用看板</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
              {usageStats.requestCount > 0 ? (
                <button
                  type="button"
                  disabled={clearingUsage}
                  onClick={() => setClearUsageConfirmOpen(true)}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-[11.5px] text-fg-subtle hover:bg-danger/10 hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>清空</span>
                </button>
              ) : null}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="liquid-glass-btn !shadow-none !rounded-xl p-2.5">
              <div className="text-[11px] text-fg-subtle">本月预估费用</div>
              <div className="mt-0.5 text-[15.5px] font-bold tabular-nums text-primary">
                ¥{(usageStats.estimatedCostCny ?? 0).toFixed(2)}
              </div>
            </div>
            <div className="liquid-glass-btn !shadow-none !rounded-xl p-2.5">
              <div className="text-[11px] text-fg-subtle">本月 Token</div>
              <div className="mt-0.5 text-[15.5px] font-bold tabular-nums text-fg">
                {usageStats.totalTokens >= 10_000
                  ? `${(usageStats.totalTokens / 1000).toFixed(1)}k`
                  : usageStats.totalTokens.toLocaleString()}
              </div>
            </div>
            <div className="liquid-glass-btn !shadow-none !rounded-xl p-2.5">
              <div className="text-[11px] text-fg-subtle">调用 · 耗时</div>
              <div className="mt-0.5 text-[14.5px] font-bold tabular-nums text-fg">
                {usageStats.requestCount}次
                <span className="ml-1 text-[10.5px] font-normal text-fg-subtle">
                  {Math.round(usageStats.avgLatencyMs)}ms
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* 服务商配置与模型管理抽屉 */}
      <BottomDrawer
        open={editor !== null}
        onClose={requestCloseEditor}
        title={editor?.name || "配置服务商"}
        subtitle="只需填入 API Key 即可使用，官方接口地址已为你自动预填"
        footer={
          editor ? (
            <div className="flex w-full items-center gap-2">
              {editor.id ? (
                <button
                  type="button"
                  onClick={() => {
                    const found = providers.find((p) => p.id === editor.id);
                    if (found) setDeleteTarget(found);
                  }}
                  disabled={savingProvider}
                  aria-label="删除服务商"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-danger/30 text-danger hover:bg-danger/10"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              ) : null}
              <button
                type="button"
                disabled={savingProvider || testingProvider}
                onClick={() => void saveProvider(true)}
                className="btn-ghost inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5"
              >
                {testingProvider ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Activity className="h-4 w-4" />
                )}
                <span>保存并测试</span>
              </button>
              <button
                type="button"
                disabled={savingProvider || testingProvider}
                onClick={() => void saveProvider(false)}
                className="liquid-glass-primary pressable min-h-[44px] flex-1 rounded-xl py-2.5 text-[14px] font-semibold"
              >
                {savingProvider ? "保存中…" : "保存配置"}
              </button>
            </div>
          ) : null
        }
      >
        {editor ? (
          <div className="space-y-4">
            {/* 服务商头部卡片：图标 + 启停开关 */}
            <div className="liquid-glass-card flex items-center justify-between !rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="liquid-glass-btn flex h-9 w-9 items-center justify-center !rounded-xl">
                  <ProviderBrandIcon presetId={editor.presetId} size={20} />
                </span>
                <div>
                  <div className="text-[14px] font-semibold text-fg">{editor.name}</div>
                  <div className="text-[11px] text-fg-subtle">
                    {editor.protocol === "anthropic" ? "Anthropic 原生协议" : "OpenAI 兼容协议"}
                  </div>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium text-fg">
                <span>启用</span>
                <input
                  type="checkbox"
                  checked={editor.enabled}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, enabled: e.target.checked } : null))
                  }
                  className="h-4 w-4 accent-primary"
                />
              </label>
            </div>

            {providerTestResult ? (
              <div
                className={cn(
                  "flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-[12px]",
                  providerTestResult.ok
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-danger/40 bg-danger/10 text-danger",
                )}
              >
                {providerTestResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span className="flex-1">
                  {providerTestResult.message}
                  {providerTestResult.ok ? `（${Math.round(providerTestResult.latencyMs)}ms）` : ""}
                </span>
              </div>
            ) : null}

            {providerError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-2xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12px] text-danger"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{providerError}</span>
              </div>
            ) : null}

            {/* API Key（默认核心项）与可折叠高级连接设置 */}
            <div className="space-y-3">
              <label className="block text-[12px] font-medium text-fg-muted">
                {editor.presetId === "ollama" ? "API 密钥（本地离线模型可留空）" : "API Key 密钥"}
                <div className="relative mt-1">
                  <input
                    type={showKey ? "text" : "password"}
                    value={editor.apiKey}
                    onChange={(e) => {
                      setEditorDirty(true);
                      setEditor((prev) => (prev ? { ...prev, apiKey: e.target.value } : null));
                    }}
                    placeholder={
                      editor.keyConfigured
                        ? editor.keyMasked
                          ? `已保存 (${editor.keyMasked})，留空保持不变`
                          : "已保存密钥，留空保持不变"
                        : editor.presetId === "ollama"
                          ? "本地模型无需填写"
                          : "粘贴你的 sk-... 密钥"
                    }
                    autoComplete="off"
                    className="input-base !pr-11 font-mono !text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                    className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-fg-subtle hover:text-fg"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              {editor.presetId !== "custom" ? (
                <button
                  type="button"
                  onClick={() => setShowAdvancedConn((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-subtle hover:text-primary"
                >
                  <Sliders className="h-3.5 w-3.5" />
                  <span>{showAdvancedConn ? "收起高级连接设置" : "高级连接设置（名称 / 接口地址 / 协议）"}</span>
                </button>
              ) : null}

              {showAdvancedConn || editor.presetId === "custom" ? (
                <div className="space-y-3 rounded-2xl border border-stroke/55 bg-surface-muted/45 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-[12px] font-medium text-fg-muted">
                      显示名称
                      <input
                        type="text"
                        value={editor.name}
                        onChange={(e) => {
                          setEditorDirty(true);
                          setEditor((prev) => (prev ? { ...prev, name: e.target.value } : null));
                        }}
                        className="input-base mt-1"
                      />
                    </label>

                    <label className="block text-[12px] font-medium text-fg-muted">
                      接口协议
                      <select
                        value={editor.protocol}
                        onChange={(e) => {
                          setEditorDirty(true);
                          setEditor((prev) =>
                            prev ? { ...prev, protocol: e.target.value as ProviderProtocol } : null,
                          );
                        }}
                        className="input-base mt-1"
                      >
                        {PROTOCOL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="block text-[12px] font-medium text-fg-muted">
                    接口地址（Base URL）
                    <input
                      type="url"
                      value={editor.baseUrl}
                      onChange={(e) => {
                        setEditorDirty(true);
                        setEditor((prev) => (prev ? { ...prev, baseUrl: e.target.value } : null));
                      }}
                      placeholder="https://api.example.com/v1"
                      className="input-base mt-1 font-mono !text-[12px]"
                    />
                  </label>
                </div>
              ) : null}
            </div>

            {/* 预留模型清单管理 */}
            <div className="liquid-glass-card space-y-2.5 !rounded-2xl p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-fg">
                  <Sliders className="h-3.5 w-3.5 text-primary" />
                  <span>模型管理（已启用 {editor.models.filter((m) => m.enabled !== false).length}）</span>
                </span>
                {editor.presetId !== "custom" ? (
                  <button
                    type="button"
                    data-testid="sync-latest-preset-models-btn"
                    onClick={syncLatestPresetModels}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary transition hover:bg-primary/15"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>同步最新预设</span>
                  </button>
                ) : (
                  <span className="text-[11.5px] text-fg-subtle">开关即时同步至 AI 助教</span>
                )}
              </div>

              {editor.models.length > 0 ? (
                <div className="liquid-glass-card divide-y divide-stroke/55 overflow-hidden !rounded-2xl dark:divide-white/10">
                  {editor.models.map((m) => {
                    const isEnabled = m.enabled !== false;
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-medium text-fg">
                              {m.label || m.id}
                            </span>
                            {m.kind ? (
                              <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-medium text-fg-subtle">
                                {KIND_LABELS[m.kind] || m.kind}
                              </span>
                            ) : null}
                            {m.supportsThinking && m.kind !== "reasoning" ? (
                              <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                                支持推理
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 truncate text-[12px] text-fg-subtle">
                            {m.id}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={isEnabled}
                            aria-label={`启用模型 ${m.id}`}
                            onChange={() => toggleModelEnabled(m.id)}
                            className="h-4 w-4 cursor-pointer accent-primary"
                          />
                          <button
                            type="button"
                            aria-label={`删除模型 ${m.id}`}
                            onClick={() => removeModelFromEditor(m.id)}
                            className="rounded-lg p-1 text-fg-subtle hover:bg-danger/10 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-2 text-center text-[12.5px] text-fg-subtle">
                  暂无模型，请在下方输入模型 ID 添加。
                </p>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomModel();
                    }
                  }}
                  placeholder="添加模型 ID（如 deepseek-v4-pro / gpt-6.2-sol / ep-xxx）"
                  className="input-base !min-h-[40px] flex-1 !text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setEditorDirty(true);
                    addCustomModel();
                  }}
                  className="liquid-glass-btn pressable inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3.5 text-[13px] font-medium text-fg"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添加</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </BottomDrawer>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`移除「${deleteTarget?.name ?? ""}」服务商？`}
        consequence="移除后该服务商的密钥与模型将从本机配置中清除，已保存的笔记与课程不受影响。"
        keepLabel="保留"
        destructiveLabel="确认移除"
        onConfirm={() => void confirmDeleteProvider()}
        busy={savingProvider}
      />

      <ConfirmDialog
        open={clearUsageConfirmOpen}
        onClose={() => setClearUsageConfirmOpen(false)}
        title="清空本月 AI 用量统计？"
        consequence="清空后本月调用次数与费用估算记录将归零且无法恢复，已配置的模型密钥不受影响。"
        keepLabel="暂不清空"
        destructiveLabel="确认清空记录"
        onConfirm={async () => {
          await handleClearUsage();
          setClearUsageConfirmOpen(false);
        }}
        busy={clearingUsage}
      />

      <ConfirmDialog
        open={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        title="放弃未保存的模型配置？"
        consequence="当前已输入的密钥或模型变更尚未保存，关闭后将不会生效。"
        keepLabel="继续编辑"
        destructiveLabel="放弃修改并关闭"
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          setEditorDirty(false);
          setEditor(null);
        }}
      />
    </div>
  );
}
