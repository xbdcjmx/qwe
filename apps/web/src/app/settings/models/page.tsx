"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

import { AppShell } from "@/components/app-shell";
import { ModelSettingsForm } from "@/components/model-settings-form";
import { ModelsSkeleton } from "@/components/ui/skeleton";
import { ApiError, errorMessage, fetchProvidersOverview, typedCall } from "@/lib/api";
import type { ModelSettingsOut, ProvidersOverviewOut } from "@/lib/types";
import { queryKeys } from "@/queries/keys";

/** 页面组件：渲染模型列表setting视图并管理页面交互状态。 */
export default function ModelsSettingPage() {
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState<ModelSettingsOut | null>(null);
  const [overview, setOverview] = useState<ProvidersOverviewOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requiresLogin: boolean } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    /** 并行加载全局模型设置与多 API 服务商概览数据。 */
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [data, providersData] = await Promise.all([
          typedCall<ModelSettingsOut>("/settings/models", {
            signal: controller.signal,
            retryServerError: loadAttempt > 0,
          }),
          fetchProvidersOverview().catch(() => null),
        ]);
        if (!controller.signal.aborted) {
          setSettings(data);
          setOverview(providersData);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const requiresLogin = err instanceof ApiError && err.status === 401;
        const serviceUnavailable =
          err instanceof ApiError &&
          (err.category === "network" || (err.status >= 500 && err.code === "HTTP_ERROR"));
        setError({
          requiresLogin,
          message: serviceUnavailable
            ? "暂时无法连接配置服务。请确认后端已启动后重试。"
            : errorMessage(err).message,
        });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [loadAttempt]);

  return (
    <AppShell
      active="settings-models"
      title="API 服务商与模型"
      mobileBack={{ href: "/settings", label: "我的" }}
      hideHeader
      hideDesktopHeader
    >
      <div className="page-focus py-2 lg:py-4">
        {!loading && error ? (
          <div className="mb-4">
            <div className="flex items-center justify-between">
              <Link
                href="/settings"
                aria-label="返回我的"
                className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                <span>我的</span>
              </Link>
            </div>
            <h1 className="mt-3 px-1 text-[24px] font-medium tracking-tight text-fg">API 服务商</h1>
          </div>
        ) : null}
        {loading ? (
          <ModelsSkeleton />
        ) : error ? (
          <div className="card space-y-3 p-5 text-[13px]">
            <p className={error.requiresLogin ? "font-medium text-amber-800" : "text-danger"} role="alert">
              {error.message}
            </p>
            {error.requiresLogin ? (
              <Link href="/settings" className="btn-primary inline-flex">
                前往「我的」登录
              </Link>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}
              >
                重试加载
              </button>
            )}
          </div>
        ) : settings ? (
          <ModelSettingsForm
            initial={settings}
            initialOverview={overview}
            onSaved={(next) => {
              setSettings(next);
              void queryClient.invalidateQueries({ queryKey: queryKeys.config() });
              void queryClient.invalidateQueries({ queryKey: queryKeys.health() });
              window.dispatchEvent(new CustomEvent("scholarpulse:config-changed"));
            }}
          />
        ) : null}
      </div>
    </AppShell>
  );
}
