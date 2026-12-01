"use client";

import { Download, Layers, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";

import {
  exportAnkiApkg,
  exportSession,
  type ExportFormat,
} from "@/lib/export-service";
import { cn } from "@/lib/utils";

type ButtonAction = ExportFormat | "anki";

/** UI 组件：渲染导出buttons界面与交互。 */
export function ExportButtons({
  sessionId,
  testIdPrefix = "export",
  compact = false,
}: {
  sessionId?: string | null;
  testIdPrefix?: string;
  compact?: boolean;
}) {
  const [exporting, setExporting] = useState<ButtonAction | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  /** 触发指定格式的课堂笔记导出并在导出过程中管理加载态与错误提示。 */
  async function run(action: ButtonAction) {
    if (!sessionId || exporting) return;
    setExporting(action);
    setNotice(null);
    const outcome =
      action === "anki"
        ? await exportAnkiApkg({ sessionId })
        : await exportSession(sessionId, action);
    const label =
      action === "anki"
        ? "Anki (.apkg)"
        : action === "obsidian"
          ? "Obsidian Markdown"
          : action.toUpperCase();
    if (outcome.status === "shared") {
      setNotice({ tone: "ok", text: `已生成 ${label} 并打开系统分享。` });
    } else if (outcome.status === "web") {
      setNotice({ tone: "ok", text: `已开始下载 ${label}。` });
    } else if (outcome.status === "cancelled") {
      setNotice({ tone: "ok", text: "已取消分享；文件仍保存在应用缓存，可再次导出。" });
    } else {
      setNotice({ tone: "warn", text: outcome.message });
    }
    setExporting(null);
  }

  const items: Array<{ key: ButtonAction; label: string; icon: typeof Download }> = [
    { key: "md", label: "Markdown 格式", icon: Download },
    { key: "docx", label: "Word 文档", icon: Download },
    { key: "obsidian", label: "Obsidian 双链", icon: Sparkles },
    { key: "anki", label: "Anki (.apkg)", icon: Layers },
  ];

  return (
    <div>
      <div className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-2")}>
        {items.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => void run(key)}
            disabled={!sessionId || exporting !== null}
            data-testid={`${testIdPrefix}-${key}`}
            className={cn(
              "btn-ghost justify-center",
              (!sessionId || exporting !== null) && "cursor-not-allowed opacity-40",
            )}
          >
            {exporting === key ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Icon className="h-4 w-4" />
            )}
            {label}
          </button>
        ))}
      </div>
      {notice ? (
        <p
          role="status"
          data-testid={`${testIdPrefix}-notice`}
          className={cn(
            "mt-2 rounded-lg border px-3 py-2 font-mono text-[11px] leading-relaxed",
            notice.tone === "ok"
              ? "border-success-border bg-success-soft text-success"
              : "border-warning-border bg-warning-soft text-warning",
          )}
        >
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}