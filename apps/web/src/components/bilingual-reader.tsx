"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  Check,
  Languages,
  Loader2,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import {
  createCourseTerm,
  defineAcademicTerm,
  errorMessage,
  translateBilingual,
} from "@/lib/api";
import type {
  BilingualTranslateOut,
  Course,
  TermDefineOut,
} from "@/lib/types";
import { cn } from "@/lib/utils";

interface BilingualReaderProps {
  blocks?: string[];
  markdown?: string;
  courseId?: string | null;
  courseName?: string | null;
  courses?: Course[];
  className?: string;
}

const TERM_CHIP_RE = /\b([A-Za-z][A-Za-z-]{3,24}(?:\s+[A-Za-z][A-Za-z-]{2,20})?)\b/g;
const STOP_WORDS = new Set([
  "this", "that", "with", "from", "have", "were", "been", "into", "when", "then",
  "where", "which", "there", "their", "these", "those", "about", "after", "before",
  "should", "could", "would", "given", "where", "using", "based", "theorem", "proof",
  "definition", "example", "summary", "section", "chapter", "slide", "page", "equation",
  "satisfies", "implies", "therefore", "nonzero", "for", "and", "the",
]);

/** 提取candidate专业词库。 */
function extractCandidateTerms(texts: string[]): string[] {
  const joined = texts.join("\n").replace(/\$\$[\s\S]+?\$\$|\$[^\n$]+?\$/g, " ");
  const seen = new Set<string>();
  const out: string[] = [];
  const matches = joined.matchAll(TERM_CHIP_RE);
  for (const m of matches) {
    const raw = m[1].trim();
    const low = raw.toLowerCase();
    const words = low.split(/\s+/);
    if (words.every((w) => STOP_WORDS.has(w))) continue;
    if (raw.length < 4 || raw.length > 32) continue;
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(raw);
    if (out.length >= 10) break;
  }
  return out;
}

/** UI 组件：渲染双语阅读reader界面与交互。 */
export function BilingualReader({
  blocks,
  markdown,
  courseId,
  courseName,
  courses = [],
  className,
}: BilingualReaderProps) {
  const [targetLang, setTargetLang] = useState<"auto" | "zh" | "en">("auto");
  const [result, setResult] = useState<BilingualTranslateOut | null>(null);
  const [hasRequestedTranslate, setHasRequestedTranslate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 划词释义 & 词库沉淀状态
  const [selectedText, setSelectedText] = useState("");
  const [selectedContext, setSelectedContext] = useState("");
  const [manualTermInput, setManualTermInput] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [termResult, setTermResult] = useState<TermDefineOut | null>(null);
  const [termError, setTermError] = useState<string | null>(null);
  const [saveCourseId, setSaveCourseId] = useState(courseId || courses[0]?.id || "");
  const [savingTerm, setSavingTerm] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    if (courseId) setSaveCourseId(courseId);
    else if (!saveCourseId && courses[0]?.id) setSaveCourseId(courses[0].id);
  }, [courseId, courses, saveCourseId]);

  const effectiveBlocks = useMemo(() => {
    if (blocks && blocks.length > 0) return blocks.filter((b) => b.trim()).slice(0, 30);
    if (markdown && markdown.trim()) {
      return markdown
        .trim()
        .split(/\n{2,}/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);
    }
    return [];
  }, [blocks, markdown]);

  const candidateTerms = useMemo(
    () => extractCandidateTerms(effectiveBlocks),
    [effectiveBlocks],
  );

  const runTranslate = useCallback(async () => {
    if (effectiveBlocks.length === 0) return;
    setHasRequestedTranslate(true);
    setLoading(true);
    setError(null);
    try {
      const data = await translateBilingual({
        blocks: effectiveBlocks,
        courseName: courseName || null,
        targetLang,
      });
      setResult(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, [courseName, effectiveBlocks, targetLang]);

  // 仅当内容较短（<=5 段）或用户已手动启动翻译时才自动触发，避免误点大型课件直接消耗 30 页 Token
  useEffect(() => {
    if (effectiveBlocks.length > 0 && (effectiveBlocks.length <= 5 || hasRequestedTranslate)) {
      void runTranslate();
    }
  }, [effectiveBlocks.length, hasRequestedTranslate, runTranslate]);

  /** 监听双语阅读区划词选中事件，提取待查术语并定位浮层。 */
  function handleSelectionCapture() {
    if (typeof window === "undefined") return;
    const sel = window.getSelection();
    const raw = sel?.toString().trim() || "";
    if (raw.length >= 2 && raw.length <= 64) {
      setSelectedText(raw);
      const anchorText = sel?.anchorNode?.textContent?.trim() || "";
      setSelectedContext(anchorText.slice(0, 320));
    }
  }

  /** 调用 AI 术语解释接口查询当前划选或输入的学术词汇。 */
  async function handleLookupTerm(termToLookup: string, ctx?: string) {
    const clean = termToLookup.trim();
    if (!clean || lookupLoading) return;
    setLookupLoading(true);
    setTermError(null);
    setSavedSuccess(false);
    try {
      const data = await defineAcademicTerm({
        term: clean,
        contextSentence: ctx || selectedContext || effectiveBlocks[0]?.slice(0, 260) || null,
        courseId: saveCourseId || courseId || null,
        courseName: courseName || null,
      });
      setTermResult(data);
      setSelectedText("");
    } catch (caught) {
      setTermError(errorMessage(caught).message);
    } finally {
      setLookupLoading(false);
    }
  }

  /** 将查询得到的双语学术术语释义一键存入课程术语库。 */
  async function handleSaveToGlossary() {
    if (!termResult || savingTerm) return;
    const targetCid = saveCourseId || courseId;
    if (!targetCid) {
      setTermError("请先在下方选择要沉淀的目标课程。");
      return;
    }
    setSavingTerm(true);
    setTermError(null);
    try {
      await createCourseTerm(targetCid, {
        canonicalTerm: termResult.canonicalTerm,
        aliases: termResult.aliases,
        definitionMd: termResult.definitionMd,
      });
      setSavedSuccess(true);
      setTermResult((prev) => (prev ? { ...prev, alreadyInGlossary: true } : prev));
    } catch (caught) {
      setTermError(errorMessage(caught).message);
    } finally {
      setSavingTerm(false);
    }
  }

  if (effectiveBlocks.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-8 text-center text-[12.5px] text-fg-subtle">
        当前内容暂无可对照的文本段落。
      </div>
    );
  }

  return (
    <div data-testid="bilingual-reader" className={cn("space-y-3", className)}>
      {/* 顶部控制栏：方向切换 + 公式保护徽标 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/75 bg-white/75 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Languages className="h-4 w-4 text-primary" />
          <span className="text-[12.5px] font-semibold text-fg">公式保护双语对照</span>
          {result && result.formulaCount > 0 ? (
            <span
              data-testid="bilingual-formula-badge"
              className="rounded-full bg-violet-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-violet-700"
            >
              已保护 {result.formulaCount} 处公式
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1 rounded-full bg-slate-100/80 p-0.5 text-[11px]">
          {(
            [
              { id: "auto", label: "自动" },
              { id: "zh", label: "译为中文" },
              { id: "en", label: "译为英文" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTargetLang(opt.id)}
              className={cn(
                "rounded-full px-2.5 py-0.5 font-medium transition",
                targetLang === opt.id
                  ? "bg-white text-primary shadow-2xs"
                  : "text-fg-subtle hover:text-fg",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 划词/一键术语释义条（兼容桌面划词 + 手机一键点选） */}
      <div className="rounded-2xl border border-sky-200/70 bg-sky-50/60 p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleLookupTerm(manualTermInput);
          }}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              data-testid="bilingual-term-input"
              value={manualTermInput}
              onChange={(e) => setManualTermInput(e.target.value)}
              placeholder="选中下方任意术语，或输入英文/专业词查释义…"
              className="min-h-[34px] w-full rounded-xl border border-white/80 bg-white/90 pl-8 pr-3 text-[12px] text-fg outline-none focus:border-primary"
            />
          </div>
          <button
            type="button"
            data-testid="bilingual-term-lookup-btn"
            disabled={!manualTermInput.trim() || lookupLoading}
            onClick={() => void handleLookupTerm(manualTermInput)}
            className="liquid-glass-primary inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl px-3 text-[12px] font-medium disabled:opacity-50"
          >
            {lookupLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>专业释义</span>
          </button>
        </form>

        {/* 划词即时浮条 */}
        {selectedText ? (
          <div
            data-testid="bilingual-selection-bar"
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-white px-3 py-2 text-[12px] shadow-xs"
          >
            <span className="truncate text-fg">
              已划选：<strong className="text-primary">「{selectedText}」</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="bilingual-selection-define-btn"
                onClick={() => void handleLookupTerm(selectedText, selectedContext)}
                className="liquid-glass-primary inline-flex min-h-[28px] items-center gap-1 rounded-full px-3 text-[11px] font-medium"
              >
                <BookMarked className="h-3 w-3" />
                <span>查专业释义并入词库</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedText("")}
                className="rounded-md p-1 text-fg-subtle hover:text-fg"
                aria-label="关闭划词条"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {/* 自动识别英文学术术语快捷芯片（手机端无需艰难拖动选区） */}
        {candidateTerms.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="bilingual-term-chips">
            <span className="text-[10.5px] font-medium text-fg-subtle">点选划词：</span>
            {candidateTerms.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setManualTermInput(term);
                  void handleLookupTerm(term);
                }}
                className="rounded-full border border-white/80 bg-white/85 px-2.5 py-0.5 text-[11px] font-medium text-fg hover:border-primary/40 hover:text-primary"
              >
                {term}
              </button>
            ))}
          </div>
        ) : null}

        {termError ? (
          <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11.5px] text-rose-700">
            {termError}
          </p>
        ) : null}

        {/* 术语释义卡片 + 一键沉淀进课程词库 */}
        {termResult ? (
          <div
            data-testid="bilingual-term-popover"
            className="mt-2.5 space-y-2 rounded-2xl border border-primary/25 bg-white p-3.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[14px] font-semibold text-fg">
                    {termResult.canonicalTerm}
                  </span>
                  {termResult.englishTerm && termResult.englishTerm !== termResult.canonicalTerm ? (
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                      {termResult.englishTerm}
                    </span>
                  ) : null}
                  {termResult.phonetic ? (
                    <span className="font-mono text-[11px] text-fg-subtle">
                      {termResult.phonetic}
                    </span>
                  ) : null}
                  {termResult.domainTag ? (
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                      {termResult.domainTag}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[11.5px] text-fg-subtle">{termResult.conciseZh}</p>
              </div>
              <button
                type="button"
                onClick={() => setTermResult(null)}
                className="rounded-md p-1 text-fg-subtle hover:text-fg"
                aria-label="关闭术语释义"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50/80 p-2.5 text-[12px] text-fg">
              <KatexMarkdown content={termResult.definitionMd} compact />
            </div>

            {/* 若未指定 courseId，提供轻量课程胶囊选择 */}
            {!courseId && courses.length > 0 ? (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="shrink-0 text-[10.5px] text-fg-subtle">存入课程：</span>
                {courses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSaveCourseId(c.id)}
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                      saveCourseId === c.id
                        ? "liquid-glass-primary"
                        : "bg-slate-100 text-fg-muted hover:text-fg",
                    )}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              {savedSuccess || termResult.alreadyInGlossary ? (
                <span
                  data-testid="bilingual-term-saved-badge"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{savedSuccess ? "已一键沉淀进课程词库！" : "已在当前课程词库中"}</span>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="bilingual-save-term-btn"
                  disabled={savingTerm || !(saveCourseId || courseId)}
                  onClick={() => void handleSaveToGlossary()}
                  className="liquid-glass-primary inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium disabled:opacity-50"
                >
                  {savingTerm ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>一键沉淀进课程词库</span>
                </button>
              )}
              {(saveCourseId || courseId) ? (
                <Link
                  href={`/terms?courseId=${encodeURIComponent(saveCourseId || courseId || "")}`}
                  className="text-[11.5px] font-medium text-primary hover:underline"
                >
                  打开专业词库 →
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
          {error}
        </p>
      ) : null}

      {/* 双语逐段对照正文（保留全部 LaTeX 公式原样渲染） */}
      {loading ? (
        <div className="flex items-center justify-center py-10 text-[12.5px] text-fg-subtle">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
          正在保留公式生成学术双语对照…
        </div>
      ) : !result && effectiveBlocks.length > 5 ? (
        <div className="rounded-2xl border border-dashed border-stroke bg-surface-muted/40 px-4 py-8 text-center">
          <Languages className="mx-auto h-7 w-7 text-primary/70" />
          <p className="mt-2 text-[13.5px] font-medium text-fg">
            共检测到 {effectiveBlocks.length} 段 / 页课件内容
          </p>
          <p className="mt-1 text-[11.5px] text-fg-subtle">
            为避免打开标签就自动消耗大量 AI 额度，请确认后再开始批量双语对照翻译。
          </p>
          <button
            type="button"
            onClick={() => void runTranslate()}
            className="liquid-glass-primary mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>开始 AI 双语对照翻译（{effectiveBlocks.length} 段）</span>
          </button>
        </div>
      ) : (
        <div
          onMouseUp={handleSelectionCapture}
          onTouchEnd={handleSelectionCapture}
          className="space-y-2.5"
          data-testid="bilingual-pairs-list"
        >
          {(result?.pairs ?? []).map((pair) => (
            <div
              key={pair.index}
              data-testid="bilingual-pair"
              className="grid gap-2.5 rounded-2xl border border-white/75 bg-white/75 p-3 lg:grid-cols-2"
            >
              <div className="min-w-0">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                  原文 · 段落 {pair.index + 1}
                </p>
                <KatexMarkdown content={pair.sourceMd} compact />
              </div>
              <div className="min-w-0 border-t border-stroke/50 pt-2 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
                  {result?.targetLang === "zh" ? "中文学术对照" : "Academic English"}
                </p>
                <KatexMarkdown content={pair.translatedMd} compact />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
