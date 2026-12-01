"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Ban, KeyRound, RefreshCw, ShieldAlert, TimerReset } from "lucide-react";

import type { ApiError, ApiErrorView } from "@/lib/api";

interface ErrorRoutingProps {
  error: ApiError | ApiErrorView | null | undefined;
  onRetry?: () => void;
  className?: string;
}

/** 处理view。 */
function toView(error: ApiError | ApiErrorView | null | undefined): ApiErrorView | null {
  if (!error) return null;
  if ("view" in error && error.view) return error.view;
  const candidate = error as ApiErrorView;
  if (typeof candidate.errorCode === "string") return candidate;
  return null;
}

/** 处理safedetail。 */
function safeDetail(detail: string): string {
  return detail
    .replace(/Traceback[\s\S]*/i, "服务暂时不可用，请稍后重试。")
    .replace(/[A-Za-z]:\\[^\s]+/g, "<path>")
    .replace(/\/(?:home|Users|var|tmp)\/[^\s]+/g, "<path>")
    .replace(/\bsqlite\w*/gi, "本地存储")
    .replace(/DEEPSEEK_API_KEY\s*未配置[^。]*。?/gi, "尚未配置 AI 模型密钥，请在「我的 → 模型与 API 设置」中完成配置。")
    .replace(/返回\s*503/g, "暂不可用");
}

/** UI 组件：渲染错误routing界面与交互。 */
export function ErrorRouting({ error, onRetry, className }: ErrorRoutingProps) {
  const view = toView(error);
  const retryAfter = view?.retryAfterSec ?? 0;
  const [remaining, setRemaining] = useState(retryAfter);

  useEffect(() => {
    setRemaining(retryAfter);
  }, [retryAfter, view?.errorCode]);

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining]);

  if (!view) return null;

  const code = view.errorCode.toUpperCase();
  const detail = safeDetail(view.detail);
  const requestIdNode = view.requestId ? (
    <span className="font-mono" data-testid="error-request-id">
      {view.requestId}
    </span>
  ) : null;

  if (code === "AI_PROVIDER_UNCONFIGURED" || code === "CONFIGURATION_REQUIRED" || view.category === "auth") {
    const needsLogin = code === "AUTH_REQUIRED" || view.status === 401;
    return (
      <div
        data-testid="error-routing"
        data-error-kind="auth"
        className={`mb-2 flex items-start gap-2.5 rounded-2xl border border-warning-border bg-warning-soft px-4 py-3 text-[12px] text-warning ${className ?? ""}`}
      >
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{needsLogin ? "请先登录账号" : "请检查模型配置"}</p>
          <p className="mt-0.5 text-warning/85">{detail}</p>
          <Link
            href={needsLogin ? "/settings" : "/settings/models"}
            className="mt-2 inline-flex min-h-[32px] items-center rounded-full bg-warning/15 px-3 font-medium text-warning transition hover:bg-warning/25"
          >
            {needsLogin ? "前往登录" : "打开模型设置"}
          </Link>
          {!needsLogin && requestIdNode ? (
            <p className="mt-1.5 text-[10px] text-warning/70">请求标识 {requestIdNode}</p>
          ) : null}
        </div>
      </div>
    );
  }

  if (view.category === "rate" || code === "UPSTREAM_RATE_LIMITED" || code === "UPSTREAM_CIRCUIT_OPEN") {
    return (
      <div
        data-testid="error-routing"
        data-error-kind="rate"
        className={`mb-4 flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/8 px-4 py-3 text-[12px] text-primary ${className ?? ""}`}
      >
        <TimerReset className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex-1">
          <p className="font-medium" data-testid="error-rate-headline">
            {remaining > 0 ? `${remaining} 秒后可重试` : "可以重新尝试"}
          </p>
          <p className="mt-0.5 text-primary/80">{detail}</p>
          {requestIdNode ? <p className="mt-1 text-[10px] text-primary/70">请求标识 {requestIdNode}</p> : null}
          <button
            type="button"
            data-testid="error-retry"
            onClick={onRetry}
            disabled={remaining > 0 || !onRetry}
            className="btn-ghost mt-2 !px-3 !py-1.5 !text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            立即重试
          </button>
        </div>
      </div>
    );
  }

  if (view.category === "media" || code === "INVALID_MEDIA_FORMAT") {
    return (
      <div
        data-testid="error-routing"
        data-error-kind="media"
        className={`mb-4 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/10 px-4 py-3 text-[12px] text-danger ${className ?? ""}`}
      >
        <Ban className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-medium">该次上传无效：{code}</p>
          <p className="mt-0.5">该文件格式或内容不可用，不会自动重试。请重新采集后再上传。</p>
          <p className="mt-1 text-[10px] text-danger/80">{detail}</p>
          {requestIdNode ? <p className="mt-1 text-[10px] text-danger/70">请求标识 {requestIdNode}</p> : null}
        </div>
      </div>
    );
  }

  if (view.category === "citation" || code === "CITATION_GROUNDING_FAILED") {
    return (
      <div
        data-testid="error-routing"
        data-error-kind="citation"
        className={`mb-4 rounded-xl border border-danger/25 bg-danger/10 px-4 py-3 text-[12px] text-danger ${className ?? ""}`}
      >
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium" data-testid="error-citation-headline">
              暂未在课堂记录中找到对应原话
            </p>
            <p className="mt-0.5">{detail}</p>
            {requestIdNode ? <p className="mt-1 text-[10px] text-danger/70">请求标识 {requestIdNode}</p> : null}
          </div>
        </div>
        {onRetry ? (
          <button
            type="button"
            data-testid="error-retry"
            onClick={onRetry}
            className="btn-ghost mt-2 !px-3 !py-1.5 !text-[11px]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            手动重试
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid="error-routing"
      data-error-kind="generic"
      className={`mb-4 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/10 px-4 py-3 text-[12px] text-danger ${className ?? ""}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">
          <code data-testid="error-code" className="rounded bg-surface/50 px-1">
            {code}
          </code>
          <span className="ml-2 font-normal">HTTP {view.status}</span>
        </p>
        <p className="mt-0.5">{detail}</p>
        {requestIdNode ? <p className="mt-1 text-[10px] text-danger/70">请求标识 {requestIdNode}</p> : null}
        {onRetry ? (
          <button
            type="button"
            data-testid="error-retry"
            onClick={onRetry}
            className="btn-ghost mt-2 !px-3 !py-1.5 !text-[11px]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        ) : null}
      </div>
    </div>
  );
}
