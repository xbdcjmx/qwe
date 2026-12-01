"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CloudOff, RefreshCw } from "lucide-react";

import { isOnline, onNetworkChange } from "@/lib/device";
import { hapticSuccess } from "@/lib/haptics";

interface QueueCounts {
  uploadPending: number;
  reviewPending: number;
  syncing: boolean;
}

/**
 * 首页顶部离线与待上传队列细提示条：
 * - 断网时立即展示，明确告知「当前离线」及「待上传队列 N 条」，用户可放心继续录音或离线刷卡；
 * - 联网后若仍有待同步队列，展示「立即同步」快捷条，同步完成后自动隐藏（0px 零占位）；
 * - Dexie 队列与离线复习模块均采用按需动态 import，不拖累首页首屏 JS 体积。
 */
export function OfflineStatusBanner() {
  const [online, setOnline] = useState(true);
  const [counts, setCounts] = useState<QueueCounts>({
    uploadPending: 0,
    reviewPending: 0,
    syncing: false,
  });
  const [manualSyncing, setManualSyncing] = useState(false);

  const refreshCounts = useCallback(async () => {
    try {
      const [{ getQueueSnapshot }, { getPendingReviewCount }] = await Promise.all([
        import("@/lib/offline-queue"),
        import("@/lib/offline-review"),
      ]);
      const [snap, reviewPending] = await Promise.all([
        getQueueSnapshot(),
        getPendingReviewCount(),
      ]);
      setCounts({
        uploadPending: snap.pending + snap.retryable + snap.failed,
        reviewPending,
        syncing: snap.syncing,
      });
    } catch {
      /* IndexedDB 不可用时静默降级 */
    }
  }, []);

  useEffect(() => {
    setOnline(isOnline());
    const unsubNet = onNetworkChange((nextOnline) => {
      setOnline(nextOnline);
      void refreshCounts();
    });

    let unsubOutbox: (() => void) | null = null;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { onOutboxChange } = await import("@/lib/offline-queue");
          if (cancelled) return;
          unsubOutbox = onOutboxChange((snap) => {
            setCounts((prev) => ({
              ...prev,
              uploadPending: snap.pending + snap.retryable + snap.failed,
              syncing: snap.syncing,
            }));
          });
          await refreshCounts();
        } catch {
          /* ignore */
        }
      })();
    }, 350);

    const onReviewSynced = () => void refreshCounts();
    const onFocus = () => void refreshCounts();
    window.addEventListener("scholarpulse:offline-review-synced", onReviewSynced);
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unsubNet();
      unsubOutbox?.();
      window.removeEventListener("scholarpulse:offline-review-synced", onReviewSynced);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshCounts]);

  /** 用户点击横幅按钮后立即触发离线队列与离线复习记录同步。 */
  async function handleSyncNow() {
    if (manualSyncing || !online) return;
    setManualSyncing(true);
    try {
      const [{ syncOutbox }, { syncOfflineFlashcardReviews }] = await Promise.all([
        import("@/lib/offline-queue"),
        import("@/lib/offline-review"),
      ]);
      await Promise.all([syncOutbox(), syncOfflineFlashcardReviews()]);
      hapticSuccess();
      await refreshCounts();
    } catch {
      /* ignore */
    } finally {
      setManualSyncing(false);
    }
  }

  const totalPending = counts.uploadPending + counts.reviewPending;

  if (online && totalPending === 0) return null;

  if (!online) {
    return (
      <div
        role="status"
        data-testid="home-offline-banner"
        className="flex items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/12 px-3 py-2 text-[12px] text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/18 dark:text-amber-200"
      >
        <div className="flex min-w-0 items-center gap-2">
          <CloudOff className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-medium">
            当前已离线 · 可继续录音与刷卡
          </span>
        </div>
        <Link
          href={counts.uploadPending > 0 ? "/capture" : "/review"}
          data-testid="home-offline-queue-badge"
          className="shrink-0 rounded-full bg-amber-600/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900 dark:bg-amber-400/20 dark:text-amber-100"
        >
          待上传 {totalPending} 条
        </Link>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="home-pending-sync-banner"
      className="flex items-center justify-between gap-2 rounded-2xl border border-primary/25 bg-primary/10 px-3 py-2 text-[12px] text-primary dark:border-blue-400/30 dark:bg-blue-500/18 dark:text-blue-200"
    >
      <div className="flex min-w-0 items-center gap-2">
        <RefreshCw
          className={`h-3.5 w-3.5 shrink-0 ${counts.syncing || manualSyncing ? "animate-spin" : ""}`}
        />
        <span className="truncate font-medium tabular-nums">
          待上传队列 {totalPending} 条（恢复联网后自动补传）
        </span>
      </div>
      <button
        type="button"
        data-testid="home-sync-now-btn"
        disabled={manualSyncing}
        onClick={() => void handleSyncNow()}
        className="pressable shrink-0 rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-white disabled:opacity-50"
      >
        {manualSyncing ? "同步中…" : "立即同步"}
      </button>
    </div>
  );
}
