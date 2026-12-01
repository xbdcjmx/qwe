"use client";

import { CircleAlert, CircleCheck } from "lucide-react";

import { useHealthQuery } from "@/queries/hooks";

/** UI 组件：渲染systemstatus界面与交互。 */
export function SystemStatus() {
  const { data, isLoading, isError } = useHealthQuery();
  const state = isLoading ? "loading" : isError || !data ? "offline" : data.status === "ok" ? "ok" : "degraded";
  const detail =
    state === "ok"
      ? "服务正常"
      : state === "offline"
        ? "服务未连接"
        : data?.warnings?.[0] || "部分依赖未配置";

  const healthy = state === "ok";
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-white/65 px-3 py-2 text-[12px] text-fg-muted dark:bg-white/5"
      title={detail}
      role="status"
      aria-live="polite"
    >
      <div className="flex min-w-0 items-center gap-2">
        {healthy ? (
          <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
        ) : (
          <CircleAlert
            className={
              state === "loading"
                ? "h-3.5 w-3.5 shrink-0 text-fg-subtle"
                : "h-3.5 w-3.5 shrink-0 text-amber-500"
            }
            aria-hidden
          />
        )}
        <span className="truncate font-medium">
          {state === "loading"
            ? "连接检测中"
            : state === "ok"
              ? "服务已就绪"
              : state === "degraded"
                ? "本地服务运行中"
                : "服务未连接"}
        </span>
      </div>
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${
          healthy ? "bg-success" : state === "loading" ? "bg-stroke-strong" : "bg-amber-400"
        }`}
        aria-hidden
      />
    </div>
  );
}