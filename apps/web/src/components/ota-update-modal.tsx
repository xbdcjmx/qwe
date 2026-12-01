"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, Loader2, RefreshCw, Sparkles, X } from "lucide-react";

import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import {
  applyAppUpdate,
  checkForAppUpdate,
  notifyNativeAppReady,
  type AppUpdateCheckResult,
} from "@/lib/ota-updater";
import type { AppUpdateProgressEvent } from "@/lib/native-capabilities";

const DISMISSED_KEY = "zhimai:ota-dismissed-version";

/** 格式化热更新包体积。 */
function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** UI 组件：应用启动自动检测阿里云热更新并弹出升级提示框，点击立即更新后自动下载、校验并重启软件。 */
export function OtaUpdateModal() {
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<AppUpdateProgressEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const checkedOnBoot = useRef(false);

  const runCheck = useCallback(async (manual: boolean) => {
    try {
      const result = await checkForAppUpdate();
      if (result.hasUpdate) {
        if (!manual && !result.mandatory) {
          const dismissed =
            typeof window !== "undefined" ? window.sessionStorage.getItem(DISMISSED_KEY) : null;
          if (dismissed === result.latestVersion) {
            return;
          }
        }
        setErrorMsg(null);
        setProgress(null);
        setUpdateInfo(result);
        if (manual && typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("sp:check-app-update-result", {
              detail: { status: "available", version: result.latestVersion },
            }),
          );
        }
      } else if (manual && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("sp:check-app-update-result", {
            detail: { status: "latest", version: result.currentVersion },
          }),
        );
      }
    } catch (err) {
      if (manual && typeof window !== "undefined") {
        const msg = err instanceof Error ? err.message : "无法连接到更新服务器，请检查网络或服务器地址。";
        window.dispatchEvent(
          new CustomEvent("sp:check-app-update-result", {
            detail: { status: "error", message: msg },
          }),
        );
      }
    }
  }, []);

  // 启动即回报前端健康（解除崩溃回滚看门狗），延迟 1.5 秒静默检查阿里云是否有新版本
  useEffect(() => {
    void notifyNativeAppReady();
    if (checkedOnBoot.current) return;
    const timer = window.setTimeout(() => {
      checkedOnBoot.current = true;
      void runCheck(false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [runCheck]);

  // 响应设置页“检查软件更新”手动触发事件
  useEffect(() => {
    const onManualCheck = () => {
      void runCheck(true);
    };
    window.addEventListener("sp:check-app-update", onManualCheck);
    return () => window.removeEventListener("sp:check-app-update", onManualCheck);
  }, [runCheck]);

  const handleDismiss = useCallback(() => {
    if (updating || updateInfo?.mandatory) return;
    if (updateInfo && typeof window !== "undefined") {
      window.sessionStorage.setItem(DISMISSED_KEY, updateInfo.latestVersion);
    }
    setUpdateInfo(null);
  }, [updateInfo, updating]);

  useEffect(() => {
    if (!updateInfo) return;
    const dialogId = "ota-update-modal";
    pushDialog(dialogId, () => {
      handleDismiss();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popDialog(dialogId);
    };
  }, [handleDismiss, updateInfo]);

  const handleStartUpdate = async () => {
    if (!updateInfo || updating) return;
    setUpdating(true);
    setErrorMsg(null);
    setProgress({
      phase: "downloading",
      progress: 5,
      message: "正在连接阿里云服务器下载更新…",
    });
    try {
      await applyAppUpdate(updateInfo, (ev) => {
        setProgress(ev);
      });
    } catch (err) {
      setUpdating(false);
      setProgress(null);
      setErrorMsg(err instanceof Error ? err.message : "下载或安装更新失败，请稍后重试。");
    }
  };

  if (!updateInfo) return null;

  const noteLines = updateInfo.releaseNotes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const sizeLabel = formatSize(updateInfo.sizeBytes);

  return (
    <div
      data-testid="ota-update-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ota-update-title"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-[26px] border border-stroke/80 bg-white p-5 text-fg shadow-2xl dark:border-white/15 dark:bg-[#131B2E]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary dark:bg-primary/20 dark:text-blue-300">
              <Sparkles className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="ota-update-title" className="text-[16px] font-bold text-fg">
                发现新版本 v{updateInfo.latestVersion}
              </h2>
              <p className="mt-0.5 text-[12px] text-fg-muted">
                当前 v{updateInfo.currentVersion}
                {sizeLabel ? ` · 更新包 ${sizeLabel}` : ""}
              </p>
            </div>
          </div>
          {!updating && !updateInfo.mandatory ? (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="稍后再说"
              className="rounded-full p-1.5 text-fg-muted transition hover:bg-surface-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="mt-4 rounded-2xl border border-stroke/60 bg-slate-50/90 px-3.5 py-3 text-[13px] leading-relaxed text-fg-muted dark:border-white/10 dark:bg-white/5">
          {noteLines.length > 0 ? (
            <ul className="space-y-1.5">
              {noteLines.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  <span className="min-w-0 flex-1 break-words">{line.replace(/^[-•·]\s*/, "")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {updateInfo.needsApkUpgrade
                ? "本次版本包含原生系统能力升级，请下载最新安装包完成更新。"
                : "优化了功能体验并修复已知问题，更新完成后将自动重启智脉笔记，无需重新下载安装包。"}
            </p>
          )}
        </div>

        {updating && progress ? (
          <div className="mt-4 space-y-2" data-testid="ota-update-progress">
            <div className="flex items-center justify-between text-[12px]">
              <span className="flex items-center gap-1.5 font-medium text-fg">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                {progress.message}
              </span>
              <span className="font-semibold tabular-nums text-primary">{progress.progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, progress.progress))}%` }}
              />
            </div>
          </div>
        ) : null}

        {errorMsg ? (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger"
          >
            {errorMsg}
          </p>
        ) : null}

        <div className="mt-5 flex items-center gap-2.5">
          {!updateInfo.mandatory ? (
            <button
              type="button"
              disabled={updating}
              onClick={handleDismiss}
              data-testid="ota-update-later-btn"
              className="flex-1 rounded-2xl border border-stroke/70 bg-surface-muted py-2.5 text-[13.5px] font-medium text-fg transition hover:opacity-90 disabled:opacity-50"
            >
              稍后再说
            </button>
          ) : null}
          <button
            type="button"
            disabled={updating}
            onClick={() => void handleStartUpdate()}
            data-testid="ota-update-confirm-btn"
            className="btn-primary flex flex-1 items-center justify-center gap-1.5 rounded-2xl py-2.5 text-[13.5px] font-semibold disabled:opacity-70"
          >
            {updating ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>更新中…</span>
              </>
            ) : updateInfo.needsApkUpgrade ? (
              <>
                <ArrowDownToLine className="h-4 w-4" />
                <span>下载新版安装包</span>
              </>
            ) : (
              <>
                <ArrowDownToLine className="h-4 w-4" />
                <span>立即更新并重启</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
