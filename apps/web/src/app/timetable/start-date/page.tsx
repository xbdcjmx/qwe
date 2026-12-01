"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { InlineErrorBanner } from "@/components/inline-alert";
import {
  createSemester,
  errorMessage,
  fetchSemesterById,
  fetchSemesters,
  patchSemesterConfig,
} from "@/lib/api";
import { calculateWeekStatus } from "@/lib/timetable-domain";
import type { Semester } from "@/lib/types";

const YEARS = Array.from({ length: 16 }, (_, i) => 2020 + i);
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const ITEM_HEIGHT = 44;

/** 处理daysmonth。 */
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 处理pad2。 */
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** UI 组件：渲染wheelcolumn界面与交互。 */
function WheelColumn({
  values,
  selected,
  suffix,
  label,
  onSelect,
}: {
  values: number[];
  selected: number;
  suffix: string;
  label: string;
  onSelect: (val: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const idx = Math.max(0, values.indexOf(selected));
    const targetTop = idx * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - targetTop) > 4) {
      el.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [selected, values]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const idx = Math.max(0, Math.min(values.length - 1, Math.round(el.scrollTop / ITEM_HEIGHT)));
      if (values[idx] !== selected) {
        onSelect(values[idx]);
      }
    }, 90);
  };

  return (
    <div className="relative flex-1" aria-label={label}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="h-44 snap-y snap-mandatory overflow-y-auto px-1 py-16"
        style={{ scrollbarWidth: "none" }}
      >
        {values.map((val) => {
          const active = val === selected;
          return (
            <button
              key={val}
              type="button"
              onClick={() => onSelect(val)}
              style={{ height: ITEM_HEIGHT }}
              className={`flex w-full snap-center items-center justify-center text-[16px] transition ${
                active ? "font-bold text-fg" : "font-normal text-slate-400 hover:text-slate-600"
              }`}
            >
              {val < 10 && suffix !== "年" ? pad2(val) : val}
              {suffix}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** UI 组件：渲染启动日期inner界面与交互。 */
function StartDateInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramSemesterId = searchParams.get("semesterId");

  const today = useMemo(() => new Date(), []);
  const [semester, setSemester] = useState<Semester | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [year, setYear] = useState<number>(today.getFullYear());
  const [month, setMonth] = useState<number>(today.getMonth() + 1);
  const [day, setDay] = useState<number>(today.getDate());

  useEffect(() => {
    const onRootBack = () => {
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
      } else {
        router.replace("/timetable");
      }
    };
    window.addEventListener("scholarpulse:root-back", onRootBack);
    return () => window.removeEventListener("scholarpulse:root-back", onRootBack);
  }, [router]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        let sem: Semester | null = null;
        if (paramSemesterId) {
          sem = await fetchSemesterById(paramSemesterId);
        } else {
          const all = await fetchSemesters();
          sem = all.find((s) => s.isCurrent) || all[0] || null;
        }
        if (!active) return;
        setSemester(sem);
        if (sem?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(sem.startDate)) {
          const [y, m, d] = sem.startDate.split("-").map(Number);
          setYear(y);
          setMonth(m);
          setDay(d);
        }
      } catch (err) {
        if (active) setErrorMsg(errorMessage(err).message);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [paramSemesterId]);

  const maxDays = daysInMonth(year, month);
  const clampedDay = Math.min(day, maxDays);
  useEffect(() => {
    if (day > maxDays) setDay(maxDays);
  }, [day, maxDays]);

  const days = useMemo(() => Array.from({ length: maxDays }, (_, i) => i + 1), [maxDays]);
  const selectedIso = `${year}-${pad2(month)}-${pad2(clampedDay)}`;
  const liveStatus = useMemo(
    () => calculateWeekStatus(selectedIso, new Date(), semester?.totalWeeks || 20),
    [selectedIso, semester?.totalWeeks],
  );

  const setToThisMonday = () => {
    const now = new Date();
    const offset = now.getDay() === 0 ? -6 : 1 - now.getDay();
    const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    setYear(mon.getFullYear());
    setMonth(mon.getMonth() + 1);
    setDay(mon.getDate());
  };

  const handleConfirm = async () => {
    setErrorMsg(null);
    setSaving(true);
    try {
      let targetSemId = semester?.id;
      if (!targetSemId) {
        const created = await createSemester({
          name: `${year}-${year + 1} 第${month >= 8 ? 1 : 2}学期`,
          startDate: selectedIso,
          isStartDateConfirmed: true,
          totalWeeks: 20,
          isCurrent: true,
        });
        targetSemId = created.id;
      } else {
        await patchSemesterConfig(targetSemId, {
          startDate: selectedIso,
          isStartDateConfirmed: true,
        });
      }
      router.push(`/timetable?semesterId=${encodeURIComponent(targetSemId)}`);
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col pb-8 pt-[env(safe-area-inset-top,0px)]">
      {/* Top Bar unified with full-width translucent subpage headers */}
      <header className="liquid-glass sticky top-0 z-20 flex h-12 items-center justify-between border-b border-stroke/50 px-2 dark:border-white/10">
        <button
          type="button"
          onClick={() => {
            if (typeof window !== "undefined" && window.history.length > 1) {
              router.back();
            } else {
              router.push(semester ? `/timetable?semesterId=${encodeURIComponent(semester.id)}` : "/timetable");
            }
          }}
          className="pressable inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
          aria-label="返回"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span>返回</span>
        </button>
        <h1 className="text-[15.5px] font-semibold text-fg">开学日期</h1>
        <span className="w-14" />
      </header>

      {/* Pale Blue Top Instruction Strip */}
      <div className="liquid-glass-banner mx-4 mt-3 rounded-2xl py-2.5 text-center text-[13px] font-medium text-[#4B7BFF]">
        开学日期需要填写你开学的第一天
      </div>

      <main className="flex flex-1 flex-col items-center px-5 pt-8">
        {/* Centered Big Status Summary matching Screenshot 7 */}
        <p className="text-[13px] text-slate-400">根据你选择的开学日期推算当前为</p>
        <p
          className="mt-2.5 text-[28px] font-bold tracking-wide text-[#4B7BFF]"
          data-testid="start-date-live-status"
        >
          {liveStatus.label}
        </p>
        <p className="mt-2 text-[12px] text-slate-400">点击下方确认课表当前周数</p>

        {/* Wheel Picker Box matching Screenshot 7 */}
        <div className="mt-8 w-full">
          <p className="mb-2.5 text-[13px] text-slate-600">
            选择 {semester?.name || "当前学期"} 的开学日期：
          </p>
          <div className="liquid-glass-card relative overflow-hidden rounded-[24px] px-3 py-2">
            {/* Rounded blue highlight ring around center row */}
            <div className="pointer-events-none absolute top-1/2 right-4 left-4 h-11 -translate-y-1/2 rounded-full border-[1.5px] border-[#4B7BFF] bg-blue-50/15" />
            <div className="relative z-10 flex items-center gap-1">
              <WheelColumn values={YEARS} selected={year} suffix="年" label="选择年份" onSelect={setYear} />
              <WheelColumn values={MONTHS} selected={month} suffix="月" label="选择月份" onSelect={setMonth} />
              <WheelColumn values={days} selected={clampedDay} suffix="日" label="选择日期" onSelect={setDay} />
            </div>
          </div>
        </div>

        {/* Confirm CTA Button centered matching Screenshot 7 */}
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleConfirm()}
          className="liquid-glass-primary pressable mt-8 w-44 rounded-[18px] py-3 text-[15px] font-semibold disabled:opacity-50"
        >
          {saving ? "保存中..." : "确认"}
        </button>

        {/* Quick accessibility helper */}
        <div className="mt-6 flex items-center gap-4 text-[12px] text-slate-400">
          <button type="button" onClick={setToThisMonday} className="hover:text-[#4B7BFF]">
            设为本周一
          </button>
          <span>·</span>
          <input
            type="date"
            value={selectedIso}
            onChange={(e) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
                const [y, m, d] = e.target.value.split("-").map(Number);
                setYear(y);
                setMonth(m);
                setDay(d);
              }
            }}
            aria-label="直接选择开学日期"
            className="liquid-glass-btn rounded-xl px-2.5 py-1 text-[11.5px] text-fg-muted"
          />
        </div>

        <InlineErrorBanner
          message={errorMsg}
          onDismiss={() => setErrorMsg(null)}
          className="mt-4 w-full"
        />
      </main>
    </div>
  );
}

/** 页面组件：渲染学期启动日期视图并管理页面交互状态。 */
export default function SemesterStartDatePage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-[13px] text-slate-500">正在加载开学日期设置...</div>}>
      <StartDateInner />
    </Suspense>
  );
}
