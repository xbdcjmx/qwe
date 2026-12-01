"use client";

import { accountStorageKey } from "@/lib/auth-session";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, HelpCircle, RefreshCw, Send, ShieldAlert, Square } from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import { useEventStream, type CitationRef } from "@/lib/sse";
import { cn, percent } from "@/lib/utils";

interface RagAnswerProps {
  courseId?: string | null;
  sessionId?: string | null;
  topK?: number;
  hasEvidence?: boolean;
  onEvidenceJump?: (citation: CitationRef) => void;
}

interface RagTurn {
  id: string;
  question: string;
  answer: string;
  thinking: string;
  citations: CitationRef[];
  phase: "done" | "error" | "aborted";
  errorCode?: string;
  message?: string;
  groundingRatio?: number;
  lowRelevance?: boolean;
  rankerUsed?: string;
  createdAt: number;
}

const GROUNDING_FAILURE = "CITATION_GROUNDING_FAILED";
const TURNS_KEY = "scholarpulse:rag:turns:v1";
const DRAFT_KEY = "scholarpulse:rag:draft";
const SCROLL_KEY = "scholarpulse:rag:scroll";
const MAX_TURNS = 6;

/** 加载turns。 */
function loadTurns(): RagTurn[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(accountStorageKey(TURNS_KEY)) || "[]") as RagTurn[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((turn) => turn && typeof turn.question === "string")
      .slice(-MAX_TURNS);
  } catch {
    return [];
  }
}

/** 加载草稿。 */
function loadDraft(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(accountStorageKey(DRAFT_KEY)) || "";
  } catch {
    return "";
  }
}

/** 处理turnid。 */
function turnId(question: string): string {
  return `${Date.now()}-${question.slice(0, 24)}`;
}

/** UI 组件：渲染raganswer界面与交互。 */
export function RagAnswer({
  courseId,
  sessionId,
  topK = 6,
  hasEvidence = true,
  onEvidenceJump,
}: RagAnswerProps) {
  const [question, setQuestion] = useState(loadDraft);
  const [submitted, setSubmitted] = useState<{ question: string; id: string } | null>(null);
  const [turns, setTurns] = useState<RagTurn[]>(loadTurns);
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const archivedRef = useRef<string | null>(null);

  const stream = useEventStream(
    submitted ? "/rag/query/stream" : null,
    submitted
      ? {
          question: submitted.question,
          courseId: courseId ?? null,
          sessionId: sessionId ?? null,
          topK,
        }
      : {},
    {},
  );

  const state = stream.state;
  const groundingFailed = state.errorCode === GROUNDING_FAILURE;
  const busy = state.phase === "connecting" || state.phase === "streaming";

  useEffect(() => {
    try {
      window.sessionStorage.setItem(accountStorageKey(DRAFT_KEY), question);
    } catch {
      /* 存储不可用时保留当前输入 */
    }
  }, [question]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(accountStorageKey(TURNS_KEY), JSON.stringify(turns.slice(-MAX_TURNS)));
    } catch {
      /* 存储不可用时仅保留当前会话内存 */
    }
  }, [turns]);

  // 终态归档一次：停止/失败也保留已接收正文，下一次提问不会覆盖历史。
  useEffect(() => {
    if (!submitted) return;
    if (state.phase !== "done" && state.phase !== "error" && state.phase !== "aborted") return;
    if (archivedRef.current === submitted.id) return;
    archivedRef.current = submitted.id;
    const turn: RagTurn = {
      id: submitted.id,
      question: submitted.question,
      answer: state.tokens,
      thinking: state.thinking,
      citations: state.citations,
      phase: state.phase,
      errorCode: state.errorCode,
      message: state.message,
      groundingRatio: state.groundingRatio,
      lowRelevance: state.warnings.some((warning) => warning.code === "LOW_RELEVANCE"),
      createdAt: Date.now(),
    };
    setTurns((previous) => [...previous, turn].slice(-MAX_TURNS));
    setSubmitted(null);
  }, [state, submitted]);

  // 从课堂引用跳转再返回时，恢复问答阅读位置。
  useEffect(() => {
    let frame = 0;
    let second = 0;
    try {
      const saved = Number(window.sessionStorage.getItem(accountStorageKey(SCROLL_KEY)));
      if (Number.isFinite(saved) && saved > 0) {
        frame = window.requestAnimationFrame(() => {
          second = window.requestAnimationFrame(() => {
            window.scrollTo({ top: saved, behavior: "auto" });
            window.sessionStorage.removeItem(accountStorageKey(SCROLL_KEY));
          });
        });
      }
    } catch {
      /* ignore */
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(second);
    };
  }, []);

  const askQuestion = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || !hasEvidence || busy) return;
    setUnresolved(null);
    archivedRef.current = null;
    setSubmitted({ question: trimmed, id: turnId(trimmed) });
  };

  const ask = () => askQuestion(question);

  const jump = (citation: CitationRef) => {
    const resolvable =
      citation.resolvable !== false &&
      (citation.audioStartMs !== null && citation.audioStartMs !== undefined
        ? true
        : citation.pptPageNum !== null && citation.pptPageNum !== undefined);
    if (!resolvable || !onEvidenceJump) {
      setUnresolved(citation.evidenceId);
      return;
    }
    setUnresolved(null);
    try {
      window.sessionStorage.setItem(accountStorageKey(SCROLL_KEY), String(window.scrollY));
    } catch {
      /* ignore */
    }
    onEvidenceJump(citation);
  };

  const renderCitations = (citations: CitationRef[]) =>
    citations.length > 0 ? (
      <div className="flex flex-wrap gap-1.5" data-testid="rag-citations">
        {citations.map((citation, index) => (
          <button
            key={`${citation.evidenceId}-${index}`}
            type="button"
            data-evidence-id={citation.evidenceId}
            data-testid="rag-citation"
            onClick={() => jump(citation)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-primary/25 bg-primary/8 px-2.5 font-mono text-[11px] text-primary hover:border-primary"
          >
            [E{index + 1}]
            {citation.pptPageNum
              ? ` 课件第 ${citation.pptPageNum} 页`
              : citation.audioStartMs !== null && citation.audioStartMs !== undefined
                ? ` ${Math.floor((citation.audioStartMs ?? 0) / 60000)}:${String(
                    Math.floor(((citation.audioStartMs ?? 0) % 60000) / 1000),
                  ).padStart(2, "0")}`
                : ""}
          </button>
        ))}
      </div>
    ) : null;

  const visibleTurns = useMemo(() => turns.slice(-MAX_TURNS), [turns]);

  return (
    <section className="card p-4 sm:p-5" data-testid="rag-answer">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-lg font-semibold">可验证问答</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[10px] text-success">
          <ShieldAlert className="h-3 w-3" />
          每条结论带引用
        </span>
      </div>

      {hasEvidence ? (
        <>
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onFocus={(event) => {
              if (!window.matchMedia("(min-width: 1024px)").matches) {
                event.currentTarget.scrollIntoView({
                  block: "center",
                  behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "auto"
                    : "smooth",
                });
              }
            }}
            rows={3}
            data-testid="rag-question"
            placeholder="针对已编译笔记提问，例如：为什么梯度方向是最速上升方向？"
            className="mt-3 w-full rounded-xl border border-stroke bg-surface p-3 text-[15px] leading-6 outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="rag-submit"
              onClick={ask}
              disabled={busy || !question.trim()}
              className="btn-primary !min-h-[48px] !px-4 !text-[13px] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
              {busy ? "生成中…" : "提问并取回引用"}
            </button>
            {busy ? (
              <button
                type="button"
                data-testid="rag-stop"
                onClick={stream.abort}
                className="btn-ghost !min-h-[48px] !px-3 !text-[13px]"
              >
                <Square className="h-3.5 w-3.5" />
                停止
              </button>
            ) : null}
            <span className="font-mono text-[10px] text-fg-subtle" data-testid="rag-state">
              {state.phase === "streaming"
                ? "回答中"
                : state.phase === "connecting"
                  ? "连接中"
                  : state.phase === "done"
                    ? "完成"
                    : state.phase === "error"
                      ? "异常"
                      : ""}
            </span>
          </div>
        </>
      ) : (
        <p
          className="mt-3 rounded-xl border border-dashed border-stroke px-4 py-6 text-center text-[12px] text-fg-subtle"
          data-testid="rag-no-evidence"
        >
          作用域内还没有带证据的笔记。请先完成采集与编译，再发起问答。
        </p>
      )}

      {unresolved ? (
        <p
          className="mt-2 inline-flex min-h-[32px] items-center gap-1 rounded-full bg-danger/10 px-2.5 text-[11px] text-danger"
          data-testid="rag-unresolved"
        >
          <AlertTriangle className="h-3 w-3" />
          证据缺失：{unresolved}
        </p>
      ) : null}

      {visibleTurns.length > 0 ? (
        <div className="mt-4 space-y-3" data-testid="rag-history">
          <p className="label">问答历史（本次会话）</p>
          {visibleTurns.map((turn) => {
            const failed = turn.errorCode === GROUNDING_FAILURE;
            return (
              <article
                key={turn.id}
                className="rounded-xl border border-stroke/70 bg-surface/80 px-3 py-2.5"
              >
                <p className="break-words text-[14px] font-medium text-fg">问：{turn.question}</p>
                {renderCitations(turn.citations)}
                {failed ? (
                  <div
                    className="mt-2 rounded-xl border border-danger/25 bg-danger/10 px-4 py-3 text-[12px] text-danger"
                    data-testid="rag-grounding-card"
                  >
                    <p className="font-medium">证据不足：无法生成可验证回答</p>
                    <p className="mt-1 text-[11px] text-danger/80">
                      后端返回 {GROUNDING_FAILURE}，已拒绝展示未接地的答案正文。
                    </p>
                    <button
                      type="button"
                      data-testid="rag-retry"
                      onClick={() => askQuestion(turn.question)}
                      className="btn-ghost mt-2 !min-h-[36px] !px-3 !text-[12px]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      重试
                    </button>
                  </div>
                ) : (
                  <div className="mt-2">
                    {turn.answer ? (
                      <KatexMarkdown content={turn.answer} />
                    ) : (
                      <p className="text-[12px] text-fg-subtle">
                        {turn.phase === "aborted"
                          ? "已停止；没有已接收的正文。"
                          : "未收到正文。"}
                      </p>
                    )}
                  </div>
                )}
                {turn.phase === "aborted" ? (
                  <p className="mt-1 text-[11px] text-fg-subtle">已停止，保留已接收内容。</p>
                ) : null}
                {turn.phase === "error" && !failed ? (
                  <p className="mt-1 text-[11px] text-danger">
                    {turn.errorCode ?? "ERROR"} · {turn.message ?? "回答中断，可重试。"}
                  </p>
                ) : null}
                {turn.groundingRatio !== undefined && !failed ? (
                  <p className="mt-1 font-mono text-[10px] text-fg-subtle">
                    依据覆盖率 {percent(turn.groundingRatio)}
                  </p>
                ) : null}
                {turn.lowRelevance ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-danger">
                    <HelpCircle className="h-3 w-3" />
                    低相关告警
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}

      {state.warnings.length > 0 ? (
        <div className="mt-3 space-y-1 rounded-lg bg-danger/10 px-3 py-2" data-testid="rag-warnings">
          {state.warnings.map((warning) => (
            <p key={`${warning.code}-${warning.message}`} className="text-[11px] text-danger">
              {warning.code} · {warning.message}
            </p>
          ))}
        </div>
      ) : null}

      {submitted && groundingFailed ? (
        <div
          className="mt-3 rounded-xl border border-danger/25 bg-danger/10 px-4 py-3 text-[12px] text-danger"
          data-testid="rag-grounding-card"
        >
          <p className="font-medium">暂未在课堂记录中找到足够依据</p>
          <p className="mt-1 text-[11px] text-danger/80">
            为避免凭空编造，系统已拦截缺少课堂原话或板书支撑的回答。
          </p>
          <button
            type="button"
            data-testid="rag-retry"
            onClick={ask}
            className="btn-ghost mt-2 !min-h-[40px] !px-3 !text-[12px]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      ) : null}

      {submitted ? (
        <div className="mt-4 space-y-3">
          <details
            className="rounded-xl border border-stroke/70 bg-surface/80 px-3 py-2"
            data-testid="rag-thinking-details"
          >
            <summary className="cursor-pointer text-[12px] text-fg-muted">思考过程（默认收起）</summary>
            <div
              className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-5 text-fg-muted"
              data-testid="rag-thinking"
            >
              {state.thinking || "（暂无思考增量）"}
            </div>
          </details>

          {renderCitations(state.citations)}

          {!groundingFailed ? (
            <div
              className="min-w-0 rounded-xl border border-stroke/70 bg-surface px-3 py-2"
              data-testid="rag-answer-body"
            >
              {state.tokens ? (
                <KatexMarkdown
                  content={state.tokens}
                  compact
                  streaming={state.phase === "streaming" || state.phase === "connecting"}
                />
              ) : (
                <p className="text-[12px] text-fg-subtle">
                  {state.phase === "error" ? "回答中断，可重试；已接收内容会保留。" : "正在等待正文增量…"}
                </p>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-fg-subtle">
            <span data-testid="rag-ranker">检索排序 {state.latencyMs !== undefined ? "已完成" : "进行中"}</span>
            <span data-testid="rag-grounding">
              {state.groundingRatio !== undefined
                ? `依据覆盖率 ${percent(state.groundingRatio)}`
                : "等待匹配课堂依据"}
            </span>
            {state.usage ? (
              <span data-testid="rag-usage">
                tokens {state.usage.promptTokens + state.usage.completionTokens}
              </span>
            ) : null}
            {state.latencyMs !== undefined ? <span>{Math.round(state.latencyMs)}ms</span> : null}
          </div>

          {state.errorCode && !groundingFailed ? (
            <p className={cn("text-[11px] text-danger")} data-testid="rag-error">
              {state.errorCode} · {state.message}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}