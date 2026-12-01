"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Coins,
  Cpu,
  Flame,
  Info,
  Loader2,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { ProviderBrandIcon } from "@/components/provider-icons";
import { ScrollFadeStrip } from "@/components/scroll-fade-strip";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { UsageSkeleton } from "@/components/ui/skeleton";
import { hapticSuccess } from "@/lib/haptics";
import {
  clearUsageData,
  errorMessage,
  fetchUsageStats,
  updateUsagePreferences,
} from "@/lib/api";
import type {
  ModelUsageItem,
  UsageStatsOut,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type PeriodKey = "month" | "7d" | "30d" | "all";
type CurrencyView = "CNY" | "USD";

const PERIOD_OPTIONS: Array<{ key: PeriodKey; label: string }> = [
  { key: "month", label: "本月" },
  { key: "7d", label: "近 7 天" },
  { key: "30d", label: "近 30 天" },
  { key: "all", label: "全部累计" },
];

const TASK_BAR_COLORS: Record<string, string> = {
  assistant: "bg-blue-500",
  notes: "bg-indigo-500",
  vision: "bg-violet-500",
  review: "bg-emerald-500",
  synthesis: "bg-amber-500",
  retrieval: "bg-cyan-500",
  other: "bg-slate-400",
};

/** 格式化money。 */
function formatMoney(amount: number, currency: CurrencyView): string {
  const sym = currency === "USD" ? "$" : "¥";
  const val = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (val === 0) return `${sym}0.00`;
  if (val < 0.01) return `${sym}${val.toFixed(4)}`;
  if (val < 100) return `${sym}${val.toFixed(2)}`;
  return `${sym}${val.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 格式化compacttokens。 */
function formatCompactTokens(tokens: number): string {
  const n = Math.max(0, Math.round(tokens || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString("zh-CN");
}

/** 格式化unitprice。 */
function formatUnitPrice(val: number | undefined, currency: "CNY" | "USD"): string {
  const sym = currency === "USD" ? "$" : "¥";
  const n = Number(val ?? 0);
  if (n <= 0) return `${sym}0`;
  if (n < 0.1) return `${sym}${n.toFixed(3)}`;
  if (Number.isInteger(n)) return `${sym}${n}`;
  return `${sym}${Number(n.toFixed(2))}`;
}

/** 页面组件：渲染AI用量与费用dashboard视图并管理页面交互状态。 */
export default function UsageDashboardPage() {
  const [period, setPeriod] = useState<PeriodKey>("month");
  const [selectedMonth, setSelectedMonth] = useState<string | undefined>(undefined);
  const [currency, setCurrency] = useState<CurrencyView>("CNY");
  const [chartMetric, setChartMetric] = useState<"cost" | "tokens">("cost");
  const [stats, setStats] = useState<UsageStatsOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeDayIdx, setActiveDayIdx] = useState<number | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogProvider, setCatalogProvider] = useState<string>("all");

  // Preferences & custom model price modal state
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [budgetInput, setBudgetInput] = useState("");
  const [fxInput, setFxInput] = useState("7.25");
  const [editModelKey, setEditModelKey] = useState("");
  const [editModelLabel, setEditModelLabel] = useState("");
  const [editCurrency, setEditCurrency] = useState<CurrencyView>("CNY");
  const [editInputPrice, setEditInputPrice] = useState("");
  const [editCachedPrice, setEditCachedPrice] = useState("");
  const [editOutputPrice, setEditOutputPrice] = useState("");
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUsageStats({
        period,
        month: period === "month" ? selectedMonth : undefined,
      });
      setStats(data);
      setActiveDayIdx(null);
    } catch (err) {
      setError(errorMessage(err).message);
    } finally {
      setLoading(false);
    }
  }, [period, selectedMonth]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  /** 打开费用预算与自定义单价设置弹窗并填充当前配置。 */
  function openPreferencesModal(modelItem?: ModelUsageItem) {
    setBudgetInput(
      stats?.monthlyBudgetCny != null && stats.monthlyBudgetCny > 0
        ? String(stats.monthlyBudgetCny)
        : "",
    );
    setFxInput(String(stats?.usdToCny ?? 7.25));
    if (modelItem) {
      const prov = (modelItem.provider || "custom").toLowerCase();
      setEditModelKey(`${prov}:${modelItem.model.toLowerCase()}`);
      setEditModelLabel(`${modelItem.providerLabel || prov} · ${modelItem.model}`);
      setEditCurrency(modelItem.currency === "USD" ? "USD" : "CNY");
      setEditInputPrice(String(modelItem.inputPricePer1M ?? 0));
      setEditCachedPrice(String(modelItem.cachedInputPricePer1M ?? 0));
      setEditOutputPrice(String(modelItem.outputPricePer1M ?? 0));
    } else {
      setEditModelKey("");
      setEditModelLabel("");
      setEditCurrency("CNY");
      setEditInputPrice("");
      setEditCachedPrice("");
      setEditOutputPrice("");
    }
    setPrefsOpen(true);
  }

  /** 保存月度预算、汇率及自定义模型单价设置并刷新统计面板。 */
  async function handleSavePreferences() {
    setSavingPrefs(true);
    try {
      const payload: Parameters<typeof updateUsagePreferences>[0] = {};
      const trimmedBudget = budgetInput.trim();
      if (!trimmedBudget) {
        payload.clearBudget = true;
      } else {
        const bVal = Number(trimmedBudget);
        if (Number.isFinite(bVal) && bVal >= 0) {
          payload.monthlyBudgetCny = bVal;
        }
      }
      const fxVal = Number(fxInput.trim());
      if (Number.isFinite(fxVal) && fxVal >= 1 && fxVal <= 30) {
        payload.usdToCny = fxVal;
      }
      if (editModelKey.trim() && editInputPrice.trim() !== "" && editOutputPrice.trim() !== "") {
        const inp = Number(editInputPrice);
        const out = Number(editOutputPrice);
        const cached = editCachedPrice.trim() !== "" ? Number(editCachedPrice) : inp * 0.25;
        if (Number.isFinite(inp) && inp >= 0 && Number.isFinite(out) && out >= 0) {
          payload.customPrices = {
            [editModelKey.trim().toLowerCase()]: {
              currency: editCurrency,
              inputPer1M: inp,
              cachedInputPer1M: Number.isFinite(cached) && cached >= 0 ? cached : inp * 0.25,
              outputPer1M: out,
            },
          };
        }
      }
      await updateUsagePreferences(payload);
      hapticSuccess();
      setPrefsOpen(false);
      setNotice("已保存预算与模型单价设置");
      window.setTimeout(() => setNotice(null), 2600);
      await loadStats();
    } catch (err) {
      setNotice(errorMessage(err).message);
    } finally {
      setSavingPrefs(false);
    }
  }

  /** 移除指定模型的自定义单价覆写，恢复系统默认官方定价。 */
  async function handleResetCustomPrice(key: string) {
    setSavingPrefs(true);
    try {
      await updateUsagePreferences({ customPrices: { [key]: null } });
      setNotice("已恢复该模型的官方参考定价");
      window.setTimeout(() => setNotice(null), 2400);
      await loadStats();
    } catch (err) {
      setNotice(errorMessage(err).message);
    } finally {
      setSavingPrefs(false);
    }
  }

  const totalCost =
    currency === "USD" ? (stats?.estimatedCostUsd ?? 0) : (stats?.estimatedCostCny ?? 0);
  const projectedCost =
    currency === "USD"
      ? (stats?.projectedMonthCostUsd ?? 0)
      : (stats?.projectedMonthCostCny ?? 0);
  const cacheSaved =
    currency === "USD" ? (stats?.cacheSavedUsd ?? 0) : (stats?.cacheSavedCny ?? 0);
  const successRate =
    stats && stats.requestCount > 0
      ? Math.round((stats.successCount / stats.requestCount) * 100)
      : null;

  const dailyList = stats?.dailyBreakdown ?? [];
  const maxDailyVal = useMemo(() => {
    let maxV = 0;
    for (const d of dailyList) {
      const v =
        chartMetric === "cost"
          ? currency === "USD"
            ? d.estimatedCostUsd
            : d.estimatedCostCny
          : d.totalTokens;
      if (v > maxV) maxV = v;
    }
    return maxV;
  }, [chartMetric, currency, dailyList]);

  const highlightedDay =
    activeDayIdx !== null && dailyList[activeDayIdx]
      ? dailyList[activeDayIdx]
      : dailyList.reduce<(typeof dailyList)[number] | null>((best, item) => {
          if (!best || item.totalTokens > best.totalTokens) return item;
          return best;
        }, null);

  const catalogItems = stats?.pricingCatalog ?? [];
  const catalogProviders = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of catalogItems) {
      if (!seen.has(item.provider)) seen.set(item.provider, item.providerName);
    }
    return Array.from(seen.entries());
  }, [catalogItems]);

  const filteredCatalog = useMemo(
    () =>
      catalogProvider === "all"
        ? catalogItems
        : catalogItems.filter((item) => item.provider === catalogProvider),
    [catalogItems, catalogProvider],
  );

  const customPriceEntries = Object.entries(stats?.customPrices ?? {});
  const budgetPct = stats?.budgetUsedPct ?? null;
  const budgetBarClass =
    budgetPct !== null && budgetPct >= 100
      ? "bg-rose-500"
      : budgetPct !== null && budgetPct >= 75
        ? "bg-amber-500"
        : "bg-primary";

  return (
    <AppShell
      active="settings"
      title="AI 用量看板"
      mobileBack={{ href: "/settings", label: "我的" }}
      hideHeader
      hideDesktopHeader
    >
      <div className="page-focus space-y-3.5 pb-10 pt-1 lg:space-y-4 lg:pt-3">
        {/* 顶栏 */}
        <header className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href="/settings"
              aria-label="返回我的"
              className="pressable inline-flex h-9 items-center gap-1 rounded-full bg-surface px-2.5 text-[13px] font-medium text-primary shadow-[var(--sp-shadow-card)] dark:ring-1 dark:ring-white/10"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>我的</span>
            </Link>
            <h1 className="truncate text-[17px] font-bold tracking-tight text-fg">AI 用量看板</h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="usage-currency-toggle"
              onClick={() => setCurrency((c) => (c === "CNY" ? "USD" : "CNY"))}
              className="pressable inline-flex h-8 items-center gap-1 rounded-full bg-surface px-2.5 text-[12px] font-semibold text-fg shadow-[var(--sp-shadow-card)] dark:ring-1 dark:ring-white/12"
            >
              <span>{currency === "CNY" ? "¥ CNY" : "$ USD"}</span>
            </button>
            <button
              type="button"
              data-testid="usage-prefs-btn"
              onClick={() => openPreferencesModal()}
              className="pressable inline-flex h-8 items-center gap-1 rounded-full bg-primary/10 px-2.5 text-[12px] font-semibold text-primary dark:bg-primary/20 dark:text-blue-300"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>预算/单价</span>
            </button>
          </div>
        </header>

        {notice ? (
          <div
            role="status"
            className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-300"
          >
            {notice}
          </div>
        ) : null}

        {/* 时间范围与月份切换胶囊条 */}
        <div className="space-y-2">
          <ScrollFadeStrip testId="usage-period-strip" innerClassName="gap-1.5 pb-0.5">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                data-testid={`usage-period-${opt.key}`}
                onClick={() => setPeriod(opt.key)}
                className={cn(
                  "pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition",
                  period === opt.key
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg",
                )}
              >
                {opt.label}
              </button>
            ))}
            {period === "month" && (stats?.availableMonths?.length ?? 0) > 1
              ? stats!.availableMonths!.map((m) => {
                  const active = (selectedMonth || stats?.month) === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      data-testid={`usage-month-${m}`}
                      onClick={() => setSelectedMonth(m)}
                      className={cn(
                        "pressable shrink-0 rounded-full px-3 py-1.5 font-mono text-[11.5px] font-medium transition",
                        active
                          ? "bg-primary/15 text-primary ring-1 ring-primary/30 dark:bg-primary/25 dark:text-blue-200"
                          : "bg-surface text-fg-muted hover:text-fg dark:bg-surface-muted/80",
                      )}
                    >
                      {m}
                    </button>
                  );
                })
              : null}
          </ScrollFadeStrip>
        </div>

        {loading ? (
          <UsageSkeleton />
        ) : error ? (
          <div className="card space-y-3 p-5 text-[13px]">
            <p className="text-danger">{error}</p>
            <button type="button" onClick={() => void loadStats()} className="btn-ghost">
              重试加载
            </button>
          </div>
        ) : stats ? (
          <>
            {/* 1. 核心费用与 Token 概览大卡 */}
            <section
              data-testid="usage-hero-card"
              className="overflow-hidden rounded-[22px] border border-primary/20 bg-gradient-to-br from-blue-500/[0.08] via-surface to-indigo-500/[0.05] p-4 shadow-[var(--sp-shadow-card)] dark:border-blue-400/20 dark:from-blue-500/[0.16] dark:via-surface dark:to-indigo-500/[0.10]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-fg-muted">
                    <Coins className="h-3.5 w-3.5 text-primary" />
                    <span>{stats.monthLabel || "本月"}预估费用</span>
                  </div>
                  <div
                    data-testid="usage-total-cost"
                    className="mt-1 text-[30px] font-bold leading-tight tracking-tight tabular-nums text-fg"
                  >
                    {formatMoney(totalCost, currency)}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-surface/90 px-2.5 py-1 font-mono text-[10.5px] font-medium text-fg-muted ring-1 ring-stroke/60 dark:bg-white/10 dark:text-slate-300 dark:ring-white/10">
                  1 USD = ¥{(stats.usdToCny ?? 7.25).toFixed(2)}
                </span>
              </div>

              {/* 预测 + 缓存节省徽章 */}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {period === "month" && projectedCost > 0 ? (
                  <span
                    data-testid="usage-projected-cost"
                    className="inline-flex items-center gap-1 rounded-full bg-surface/90 px-2.5 py-0.5 text-[11px] font-medium text-fg-muted ring-1 ring-stroke/60 dark:bg-white/10 dark:text-slate-200 dark:ring-white/10"
                  >
                    <TrendingUp className="h-3 w-3 text-primary" />
                    <span>月底预计 {formatMoney(projectedCost, currency)}</span>
                  </span>
                ) : null}
                {cacheSaved > 0 ? (
                  <span
                    data-testid="usage-cache-saved"
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>缓存命中已省 {formatMoney(cacheSaved, currency)}</span>
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1 rounded-full bg-surface/80 px-2.5 py-0.5 text-[11px] text-fg-subtle dark:bg-white/8 dark:text-slate-400">
                  按厂商公开单价估算
                </span>
              </div>

              {/* 月度预算进度条（若用户配置了预算） */}
              {stats.monthlyBudgetCny && stats.monthlyBudgetCny > 0 ? (
                <button
                  type="button"
                  data-testid="usage-budget-bar"
                  onClick={() => openPreferencesModal()}
                  className="mt-3 block w-full rounded-2xl bg-surface/90 p-2.5 text-left ring-1 ring-stroke/60 transition hover:ring-primary/40 dark:bg-white/[0.06] dark:ring-white/10"
                >
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-medium text-fg-muted">
                      月度预算 {formatMoney(stats.monthlyBudgetCny, "CNY")}
                    </span>
                    <span
                      className={cn(
                        "font-semibold tabular-nums",
                        (budgetPct ?? 0) >= 100
                          ? "text-rose-600 dark:text-rose-400"
                          : (budgetPct ?? 0) >= 75
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-primary",
                      )}
                    >
                      已用 {budgetPct ?? 0}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-muted dark:bg-white/10">
                    <div
                      className={cn("h-full rounded-full transition-all", budgetBarClass)}
                      style={{ width: `${Math.min(100, Math.max(2, budgetPct ?? 0))}%` }}
                    />
                  </div>
                </button>
              ) : null}

              {/* 4 格 Token 与调用 KPI */}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-2xl bg-surface/92 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.06] dark:ring-white/10">
                  <div className="text-[11px] text-fg-subtle">总消耗 Token</div>
                  <div
                    data-testid="usage-total-tokens"
                    className="mt-0.5 text-[16px] font-bold tabular-nums text-fg"
                  >
                    {formatCompactTokens(stats.totalTokens)}
                  </div>
                  <div className="truncate font-mono text-[10px] text-fg-subtle">
                    {stats.totalTokens.toLocaleString("zh-CN")}
                  </div>
                </div>

                <div className="rounded-2xl bg-surface/92 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.06] dark:ring-white/10">
                  <div className="text-[11px] text-fg-subtle">输入 (Prompt)</div>
                  <div className="mt-0.5 text-[16px] font-bold tabular-nums text-blue-600 dark:text-blue-400">
                    {formatCompactTokens(stats.promptTokens)}
                  </div>
                  <div className="truncate text-[10px] text-fg-subtle">
                    含缓存 {formatCompactTokens(stats.cachedTokens)}
                  </div>
                </div>

                <div className="rounded-2xl bg-surface/92 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.06] dark:ring-white/10">
                  <div className="text-[11px] text-fg-subtle">输出 (Output)</div>
                  <div className="mt-0.5 text-[16px] font-bold tabular-nums text-violet-600 dark:text-violet-400">
                    {formatCompactTokens(stats.completionTokens)}
                  </div>
                  <div className="truncate text-[10px] text-fg-subtle">
                    占比{" "}
                    {stats.totalTokens > 0
                      ? `${Math.round((stats.completionTokens / stats.totalTokens) * 100)}%`
                      : "0%"}
                  </div>
                </div>

                <div className="rounded-2xl bg-surface/92 px-3 py-2.5 ring-1 ring-stroke/55 dark:bg-white/[0.06] dark:ring-white/10">
                  <div className="text-[11px] text-fg-subtle">调用次数</div>
                  <div className="mt-0.5 text-[16px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {stats.requestCount}
                  </div>
                  <div className="truncate text-[10px] text-fg-subtle">
                    {successRate !== null
                      ? `成功 ${successRate}% · ${Math.round(stats.avgLatencyMs)}ms`
                      : "暂无调用记录"}
                  </div>
                </div>
              </div>
            </section>

            {/* 空态提示（未产生调用时） */}
            {stats.requestCount === 0 ? (
              <section
                data-testid="usage-empty-state"
                className="card space-y-3 p-5 text-center"
              >
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Cpu className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-fg">
                    {stats.monthLabel || "当前时段"}暂无 AI 调用消耗
                  </h2>
                  <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
                    使用自己的 API 密钥进行课堂整理、AI 助教问答或板书识别后，这里会自动统计真实 Token 与按厂商定价估算的费用。
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Link href="/settings/models" className="btn-primary text-[13px]">
                    配置 API 密钥与模型
                  </Link>
                  <button
                    type="button"
                    onClick={() => setCatalogOpen(true)}
                    className="btn-ghost text-[13px]"
                  >
                    查看厂商参考单价
                  </button>
                </div>
              </section>
            ) : (
              <>
                {/* 2. 每日消耗趋势柱状图 */}
                {dailyList.length > 0 ? (
                  <section
                    data-testid="usage-daily-chart"
                    className="card space-y-3 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[14px] font-semibold text-fg">每日消耗趋势</h2>
                        {highlightedDay ? (
                          <p className="mt-0.5 text-[11.5px] text-fg-muted">
                            {highlightedDay.date} · {highlightedDay.requestCount} 次 ·{" "}
                            {formatCompactTokens(highlightedDay.totalTokens)} Token ·{" "}
                            <span className="font-semibold text-primary">
                              {formatMoney(
                                currency === "USD"
                                  ? highlightedDay.estimatedCostUsd
                                  : highlightedDay.estimatedCostCny,
                                currency,
                              )}
                            </span>
                          </p>
                        ) : null}
                      </div>
                      <div className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-surface-muted p-0.5 text-[11px] font-medium dark:bg-white/10">
                        <button
                          type="button"
                          onClick={() => setChartMetric("cost")}
                          className={cn(
                            "whitespace-nowrap rounded-full px-2.5 py-1 transition",
                            chartMetric === "cost"
                              ? "bg-surface text-fg shadow-xs dark:bg-slate-800"
                              : "text-fg-muted",
                          )}
                        >
                          费用
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartMetric("tokens")}
                          className={cn(
                            "whitespace-nowrap rounded-full px-2.5 py-1 transition",
                            chartMetric === "tokens"
                              ? "bg-surface text-fg shadow-xs dark:bg-slate-800"
                              : "text-fg-muted",
                          )}
                        >
                          Token
                        </button>
                      </div>
                    </div>

                    <div className="flex h-28 items-end gap-1.5 pt-2">
                      {dailyList.map((day, idx) => {
                        const raw =
                          chartMetric === "cost"
                            ? currency === "USD"
                              ? day.estimatedCostUsd
                              : day.estimatedCostCny
                            : day.totalTokens;
                        const pct = maxDailyVal > 0 ? Math.max(raw > 0 ? 10 : 3, (raw / maxDailyVal) * 100) : 3;
                        const isSelected = highlightedDay?.date === day.date;
                        const showLabel =
                          dailyList.length <= 7 || idx === 0 || idx === dailyList.length - 1 || idx % 3 === 0;
                        return (
                          <button
                            key={day.date}
                            type="button"
                            onClick={() => setActiveDayIdx(idx)}
                            aria-label={`${day.date} 消耗 ${day.totalTokens} Token`}
                            className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                          >
                            <div className="flex w-full flex-1 items-end justify-center">
                              <div
                                className={cn(
                                  "w-full max-w-[20px] rounded-t-md transition-all",
                                  raw <= 0
                                    ? "bg-surface-muted dark:bg-white/10"
                                    : isSelected
                                      ? "bg-primary shadow-sm"
                                      : "bg-primary/45 group-hover:bg-primary/75 dark:bg-blue-400/50",
                                )}
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <span
                              className={cn(
                                "h-3.5 text-[9.5px] tabular-nums leading-none",
                                isSelected ? "font-semibold text-primary" : "text-fg-subtle",
                              )}
                            >
                              {showLabel ? day.label : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {/* 3. 按模型消耗与费用明细 */}
                <section
                  data-testid="usage-models-section"
                  className="card space-y-3 p-4"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-[14px] font-semibold text-fg">按模型费用明细</h2>
                    <span className="text-[11px] text-fg-subtle">
                      共 {stats.models.length} 个模型
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {stats.models.map((item, idx) => {
                      const itemCurrency = item.currency === "USD" ? "USD" : "CNY";
                      const shownCost =
                        currency === "USD"
                          ? (item.estimatedCostUsd ?? 0)
                          : (item.estimatedCostCny ?? 0);
                      const badgeCls =
                        item.pricingSource === "local_free"
                          ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : item.pricingSource === "custom_override"
                            ? "bg-violet-500/12 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300"
                            : item.pricingSource === "official"
                              ? "bg-blue-500/12 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                              : "bg-surface-muted text-fg-muted dark:bg-white/10";
                      const modelKey = `${(item.provider || "custom").toLowerCase()}:${item.model.toLowerCase()}`;
                      const hasCustom = Boolean(stats.customPrices?.[modelKey] || stats.customPrices?.[item.model.toLowerCase()]);

                      return (
                        <div
                          key={`${item.provider || "p"}-${item.model}`}
                          data-testid={`usage-model-row-${idx}`}
                          className="rounded-2xl border border-stroke/65 bg-surface/75 p-3 dark:border-white/10 dark:bg-white/[0.04]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-surface-muted dark:bg-white/10">
                                <ProviderBrandIcon presetId={item.provider || "custom"} size={18} />
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[13px] font-semibold text-fg">
                                    {item.model}
                                  </span>
                                  <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", badgeCls)}>
                                    {item.pricingLabel || "参考定价"}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-fg-subtle">
                                  {item.providerLabel || item.provider} · {item.requestCount} 次 · 均{" "}
                                  {Math.round(item.avgLatencyMs)}ms
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="text-[14.5px] font-bold tabular-nums text-fg">
                                {formatMoney(shownCost, currency)}
                              </div>
                              <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                占比 {item.sharePct ?? 0}%
                              </div>
                            </div>
                          </div>

                          {/* 费用占比条 */}
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted dark:bg-white/10">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${Math.min(100, Math.max(3, item.sharePct ?? 0))}%` }}
                            />
                          </div>

                          {/* Token 细分 + 单价 + 改单价按钮 */}
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-fg-muted">
                            <span className="tabular-nums">
                              输入 {formatCompactTokens(item.promptTokens)}
                              {item.cachedTokens > 0
                                ? ` (缓存 ${formatCompactTokens(item.cachedTokens)})`
                                : ""}{" "}
                              · 输出 {formatCompactTokens(item.completionTokens)}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[10.5px] text-fg-subtle">
                                {formatUnitPrice(item.inputPricePer1M, itemCurrency)}/
                                {formatUnitPrice(item.outputPricePer1M, itemCurrency)} /1M
                              </span>
                              <button
                                type="button"
                                data-testid={`usage-edit-price-${idx}`}
                                onClick={() => openPreferencesModal(item)}
                                className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>{hasCustom ? "已改价" : "改单价"}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* 4. 按学习场景分布 */}
                {(stats.taskBreakdown?.length ?? 0) > 0 ? (
                  <section
                    data-testid="usage-tasks-section"
                    className="card space-y-2.5 p-4"
                  >
                    <div className="flex items-center gap-1.5">
                      <Flame className="h-4 w-4 text-amber-500" />
                      <h2 className="text-[14px] font-semibold text-fg">按学习场景分布</h2>
                    </div>
                    <div className="space-y-2">
                      {stats.taskBreakdown!.map((t) => {
                        const taskCost =
                          currency === "USD" ? t.estimatedCostUsd : t.estimatedCostCny;
                        return (
                          <div key={t.taskGroup} className="space-y-1">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-medium text-fg">
                                {t.label}{" "}
                                <span className="text-[11px] text-fg-subtle">
                                  ({t.requestCount} 次 · {formatCompactTokens(t.totalTokens)})
                                </span>
                              </span>
                              <span className="font-semibold tabular-nums text-fg">
                                {formatMoney(taskCost, currency)}
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted dark:bg-white/10">
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  TASK_BAR_COLORS[t.taskGroup] || "bg-primary",
                                )}
                                style={{ width: `${Math.min(100, Math.max(4, t.sharePct))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </>
            )}

            {/* 5. 可折叠厂商模型参考单价表 */}
            <section className="card overflow-hidden">
              <button
                type="button"
                data-testid="usage-catalog-toggle"
                onClick={() => setCatalogOpen((prev) => !prev)}
                className="flex min-h-[52px] w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-white/40 dark:hover:bg-white/5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Info className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-fg">
                      主流厂商模型参考单价表
                    </div>
                    <div className="truncate text-[11px] text-fg-subtle">
                      按每百万 Token（输入 / 缓存命中 / 输出）计费，中转站可自定义单价
                    </div>
                  </div>
                </div>
                {catalogOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-fg-subtle" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-fg-subtle" />
                )}
              </button>

              {catalogOpen ? (
                <div className="space-y-3 border-t border-stroke/50 px-4 pb-4 pt-3 dark:border-white/10">
                  <ScrollFadeStrip innerClassName="gap-1.5 pb-0.5">
                    <button
                      type="button"
                      onClick={() => setCatalogProvider("all")}
                      className={cn(
                        "shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition",
                        catalogProvider === "all"
                          ? "bg-primary text-white"
                          : "bg-surface-muted text-fg-muted dark:bg-white/10",
                      )}
                    >
                      全部 ({catalogItems.length})
                    </button>
                    {catalogProviders.map(([pid, pname]) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => setCatalogProvider(pid)}
                        className={cn(
                          "shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition",
                          catalogProvider === pid
                            ? "bg-primary text-white"
                            : "bg-surface-muted text-fg-muted dark:bg-white/10",
                        )}
                      >
                        {pname}
                      </button>
                    ))}
                  </ScrollFadeStrip>

                  <div className="space-y-1.5">
                    {filteredCatalog.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-surface-muted/55 px-3 py-2 text-[11.5px] dark:bg-white/[0.05]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-fg">{item.displayName}</div>
                          <div className="truncate text-[10.5px] text-fg-subtle">
                            {item.providerName} · {item.note}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] tabular-nums text-fg">
                          <div>
                            入 {formatUnitPrice(item.inputPer1M, item.currency)} / 出{" "}
                            {formatUnitPrice(item.outputPer1M, item.currency)}
                          </div>
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            缓存 {formatUnitPrice(item.cachedInputPer1M, item.currency)} /1M
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>

            {/* 底部维护操作 */}
            {stats.requestCount > 0 ? (
              <div className="flex items-center justify-between px-1 pt-1 text-[11.5px] text-fg-subtle">
                <span>费用基于各厂商公开按量单价估算，实际账单以服务商控制台为准。</span>
                <button
                  type="button"
                  data-testid="usage-clear-btn"
                  onClick={() => setClearConfirmOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-danger hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>清空记录</span>
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {/* 预算与自定义模型单价弹窗 */}
      <Dialog
        open={prefsOpen}
        onClose={() => !savingPrefs && setPrefsOpen(false)}
        placement="bottom"
        testId="usage-prefs-dialog"
        title="月度预算与自定义单价"
        description="支持设置每月费用预算提醒，以及为中转站或私有模型覆盖每百万 Token 单价"
        footer={
          <>
            <button
              type="button"
              disabled={savingPrefs}
              onClick={() => setPrefsOpen(false)}
              className="liquid-glass-action"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="usage-prefs-save"
              disabled={savingPrefs}
              onClick={() => void handleSavePreferences()}
              className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold disabled:opacity-50"
            >
              {savingPrefs ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>保存设置</span>
            </button>
          </>
        }
      >
        <div className="space-y-4 pt-1">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-[12px] font-medium text-fg-muted">
              月度预算上限 (CNY ¥)
              <input
                type="number"
                min={0}
                step="1"
                data-testid="usage-budget-input"
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                placeholder="例如 50（留空不设限）"
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12px] font-medium text-fg-muted">
              美元参考汇率 (USD→CNY)
              <input
                type="number"
                min={1}
                max={30}
                step="0.05"
                value={fxInput}
                onChange={(e) => setFxInput(e.target.value)}
                placeholder="7.25"
                className="input-base mt-1"
              />
            </label>
          </div>

          <div className="space-y-2.5 rounded-2xl border border-stroke/65 bg-surface-muted/45 p-3 dark:border-white/10 dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-fg">
                自定义模型单价（每 100 万 Token）
              </span>
              <div className="inline-flex rounded-full bg-surface p-0.5 text-[11px] font-semibold ring-1 ring-stroke/60 dark:bg-white/10 dark:ring-white/10">
                {(["CNY", "USD"] as const).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => setEditCurrency(cur)}
                    className={cn(
                      "rounded-full px-2.5 py-0.5 transition",
                      editCurrency === cur ? "bg-primary text-white" : "text-fg-muted",
                    )}
                  >
                    {cur === "CNY" ? "¥ CNY" : "$ USD"}
                  </button>
                ))}
              </div>
            </div>

            {editModelLabel ? (
              <div className="text-[11.5px] font-medium text-primary">{editModelLabel}</div>
            ) : (
              <input
                type="text"
                data-testid="usage-custom-model-input"
                value={editModelKey}
                onChange={(e) => setEditModelKey(e.target.value)}
                placeholder="模型 ID（如 deepseek-flash 或 gpt-4o）"
                className="input-base text-[12.5px]"
              />
            )}

            <div className="grid grid-cols-3 gap-2">
              <label className="block text-[11px] text-fg-muted">
                输入 / 1M
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  data-testid="usage-custom-input-price"
                  value={editInputPrice}
                  onChange={(e) => setEditInputPrice(e.target.value)}
                  placeholder="2.00"
                  className="input-base mt-1 text-[12.5px]"
                />
              </label>
              <label className="block text-[11px] text-fg-muted">
                缓存 / 1M
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editCachedPrice}
                  onChange={(e) => setEditCachedPrice(e.target.value)}
                  placeholder="0.50"
                  className="input-base mt-1 text-[12.5px]"
                />
              </label>
              <label className="block text-[11px] text-fg-muted">
                输出 / 1M
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  data-testid="usage-custom-output-price"
                  value={editOutputPrice}
                  onChange={(e) => setEditOutputPrice(e.target.value)}
                  placeholder="8.00"
                  className="input-base mt-1 text-[12.5px]"
                />
              </label>
            </div>
          </div>

          {customPriceEntries.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-semibold text-fg-muted">已生效的自定义单价</div>
              {customPriceEntries.map(([key, entry]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-xl bg-surface-muted/65 px-3 py-2 text-[11.5px] dark:bg-white/[0.06]"
                >
                  <div className="min-w-0">
                    <span className="truncate font-mono font-medium text-fg">{key}</span>
                    <span className="ml-2 text-fg-subtle">
                      入 {formatUnitPrice(entry.inputPer1M, entry.currency)} / 出{" "}
                      {formatUnitPrice(entry.outputPer1M, entry.currency)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResetCustomPrice(key)}
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-danger hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>恢复官方</span>
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </Dialog>

      <DeleteConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        importance="medium"
        title={
          period === "month" && stats?.month
            ? `清空 ${stats.monthLabel} 用量记录？`
            : "清空全部 AI 用量统计？"
        }
        description="仅清理本机统计日志，不会影响你的课程笔记、API 密钥配置或服务商真实账单。"
        onConfirm={async () => {
          await clearUsageData(period === "month" ? stats?.month : undefined);
          setNotice("用量记录已清空");
          window.setTimeout(() => setNotice(null), 2400);
          await loadStats();
        }}
      />
    </AppShell>
  );
}
