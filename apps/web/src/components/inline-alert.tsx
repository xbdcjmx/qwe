"use client";

import Link from "next/link";
import { AlertCircle, KeyRound, X } from "lucide-react";

import { cn } from "@/lib/utils";

/** 判断是否认证会话prompt消息。 */
export function isAuthPromptMessage(message: string): boolean {
  return /请登录|重新登录|登录已过期|请先登录|未登录|AUTH_REQUIRED/i.test(message);
}

/** UI 组件：渲染inline错误状态提示条界面与交互。 */
export function InlineErrorBanner({
  message,
  hint,
  onDismiss,
  className,
}: {
  message?: string | null;
  hint?: string | null;
  onDismiss?: () => void;
  className?: string;
}) {
  if (!message) return null;
  const needsLogin = isAuthPromptMessage(message);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[12px]",
        needsLogin
          ? "border-amber-300/70 bg-amber-50/90 text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200"
          : "border-danger-border bg-danger-soft text-danger",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        {needsLogin ? (
          <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        ) : (
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        )}
        <div className="min-w-0 flex-1 break-words">
          <span className="block">{message}</span>
          {hint ? <span className="mt-0.5 block text-[11px] opacity-85">{hint}</span> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {needsLogin ? (
          <Link
            href="/settings"
            className="inline-flex min-h-[28px] items-center rounded-full bg-amber-600/15 px-2.5 text-[11.5px] font-medium text-amber-900 transition hover:bg-amber-600/25 dark:bg-amber-400/20 dark:text-amber-100 dark:hover:bg-amber-400/30"
          >
            前往登录
          </Link>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="关闭提示"
            className="rounded-full p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
