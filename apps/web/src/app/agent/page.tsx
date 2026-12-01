"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  History,
  Loader2,
  Paperclip,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";

import dynamic from "next/dynamic";
import { AppShell } from "@/components/app-shell";
import { ProviderBrandIcon } from "@/components/provider-icons";

const BoardEditorModal = dynamic(
  () => import("@/components/board-editor-modal").then((mod) => mod.BoardEditorModal),
  { ssr: false },
);
import { Dialog } from "@/components/ui/dialog";
import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { KatexMarkdown } from "@/components/katex-markdown";
import { CopyMessageButton } from "@/components/copy-message-button";
import {
  createAgentFlashcard,
  errorMessage,
  fetchProvidersOverview,
  typedCall,
  uploadAgentAttachment,
} from "@/lib/api";
import {
  clearAllAgentSessions,
  continueAgentChatStream,
  createAgentSession,
  deleteAgentSession,
  ensureHydratedAgentRuntime,
  markAgentMessageSaved,
  readAgentPreferences,
  selectAgentSession,
  startAgentChatStream,
  stopAgentSessionStream,
  updateAgentSessionMeta,
  useAgentRuntime,
  writeAgentPreferences,
  type AgentAttachmentItem,
  type AgentSession,
  type AgentStepItem,
  type ChatMessage,
  type CitationItem,
  type ReasoningEffortLevel,
} from "@/lib/agent-runtime";
import { openInAppBrowser } from "@/lib/in-app-browser";
import { accountStorageKey } from "@/lib/auth-session";
import { PENDING_AGENT_SHARE_KEY } from "@/lib/native-capabilities";
import type {
  AttachmentUploadOut,
  ModelSettingsOut,
  NoteBlock,
} from "@/lib/types";
import { cn } from "@/lib/utils";

interface ConfiguredModelOption {
  id: string;
  tier: "fast" | "reasoning";
  description: string;
  providerId?: string;
  presetId?: string;
  providerName?: string;
  supportsThinking?: boolean;
}

interface AgentMemoryItem {
  id: string;
  content: string;
  category: string;
  source: string;
  createdAt: string;
}

interface AgentMemoryOverview {
  memories: AgentMemoryItem[];
  libraryCounts: {
    notes?: number;
    courseware?: number;
    homework?: number;
    flashcards?: number;
    timetable?: number;
    sessions?: number;
  };
}

interface ReasoningTierOption {
  id: string;
  label: string;
  desc: string;
  depth: "off" | "standard" | "deep";
  effort: ReasoningEffortLevel;
}

const ALL_REASONING_TIERS: Record<string, ReasoningTierOption> = {
  Off: { id: "Off", label: "关闭", desc: "关闭思考，直接快速输出", depth: "off", effort: "off" },
  Low: { id: "Low", label: "Low", desc: "轻度推理，兼顾速度与准确度", depth: "standard", effort: "low" },
  Medium: { id: "Medium", label: "Medium", desc: "标准深度思考，适合日常分析", depth: "deep", effort: "medium" },
  High: { id: "High", label: "High", desc: "深度推理，适合复杂推导与代码", depth: "deep", effort: "high" },
  Max: { id: "Max", label: "Max", desc: "最高思考预算，全链条严密验算", depth: "deep", effort: "max" },
  On: { id: "High", label: "开启", desc: "开启官方深度思考模式", depth: "deep", effort: "high" },
};

const NON_THINKING_PATTERNS = [
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-4o",
  "gpt-4.1",
  "gpt-3.5",
  "claude-haiku",
  "qwen-vl-",
  "doubao-seed-2-1-lite",
  "mimo-v2.6-pro-ultraspeed",
  "grok-4.1-fast",
];

/** 获取大模型reasoningcapability。 */
function getModelReasoningCapability(model?: ConfiguredModelOption): {
  supported: boolean;
  vendorNote: string;
  levels: ReasoningTierOption[];
} {
  if (!model) {
    return {
      supported: true,
      vendorNote: "将按所选厂商官方接口透传对应推理参数",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
    };
  }
  const mid = model.id.toLowerCase();
  const preset = (model.presetId || "").toLowerCase();
  if (mid === "deepseek-flash" || mid === "deepseek-v4-pro" || mid.endsWith("/deepseek-flash") || mid.endsWith("/deepseek-v4-pro")) {
    return {
      supported: true,
      vendorNote: "DeepSeek V4.1 Flash / V4 Pro 官方均支持深度思考与推理强度调节",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
    };
  }
  if (model.supportsThinking === false || NON_THINKING_PATTERNS.some((p) => mid.includes(p))) {
    return {
      supported: false,
      vendorNote: `当前模型（${model.id}）为非思考模型，官方不支持推理等级调节`,
      levels: [],
    };
  }
  if (preset === "deepseek" || mid.includes("deepseek")) {
    return {
      supported: true,
      vendorNote: "DeepSeek 官方支持 thinking 开关与 reasoning_effort 强度调节",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
    };
  }
  if (preset === "openai" || mid.startsWith("gpt-") || mid.startsWith("o1") || mid.startsWith("o3") || mid.startsWith("o4")) {
    const isOSeries = mid.startsWith("o1") || mid.startsWith("o3") || mid.startsWith("o4");
    return isOSeries
      ? {
          supported: true,
          vendorNote: "OpenAI o 系列官方支持 reasoning_effort（Low / Medium / High）",
          levels: [ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High],
        }
      : {
          supported: true,
          vendorNote: "OpenAI 官方支持 reasoning_effort（关闭 / Low / Medium / High / Max）",
          levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
        };
  }
  if (preset === "claude" || mid.includes("claude")) {
    return {
      supported: true,
      vendorNote: "Anthropic Claude 官方支持 Extended Thinking（2K ~ 24K budget_tokens）",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
    };
  }
  if (preset === "dashscope" || preset === "siliconflow" || mid.startsWith("qwen") || mid.startsWith("qwq")) {
    return {
      supported: true,
      vendorNote: `${model.providerName || "通义千问"}官方支持 enable_thinking 与 thinking_budget（2K ~ 24K）`,
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High, ALL_REASONING_TIERS.Max],
    };
  }
  if (preset === "zhipu" || mid.startsWith("glm-")) {
    return {
      supported: true,
      vendorNote: "智谱 GLM 官方支持 thinking 开关（关闭 / 开启深度思考）",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.On],
    };
  }
  if (preset === "ollama") {
    return {
      supported: true,
      vendorNote: "Ollama 本地模型支持 think 思考开关（关闭 / 开启）",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.On],
    };
  }
  if (preset === "grok" || mid.includes("grok")) {
    return {
      supported: true,
      vendorNote: "xAI Grok 官方支持 reasoning_effort（Low / High）",
      levels: [ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.High],
    };
  }
  if (preset === "gemini" || mid.includes("gemini")) {
    return {
      supported: true,
      vendorNote: "Google Gemini 官方支持 reasoning_effort（关闭 / Low / Medium / High）",
      levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High],
    };
  }
  return {
    supported: true,
    vendorNote: `${model.providerName || "当前服务商"}官方支持思考开关与 Low / Medium / High 强度调节`,
    levels: [ALL_REASONING_TIERS.Off, ALL_REASONING_TIERS.Low, ALL_REASONING_TIERS.Medium, ALL_REASONING_TIERS.High],
  };
}

const VERBOSITY_LEVELS = [
  { id: "detailed", label: "详细解答", desc: "分步完整推导与关键细节讲解" },
  { id: "standard", label: "标准解析", desc: "逻辑清晰、详略得当的标准回答" },
  { id: "concise", label: "精简要点", desc: "仅保留核心结论与关键步骤" },
];

const TUTOR_MODES = [
  { id: "direct", label: "直接答疑", desc: "直接输出严谨推导与标准答案" },
  { id: "socratic", label: "苏格拉底点拨", desc: "启发式引导，层层拆解突破口" },
];

const AGENT_STARTER_PROMPTS = [
  {
    label: "梳理本周重点",
    prompt: "请结合我最近的课堂笔记与作业，帮我梳理本周最容易考的核心知识点和易错点。",
  },
  {
    label: "费曼法讲清概念",
    prompt: "请用通俗直观的费曼学习法，搭配一个生活中的例子，帮我一步步讲清楚我接下来要问的难点概念。",
  },
  {
    label: "出 3 道自测题",
    prompt: "请根据我最近的课程内容，出 3 道由浅入深的期末难度自测题，先不要直接给答案，等我作答后再批改讲解。",
  },
];

/** 将图片压缩为可持久保存的紧凑 Data URL 缩略图，避免 blob: 刷新后失效。 */
async function createCompactImageThumbnail(file: Blob): Promise<string | undefined> {
  if (typeof window === "undefined" || typeof document === "undefined") return undefined;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = objectUrl;
    });
    const maxEdge = 480;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.78);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** 获取latestthinkingline。 */
function getLatestThinkingLine(thinking?: string): string {
  if (!thinking) return "";
  const lines = thinking
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s\-*#>\d.、]+/, "").trim())
    .filter((line) => line.length >= 2);
  if (lines.length === 0) return thinking.trim().slice(-48);
  const last = lines[lines.length - 1];
  return last.length > 52 ? `${last.slice(0, 52)}…` : last;
}

/** UI 组件：渲染livethinkinglog界面与交互。 */
function LiveThinkingLog({ text, active }: { text: string; active: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && boxRef.current) {
      boxRef.current.scrollTop = boxRef.current.scrollHeight;
    }
  }, [text, active]);
  return (
    <div
      ref={boxRef}
      className={cn(
        "whitespace-pre-wrap text-[12px] leading-relaxed text-fg-subtle [scrollbar-width:thin]",
        active && "max-h-40 overflow-y-auto pr-1",
      )}
    >
      {text}
    </div>
  );
}

/** UI 组件：渲染AI助教学习工作台界面与交互。 */
function AgentWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const fromScene = searchParams.get("from") || null;
  const sceneMode = searchParams.get("scene") || null;
  const tutorParam = searchParams.get("tutor") || null;

  const [configuredModels, setConfiguredModels] = useState<ConfiguredModelOption[]>([]);
  const [modelSettingsStatus, setModelSettingsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [noModelAlert, setNoModelAlert] = useState(false);
  const [preferredModelId, setPreferredModelId] = useState("");
  const [preferredProviderId, setPreferredProviderId] = useState("");
  const activeModel =
    configuredModels.find(
      (model) =>
        model.id.toLowerCase() === preferredModelId.toLowerCase() &&
        (!preferredProviderId || model.providerId === preferredProviderId),
    ) ??
    configuredModels.find((model) => model.id.toLowerCase() === preferredModelId.toLowerCase()) ??
    configuredModels[0];
  const selectedModel = activeModel?.id ?? "";
  const [selectedReasoningLevel, setSelectedReasoningLevel] = useState<string>("Medium");
  const [verbosity, setVerbosity] = useState<"concise" | "standard" | "detailed">("detailed");
  const [tutorMode, setTutorMode] = useState<"direct" | "socratic">("direct");
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(true);

  const [settingsSubView, setSettingsSubView] = useState<
    "main" | "model" | "reasoning" | "verbosity" | "tutor" | "memory"
  >("main");
  const [modelSearchText, setModelSearchText] = useState("");

  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const settingsPopoverRef = useRef<HTMLDivElement>(null);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<
    { kind: "single"; session: AgentSession } | { kind: "all" } | null
  >(null);

  useEffect(() => {
    if (!showSettingsDrawer) return;
    const dialogId = "agent-settings-popover";
    const closeSettings = () => {
      setShowSettingsDrawer(false);
      setSettingsSubView("main");
    };
    pushDialog(dialogId, closeSettings, { inertAppRoot: false });
    const onPointerDown = (e: PointerEvent) => {
      if (settingsPopoverRef.current && !settingsPopoverRef.current.contains(e.target as Node)) {
        closeSettings();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSettings();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [showSettingsDrawer]);

  useEffect(() => {
    if (!showHistoryDrawer) return;
    const dialogId = "agent-history-drawer";
    const closeHistory = () => setShowHistoryDrawer(false);
    pushDialog(dialogId, closeHistory, { inertAppRoot: false });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeHistory();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [showHistoryDrawer]);

  const reasoningCapability = useMemo(
    () => getModelReasoningCapability(activeModel),
    [activeModel],
  );
  const effectiveReasoningOption = useMemo<ReasoningTierOption | null>(() => {
    if (!reasoningCapability.supported || reasoningCapability.levels.length === 0) return null;
    const direct = reasoningCapability.levels.find((lvl) => lvl.id === selectedReasoningLevel);
    if (direct) return direct;
    if (selectedReasoningLevel === "Max") {
      return (
        reasoningCapability.levels.find((lvl) => lvl.id === "High") ??
        reasoningCapability.levels[reasoningCapability.levels.length - 1]
      );
    }
    return reasoningCapability.levels[reasoningCapability.levels.length - 1];
  }, [reasoningCapability, selectedReasoningLevel]);

  // 记忆库状态
  const [memoryOverview, setMemoryOverview] = useState<AgentMemoryOverview | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);

  // 全局会话运行时
  const { sessions, activeSessionId, streamingSessionIds } = useAgentRuntime();
  const currentSessionId = activeSessionId;
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === currentSessionId) || sessions[0],
    [sessions, currentSessionId],
  );
  const messages = useMemo(() => activeSession?.messages ?? [], [activeSession]);
  const isStreaming = Boolean(currentSessionId && streamingSessionIds.includes(currentSessionId));

  // 输入、附件与拍照识题
  const [inputText, setInputText] = useState("");
  const [attachments, setAttachments] = useState<AgentAttachmentItem[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [savingFlashcardId, setSavingFlashcardId] = useState<string | null>(null);
  const savingFlashcard = useRef(false);
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const savingNote = useRef(false);
  const [expandedProcess, setExpandedProcess] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [boardEditorSource, setBoardEditorSource] = useState<{
    canvas: HTMLCanvasElement;
    fileName: string;
  } | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const showNotice = useCallback((msg: string) => {
    setActionNotice(msg);
    window.setTimeout(() => setActionNotice(null), 2600);
  }, []);

  // 1. 读取本地回答与记忆偏好
  useEffect(() => {
    const p = readAgentPreferences();
    if (typeof p.model === "string") setPreferredModelId(p.model);
    if (p.reasoningLevel) setSelectedReasoningLevel(p.reasoningLevel);
    if (p.verbosity) setVerbosity(p.verbosity);
    if (p.tutorMode) setTutorMode(p.tutorMode);
    if (typeof p.memoryEnabled === "boolean") setMemoryEnabled(p.memoryEnabled);
  }, []);

  const updateAgentPreferences = useCallback(
    (updates: {
      model?: string;
      reasoningLevel?: string;
      verbosity?: "concise" | "standard" | "detailed";
      tutorMode?: "direct" | "socratic";
      memoryEnabled?: boolean;
    }) => {
      writeAgentPreferences(updates);
      if (currentSessionId && (updates.model || updates.reasoningLevel)) {
        updateAgentSessionMeta(currentSessionId, {
          ...(updates.model ? { model: updates.model } : {}),
          ...(updates.reasoningLevel ? { reasoningLevel: updates.reasoningLevel } : {}),
        });
      }
    },
    [currentSessionId],
  );

  // 2. 加载已配置模型
  useEffect(() => {
    const controller = new AbortController();
    /** 从模型与多服务商配置拉取当前可用模型列表并更新下拉选项。 */
    async function loadModelsFromSettings() {
      try {
        const [data, overview] = await Promise.all([
          typedCall<ModelSettingsOut>("/settings/models", { signal: controller.signal }),
          fetchProvidersOverview().catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        const options: ConfiguredModelOption[] = [];
        const disabled = new Set((data.disabledModels || []).map((id) => id.trim().toLowerCase()));
        const seen = new Set<string>();

        /** 将已启用的服务商模型项去重追加到助教可选模型列表。 */
        function addModel(
          id: string,
          tier: ConfiguredModelOption["tier"],
          description: string,
          meta?: { providerId?: string; presetId?: string; providerName?: string; supportsThinking?: boolean },
          respectLegacyDisabled = false,
        ) {
          const clean = id.trim();
          const key = `${meta?.providerId ?? "legacy"}:${clean.toLowerCase()}`;
          if (!clean || (respectLegacyDisabled && disabled.has(clean.toLowerCase())) || seen.has(key)) return;
          seen.add(key);
          options.push({ id: clean, tier, description, ...meta });
        }

        if (overview && overview.providers.length > 0) {
          for (const prov of overview.providers) {
            const ready = prov.enabled && (prov.keyConfigured || prov.presetId === "ollama");
            if (!ready) continue;
            for (const m of prov.models) {
              if (m.enabled === false) continue;
              const tier: ConfiguredModelOption["tier"] = m.kind === "reasoning" ? "reasoning" : "fast";
              addModel(m.id, tier, `${prov.name}${m.label && m.label !== m.id ? ` · ${m.label}` : ""}`, {
                providerId: prov.id,
                presetId: prov.presetId,
                providerName: prov.name,
                supportsThinking: m.supportsThinking,
              }, false);
            }
          }
        }

        if (options.length === 0) {
          if (data.deepseekConfigured) {
            addModel(data.deepseekFastModel, "fast", "极速模型", { presetId: "deepseek", providerName: "DeepSeek", supportsThinking: true }, true);
            addModel(data.deepseekReasoningModel, "reasoning", "推理模型", { presetId: "deepseek", providerName: "DeepSeek", supportsThinking: true }, true);
          }
          if (options.length === 0 && data.dashscopeConfigured) {
            addModel(data.qwenVlModel, "reasoning", "百炼多模态模型", { presetId: "dashscope", providerName: "阿里云百炼", supportsThinking: false }, true);
          }
        }

        setConfiguredModels(options);
        if (options.length > 0) setNoModelAlert(false);
        setModelSettingsStatus("ready");
      } catch {
        if (!controller.signal.aborted) setModelSettingsStatus("error");
      }
    }
    void loadModelsFromSettings();
    return () => controller.abort();
  }, []);

  // 3. 加载个人记忆与资料库统计
  const loadMemoryOverview = useCallback(async () => {
    setMemoryLoading(true);
    try {
      const res = await typedCall<AgentMemoryOverview>("/agent/memories");
      setMemoryOverview(res);
    } catch {
      // 未登录或离线时静默降级
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMemoryOverview();
  }, [loadMemoryOverview]);

  // 4. 初始化全局会话（始终使用无限制通用 Agent，默认推理等级 Medium）
  useEffect(() => {
    const snap = ensureHydratedAgentRuntime({
      courseId: null,
      courseName: "通用 Agent",
      discipline: "general",
      model: selectedModel,
      reasoningLevel: selectedReasoningLevel || "Medium",
      forceCourseContext: false,
    });
    const active = snap.sessions.find((s) => s.id === snap.activeSessionId) || snap.sessions[0];
    if (active) {
      if (typeof active.model === "string" && active.model) setPreferredModelId(active.model);
      if (active.reasoningLevel) setSelectedReasoningLevel(active.reasoningLevel);
    }

    if (tutorParam === "socratic") {
      setTutorMode("socratic");
      writeAgentPreferences({ tutorMode: "socratic" });
    }

    // 拍板书/拍题快捷入口或从作业跳入解题辅导时，若当前会话已有历史，自动开启空白新对话
    if ((sceneMode === "photo" || fromScene === "homework") && active && active.messages.length > 0) {
      createAgentSession({
        courseId: null,
        courseName: "通用 Agent",
        discipline: "general",
        model: active.model || selectedModel,
        reasoningLevel: active.reasoningLevel || selectedReasoningLevel || "Medium",
      });
    }

    // 接收来自系统级分享或作业启发辅导带入的附件与提问词
    try {
      const key = accountStorageKey(PENDING_AGENT_SHARE_KEY);
      const raw = sessionStorage.getItem(key);
      if (raw) {
        sessionStorage.removeItem(key);
        const parsed = JSON.parse(raw) as {
          attachments?: AttachmentUploadOut[];
          prompt?: string;
        };
        if (Array.isArray(parsed.attachments) && parsed.attachments.length > 0) {
          setAttachments((prev) => [...prev, ...parsed.attachments!]);
        }
        if (typeof parsed.prompt === "string" && parsed.prompt.trim()) {
          setInputText((prev) => (prev.trim() ? prev : parsed.prompt!.trim()));
        }
        showNotice(
          tutorParam === "socratic"
            ? "已载入作业题目并切换至苏格拉底点拨模式，点击发送即可开始引导"
            : "已载入分享内容，可直接发送给 AI 助教解析",
        );
      }
    } catch {
      /* ignore malformed handoff payload */
    }
  }, [fromScene, sceneMode, tutorParam]);

  const modelQuery = modelSearchText.trim().toLowerCase();
  const filteredModels = configuredModels.filter((model) =>
    model.id.toLowerCase().includes(modelQuery) || model.description.toLowerCase().includes(modelQuery),
  );
  const groupedFilteredModels = useMemo(() => {
    const groups: Array<{ groupName: string; presetId?: string; items: ConfiguredModelOption[] }> = [];
    const map = new Map<string, { groupName: string; presetId?: string; items: ConfiguredModelOption[] }>();
    for (const m of filteredModels) {
      const gName = m.providerName || "已配置模型";
      let bucket = map.get(gName);
      if (!bucket) {
        bucket = { groupName: gName, presetId: m.presetId, items: [] };
        map.set(gName, bucket);
        groups.push(bucket);
      }
      bucket.items.push(m);
    }
    return groups;
  }, [filteredModels]);

  const handleSelectModel = (modelId: string, providerId?: string) => {
    setPreferredModelId(modelId);
    setPreferredProviderId(providerId ?? "");
    updateAgentPreferences({ model: modelId });
    setShowSettingsDrawer(false);
    setSettingsSubView("main");
  };

  const handleSelectReasoningLevel = (levelId: string) => {
    setSelectedReasoningLevel(levelId);
    updateAgentPreferences({ reasoningLevel: levelId });
    setShowSettingsDrawer(false);
    setSettingsSubView("main");
  };

  const handleSelectVerbosity = (vId: "concise" | "standard" | "detailed") => {
    setVerbosity(vId);
    updateAgentPreferences({ verbosity: vId });
    setShowSettingsDrawer(false);
    setSettingsSubView("main");
  };

  const handleSelectTutorMode = (tId: "direct" | "socratic") => {
    setTutorMode(tId);
    updateAgentPreferences({ tutorMode: tId });
    setShowSettingsDrawer(false);
    setSettingsSubView("main");
  };

  const handleToggleMemory = (next: boolean) => {
    setMemoryEnabled(next);
    updateAgentPreferences({ memoryEnabled: next });
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = newMemoryText.trim();
    if (!content || savingMemory) return;
    setSavingMemory(true);
    try {
      await typedCall<AgentMemoryItem>("/agent/memories", {
        method: "POST",
        body: JSON.stringify({ content, category: "preference" }),
      });
      setNewMemoryText("");
      await loadMemoryOverview();
      showNotice("已写入个人长期记忆");
    } catch (err) {
      showNotice(errorMessage(err).message || "保存记忆失败，请先登录账号");
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await typedCall(`/agent/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
      setMemoryOverview((prev) =>
        prev ? { ...prev, memories: prev.memories.filter((m) => m.id !== id) } : prev,
      );
      showNotice("已删除该条记忆");
    } catch (err) {
      showNotice(errorMessage(err).message || "删除失败");
    }
  };

  const handleCreateNewSession = () => {
    createAgentSession({
      courseId: null,
      courseName: "通用 Agent",
      discipline: "general",
      model: selectedModel,
      reasoningLevel: selectedReasoningLevel,
    });
    setInputText("");
    setAttachments([]);
    setShowHistoryDrawer(false);
    showNotice("已开启全新对话");
  };

  const handleSelectSession = (s: AgentSession) => {
    selectAgentSession(s.id);
    setPreferredModelId(typeof s.model === "string" ? s.model : "");
    if (s.reasoningLevel) setSelectedReasoningLevel(s.reasoningLevel);
    setShowHistoryDrawer(false);
  };

  const handleDeleteSession = (e: React.MouseEvent, session: AgentSession) => {
    e.stopPropagation();
    setDeleteConfirmTarget({ kind: "single", session });
  };

  const handleClearAllSessions = () => {
    setDeleteConfirmTarget({ kind: "all" });
  };

  const executeConfirmedDelete = () => {
    if (!deleteConfirmTarget) return;
    if (deleteConfirmTarget.kind === "single") {
      deleteAgentSession(deleteConfirmTarget.session.id, {
        courseId: null,
        courseName: "通用 Agent",
        discipline: "general",
        model: selectedModel,
        reasoningLevel: selectedReasoningLevel,
      });
      showNotice("已删除该条对话");
    } else {
      clearAllAgentSessions({
        courseId: null,
        courseName: "通用 Agent",
        discipline: "general",
        model: selectedModel,
        reasoningLevel: selectedReasoningLevel,
      });
      setShowHistoryDrawer(false);
      showNotice("已清空全部对话历史");
    }
    setDeleteConfirmTarget(null);
  };

  const handleBack = () => {
    if (fromScene === "timetable") {
      router.push("/timetable");
    } else if (fromScene === "homework") {
      router.push("/homework");
    } else if (fromScene === "home") {
      router.push("/");
    } else {
      router.back();
    }
  };

  /** 平滑滚动对话消息列表至最新一条回复底部。 */
  function jumpToLatest() {
    const thread = threadRef.current;
    followLatest.current = true;
    setShowJumpToLatest(false);
    if (thread) thread.scrollTop = thread.scrollHeight;
  }

  useEffect(() => {
    jumpToLatest();
  }, [currentSessionId]);

  useEffect(() => {
    if (followLatest.current && threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const input = inputRef.current;
    if (input) {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 144) + "px";
    }
    if (followLatest.current && threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [inputText]);

  const decodeImageFileToCanvas = async (file: File): Promise<HTMLCanvasElement> => {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("图片解码失败"));
        el.src = objectUrl;
      });
      const maxEdge = 2200;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("画布初始化失败");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handlePhotoPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const first = files[0];
    if (files.length === 1 && first && first.type.startsWith("image/")) {
      try {
        const canvas = await decodeImageFileToCanvas(first);
        setBoardEditorSource({ canvas, fileName: first.name || "board-photo.jpg" });
        if (photoInputRef.current) photoInputRef.current.value = "";
        return;
      } catch {
        // 无法解码为 Canvas 时回退直接上传原图
      }
    }
    await handleUploadFiles(files, true);
  };

  const handleBoardEditorApply = async (result: {
    canvas: HTMLCanvasElement;
    blob: Blob;
    appliedMode: string;
  }) => {
    const baseName = (boardEditorSource?.fileName || "board-photo").replace(/\.[^.]+$/, "");
    setBoardEditorSource(null);
    setUploadingPhoto(true);
    try {
      const ext = result.blob.type === "image/png" ? "png" : "jpg";
      const file = new File([result.blob], `${baseName}-rectified.${ext}`, {
        type: result.blob.type || "image/jpeg",
      });
      const uploaded = await uploadAgentAttachment(file);
      const previewUrl = await createCompactImageThumbnail(file);
      setAttachments((prev) => [...prev, { ...uploaded, previewUrl }]);
      if (!inputText.trim()) {
        setInputText("请识别这张经过透视矫正与去反光增强的板书/题目图片，帮我清晰拆解思路并给出完整解答步骤。");
      }
      showNotice(
        result.appliedMode === "original"
          ? "已完成四角透视拉平，点击发送即可请 AI 讲解。"
          : "已完成四角透视拉平与去反光增强，点击发送即可请 AI 讲解。",
      );
      inputRef.current?.focus();
    } catch {
      showNotice("板书图片上传解析失败，请重试。");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null, fromPhotoBtn = false) => {
    if (!files || files.length === 0) return;
    if (fromPhotoBtn) setUploadingPhoto(true);
    let uploadedAnyImage = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const uploaded = await uploadAgentAttachment(file);
          const isImg = file.type.startsWith("image/") || uploaded.mediaKind === "image";
          const previewUrl = isImg ? await createCompactImageThumbnail(file) : undefined;
          setAttachments((prev) => [...prev, { ...uploaded, previewUrl }]);
          if (isImg) uploadedAnyImage = true;
        } catch {
          showNotice("附件上传解析失败，请检查文件格式。");
        }
      }
      if (uploadedAnyImage && !inputText.trim()) {
        setInputText("请识别这张板书/题目图片的内容，帮我清晰拆解思路并给出完整解答步骤。");
      }
      if (uploadedAnyImage) {
        inputRef.current?.focus();
      }
    } finally {
      if (fromPhotoBtn) setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.attachmentId !== id));
  };

  const handleSend = async (customPrompt?: string) => {
    const rawText = (customPrompt || inputText).trim();
    if ((!rawText && attachments.length === 0) || isStreaming) return;
    if (modelSettingsStatus === "ready" && configuredModels.length === 0) {
      setNoModelAlert(true);
      if (customPrompt && !inputText.trim()) {
        setInputText(customPrompt);
      }
      showNotice("请先前往「模型配置」添加可用的 AI 服务商与密钥");
      return;
    }
    const questionText = rawText || "请帮我分析这份图片/资料的核心要点与解题步骤。";
    setNoModelAlert(false);
    const targetSessionId =
      currentSessionId ||
      ensureHydratedAgentRuntime({
        courseId: null,
        courseName: "通用 Agent",
        discipline: "general",
        model: selectedModel,
        reasoningLevel: selectedReasoningLevel,
      }).activeSessionId;

    followLatest.current = true;
    setShowJumpToLatest(false);
    const currentAttached = [...attachments];
    if (!customPrompt) setInputText("");
    setAttachments([]);

    const mappedThinkingDepth = effectiveReasoningOption ? effectiveReasoningOption.depth : "off";
    const mappedEffort: ReasoningEffortLevel = effectiveReasoningOption ? effectiveReasoningOption.effort : "off";

    await startAgentChatStream({
      sessionId: targetSessionId,
      question: questionText,
      attachments: currentAttached,
      courseId: null,
      disciplineOverride: "general",
      modelTier: activeModel?.tier ?? "reasoning",
      modelId: activeModel?.id,
      providerId: activeModel?.providerId,
      thinkingDepth: mappedThinkingDepth,
      reasoningEffort: mappedEffort,
      verbosity,
      webSearch: true,
      memoryEnabled,
      tutorMode,
    });
    void loadMemoryOverview();
  };

  const handleContinueMessage = async (messageId: string) => {
    if (!currentSessionId || isStreaming) return;
    const mappedThinkingDepth = effectiveReasoningOption ? effectiveReasoningOption.depth : "off";
    const mappedEffort: ReasoningEffortLevel = effectiveReasoningOption ? effectiveReasoningOption.effort : "off";
    followLatest.current = true;
    await continueAgentChatStream({
      sessionId: currentSessionId,
      messageId,
      courseId: null,
      disciplineOverride: "general",
      modelTier: activeModel?.tier ?? "reasoning",
      modelId: activeModel?.id,
      providerId: activeModel?.providerId,
      thinkingDepth: mappedThinkingDepth,
      reasoningEffort: mappedEffort,
      verbosity,
      webSearch: false,
      memoryEnabled,
      tutorMode,
    });
  };

  const handleStopStream = () => {
    if (currentSessionId) {
      stopAgentSessionStream(currentSessionId);
    }
  };

  /** 标记某条助教回复已存入笔记或闪卡并在界面显示状态。 */
  function markAnswerSaved(answerId: string, saved: Pick<ChatMessage, "noteId" | "flashcardId">) {
    markAgentMessageSaved(answerId, saved);
  }

  const handleSaveAsNote = async (answer: ChatMessage, index: number) => {
    if (savingNote.current || answer.noteId) return;
    savingNote.current = true;
    setSavingNoteId(answer.id);
    const question = messages.slice(0, index).reverse().find((message) => message.role === "user");
    try {
      const note = await typedCall<NoteBlock>("/notes/from-agent", {
        method: "POST",
        body: JSON.stringify({
          sourceId: answer.id,
          courseId: answer.courseId ?? null,
          title: question?.content.slice(0, 200) || "AI 助教笔记",
          content: answer.content,
        }),
      });
      markAnswerSaved(answer.id, { noteId: note.id });
      showNotice("已保存，可在笔记中查看。");
    } catch (error) {
      showNotice(errorMessage(error).message);
    } finally {
      savingNote.current = false;
      setSavingNoteId(null);
    }
  };

  const handleCreateFlashcard = async (answer: ChatMessage, index: number) => {
    if (savingFlashcard.current) return;
    const question = messages.slice(0, index).reverse().find((message) => message.role === "user");
    if (!question?.content.trim()) {
      showNotice("这条回答缺少对应问题，无法创建闪卡。");
      return;
    }
    savingFlashcard.current = true;
    setSavingFlashcardId(answer.id);
    try {
      const card = await createAgentFlashcard({
        sourceId: answer.id,
        courseId: answer.courseId ?? null,
        frontMd: question.content,
        backMd: answer.content,
      });
      markAnswerSaved(answer.id, { flashcardId: card.id });
      showNotice("闪卡已加入复习队列。");
    } catch (caught) {
      showNotice(errorMessage(caught).message);
    } finally {
      savingFlashcard.current = false;
      setSavingFlashcardId(null);
    }
  };

  const handleExpandExercise = () => {
    const prompt = "请针对上方解答的核心思路与易错点，出一道同等难度的变式拓展题并附带详细分步解析。";
    void handleSend(prompt);
  };

  const totalLibraryItems = useMemo(() => {
    const c = memoryOverview?.libraryCounts;
    if (!c) return 0;
    return (c.notes || 0) + (c.courseware || 0) + (c.homework || 0) + (c.flashcards || 0) + (c.timetable || 0);
  }, [memoryOverview]);

  return (
    <AppShell
      active="agent"
      title="AI 助教"
      hideHeader={true}
      hideDesktopHeader={true}
      lockViewport={true}
    >
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col lg:pt-2">
        {/* Gemini 手机端极简顶栏：历史对话 + 纯净居中标题 + 新开对话 */}
        <header className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-1 py-2">
          <div className="flex items-center gap-1">
            {fromScene && (
              <button
                type="button"
                onClick={handleBack}
                aria-label="返回"
                className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                <span>返回</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowHistoryDrawer(true)}
              aria-label="历史对话"
              className="liquid-glass-btn pressable flex h-10 w-10 items-center justify-center rounded-full text-fg-muted hover:text-fg"
            >
              <History className="h-5 w-5" />
            </button>
          </div>

          <h1 className="truncate text-center text-[15.5px] font-medium tracking-tight text-fg">
            智脉 AI 助教
          </h1>

          <button
            type="button"
            onClick={handleCreateNewSession}
            aria-label="新开对话"
            title="新开对话"
            className="liquid-glass-btn pressable flex h-10 w-10 items-center justify-center rounded-full text-fg-muted hover:text-fg"
          >
            <SquarePen className="h-5 w-5" />
          </button>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={threadRef}
            data-testid="agent-thread"
            onScroll={(event) => {
              const thread = event.currentTarget;
              const nearBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 64;
              followLatest.current = nearBottom;
              setShowJumpToLatest(!nearBottom);
            }}
            className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-3 pb-4 pt-2 [overflow-anchor:none] [scrollbar-width:thin]"
          >
          {messages.length === 0 ? (
            <div className="flex min-h-full flex-col items-center justify-center gap-5 px-4 py-10 text-center">
              <h2 className="text-[26px] font-semibold tracking-tight text-fg sm:text-[28px]">
                有什么可以帮忙？
              </h2>

              {sceneMode === "photo" ? (
                <div
                  data-testid="agent-photo-solve-card"
                  className="liquid-glass-card flex w-full max-w-md flex-col items-center gap-3 p-5 text-center"
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                    <Camera className="h-6 w-6" />
                  </span>
                  <div>
                    <p className="text-[15px] font-semibold text-fg">拍板书 / 拍题直接答疑</p>
                    <p className="mt-1 text-[12.5px] text-fg-subtle">
                      支持四角透视拉平与黑白板去反光增强，识别公式与板书后由 AI 分步讲解
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="agent-photo-solve-btn"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="liquid-glass-primary pressable inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[14px] font-semibold disabled:opacity-60"
                  >
                    {uploadingPhoto ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                    <span>{uploadingPhoto ? "正在识别图片…" : "拍照或选择图片"}</span>
                  </button>
                </div>
              ) : (
                <div className="flex w-full max-w-lg flex-wrap items-center justify-center gap-2">
                  {AGENT_STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void handleSend(item.prompt)}
                      className="liquid-glass-btn pressable inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-medium text-fg hover:text-primary"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-primary" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="liquid-glass-btn pressable inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-medium text-fg hover:text-primary"
                  >
                    <Camera className="h-3.5 w-3.5 text-primary" />
                    <span>拍板书 / 拍题答疑</span>
                  </button>
                </div>
              )}

              {modelSettingsStatus === "ready" && configuredModels.length === 0 ? (
                <div
                  data-testid="agent-no-model-card"
                  className="liquid-glass-card flex w-full max-w-md items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-fg">尚未配置 AI 模型</p>
                    <p className="mt-0.5 text-[11.5px] text-fg-muted">
                      配置 DeepSeek、通义千问、OpenAI 等任意服务商后即可开始对话
                    </p>
                  </div>
                  <Link
                    href="/settings/models"
                    className="liquid-glass-primary pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold"
                  >
                    前往配置
                  </Link>
                </div>
              ) : null}
            </div>
          ) : (
            messages.map((m, index) => {
              const hasSteps = Boolean(m.steps && m.steps.length > 0);
              const hasThinking = Boolean(m.thinking && m.thinking.trim());
              const hasCitations = Boolean(m.citations && m.citations.length > 0);
              const hasProcess = m.role === "assistant" && (hasSteps || hasThinking || hasCitations);
              // 思考阶段自动展开实时查看，正文开始输出后自动折叠（若用户手动点击则尊重用户选择）
              const isActivelyThinking = Boolean(m.isStreaming && !m.content && (hasThinking || hasSteps));
              const isProcessExpanded =
                expandedProcess[m.id] !== undefined ? expandedProcess[m.id] : isActivelyThinking;
              const latestThinkingLine = getLatestThinkingLine(m.thinking);
              const webCiteCount = (m.citations || []).filter((c) => c.label.startsWith("W")).length;
              const memCiteCount = (m.citations || []).filter((c) => c.label.startsWith("M")).length;
              const metaParts: string[] = [];
              if (memCiteCount > 0) metaParts.push(`关联 ${memCiteCount} 条记忆/资料`);
              if (webCiteCount > 0) metaParts.push(`已搜 ${webCiteCount} 个网页`);
              if (hasSteps) metaParts.push(`${m.steps!.length} 步`);
              if (hasThinking && (m.thinkingSeconds ?? 0) > 0) metaParts.push(`${m.thinkingSeconds}s`);
              const processSummary = m.isStreaming
                ? hasThinking
                  ? "正在思考与分析"
                  : webCiteCount > 0
                    ? "正在联网检索与分析"
                    : "正在检索与分析"
                : "思考与分析";

              return (
              <div
                key={m.id}
                className={cn(
                  "flex min-w-0 flex-col gap-1.5",
                  m.role === "user" ? "items-end" : "items-start",
                )}
              >
                {m.role === "assistant" ? (
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 px-0.5 text-[12px] text-fg-subtle">
                    <div className="flex items-center gap-2">
                      {activeModel?.presetId ? (
                        <ProviderBrandIcon presetId={activeModel.presetId} size={15} />
                      ) : (
                        <Bot className="h-4 w-4 text-fg-muted" />
                      )}
                      <span className="font-medium text-fg-muted">
                        {activeModel?.providerName || "通用 Agent"}
                      </span>
                    </div>

                    {hasProcess && (
                      <button
                        type="button"
                        aria-expanded={isProcessExpanded}
                        onClick={() =>
                          setExpandedProcess((prev) => ({
                            ...prev,
                            [m.id]: !isProcessExpanded,
                          }))
                        }
                        className="liquid-glass-btn pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium text-fg-muted hover:text-fg"
                      >
                        {m.isStreaming ? (
                          <Loader2 className="h-3 w-3 animate-spin text-primary" />
                        ) : (
                          <Brain className="h-3 w-3 text-primary" />
                        )}
                        <span>{processSummary}</span>
                        {metaParts.length > 0 && (
                          <span className="text-[11px] text-fg-subtle">
                            · {metaParts.join(" · ")}
                          </span>
                        )}
                        {isProcessExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 text-fg-subtle" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-fg-subtle" />
                        )}
                      </button>
                    )}
                  </div>
                ) : null}

                <div
                  className={cn(
                    "min-w-0 space-y-2.5 break-words",
                    m.role === "user"
                      ? "liquid-glass-card max-w-[85%] !rounded-[22px] !rounded-br-md px-4 py-2.5 text-fg dark:bg-primary/15"
                      : "w-full pl-1 text-fg",
                  )}
                >
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 pb-1">
                      {m.attachments.map((att: AgentAttachmentItem) =>
                        att.previewUrl && !att.previewUrl.startsWith("blob:") ? (
                          <div key={att.attachmentId} className="overflow-hidden rounded-2xl border border-white/40 bg-surface-muted/40">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={att.previewUrl}
                              alt={att.filename}
                              onError={(e) => {
                                e.currentTarget.style.display = "none";
                              }}
                              className="max-h-44 max-w-[220px] object-cover"
                            />
                          </div>
                        ) : (
                          <span
                            key={att.attachmentId}
                            className="liquid-glass-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] font-medium text-fg"
                          >
                            <Paperclip className="h-3 w-3 text-primary" />
                            <span className="max-w-[140px] truncate">{att.filename}</span>
                          </span>
                        ),
                      )}
                    </div>
                  )}

                  {hasProcess && isProcessExpanded && (
                    <div className="liquid-glass-card space-y-2.5 !rounded-2xl p-3.5 text-[12px] text-fg-muted">
                      {hasSteps && (
                        <div className="space-y-1.5">
                          <p className="text-[11.5px] font-medium text-fg-subtle">检索与分析路径</p>
                          {m.steps!.map((st: AgentStepItem, sIdx: number) => (
                            <div key={sIdx} className="flex items-start gap-2">
                              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[9.5px] font-bold text-primary">
                                {sIdx + 1}
                              </span>
                              <div className="min-w-0">
                                <span className="font-medium text-fg">{st.label}</span>
                                {st.detail && (
                                  <p className="text-[11.5px] text-fg-subtle">
                                    {st.detail}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {hasCitations && (
                        <div className={cn("space-y-1.5", hasSteps && "border-t border-stroke/45 pt-2.5")}>
                          <p className="text-[11.5px] font-medium text-fg-subtle">
                            参考来源与资料库命中（{m.citations!.length}）
                          </p>
                          <div className="space-y-1">
                            {m.citations!.map((c: CitationItem, cIdx: number) => (
                              <div key={cIdx} className="flex items-start gap-2 text-[12px]">
                                <span className="mt-0.5 shrink-0 font-mono text-[11px] text-primary">
                                  [{c.label}]
                                </span>
                                {c.url ? (
                                  <button
                                    type="button"
                                    className="min-w-0 flex-1 text-left text-fg-muted hover:text-primary hover:underline"
                                    onClick={() => {
                                      if (c.url) void openInAppBrowser(c.url).catch(() => showNotice("暂时无法打开链接。"));
                                    }}
                                  >
                                    <span className="line-clamp-1">{c.title}</span>
                                    {c.source && (
                                      <span className="ml-1 text-[11px] text-fg-subtle">
                                        · {c.source}
                                      </span>
                                    )}
                                  </button>
                                ) : (
                                  <span className="min-w-0 flex-1 text-fg-muted">
                                    {c.title}
                                    {c.source ? (
                                      <span className="ml-1 text-[11px] text-fg-subtle">· {c.source}</span>
                                    ) : null}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {hasThinking && (
                        <div className={cn((hasSteps || hasCitations) && "border-t border-stroke/45 pt-2.5")}>
                          <p className="mb-1 flex items-center justify-between text-[11.5px] font-medium text-fg-subtle">
                            <span>思考过程{m.thinkingSeconds ? `（${m.thinkingSeconds}s）` : ""}</span>
                            {isActivelyThinking ? (
                              <span className="text-[10.5px] font-normal text-primary">实时生成中 · 出正文后自动收起</span>
                            ) : null}
                          </p>
                          <LiveThinkingLog text={m.thinking || ""} active={isActivelyThinking} />
                        </div>
                      )}
                    </div>
                  )}

                  {m.role === "assistant" ? (
                    <div className="pt-0.5 text-[15.5px] leading-[1.75]">
                      {m.content ? (
                        <div>
                          <KatexMarkdown content={m.content} streaming={m.isStreaming} />
                          {m.isStreaming && (
                            <span
                              aria-hidden
                              className="mt-1 inline-block h-2 w-2 animate-pulse rounded-full bg-primary align-middle"
                            />
                          )}
                        </div>
                      ) : m.isStreaming ? (
                        <div className="flex min-w-0 items-center gap-2 py-1.5 text-[13px] text-fg-muted">
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                          <span className="shrink-0 font-medium text-fg-muted">
                            {hasThinking ? "正在深度思考…" : "正在构思回答…"}
                          </span>
                          {latestThinkingLine ? (
                            <span
                              data-testid="agent-live-thinking-snippet"
                              className="min-w-0 flex-1 truncate text-[12px] text-fg-subtle"
                            >
                              {latestThinkingLine}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="select-text text-[15px] leading-relaxed text-fg">
                      <KatexMarkdown content={m.content} compact className="[&_p]:my-0" />
                    </div>
                  )}

                  {m.error && <p role="alert" className="text-[12px] text-danger">{m.error}</p>}

                  {m.role === "assistant" && !m.isStreaming && (m.truncated || (m.error && m.content.trim().length > 0)) && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="text-[11.5px] text-fg-subtle">
                        {m.error ? "回答中途中断，已保留已有内容" : "内容较长，未完全展开"}
                      </span>
                      <button
                        type="button"
                        disabled={isStreaming}
                        onClick={() => void handleContinueMessage(m.id)}
                        className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium text-primary disabled:opacity-50"
                      >
                        继续生成
                      </button>
                    </div>
                  )}

                  {m.role === "assistant" && !m.isStreaming && m.content && (
                    <div className="flex items-center gap-1 pt-1">
                      <CopyMessageButton text={m.content} label="复制回答" />
                      <details
                        className="relative"
                        onBlur={(event) => {
                          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                        }}
                      >
                        <summary
                          className="liquid-glass-btn pressable cursor-pointer list-none rounded-full px-2.5 py-1 text-fg-subtle hover:text-fg"
                          aria-label="更多回答操作"
                          title="更多操作"
                        >
                          •••
                        </summary>
                        <div className="liquid-glass-popover absolute bottom-9 left-0 z-20 flex w-44 flex-col gap-1.5 rounded-[22px] p-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveAsNote(m, index)}
                            disabled={savingNoteId !== null || !!m.noteId}
                            className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[12px] font-medium text-fg disabled:opacity-50"
                          >
                            <span>{m.noteId ? "已保存笔记" : savingNoteId === m.id ? "正在保存…" : "存为笔记"}</span>
                          </button>
                          {!m.error && (
                            <button
                              type="button"
                              disabled={savingFlashcardId !== null}
                              onClick={() => {
                                if (m.flashcardId) router.push(`/review?card=${encodeURIComponent(m.flashcardId)}`);
                                else void handleCreateFlashcard(m, index);
                              }}
                              className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[12px] font-medium text-fg disabled:opacity-50"
                            >
                              {m.flashcardId ? "查看闪卡" : savingFlashcardId === m.id ? "保存中…" : "转成闪卡"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleExpandExercise}
                            className="liquid-glass-banner pressable inline-flex items-center gap-1 !rounded-xl px-2.5 py-1.5 text-[12px] font-semibold text-primary"
                          >
                            <span>举一反三</span>
                          </button>
                        </div>
                      </details>
                    </div>
                  )}
                </div>
                {m.role === "user" && m.content.trim() && (
                  <CopyMessageButton text={m.content} label="复制提问" />
                )}
              </div>
              );
            })
          )}
          </div>
          {showJumpToLatest && (
            <button
              type="button"
              onClick={jumpToLatest}
              aria-label="回到最新消息"
              title="回到最新消息"
              className="liquid-glass-btn pressable absolute bottom-3 left-1/2 z-10 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full text-fg"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* 底部固定圆角输入栏 */}
        <div className="relative shrink-0 px-2 pb-1.5 pt-1">
          {noModelAlert && messages.length > 0 ? (
            <div
              role="alert"
              className="liquid-glass-card mb-2 flex items-center justify-between gap-2 px-3.5 py-2.5 text-[12px]"
            >
              <span className="text-fg">尚未配置可用的 AI 模型，添加密钥后即可继续提问。</span>
              <Link
                href="/settings/models"
                className="shrink-0 rounded-full bg-primary px-3 py-1 text-[11.5px] font-semibold text-white"
              >
                去配置模型
              </Link>
            </div>
          ) : null}
          {actionNotice ? (
            <div
              role="status"
              data-testid="agent-toast"
              className="pointer-events-none absolute -top-9 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#14151A]/90 px-3.5 py-1.5 text-[12px] font-medium text-white shadow-lg backdrop-blur-md dark:bg-white/95 dark:text-[#14151A]"
            >
              {actionNotice}
            </div>
          ) : null}
          <div className="liquid-glass-pill relative flex flex-col gap-1.5 rounded-[26px] px-3.5 pb-2.5 pt-3 transition-shadow focus-within:ring-2 focus-within:ring-primary/20">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pb-1">
                {attachments.map((att: AgentAttachmentItem) => (
                  <span
                    key={att.attachmentId}
                    className="relative inline-flex items-center gap-1.5 rounded-2xl border border-stroke bg-surface-muted/60 px-2 py-1 text-[11.5px] text-fg"
                  >
                    {att.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={att.previewUrl}
                        alt={att.filename}
                        className="h-9 w-9 rounded-lg object-cover"
                      />
                    ) : (
                      <Paperclip className="h-3.5 w-3.5 text-fg-muted" />
                    )}
                    <span className="max-w-[110px] truncate">{att.filename}</span>
                    <button
                      type="button"
                      aria-label={`移除 ${att.filename}`}
                      onClick={() => removeAttachment(att.attachmentId)}
                      className="ml-0.5 rounded-full p-0.5 text-fg-subtle hover:bg-danger/10 hover:text-danger"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.md,.csv,.py,.c,.m,.docx"
              className="hidden"
              onChange={(e) => void handleUploadFiles(e.target.files, false)}
            />
            <input
              ref={photoInputRef}
              type="file"
              data-testid="agent-photo-input"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handlePhotoPick(e.target.files)}
            />

            <textarea
              ref={inputRef}
              aria-label="消息输入框"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              rows={1}
              placeholder="输入问题，或拍板书/传文件直接问我"
              className="min-h-[36px] max-h-36 w-full resize-none bg-transparent px-1 py-1 text-[16px] leading-relaxed text-fg placeholder:text-fg-subtle outline-none"
            />

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="liquid-glass-btn pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-muted hover:text-fg"
                aria-label="添加文件或图片"
                title="添加文件或图片"
              >
                <Plus className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="liquid-glass-btn pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-muted hover:text-primary"
                aria-label="拍板书或拍题"
                title="拍板书或拍题"
              >
                <Camera className="h-[18px] w-[18px]" />
              </button>

              <div ref={settingsPopoverRef} className="relative">
                <button
                  type="button"
                  data-testid="agent-settings-trigger"
                  aria-expanded={showSettingsDrawer}
                  onClick={() => {
                    if (showSettingsDrawer) {
                      setShowSettingsDrawer(false);
                      setSettingsSubView("main");
                    } else {
                      setShowSettingsDrawer(true);
                      setSettingsSubView("main");
                      setModelSearchText("");
                    }
                  }}
                  aria-label="回答设置"
                  title="回答设置"
                  className="liquid-glass-btn pressable inline-flex h-9 max-w-[13.5rem] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium text-fg-muted hover:text-fg"
                >
                  {activeModel?.presetId ? (
                    <ProviderBrandIcon presetId={activeModel.presetId} size={14} />
                  ) : (
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate font-sans text-[12.5px] font-medium text-fg">
                    {selectedModel || "模型"}
                  </span>
                  {effectiveReasoningOption ? (
                    <span className="shrink-0 text-[11.5px] font-normal text-fg-subtle">
                      {effectiveReasoningOption.label}
                    </span>
                  ) : null}
                  <ChevronUp
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-fg-subtle transition-transform duration-150",
                      showSettingsDrawer && "rotate-180",
                    )}
                  />
                </button>

                {/* ===================== 一/二级紧凑悬浮回答设置菜单（点击一级切二级并隐藏一级） ===================== */}
                {showSettingsDrawer && (
                  <>
                    {/* 一级悬浮框 */}
                    {settingsSubView === "main" && (
                      <div
                        role="menu"
                        data-testid="agent-settings-popover"
                        className="absolute bottom-full -left-12 z-40 mb-2.5 w-[258px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white py-1.5 shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 sm:left-0 dark:bg-slate-900 dark:ring-white/15"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsSubView("model");
                            setModelSearchText("");
                          }}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/10"
                        >
                          <span className="shrink-0 text-[14px] text-fg">模型</span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13.5px] text-fg-subtle">
                              {selectedModel || "选择模型"}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid="agent-reasoning-row"
                          onClick={() => setSettingsSubView("reasoning")}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/10"
                        >
                          <span className="shrink-0 text-[14px] text-fg">推理等级</span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13.5px] text-fg-subtle">
                              {effectiveReasoningOption ? effectiveReasoningOption.label : "不支持"}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid="agent-verbosity-row"
                          onClick={() => setSettingsSubView("verbosity")}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/10"
                        >
                          <span className="shrink-0 text-[14px] text-fg">回答详略</span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13.5px] text-fg-subtle">
                              {VERBOSITY_LEVELS.find((v) => v.id === verbosity)?.label || "详细解答"}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid="agent-tutor-row"
                          onClick={() => setSettingsSubView("tutor")}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/10"
                        >
                          <span className="shrink-0 text-[14px] text-fg">辅导方式</span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13.5px] text-fg-subtle">
                              {TUTOR_MODES.find((t) => t.id === tutorMode)?.label || "直接答疑"}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid="agent-memory-row"
                          onClick={() => {
                            setSettingsSubView("memory");
                            void loadMemoryOverview();
                          }}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-slate-100/80 dark:hover:bg-white/10"
                        >
                          <span className="shrink-0 text-[14px] text-fg">记忆与资料库</span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13.5px] text-fg-subtle">
                              {memoryEnabled ? "已开启" : "已关闭"}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                          </div>
                        </button>
                      </div>
                    )}

                    {/* 二级悬浮框：选择模型（分组展示 + 顶部极简搜索，隐藏一级框） */}
                    {settingsSubView === "model" && (
                      <div
                        role="menu"
                        data-testid="agent-settings-subpopover-model"
                        className="absolute bottom-full -left-12 z-40 mb-2.5 w-[264px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 sm:left-0 dark:bg-slate-900 dark:ring-white/15"
                      >
                        <div className="flex items-center gap-1.5 border-b border-stroke/50 px-3 py-2.5">
                          <button
                            type="button"
                            aria-label="返回一级菜单"
                            onClick={() => setSettingsSubView("main")}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-muted hover:text-fg"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <input
                            type="search"
                            value={modelSearchText}
                            onChange={(e) => setModelSearchText(e.target.value)}
                            placeholder="搜索模型..."
                            autoFocus
                            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg placeholder:text-fg-subtle outline-none"
                          />
                        </div>

                        <div className="max-h-[300px] overflow-y-auto px-1.5 py-1.5 [scrollbar-width:thin]">
                          {groupedFilteredModels.length > 0 ? (
                            groupedFilteredModels.map((group) => (
                              <div key={group.groupName} className="mb-1.5 last:mb-0">
                                <div className="px-2.5 py-1 text-[11.5px] font-semibold text-fg-subtle">
                                  {group.groupName}
                                </div>
                                {group.items.map((model) => {
                                  const isSelected =
                                    selectedModel === model.id &&
                                    (!activeModel?.providerId ||
                                      !model.providerId ||
                                      activeModel.providerId === model.providerId);
                                  return (
                                    <button
                                      key={`${model.providerId ?? "legacy"}-${model.id}`}
                                      type="button"
                                      aria-pressed={isSelected}
                                      onClick={() => handleSelectModel(model.id, model.providerId)}
                                      className={cn(
                                        "flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13.5px] transition",
                                        isSelected
                                          ? "bg-slate-100/90 font-medium text-fg dark:bg-white/10"
                                          : "text-fg hover:bg-slate-100/70 dark:hover:bg-white/10",
                                      )}
                                    >
                                      <span className="truncate">{model.id}</span>
                                      {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
                                    </button>
                                  );
                                })}
                              </div>
                            ))
                          ) : (
                            <p className="px-3 py-3 text-[12.5px] text-fg-muted">
                              {modelSettingsStatus === "loading"
                                ? "正在读取模型配置…"
                                : modelSettingsStatus === "error"
                                  ? "读取模型配置失败。"
                                  : configuredModels.length > 0
                                    ? "没有匹配的模型。"
                                    : (
                                        <>
                                          暂无可用模型。
                                          <Link href="/settings/models" className="text-primary underline">
                                            前往配置
                                          </Link>
                                        </>
                                      )}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 二级悬浮框：推理等级（严格按当前厂商官方档位） */}
                    {settingsSubView === "reasoning" && (
                      <div
                        role="menu"
                        data-testid="agent-settings-subpopover-reasoning"
                        className="absolute bottom-full left-0 z-40 mb-2.5 w-[224px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white py-1.5 shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 dark:bg-slate-900 dark:ring-white/15"
                      >
                        {reasoningCapability.supported && reasoningCapability.levels.length > 0 ? (
                          <>
                            <div className="px-1.5">
                              {reasoningCapability.levels.map((r) => {
                                const isSelected = effectiveReasoningOption?.id === r.id;
                                return (
                                  <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => handleSelectReasoningLevel(r.id)}
                                    className={cn(
                                      "flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[14px] transition",
                                      isSelected
                                        ? "bg-slate-100/90 font-medium text-fg dark:bg-white/10"
                                        : "text-fg hover:bg-slate-100/70 dark:hover:bg-white/10",
                                    )}
                                  >
                                    <span>{r.label}</span>
                                    {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="mt-1 border-t border-stroke/45 px-3.5 pb-1 pt-1.5 text-[11px] leading-snug text-fg-subtle">
                              {reasoningCapability.vendorNote}
                            </p>
                          </>
                        ) : (
                          <div className="px-3.5 py-2.5 text-[12.5px] leading-relaxed text-fg-muted">
                            <p className="font-medium text-fg">该模型不支持推理调节</p>
                            <p className="mt-1 text-[11.5px] text-fg-subtle">{reasoningCapability.vendorNote}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 二级悬浮框：回答详略 */}
                    {settingsSubView === "verbosity" && (
                      <div
                        role="menu"
                        className="absolute bottom-full left-0 z-40 mb-2.5 w-[224px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white p-1.5 shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 dark:bg-slate-900 dark:ring-white/15"
                      >
                        {VERBOSITY_LEVELS.map((v) => {
                          const isSelected = verbosity === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => handleSelectVerbosity(v.id as "concise" | "standard" | "detailed")}
                              className={cn(
                                "flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition",
                                isSelected
                                  ? "bg-slate-100/90 font-medium text-fg dark:bg-white/10"
                                  : "text-fg hover:bg-slate-100/70 dark:hover:bg-white/10",
                              )}
                            >
                              <div className="min-w-0">
                                <p className="text-[13.5px]">{v.label}</p>
                                <p className="truncate text-[11px] text-fg-subtle">{v.desc}</p>
                              </div>
                              {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 二级悬浮框：辅导方式 */}
                    {settingsSubView === "tutor" && (
                      <div
                        role="menu"
                        className="absolute bottom-full left-0 z-40 mb-2.5 w-[236px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] bg-white p-1.5 shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 dark:bg-slate-900 dark:ring-white/15"
                      >
                        {TUTOR_MODES.map((t) => {
                          const isSelected = tutorMode === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => handleSelectTutorMode(t.id as "direct" | "socratic")}
                              className={cn(
                                "flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition",
                                isSelected
                                  ? "bg-slate-100/90 font-medium text-fg dark:bg-white/10"
                                  : "text-fg hover:bg-slate-100/70 dark:hover:bg-white/10",
                              )}
                            >
                              <div className="min-w-0">
                                <p className="text-[13.5px]">{t.label}</p>
                                <p className="truncate text-[11px] text-fg-subtle">{t.desc}</p>
                              </div>
                              {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 二级悬浮框：记忆与资料库 */}
                    {settingsSubView === "memory" && (
                      <div
                        data-testid="agent-memory-drawer"
                        className="absolute bottom-full -left-16 z-40 mb-2.5 max-h-[62vh] w-[280px] max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto rounded-[20px] bg-white p-3.5 shadow-[0_12px_38px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/85 animate-in fade-in zoom-in-95 duration-150 sm:left-0 sm:w-[306px] dark:bg-slate-900 dark:ring-white/15"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSettingsSubView("main")}
                            className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-fg hover:text-primary"
                          >
                            <ChevronLeft className="h-4 w-4" />
                            <span>记忆与资料库</span>
                          </button>
                          <button
                            type="button"
                            role="switch"
                            data-testid="agent-memory-switch"
                            aria-checked={memoryEnabled}
                            onClick={() => handleToggleMemory(!memoryEnabled)}
                            className={cn(
                              "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                              memoryEnabled ? "bg-primary" : "bg-surface-muted",
                            )}
                          >
                            <span
                              className={cn(
                                "inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform",
                                memoryEnabled ? "translate-x-4" : "translate-x-0.5",
                              )}
                            />
                          </button>
                        </div>

                        <div className="grid grid-cols-5 gap-1.5 text-center">
                          {[
                            { label: "笔记", value: memoryOverview?.libraryCounts.notes ?? 0 },
                            { label: "课件", value: memoryOverview?.libraryCounts.courseware ?? 0 },
                            { label: "作业", value: memoryOverview?.libraryCounts.homework ?? 0 },
                            { label: "闪卡", value: memoryOverview?.libraryCounts.flashcards ?? 0 },
                            { label: "课表", value: memoryOverview?.libraryCounts.timetable ?? 0 },
                          ].map((item) => (
                            <div key={item.label} className="rounded-xl bg-surface-muted/65 px-1 py-1.5">
                              <div className="text-[13px] font-semibold tabular-nums text-fg">{item.value}</div>
                              <div className="text-[10px] text-fg-subtle">{item.label}</div>
                            </div>
                          ))}
                        </div>

                        <form onSubmit={(e) => void handleAddMemory(e)} className="flex gap-1.5">
                          <input
                            type="text"
                            data-testid="agent-memory-input"
                            value={newMemoryText}
                            onChange={(e) => setNewMemoryText(e.target.value)}
                            placeholder="添加长期记忆（如专业/偏好）"
                            className="input-base !min-h-[34px] flex-1 !rounded-xl !px-2.5 !text-[12.5px]"
                          />
                          <button
                            type="submit"
                            data-testid="agent-memory-add-btn"
                            disabled={savingMemory || !newMemoryText.trim()}
                            className="liquid-glass-primary pressable shrink-0 rounded-xl px-3 text-[12px] font-medium disabled:opacity-45"
                          >
                            {savingMemory ? "…" : "添加"}
                          </button>
                        </form>

                        {memoryOverview && memoryOverview.memories.length > 0 ? (
                          <div className="max-h-[140px] divide-y divide-stroke/45 overflow-y-auto rounded-xl border border-stroke/50">
                            {memoryOverview.memories.map((mem) => (
                              <div
                                key={mem.id}
                                data-testid="agent-memory-item"
                                className="flex items-start justify-between gap-2 px-2.5 py-2"
                              >
                                <p className="min-w-0 flex-1 text-[12px] leading-snug text-fg">{mem.content}</p>
                                <button
                                  type="button"
                                  aria-label="删除记忆"
                                  onClick={() => void handleDeleteMemory(mem.id)}
                                  className="shrink-0 rounded p-0.5 text-fg-subtle hover:text-danger"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-center text-[11.5px] text-fg-subtle">
                            {memoryLoading ? "读取记忆中…" : `已索引 ${totalLibraryItems} 条个人资料，对话说「记住：…」也会自动保存`}
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex-1" />

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopStream}
                  className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white transition hover:opacity-90 active:scale-95 dark:bg-white dark:text-slate-900"
                  title="停止生成"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="发送消息"
                  disabled={!inputText.trim() && attachments.length === 0}
                  onClick={() => void handleSend()}
                  className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-35"
                >
                  <ArrowUp className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ===================== Gemini 风格左侧展开历史对话抽屉 ===================== */}
      {showHistoryDrawer && (
        <div
          data-testid="agent-history-drawer"
          onClick={() => setShowHistoryDrawer(false)}
          className="fixed inset-0 z-50 flex justify-start bg-slate-950/32 backdrop-blur-[6px]"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-sheet flex h-full w-[82vw] max-w-[312px] flex-col border-r border-white/35 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] animate-in slide-in-from-left duration-200 dark:border-white/10"
          >
            <div className="flex items-center justify-between gap-2 px-1 pb-3">
              <button
                type="button"
                onClick={handleCreateNewSession}
                className="liquid-glass-btn pressable inline-flex flex-1 items-center gap-2 rounded-full px-3.5 py-2.5 text-[13.5px] font-medium text-fg hover:text-primary"
              >
                <SquarePen className="h-4 w-4 text-primary" />
                <span>发起新对话</span>
              </button>
              <button
                type="button"
                aria-label="关闭历史对话"
                onClick={() => setShowHistoryDrawer(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-subtle hover:bg-surface-muted/70 hover:text-fg"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="px-2.5 pb-1.5 pt-1 text-[11.5px] font-medium text-fg-subtle">
              近期对话
            </div>

            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              {sessions.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-fg-subtle">
                  暂无历史对话
                </div>
              ) : (
                sessions.map((s) => {
                  const isActive = s.id === currentSessionId;
                  const isRunning = streamingSessionIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      onClick={() => handleSelectSession(s)}
                      className={cn(
                        "group flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-full px-3.5 py-2 text-left transition",
                        isActive
                          ? "bg-primary/12 text-primary font-medium"
                          : "text-fg hover:bg-surface-muted/70",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {isRunning && (
                          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                        )}
                        <span className="truncate text-[13.5px] leading-snug">
                          {s.title || "新对话"}
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid="agent-history-delete-btn"
                        onClick={(e) => handleDeleteSession(e, s)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-fg-subtle opacity-85 transition hover:bg-danger/10 hover:text-danger sm:opacity-0 sm:group-hover:opacity-100"
                        aria-label={`删除 ${s.title || "新对话"}`}
                        title="删除此会话"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {sessions.length > 0 && (
              <div className="mt-2 border-t border-stroke/50 pt-2.5">
                <button
                  type="button"
                  onClick={handleClearAllSessions}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full py-2 text-[12.5px] text-fg-subtle transition hover:bg-danger/10 hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>清空全部历史</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* ===================== 拍板书四角透视矫正与去反光增强弹窗 ===================== */}
      <BoardEditorModal
        open={Boolean(boardEditorSource)}
        sourceCanvas={boardEditorSource?.canvas ?? null}
        initialMode="auto"
        onClose={() => setBoardEditorSource(null)}
        onApply={(result) => void handleBoardEditorApply(result)}
      />

      {/* ===================== 删除历史对话轻量确认提醒 ===================== */}
      <Dialog
        open={deleteConfirmTarget !== null}
        onClose={() => setDeleteConfirmTarget(null)}
        title={deleteConfirmTarget?.kind === "all" ? "清空全部历史？" : "删除这条对话？"}
        description={
          deleteConfirmTarget?.kind === "all"
            ? `将删除全部 ${sessions.length} 条对话历史记录，删除后无法恢复。`
            : `删除「${deleteConfirmTarget?.kind === "single" ? (deleteConfirmTarget.session.title || "新对话") : ""}」后将无法恢复该条记录。`
        }
        testId="agent-delete-confirm"
      >
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setDeleteConfirmTarget(null)}
            className="liquid-glass-btn pressable rounded-full px-4 py-2 text-[13px] font-medium text-fg-muted"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="agent-delete-confirm-btn"
            onClick={executeConfirmedDelete}
            className="pressable rounded-full bg-danger px-4 py-2 text-[13px] font-medium text-white shadow-sm transition hover:opacity-90"
          >
            {deleteConfirmTarget?.kind === "all" ? "确认清空" : "确认删除"}
          </button>
        </div>
      </Dialog>
    </AppShell>
  );
}

/** 页面组件：渲染AI助教视图并管理页面交互状态。 */
export default function AgentPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      }
    >
      <AgentWorkspace />
    </Suspense>
  );
}
