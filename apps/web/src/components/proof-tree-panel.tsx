"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Volume2,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import { errorMessage, typedCall } from "@/lib/api";
import type { ProofTreeOut } from "@/lib/types";
import { cn, formatClock } from "@/lib/utils";

const THEOREM_TYPE_META = {
  axiom: { label: "公理 / 定义", badge: "border-indigo-200 bg-indigo-50 text-indigo-700", dot: "bg-indigo-500" },
  derivation: { label: "推导步骤", badge: "border-sky-200 bg-sky-50 text-sky-700", dot: "bg-sky-500" },
  boundary_condition: { label: "边界 / 条件", badge: "border-amber-200 bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  corollary: { label: "定理 / 推论", badge: "border-emerald-200 bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
} as const;

interface ProofTreePanelProps {
  sessionId: string;
  onJumpAudio?: (ms: number) => void;
  onSelectNote?: (noteId: string) => void;
}

/** UI 组件：渲染推导证明证明树panel界面与交互。 */
export function ProofTreePanel({
  sessionId,
  onJumpAudio,
  onSelectNote,
}: ProofTreePanelProps) {
  const [tree, setTree] = useState<ProofTreeOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTree = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await typedCall<ProofTreeOut>(
        `/sessions/${encodeURIComponent(sessionId)}/proof-tree`,
      );
      setTree(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  if (loading && !tree) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-stroke bg-surface/80 py-8 text-[12px] text-fg-subtle">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
        正在构建课堂推导证明树…
      </div>
    );
  }

  if (error) {
    return (
      <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
        证明树加载失败：{error}
      </p>
    );
  }

  if (!tree || tree.steps.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stroke bg-surface-muted/40 px-4 py-6 text-center text-[12px] text-fg-subtle">
        当前课堂尚无结构化推导节点，先点击「智能整理笔记」后即可生成推导证明树。
      </div>
    );
  }

  const verifiedCount = tree.steps.filter((s) => s.verified).length;
  const rigorPct = Math.round((tree.rigorScore || 0) * 100);

  return (
    <div
      data-testid="proof-tree-panel"
      className="space-y-3 rounded-2xl border border-primary/20 bg-surface-muted/35 p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke/50 pb-2.5">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-primary" />
          <h3 className="text-[13.5px] font-semibold text-fg">推导证明树</h3>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-primary">
            {tree.steps.length} 步
          </span>
          <span
            data-testid="proof-tree-rigor"
            className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700"
          >
            严谨度 {rigorPct}%
          </span>
          <span className="hidden rounded-full bg-surface px-2 py-0.5 font-mono text-[10.5px] text-fg-subtle sm:inline">
            已核对 {verifiedCount}/{tree.steps.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadTree()}
          className="inline-flex items-center gap-1 rounded-full border border-stroke bg-surface px-2.5 py-1 text-[11px] text-fg-muted hover:text-fg"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
          <span>刷新</span>
        </button>
      </div>

      <ol className="relative space-y-3 pl-5 before:absolute before:bottom-3 before:left-[9px] before:top-3 before:w-0.5 before:bg-stroke">
        {tree.steps.map((step) => {
          const meta = THEOREM_TYPE_META[step.theoremType] || THEOREM_TYPE_META.derivation;
          return (
            <li
              key={step.stepId}
              data-testid="proof-tree-step"
              className="relative rounded-2xl border border-stroke/70 bg-surface p-3 shadow-2xs"
            >
              <span
                className={cn(
                  "absolute -left-[16px] top-4 h-3 w-3 rounded-full ring-4 ring-canvas",
                  meta.dot,
                )}
              />
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-bold text-fg-subtle">
                    #{step.stepOrder}
                  </span>
                  <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.badge)}>
                    {meta.label}
                  </span>
                  <span className="text-[12.5px] font-semibold text-fg">{step.title}</span>
                </div>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 font-mono text-[10.5px] font-medium",
                    step.verified ? "text-emerald-600" : "text-amber-600",
                  )}
                >
                  {step.verified ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  <span>{Math.round(step.groundingConfidence * 100)}%</span>
                </span>
              </div>

              {step.latexFormula ? (
                <div className="mt-2 rounded-xl bg-surface-muted/60 px-3 py-1.5">
                  <KatexMarkdown
                    content={
                      step.latexFormula.includes("$")
                        ? step.latexFormula
                        : `$$${step.latexFormula}$$`
                    }
                    compact
                  />
                </div>
              ) : null}

              {step.explanation && step.explanation !== step.latexFormula ? (
                <p className="mt-1.5 text-[12px] leading-relaxed text-fg-muted">
                  {step.explanation}
                </p>
              ) : null}

              {step.assumptions.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <span className="text-[10.5px] text-fg-subtle">前提条件：</span>
                  {step.assumptions.map((asmp, idx) => (
                    <span
                      key={idx}
                      className="rounded-md border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 text-[10.5px] text-amber-800"
                    >
                      {asmp}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                {step.timestampStartMs !== null && step.timestampStartMs !== undefined && onJumpAudio ? (
                  <button
                    type="button"
                    onClick={() => onJumpAudio(step.timestampStartMs!)}
                    className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                  >
                    <Volume2 className="h-3 w-3" />
                    原声 {formatClock(step.timestampStartMs)}
                  </button>
                ) : null}
                {step.noteId && onSelectNote ? (
                  <button
                    type="button"
                    onClick={() => onSelectNote(step.noteId!)}
                    className="text-fg-subtle hover:text-primary hover:underline"
                  >
                    定位笔记块 →
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
