"use client";

import { useSyncExternalStore } from "react";

import { accountStorageKey } from "@/lib/auth-session";
import { openEventStream } from "@/lib/sse";
import type { AttachmentUploadOut } from "@/lib/types";

export const STORAGE_KEY_SESSIONS = "scholarpulse_agent_sessions_v2";
export const STORAGE_KEY_ACTIVE_ID = "scholarpulse_agent_active_session_id";
export const STORAGE_KEY_AGENT_PREFS = "scholarpulse_agent_preferences_v2";

export interface AgentStepItem {
  step: string;
  label: string;
  detail?: string;
}

export interface CitationItem {
  label: string;
  title: string;
  url?: string;
  source?: string;
}

export interface AgentAttachmentItem extends AttachmentUploadOut {
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  steps?: AgentStepItem[];
  thinking?: string;
  thinkingSeconds?: number;
  citations?: CitationItem[];
  attachments?: AgentAttachmentItem[];
  isStreaming?: boolean;
  truncated?: boolean;
  error?: string;
  flashcardId?: string;
  noteId?: string;
  courseId?: string | null;
  createdAt: string;
}

export interface AgentSession {
  id: string;
  title: string;
  courseId: string | null;
  courseName: string;
  discipline: string;
  model: string;
  reasoningLevel: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface AgentPreferences {
  model?: string;
  reasoningLevel?: string;
  verbosity?: "concise" | "standard" | "detailed";
  tutorMode?: "direct" | "socratic";
  webSearch?: boolean;
  memoryEnabled?: boolean;
}

export interface AgentRuntimeSnapshot {
  hydrated: boolean;
  accountScope: string;
  sessions: AgentSession[];
  activeSessionId: string;
  streamingSessionIds: string[];
}

export interface EnsureHydratedOptions {
  courseId?: string | null;
  courseName?: string;
  discipline?: string;
  model?: string;
  reasoningLevel?: string;
  forceCourseContext?: boolean;
}

export type ReasoningEffortLevel = "off" | "low" | "medium" | "high" | "max";

export interface StartAgentRunInput {
  sessionId: string;
  question: string;
  attachments?: AgentAttachmentItem[];
  courseId: string | null;
  disciplineOverride: string;
  modelTier: "fast" | "reasoning";
  modelId?: string;
  providerId?: string;
  thinkingDepth: "off" | "standard" | "deep";
  reasoningEffort?: ReasoningEffortLevel;
  verbosity: "concise" | "standard" | "detailed";
  webSearch: boolean;
  memoryEnabled?: boolean;
  tutorMode: "direct" | "socratic";
}

const SERVER_SNAPSHOT: AgentRuntimeSnapshot = {
  hydrated: false,
  accountScope: "",
  sessions: [],
  activeSessionId: "",
  streamingSessionIds: [],
};

let state: AgentRuntimeSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();
const activeHandles = new Map<string, { abort: (reason?: "user" | "unmount" | "route") => void }>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** 通知notify。 */
function notify() {
  for (const listener of listeners) {
    listener();
  }
}

/** 更新板书抓拍。 */
function updateSnapshot(patch: Partial<AgentRuntimeSnapshot>) {
  state = {
    ...state,
    ...patch,
    streamingSessionIds: Array.from(activeHandles.keys()),
  };
  notify();
}

/** 保存本地存储now。 */
function saveToStorageNow(sessionsToSave: AgentSession[], activeIdToSave: string) {
  if (typeof window === "undefined") return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    localStorage.setItem(accountStorageKey(STORAGE_KEY_SESSIONS), JSON.stringify(sessionsToSave));
    if (activeIdToSave) {
      localStorage.setItem(accountStorageKey(STORAGE_KEY_ACTIVE_ID), activeIdToSave);
    }
  } catch {
    // Ignore storage quota errors
  }
}

/** 调度persist。 */
function schedulePersist() {
  if (typeof window === "undefined") return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    saveToStorageNow(state.sessions, state.activeSessionId);
  }, 600);
}

/** 创建blank课堂实录。 */
function createBlankSession(defaults?: EnsureHydratedOptions): AgentSession {
  return {
    id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: "新对话",
    courseId: defaults?.courseId ?? null,
    courseName: defaults?.courseName || "通用 Agent",
    discipline: defaults?.discipline || "general",
    model: defaults?.model || "",
    reasoningLevel: defaults?.reasoningLevel || "Medium",
    messages: [],
    updatedAt: Date.now(),
  };
}

/** 读取AI助教偏好设置。 */
export function readAgentPreferences(): AgentPreferences {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(accountStorageKey(STORAGE_KEY_AGENT_PREFS));
    return raw ? (JSON.parse(raw) as AgentPreferences) : {};
  } catch {
    return {};
  }
}

/** 写入AI助教偏好设置。 */
export function writeAgentPreferences(updates: AgentPreferences): void {
  if (typeof window === "undefined") return;
  try {
    const prev = readAgentPreferences();
    localStorage.setItem(accountStorageKey(STORAGE_KEY_AGENT_PREFS), JSON.stringify({ ...prev, ...updates }));
  } catch {
    // Ignore storage quota errors
  }
}

/** 确保初始化hydratedAI助教runtime。 */
export function ensureHydratedAgentRuntime(options: EnsureHydratedOptions = {}): AgentRuntimeSnapshot {
  if (typeof window === "undefined") return state;
  const scope = accountStorageKey(STORAGE_KEY_SESSIONS);

  if (state.hydrated && state.accountScope === scope && state.sessions.length > 0) {
    // Same account in SPA memory: preserve active background streams & messages.
    if (options.forceCourseContext && options.courseName) {
      const current = state.sessions.find((s) => s.id === state.activeSessionId);
      if (current && current.messages.length === 0 && !activeHandles.has(current.id)) {
        const nextSessions = state.sessions.map((s) =>
          s.id === current.id
            ? {
                ...s,
                courseId: options.courseId ?? null,
                courseName: options.courseName || "通用 Agent",
                discipline: options.discipline || "general",
                updatedAt: Date.now(),
              }
            : s,
        );
        saveToStorageNow(nextSessions, state.activeSessionId);
        updateSnapshot({ sessions: nextSessions });
      }
    }
    return state;
  }

  // Switched account or initial client mount: abort any stale runs from previous account
  for (const [, handle] of activeHandles) {
    handle.abort("route");
  }
  activeHandles.clear();

  let loaded: AgentSession[] = [];
  let savedActiveId = "";
  try {
    const raw = localStorage.getItem(scope);
    savedActiveId = localStorage.getItem(accountStorageKey(STORAGE_KEY_ACTIVE_ID)) || "";
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) loaded = parsed as AgentSession[];
    }
  } catch {
    loaded = [];
  }

  // Clean up any orphaned streaming flag left by a hard browser reload
  let cleanedDirty = false;
  loaded = loaded.map((sess) => {
    const fixedMessages = (sess.messages || []).map((msg) => {
      if (!msg.isStreaming) return msg;
      cleanedDirty = true;
      return {
        ...msg,
        isStreaming: false,
        truncated: msg.truncated || (msg.content || "").trim().length > 0,
      };
    });
    return { ...sess, messages: fixedMessages };
  });

  if (loaded.length === 0) {
    const initial = createBlankSession(options);
    loaded = [initial];
    savedActiveId = initial.id;
    cleanedDirty = true;
  }

  const active = loaded.find((s) => s.id === savedActiveId) || loaded[0];
  let nextSessions = loaded;
  if (options.forceCourseContext && options.courseName && active.messages.length === 0) {
    nextSessions = loaded.map((s) =>
      s.id === active.id
        ? {
            ...s,
            courseId: options.courseId ?? null,
            courseName: options.courseName || "通用 Agent",
            discipline: options.discipline || "general",
          }
        : s,
    );
    cleanedDirty = true;
  }

  if (cleanedDirty) {
    saveToStorageNow(nextSessions, active.id);
  } else {
    try {
      localStorage.setItem(accountStorageKey(STORAGE_KEY_ACTIVE_ID), active.id);
    } catch {}
  }

  state = {
    hydrated: true,
    accountScope: scope,
    sessions: nextSessions,
    activeSessionId: active.id,
    streamingSessionIds: [],
  };
  notify();
  return state;
}

/** 创建AI助教课堂实录。 */
export function createAgentSession(defaults?: EnsureHydratedOptions): AgentSession {
  const fresh = createBlankSession(defaults);
  const nextSessions = [fresh, ...state.sessions];
  saveToStorageNow(nextSessions, fresh.id);
  updateSnapshot({ sessions: nextSessions, activeSessionId: fresh.id });
  return fresh;
}

/** 处理selectAI助教课堂实录。 */
export function selectAgentSession(sessionId: string): AgentSession | undefined {
  const found = state.sessions.find((s) => s.id === sessionId);
  if (!found) return undefined;
  try {
    localStorage.setItem(accountStorageKey(STORAGE_KEY_ACTIVE_ID), found.id);
  } catch {}
  updateSnapshot({ activeSessionId: found.id });
  return found;
}

/** 删除AI助教课堂实录。 */
export function deleteAgentSession(sessionId: string, fallbackDefaults?: EnsureHydratedOptions): void {
  const running = activeHandles.get(sessionId);
  if (running) {
    running.abort("user");
    activeHandles.delete(sessionId);
  }
  const filtered = state.sessions.filter((s) => s.id !== sessionId);
  if (filtered.length === 0) {
    const fresh = createBlankSession(fallbackDefaults);
    saveToStorageNow([fresh], fresh.id);
    updateSnapshot({ sessions: [fresh], activeSessionId: fresh.id });
    return;
  }
  const nextActive =
    state.activeSessionId === sessionId ? filtered[0].id : state.activeSessionId;
  saveToStorageNow(filtered, nextActive);
  updateSnapshot({ sessions: filtered, activeSessionId: nextActive });
}

/** 清空allAI助教课堂实录列表。 */
export function clearAllAgentSessions(defaults?: EnsureHydratedOptions): void {
  for (const [, handle] of activeHandles) {
    handle.abort("user");
  }
  activeHandles.clear();
  const initial = createBlankSession(defaults);
  saveToStorageNow([initial], initial.id);
  updateSnapshot({ sessions: [initial], activeSessionId: initial.id });
}

/** 更新AI助教课堂实录meta。 */
export function updateAgentSessionMeta(
  sessionId: string,
  patch: Partial<Pick<AgentSession, "courseId" | "courseName" | "discipline" | "model" | "reasoningLevel" | "title">>,
): void {
  if (!sessionId) return;
  let changed = false;
  const nextSessions = state.sessions.map((s) => {
    if (s.id !== sessionId) return s;
    changed = true;
    return { ...s, ...patch, updatedAt: Date.now() };
  });
  if (!changed) return;
  saveToStorageNow(nextSessions, state.activeSessionId);
  updateSnapshot({ sessions: nextSessions });
}

/** 处理markAI助教消息saved。 */
export function markAgentMessageSaved(
  answerId: string,
  saved: Pick<ChatMessage, "noteId" | "flashcardId">,
): void {
  const nextSessions = state.sessions.map((s) => ({
    ...s,
    messages: s.messages.map((m) => (m.id === answerId ? { ...m, ...saved } : m)),
  }));
  saveToStorageNow(nextSessions, state.activeSessionId);
  updateSnapshot({ sessions: nextSessions });
}

/** 停止AI助教课堂实录流式读取。 */
export function stopAgentSessionStream(sessionId: string): void {
  const handle = activeHandles.get(sessionId);
  if (handle) {
    handle.abort("user");
  }
}

/** 局部更新消息课堂实录。 */
function patchMessageInSession(
  sessionId: string,
  messageId: string,
  updater: (msg: ChatMessage) => ChatMessage,
  flushNow = false,
): void {
  const nextSessions = state.sessions.map((s) => {
    if (s.id !== sessionId) return s;
    return {
      ...s,
      messages: s.messages.map((m) => (m.id === messageId ? updater(m) : m)),
      updatedAt: Date.now(),
    };
  });
  state = {
    ...state,
    sessions: nextSessions,
    streamingSessionIds: Array.from(activeHandles.keys()),
  };
  if (flushNow) {
    saveToStorageNow(nextSessions, state.activeSessionId);
  } else {
    schedulePersist();
  }
  notify();
}

/** 启动AI助教对话流式读取。 */
export async function startAgentChatStream(input: StartAgentRunInput): Promise<void> {
  const targetSession = state.sessions.find((s) => s.id === input.sessionId);
  if (!targetSession || activeHandles.has(input.sessionId)) return;

  const trimmedQuestion = input.question.trim();
  if (!trimmedQuestion) return;

  const attached = [...(input.attachments || [])];
  const uidSuffix =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const userMsgId = `user_${uidSuffix}`;
  const assistantMsgId = `assist_${uidSuffix}`;
  const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const userMessage: ChatMessage = {
    id: userMsgId,
    role: "user",
    content: trimmedQuestion,
    attachments: attached.length > 0 ? attached : undefined,
    createdAt: nowStr,
  };

  const assistantPlaceholder: ChatMessage = {
    id: assistantMsgId,
    courseId: input.courseId,
    role: "assistant",
    content: "",
    steps: [],
    thinking: "",
    thinkingSeconds: 0,
    isStreaming: true,
    createdAt: nowStr,
  };

  const history = targetSession.messages
    .filter((m) => m.content && !m.error)
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content }));

  const nextSessions = state.sessions.map((s) => {
    if (s.id !== input.sessionId) return s;
    const nextTitle = s.title === "新对话" ? trimmedQuestion.slice(0, 16) : s.title;
    return {
      ...s,
      title: nextTitle,
      courseId: input.courseId,
      model: input.modelId || s.model,
      messages: [...s.messages, userMessage, assistantPlaceholder],
      updatedAt: Date.now(),
    };
  });

  saveToStorageNow(nextSessions, state.activeSessionId);
  updateSnapshot({ sessions: nextSessions });

  await runStreamIntoMessage({
    sessionId: input.sessionId,
    messageId: assistantMsgId,
    question: trimmedQuestion,
    history,
    input,
    attachmentIds: attached.map((a) => a.attachmentId),
  });
}

/** 处理continueAI助教对话流式读取。 */
export async function continueAgentChatStream(params: {
  sessionId: string;
  messageId: string;
  courseId: string | null;
  disciplineOverride: string;
  modelTier: "fast" | "reasoning";
  modelId?: string;
  providerId?: string;
  thinkingDepth: "off" | "standard" | "deep";
  reasoningEffort?: ReasoningEffortLevel;
  verbosity: "concise" | "standard" | "detailed";
  webSearch: boolean;
  memoryEnabled?: boolean;
  tutorMode: "direct" | "socratic";
}): Promise<void> {
  const session = state.sessions.find((s) => s.id === params.sessionId);
  if (!session || activeHandles.has(params.sessionId)) return;
  const idx = session.messages.findIndex((m) => m.id === params.messageId && m.role === "assistant");
  if (idx < 0) return;

  const targetMsg = session.messages[idx];
  const priorMessages = session.messages.slice(0, idx);
  const lastUser = [...priorMessages].reverse().find((m) => m.role === "user");
  const history = priorMessages
    .filter((m) => m.content && !m.error)
    .slice(-4)
    .map((m) => ({ role: m.role, content: m.content }));

  if (targetMsg.content.trim()) {
    history.push({ role: "assistant", content: targetMsg.content });
  }

  const tailSnippet = targetMsg.content.slice(-260);
  const continueQuestion = lastUser
    ? `请针对上述问题继续紧接前文断点输出剩余未完成内容（不要重复已输出部分）。前文末尾如下：\n${tailSnippet}`
    : `请紧接前文断点继续输出剩余内容（不要重复已输出部分）：\n${tailSnippet}`;

  patchMessageInSession(
    params.sessionId,
    params.messageId,
    (msg) => ({ ...msg, isStreaming: true, truncated: false, error: undefined }),
    true,
  );

  await runStreamIntoMessage({
    sessionId: params.sessionId,
    messageId: params.messageId,
    question: continueQuestion,
    history,
    input: {
      sessionId: params.sessionId,
      question: continueQuestion,
      courseId: params.courseId,
      disciplineOverride: params.disciplineOverride,
      modelTier: params.modelTier,
      modelId: params.modelId,
      providerId: params.providerId,
      thinkingDepth: params.thinkingDepth,
      reasoningEffort: params.reasoningEffort,
      verbosity: params.verbosity,
      webSearch: false,
      memoryEnabled: params.memoryEnabled ?? true,
      tutorMode: params.tutorMode,
    },
    attachmentIds: [],
  });
}

/** 执行流式读取into消息。 */
async function runStreamIntoMessage(ctx: {
  sessionId: string;
  messageId: string;
  question: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  input: StartAgentRunInput;
  attachmentIds: string[];
}): Promise<void> {
  const startTime = Date.now();
  let thinkingStopped = false;
  let pendingContentChars: string[] = [];
  let pendingThinkingChars: string[] = [];
  let streamEnded = false;
  let stopped = false;
  let drainTimer: ReturnType<typeof setTimeout> | number | null = null;
  let resolveDrain: (() => void) | null = null;
  const drainPromise = new Promise<void>((resolve) => {
    resolveDrain = resolve;
  });

  const cancelDrain = () => {
    if (drainTimer !== null) {
      if (typeof cancelAnimationFrame === "function" && typeof drainTimer === "number") {
        cancelAnimationFrame(drainTimer);
      } else {
        clearTimeout(drainTimer as ReturnType<typeof setTimeout>);
      }
      drainTimer = null;
    }
  };

  const finishDrainIfReady = () => {
    if (streamEnded && pendingContentChars.length === 0 && pendingThinkingChars.length === 0) {
      cancelDrain();
      resolveDrain?.();
    }
  };

  const scheduleDrain = () => {
    if (stopped || drainTimer !== null) return;
    const stepFrame = () => {
      drainTimer = null;
      if (stopped) {
        resolveDrain?.();
        return;
      }

      let thinkPiece = "";
      if (pendingThinkingChars.length > 0) {
        const tLen = pendingThinkingChars.length;
        const tStep = streamEnded
          ? Math.max(8, Math.ceil(tLen / 6))
          : tLen <= 20
            ? 2
            : tLen <= 80
              ? 4
              : Math.ceil(tLen / 18);
        thinkPiece = pendingThinkingChars.splice(0, tStep).join("");
      }

      let contentPiece = "";
      if (pendingContentChars.length > 0) {
        const cLen = pendingContentChars.length;
        const cStep = streamEnded
          ? Math.max(4, Math.ceil(cLen / 12))
          : cLen <= 14
            ? 1
            : cLen <= 48
              ? 2
              : cLen <= 140
                ? 4
                : Math.ceil(cLen / 24);
        contentPiece = pendingContentChars.splice(0, cStep).join("");
      }

      if (thinkPiece || contentPiece) {
        const elapsed = Math.round((Date.now() - startTime) / 100) / 10;
        const firstTokenNow = Boolean(contentPiece) && !thinkingStopped;
        if (firstTokenNow) thinkingStopped = true;
        patchMessageInSession(ctx.sessionId, ctx.messageId, (msg) => ({
          ...msg,
          ...(thinkPiece ? { thinking: (msg.thinking || "") + thinkPiece, thinkingSeconds: elapsed } : {}),
          ...(contentPiece
            ? {
                content: msg.content + contentPiece,
                ...(firstTokenNow && msg.thinking ? { thinkingSeconds: msg.thinkingSeconds || elapsed } : {}),
              }
            : {}),
        }));
      }

      if (pendingContentChars.length > 0 || pendingThinkingChars.length > 0) {
        scheduleDrain();
      } else {
        finishDrainIfReady();
      }
    };

    const isHidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (typeof requestAnimationFrame === "function" && !isHidden) {
      drainTimer = requestAnimationFrame(stepFrame);
    } else {
      drainTimer = setTimeout(stepFrame, 16);
    }
  };

  const stream = openEventStream(
    "/agent/chat/stream",
    {
      question: ctx.question,
      course_id: ctx.input.courseId,
      discipline_override: ctx.input.disciplineOverride,
      model_tier: ctx.input.modelTier,
      model_id: ctx.input.modelId,
      provider_id: ctx.input.providerId,
      thinking_depth: ctx.input.thinkingDepth,
      reasoning_effort: ctx.input.reasoningEffort,
      verbosity: ctx.input.verbosity,
      web_search: ctx.input.webSearch,
      memory_enabled: ctx.input.memoryEnabled ?? true,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      tutor_mode: ctx.input.tutorMode,
      attachment_ids: ctx.attachmentIds,
      history: ctx.history,
    },
    {
      firstChunkMs: 90000,
      interChunkMs: 60000,
      onEvent: (event) => {
        if (stopped) return;
        if (event.type === "agent_step" && typeof event.step === "string" && typeof event.label === "string") {
          patchMessageInSession(
            ctx.sessionId,
            ctx.messageId,
            (msg) => ({
              ...msg,
              steps: [
                ...(msg.steps || []),
                {
                  step: event.step as string,
                  label: event.label as string,
                  detail: typeof event.detail === "string" ? event.detail : undefined,
                },
              ],
            }),
            true,
          );
        } else if (event.type === "thinking" && typeof event.delta === "string") {
          pendingThinkingChars.push(...Array.from(event.delta));
          scheduleDrain();
        } else if (event.type === "token" && typeof event.delta === "string") {
          pendingContentChars.push(...Array.from(event.delta));
          scheduleDrain();
        } else if (event.type === "citation") {
          patchMessageInSession(ctx.sessionId, ctx.messageId, (msg) => ({
            ...msg,
            citations: [
              ...(msg.citations || []),
              {
                label: typeof event.evidenceId === "string" ? event.evidenceId : "E1",
                title: typeof event.sessionTitle === "string" ? event.sessionTitle : "课堂笔记",
                url: typeof event.url === "string" ? event.url : undefined,
                source: typeof event.source === "string" ? event.source : undefined,
              },
            ],
          }));
        }
      },
    },
  );

  activeHandles.set(ctx.sessionId, {
    abort: (reason) => {
      stopped = true;
      pendingContentChars = [];
      pendingThinkingChars = [];
      cancelDrain();
      resolveDrain?.();
      stream.abort(reason);
    },
  });
  updateSnapshot({});

  try {
    const result = await stream.done;
    streamEnded = true;
    if (result.kind === "done" && !stopped) {
      if (pendingContentChars.length > 0 || pendingThinkingChars.length > 0) {
        scheduleDrain();
        await Promise.race([
          drainPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 1100)),
        ]);
        if (!stopped && (pendingContentChars.length > 0 || pendingThinkingChars.length > 0)) {
          const restThink = pendingThinkingChars.splice(0).join("");
          const restContent = pendingContentChars.splice(0).join("");
          cancelDrain();
          patchMessageInSession(ctx.sessionId, ctx.messageId, (msg) => ({
            ...msg,
            ...(restThink ? { thinking: (msg.thinking || "") + restThink } : {}),
            ...(restContent ? { content: msg.content + restContent } : {}),
          }));
        }
      }
    } else {
      cancelDrain();
      if (!stopped && (pendingContentChars.length > 0 || pendingThinkingChars.length > 0)) {
        const restContent = pendingContentChars.splice(0).join("");
        if (restContent) {
          patchMessageInSession(ctx.sessionId, ctx.messageId, (msg) => ({
            ...msg,
            content: msg.content + restContent,
          }));
        }
      }
    }
    activeHandles.delete(ctx.sessionId);
    if (result.kind === "aborted") {
      patchMessageInSession(
        ctx.sessionId,
        ctx.messageId,
        (msg) => ({
          ...msg,
          isStreaming: false,
          truncated: msg.content.trim().length > 0,
        }),
        true,
      );
    } else if (result.kind === "error") {
      patchMessageInSession(
        ctx.sessionId,
        ctx.messageId,
        (msg) => ({
          ...msg,
          isStreaming: false,
          truncated: msg.content.trim().length > 0,
          error: result.message || "助教请求失败，请重试。",
        }),
        true,
      );
    } else {
      patchMessageInSession(
        ctx.sessionId,
        ctx.messageId,
        (msg) => ({
          ...msg,
          isStreaming: false,
          truncated: result.truncated === true,
          error: undefined,
        }),
        true,
      );
    }
  } catch {
    cancelDrain();
    activeHandles.delete(ctx.sessionId);
    patchMessageInSession(
      ctx.sessionId,
      ctx.messageId,
      (msg) => ({
        ...msg,
        isStreaming: false,
        truncated: msg.content.trim().length > 0,
        error: "助教请求失败，请检查后端连接后重试。",
      }),
      true,
    );
  }
}

/** 订阅AI助教runtime。 */
export function subscribeAgentRuntime(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 获取AI助教runtime板书抓拍。 */
export function getAgentRuntimeSnapshot(): AgentRuntimeSnapshot {
  return state;
}

/** 获取serverAI助教runtime板书抓拍。 */
export function getServerAgentRuntimeSnapshot(): AgentRuntimeSnapshot {
  return SERVER_SNAPSHOT;
}

/** React Hook：管理AI助教runtime状态与副作用。 */
export function useAgentRuntime(): AgentRuntimeSnapshot {
  return useSyncExternalStore(
    subscribeAgentRuntime,
    getAgentRuntimeSnapshot,
    getServerAgentRuntimeSnapshot,
  );
}
