"use client";

import { useState } from "react";
import { CheckCircle2, Download, FileCode2, Layers, Loader2 } from "lucide-react";

import { Dialog } from "@/components/ui/dialog";
import { exportAnkiApkg, exportObsidianVault } from "@/lib/export-service";
import { cn } from "@/lib/utils";

interface InteropExportDialogProps {
  open: boolean;
  onClose: () => void;
  courseId?: string | null;
  courseName?: string;
}

/** UI 组件：渲染interop导出弹窗界面与交互。 */
export function InteropExportDialog({
  open,
  onClose,
  courseId,
  courseName,
}: InteropExportDialogProps) {
  const [includeFlashcards, setIncludeFlashcards] = useState(true);
  const [includeTerms, setIncludeTerms] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [busy, setBusy] = useState<"anki" | "obsidian" | null>(null);
  const [status, setStatus] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  const scopeLabel = courseId && courseId !== "all" && courseName ? `《${courseName}》` : "当前全部活跃课程";

  /** 按所选范围导出兼容 Obsidian 双向链接语法的 Markdown 压缩包。 */
  async function handleExportObsidian() {
    if (busy) return;
    setBusy("obsidian");
    setStatus(null);
    const outcome = await exportObsidianVault({
      courseId: courseId && courseId !== "all" ? courseId : undefined,
      courseName: courseId && courseId !== "all" ? courseName : "Vault",
      includeFlashcards,
      includeTerms,
      includeArchived,
    });
    if (outcome.status === "web" || outcome.status === "shared") {
      setStatus({
        tone: "ok",
        text: "Obsidian 知识库 ZIP 已开始导出，解压后在 Obsidian 选择「打开本地仓库」即可浏览双链与公式。",
      });
    } else if (outcome.status === "cancelled") {
      setStatus({ tone: "ok", text: "已取消分享，可随时再次导出。" });
    } else {
      setStatus({ tone: "warn", text: outcome.message });
    }
    setBusy(null);
  }

  /** 按所选课程或范围导出可直接导入 Anki 的 .apkg 牌组文件。 */
  async function handleExportAnki() {
    if (busy) return;
    setBusy("anki");
    setStatus(null);
    const outcome = await exportAnkiApkg({
      courseId: courseId && courseId !== "all" ? courseId : undefined,
      courseName: courseId && courseId !== "all" ? courseName : "all",
      includeArchived,
    });
    if (outcome.status === "web" || outcome.status === "shared") {
      setStatus({
        tone: "ok",
        text: "Anki 牌组包（.apkg）已开始导出，双击或在 AnkiDroid/Anki 桌面端导入即可按课程分牌组复习。",
      });
    } else if (outcome.status === "cancelled") {
      setStatus({ tone: "ok", text: "已取消分享，可随时再次导出。" });
    } else {
      setStatus({ tone: "warn", text: outcome.message });
    }
    setBusy(null);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      placement="bottom"
      testId="export-interop-dialog"
      title="导出到 Anki / Obsidian"
      description={`导出范围：${scopeLabel} · 原生兼容公式、双链与分级牌组`}
    >
      <div className="space-y-3.5 pt-3">
        {/* 1. Obsidian Vault ZIP 卡片 */}
        <div className="rounded-2xl border border-violet-500/20 bg-violet-500/6 p-3.5 dark:border-violet-400/25 dark:bg-violet-500/12">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
              <FileCode2 className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[14px] font-semibold text-fg">Obsidian Markdown 知识库（.zip）</h3>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-fg-muted">
                自带 YAML Frontmatter、课程 MOC 索引、[[术语/...]] 自动双链、Callout 审校提醒与完整 LaTeX 公式。
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="interop-opt-flashcards"
              aria-pressed={includeFlashcards}
              onClick={() => setIncludeFlashcards((v) => !v)}
              className={cn(
                "pressable min-h-[30px] rounded-full px-3 text-[11.5px] font-medium transition",
                includeFlashcards
                  ? "bg-violet-600 text-white"
                  : "border border-stroke/70 bg-surface text-fg-muted dark:border-white/10",
              )}
            >
              {includeFlashcards ? "✓ " : ""}含 #flashcards 闪卡
            </button>
            <button
              type="button"
              data-testid="interop-opt-terms"
              aria-pressed={includeTerms}
              onClick={() => setIncludeTerms((v) => !v)}
              className={cn(
                "pressable min-h-[30px] rounded-full px-3 text-[11.5px] font-medium transition",
                includeTerms
                  ? "bg-violet-600 text-white"
                  : "border border-stroke/70 bg-surface text-fg-muted dark:border-white/10",
              )}
            >
              {includeTerms ? "✓ " : ""}含专业术语双链
            </button>
            {!courseId || courseId === "all" ? (
              <button
                type="button"
                data-testid="interop-opt-archived"
                aria-pressed={includeArchived}
                onClick={() => setIncludeArchived((v) => !v)}
                className={cn(
                  "pressable min-h-[30px] rounded-full px-3 text-[11.5px] font-medium transition",
                  includeArchived
                    ? "bg-violet-600 text-white"
                    : "border border-stroke/70 bg-surface text-fg-muted dark:border-white/10",
                )}
              >
                {includeArchived ? "✓ " : ""}含已归档旧学期
              </button>
            ) : null}
          </div>

          <button
            type="button"
            data-testid="interop-export-obsidian-btn"
            disabled={busy !== null}
            onClick={() => void handleExportObsidian()}
            className="pressable mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 text-[13px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            {busy === "obsidian" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>{busy === "obsidian" ? "正在打包 Obsidian 仓库…" : "导出 Obsidian 知识库 (.zip)"}</span>
          </button>
        </div>

        {/* 2. Anki .apkg 卡片 */}
        <div className="rounded-2xl border border-sky-500/20 bg-sky-500/6 p-3.5 dark:border-sky-400/25 dark:bg-sky-500/12">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
              <Layers className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[14px] font-semibold text-fg">Anki 原生牌组包（.apkg）</h3>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-fg-muted">
                按课程自动建立子牌组（ScholarPulse::课程名），将 LaTeX 自动转为 Anki 原生 MathJax 格式，直接导入 Anki 桌面端与 AnkiDroid。
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="interop-export-anki-btn"
            disabled={busy !== null}
            onClick={() => void handleExportAnki()}
            className="liquid-glass-primary pressable mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold disabled:opacity-50"
          >
            {busy === "anki" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>{busy === "anki" ? "正在生成 Anki 牌组包…" : "导出 Anki 牌组 (.apkg)"}</span>
          </button>
        </div>

        {status ? (
          <div
            role="status"
            data-testid="interop-export-status"
            className={cn(
              "flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed",
              status.tone === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
            )}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{status.text}</span>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
