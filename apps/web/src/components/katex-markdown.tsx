"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";

import { normalizeMathMarkdownResult } from "@/lib/math-normalize";
import { cn } from "@/lib/utils";

const MATH_NORMALIZE_ENABLED = true;

const LazyKatexMarkdownRenderer = dynamic(
  () => import("./katex-markdown-renderer").then((mod) => mod.KatexMarkdownRenderer),
  {
    ssr: false,
    loading: () => (
      <span className="inline-block h-4 w-32 animate-pulse rounded bg-surface-muted/80 align-middle dark:bg-white/10" />
    ),
  },
);

interface KatexMarkdownProps {
  content: string;
  className?: string;
  compact?: boolean;
  streaming?: boolean;
}

/** UI 组件：渲染KaTeX公式Markdown界面与交互。 */
export function KatexMarkdown({
  content,
  className,
  compact = false,
  streaming = false,
}: KatexMarkdownProps) {
  const normalized = useMemo(() => {
    if (!MATH_NORMALIZE_ENABLED) {
      return { markdown: content || "—", degraded: false };
    }
    return normalizeMathMarkdownResult(content || "—", { streaming });
  }, [content, streaming]);

  return (
    <div
      data-math-root
      data-math-normalized={normalized.degraded ? "0" : "1"}
      className={cn(
        "sp-math min-w-0 max-w-full text-fg [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-stroke [&_blockquote]:pl-3 [&_code]:rounded-md [&_code]:bg-surface-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_h1]:font-serif [&_h1]:text-lg [&_h2]:font-serif [&_h2]:text-base [&_h3]:text-sm [&_h3]:font-medium [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_p]:leading-relaxed [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-stroke [&_pre]:bg-surface-muted [&_pre]:p-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-stroke [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-stroke [&_th]:bg-surface-muted [&_th]:px-2.5 [&_th]:py-1.5 [&_ul]:list-disc [&_ul]:pl-5",
        compact ? "text-[12px]" : "text-[14px] leading-relaxed sm:text-[15px]",
        className,
      )}
    >
      <LazyKatexMarkdownRenderer markdown={normalized.markdown} />
    </div>
  );
}
