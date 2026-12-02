"use client";

import { useEffect } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { removeAuthSession } from "@/lib/auth-session";

/** 路由级客户端异常兜底页：避免 WebView 陷入英文白屏，提供重试与清理损坏登录态自愈能力。 */
export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[ScholarPulse] client exception:", error);
  }, [error]);

  const handleResetSession = () => {
    try {
      removeAuthSession();
    } catch {
      // ignore storage errors
    }
    if (typeof window !== "undefined") {
      window.location.assign("/settings");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-5 py-10 text-fg">
      <div className="card w-full max-w-sm space-y-4 p-6 text-center">
        <h1 className="text-[17px] font-bold">页面加载遇到一点异常</h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">
          已拦截本次客户端异常，不会影响云端数据。你可以点击重试，或重置本机登录缓存后重新进入。
        </p>
        {error?.message ? (
          <p className="rounded-xl bg-surface-muted px-3 py-2 text-left font-mono text-[11.5px] break-all text-fg-subtle">
            {error.message}
          </p>
        ) : null}
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="btn-primary inline-flex w-full items-center justify-center gap-1.5"
          >
            <RefreshCw className="h-4 w-4" />
            <span>重试加载</span>
          </button>
          <button
            type="button"
            onClick={handleResetSession}
            className="btn-ghost inline-flex w-full items-center justify-center gap-1.5"
          >
            <RotateCcw className="h-4 w-4" />
            <span>重置登录缓存并返回「我的」</span>
          </button>
        </div>
      </div>
    </div>
  );
}
