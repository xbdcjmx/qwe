"use client";

import { cn } from "@/lib/utils";

/** UI 组件：渲染骨架屏界面与交互。 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "animate-pulse rounded-xl bg-surface-muted/85 dark:bg-white/[0.08]",
        className,
      )}
    />
  );
}

/** 首页「最近记录」列表骨架屏 */
export function SessionListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div
      data-testid="home-sessions-skeleton"
      aria-label="正在加载最近记录"
      className="liquid-glass-card divide-y divide-stroke/35 overflow-hidden rounded-2xl"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-3/5 rounded-lg" />
            <Skeleton className="h-3 w-2/5 rounded-lg" />
          </div>
          <Skeleton className="h-5 w-12 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** 学习统计页（/analytics）骨架屏 */
export function AnalyticsSkeleton() {
  return (
    <div data-testid="analytics-skeleton" aria-label="正在加载学习统计" className="space-y-4 pb-6">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="liquid-glass-card space-y-2 p-3.5 sm:p-4">
            <Skeleton className="h-7 w-14 rounded-lg" />
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-2.5 w-16 rounded-md" />
          </div>
        ))}
      </div>
      <div className="liquid-glass-card space-y-3.5 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-xl" />
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-3 w-40 rounded-md" />
            </div>
          </div>
          <Skeleton className="h-8 w-20 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton key={idx} className="h-20 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-24 w-full rounded-2xl" />
      </div>
    </div>
  );
}

/** AI 用量看板（/settings/usage）骨架屏 */
export function UsageSkeleton() {
  return (
    <div data-testid="usage-skeleton" aria-label="正在加载用量统计" className="space-y-3.5">
      <div className="card space-y-3 p-4">
        <div className="flex items-start justify-between">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-28 rounded-md" />
            <Skeleton className="h-9 w-32 rounded-xl" />
          </div>
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-5 w-28 rounded-full" />
          <Skeleton className="h-5 w-32 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton key={idx} className="h-18 rounded-2xl" />
          ))}
        </div>
      </div>
      <div className="card space-y-3 p-4">
        <Skeleton className="h-4 w-28 rounded-md" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
      <div className="card space-y-2.5 p-4">
        <Skeleton className="h-4 w-32 rounded-md" />
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
      </div>
    </div>
  );
}

/** 复习页闪卡区（/review）骨架屏 */
export function ReviewCardSkeleton() {
  return (
    <div data-testid="review-cards-skeleton" aria-label="正在加载到期闪卡" className="space-y-3 py-2">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-28 rounded-full" />
        <Skeleton className="h-4 w-16 rounded-full" />
      </div>
      <Skeleton className="h-40 w-full rounded-2xl" />
      <div className="grid grid-cols-4 gap-2">
        {Array.from({ length: 4 }).map((_, idx) => (
          <Skeleton key={idx} className="h-10 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** 归档库（/archive）网格骨架屏 */
export function ArchiveSkeleton() {
  return (
    <div data-testid="archive-skeleton" aria-label="正在加载归档库" className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }).map((_, idx) => (
          <Skeleton key={idx} className="h-16 rounded-2xl" />
        ))}
      </div>
      <div className="liquid-glass-card space-y-3 p-4">
        <Skeleton className="h-4 w-32 rounded-md" />
        <div className="grid grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="flex flex-col items-center gap-2">
              <Skeleton className="h-12 w-12 rounded-2xl" />
              <Skeleton className="h-3 w-12 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 模型服务商配置页（/settings/models）骨架屏 */
export function ModelsSkeleton() {
  return (
    <div data-testid="models-skeleton" aria-label="正在加载模型配置" className="space-y-3">
      <Skeleton className="h-10 w-44 rounded-xl" />
      {Array.from({ length: 3 }).map((_, idx) => (
        <div key={idx} className="card flex items-center gap-3 p-4">
          <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3 rounded-md" />
            <Skeleton className="h-3 w-2/3 rounded-md" />
          </div>
          <Skeleton className="h-6 w-12 rounded-full" />
        </div>
      ))}
    </div>
  );
}
