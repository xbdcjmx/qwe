"use client";

import { useState } from "react";
import {
  CheckCircle2,
  EyeOff,
  GraduationCap,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import {
  errorMessage,
  generateMasteryVariant,
  submitMasteryVariant,
} from "@/lib/api";
import type { MasteryCheckOut } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MasteryCheckCardProps {
  sourceProblemMd: string;
  firstErrorStep?: string | null;
  conceptLabel?: string | null;
  courseId?: string | null;
  sessionId?: string | null;
  noteBlockId?: string | null;
  /** Called immediately when the user starts the hint-free variant check so the parent hides prior hints */
  onHintsHiddenChange?: (hidden: boolean) => void;
  /** Called after submission so parent weakness profile / review stats can refresh */
  onCompleted?: (result: MasteryCheckOut) => void;
  autoStart?: boolean;
  className?: string;
}

/** UI 组件：渲染掌握度检验检查卡片界面与交互。 */
export function MasteryCheckCard({
  sourceProblemMd,
  firstErrorStep,
  conceptLabel,
  courseId,
  sessionId,
  noteBlockId,
  onHintsHiddenChange,
  onCompleted,
  className,
}: MasteryCheckCardProps) {
  const [check, setCheck] = useState<MasteryCheckOut | null>(null);
  const [answer, setAnswer] = useState("");
  const [autoFlashcard, setAutoFlashcard] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** 请求 AI 基于目标知识点生成一道新的变式迁移自测题。 */
  async function handleStartVariant() {
    const src = sourceProblemMd.trim();
    if (!src || generating) return;
    setGenerating(true);
    setError(null);
    setAnswer("");
    onHintsHiddenChange?.(true);
    try {
      const created = await generateMasteryVariant({
        sourceProblemMd: src,
        firstErrorStep: firstErrorStep || null,
        conceptLabel: conceptLabel || null,
        courseId: courseId || null,
        sessionId: sessionId || null,
        noteBlockId: noteBlockId || null,
      });
      setCheck(created);
    } catch (caught) {
      setError(errorMessage(caught).message);
      onHintsHiddenChange?.(false);
    } finally {
      setGenerating(false);
    }
  }

  /** 提交用户的变式自测作答并展示 AI 批改反馈与掌握度结论。 */
  async function handleSubmit() {
    if (!check || !answer.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const graded = await submitMasteryVariant(check.id, {
        studentAnswerMd: answer.trim(),
        createFlashcardOnFail: autoFlashcard,
      });
      setCheck(graded);
      onCompleted?.(graded);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="mastery-check-card"
      className={cn(
        "rounded-2xl border border-primary/25 bg-gradient-to-br from-sky-50/85 via-white/85 to-indigo-50/75 p-3.5 dark:border-primary/30 dark:from-sky-950/45 dark:via-surface dark:to-indigo-950/45 sm:p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-primary/12 text-primary">
            <GraduationCap className="h-4 w-4" />
          </span>
          <div>
            <h4 className="text-[13.5px] font-semibold text-fg">“学会了吗”独立掌握检验</h4>
            <p className="text-[11px] text-fg-subtle">
              隐藏全部提示，做一道同构变式题验证是否真正独立掌握
            </p>
          </div>
        </div>
        {!check ? (
          <button
            type="button"
            data-testid="mastery-start-btn"
            disabled={generating || !sourceProblemMd.trim()}
            onClick={() => void handleStartVariant()}
            className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-50"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{generating ? "正在生成同构变式题…" : "隐藏提示 · 出变式检验"}</span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="mastery-regenerate-btn"
            disabled={generating}
            onClick={() => void handleStartVariant()}
            className="liquid-glass-action !min-h-[30px] !rounded-full !px-2.5 !text-[11px]"
          >
            <RefreshCw className={cn("h-3 w-3", generating && "animate-spin")} />
            <span>换一道变式</span>
          </button>
        )}
      </div>

      {error ? (
        <p className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/45 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {check ? (
        <div className="mt-3 space-y-3">
          {/* 隐藏提示锁状态栏 */}
          <div
            data-testid="mastery-hints-hidden-badge"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/75 px-3 py-1.5 text-[11.5px] text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-950/50 dark:text-indigo-200"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
              <span>辅导提示已隐藏 · 请独立完成变式作答</span>
            </span>
            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 dark:bg-white/10 dark:text-indigo-200">
              考点：{check.conceptLabel}
            </span>
          </div>

          {/* 变式题干 */}
          <div
            data-testid="mastery-variant-question"
            className="rounded-xl border border-white/80 bg-white/85 p-3 text-[13px] text-fg shadow-2xs dark:border-white/10 dark:bg-surface-muted/85"
          >
            <KatexMarkdown content={check.variantQuestionMd} compact />
          </div>

          {/* 作答区（待提交状态） */}
          {check.status === "pending" ? (
            <div className="space-y-2.5">
              <textarea
                data-testid="mastery-answer-input"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                rows={4}
                placeholder="独立写出你的关键推导步骤与最终结论（支持 $...$ LaTeX 公式）…"
                className="w-full rounded-xl border border-stroke bg-white/90 px-3 py-2.5 text-[13px] leading-relaxed text-fg outline-none focus:border-primary dark:bg-surface-muted/90"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-fg-subtle">
                  <input
                    type="checkbox"
                    checked={autoFlashcard}
                    onChange={(e) => setAutoFlashcard(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-stroke text-primary"
                  />
                  <span>若未掌握自动生成薄弱点闪卡</span>
                </label>
                <button
                  type="button"
                  data-testid="mastery-submit-btn"
                  disabled={!answer.trim() || submitting}
                  onClick={() => void handleSubmit()}
                  className="liquid-glass-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{submitting ? "判题核验中…" : "提交独立作答"}</span>
                </button>
              </div>
            </div>
          ) : (
            /* 判题结果区 */
            <div
              data-testid="mastery-result-panel"
              className={cn(
                "space-y-2.5 rounded-xl border p-3.5",
                check.status === "mastered"
                  ? "border-emerald-300/80 bg-emerald-50/80 dark:border-emerald-500/35 dark:bg-emerald-950/45"
                  : "border-amber-300/80 bg-amber-50/80 dark:border-amber-500/35 dark:bg-amber-950/45",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  data-testid="mastery-verdict"
                  className={cn(
                    "inline-flex items-center gap-1.5 text-[13.5px] font-semibold",
                    check.status === "mastered"
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-amber-800 dark:text-amber-300",
                  )}
                >
                  {check.status === "mastered" ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>已真正独立掌握！</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4" />
                      <span>暂未完全掌握 · 已记入个人薄弱点画像</span>
                    </>
                  )}
                </span>
                <span className="rounded-full bg-white/85 px-2.5 py-0.5 font-mono text-[12px] font-semibold text-fg dark:bg-white/10">
                  得分 {Math.round(check.score)} / 100
                </span>
              </div>

              <div className="text-[12.5px] leading-relaxed text-fg">
                <KatexMarkdown content={check.feedbackMd} compact />
              </div>

              {check.errorTags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {check.errorTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-amber-300/70 bg-white/80 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:border-amber-500/35 dark:bg-white/10 dark:text-amber-200"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              {check.createdFlashcardId ? (
                <p className="inline-flex items-center gap-1.5 rounded-lg bg-white/85 px-2.5 py-1 text-[11px] font-medium text-teal-700 dark:bg-white/10 dark:text-teal-300">
                  <Layers className="h-3.5 w-3.5" />
                  <span>已自动加入薄弱点复习闪卡队列</span>
                </p>
              ) : null}

              {check.referenceAnswerMd ? (
                <details className="rounded-xl border border-white/75 bg-white/80 p-2.5 text-[12px] dark:border-white/10 dark:bg-surface-muted/80">
                  <summary className="cursor-pointer font-medium text-primary">
                    展开变式参考解答与判分要点
                  </summary>
                  <div className="mt-2 border-t border-stroke/40 pt-2 text-fg">
                    <KatexMarkdown content={check.referenceAnswerMd} compact />
                  </div>
                </details>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onHintsHiddenChange?.(false)}
                  className="text-[11.5px] font-medium text-fg-subtle hover:text-fg"
                >
                  恢复查看原辅导提示
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
