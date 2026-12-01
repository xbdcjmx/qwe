"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  CalendarClock,
  CheckCircle2,
  Clock,
  Layers,
  MapPin,
  Plus,
  Trash2,
  User,
  X,
} from "lucide-react";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import type {
  CourseSource,
  NormalizedCourse,
  PeriodTime,
  Semester,
} from "@/lib/types";
import type {
  CourseGridCluster,
  CourseWithWeekFlag,
} from "@/lib/timetable-domain";
import { COURSE_COLOR_PALETTE, resolvePastelCourseTheme } from "@/lib/timetable-domain";

const DAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

// ---------------------------------------------------------------------------
// 1. Post-Import Result Modal (Matching Reference Image 5: bottom rounded sheet)
// ---------------------------------------------------------------------------
/** UI 组件：渲染导入result模态框界面与交互。 */
export function ImportResultModal({
  isOpen,
  importedCount,
  replacedCount,
  semesterName,
  onClose,
}: {
  isOpen: boolean;
  importedCount: number;
  replacedCount: number;
  semesterName: string;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      placement="bottom"
      title="课表已更新"
      description={semesterName}
    >
      <div className="py-2 text-center">
        <div className="liquid-glass-banner relative mx-auto flex h-14 w-14 items-center justify-center !rounded-2xl text-[#4B7BFF]">
          <Layers className="h-7 w-7" />
          <span className="absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-surface">
            <CheckCircle2 className="h-4 w-4" />
          </span>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-fg-muted">
          已经将你刚刚选择的“课程表页面”信息识别成功（共{" "}
          <span className="font-semibold text-fg">{importedCount}</span> 节
          {replacedCount > 0 ? `，已替换 ${replacedCount} 条旧教务课` : ""}
          ），并放入【{semesterName}】学期里。请再次核对下课程信息，避免上错课。
        </p>
        <button
          type="button"
          onClick={onClose}
          className="liquid-glass-primary pressable mt-5 w-full rounded-xl py-3 text-[14px] font-semibold"
        >
          查看课表
        </button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// 2. Post-Import Setup Banner (Matching Reference Image 6: compact dark capsule)
// ---------------------------------------------------------------------------
/** UI 组件：渲染setup状态提示条界面与交互。 */
export function SetupBanner({
  semesterId,
  semesterName,
  onDismiss,
}: {
  semesterId: string;
  semesterName: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      className="fixed inset-x-3 bottom-24 z-30 mx-auto flex max-w-md items-center justify-between gap-2.5 rounded-[22px] border border-white/20 bg-slate-900/75 px-3.5 py-2.5 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_18px_40px_-10px_rgba(15,23,42,0.45)] backdrop-blur-2xl lg:bottom-6 lg:left-64"
      data-testid="timetable-setup-banner"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="liquid-glass-btn flex h-8 w-8 shrink-0 items-center justify-center !rounded-xl text-[#4B7BFF]">
          <CalendarClock className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold">课表已就绪</p>
          <p className="truncate text-[11px] text-slate-300" title={semesterName}>
            设置课表的第一周时段
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Link
          href={`/timetable/start-date?semesterId=${encodeURIComponent(semesterId)}`}
          className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-[11.5px] font-semibold text-white transition hover:bg-white/20"
        >
          立即设置
        </Link>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="关闭开学日期提示"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Semester Switch & CRUD Drawer
// ---------------------------------------------------------------------------
/** UI 组件：渲染学期manage抽屉面板界面与交互。 */
export function SemesterManageDrawer({
  isOpen,
  semesters,
  activeSemesterId,
  onClose,
  onSelectSemester,
  onCreateSemester,
  onDeleteSemester,
  onArchiveSemester,
  onRestoreSemester,
}: {
  isOpen: boolean;
  semesters: Semester[];
  activeSemesterId: string | null;
  onClose: () => void;
  onSelectSemester: (semesterId: string) => Promise<void>;
  onCreateSemester: (name: string, totalWeeks: number) => Promise<void>;
  onDeleteSemester: (semesterId: string) => Promise<void>;
  onArchiveSemester?: (semesterId: string) => Promise<void>;
  onRestoreSemester?: (semesterId: string) => Promise<void>;
}) {
  const [newName, setNewName] = useState("");
  const [newTotalWeeks, setNewTotalWeeks] = useState(20);
  const [busy, setBusy] = useState(false);
  const [pendingDeleteSem, setPendingDeleteSem] = useState<Semester | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await onCreateSemester(newName.trim(), newTotalWeeks);
      setNewName("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={onClose}
        placement="bottom"
        title="切换学期与多学期管理"
        description="支持按学年学期隔离课表、作息时间与开学日"
      >
        <div className="space-y-4">
          {semesters.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stroke bg-surface-muted/60 p-4 text-center text-[13px] text-fg-muted">
              当前暂无学期记录，请在下方创建一个新学期（例如 2026-2027-1）。
            </div>
          ) : (
            <div className="space-y-2">
              {semesters.map((sem) => {
                const isActive = sem.id === activeSemesterId;
                return (
                  <div
                    key={sem.id}
                    className={`flex items-center justify-between rounded-xl border p-3 transition ${
                      isActive
                        ? "liquid-glass-banner !rounded-2xl border border-[#4B7BFF]/45"
                        : "liquid-glass-card !rounded-2xl border border-white/50 hover:brightness-[1.03] dark:border-white/10"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void onSelectSemester(sem.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[14px] font-bold text-fg">{sem.name}</span>
                        {isActive ? (
                          <span className="liquid-glass-primary rounded-full px-2 py-0.5 text-[10px] font-semibold">
                            当前学期
                          </span>
                        ) : null}
                        {sem.isArchived ? (
                          <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            已归档
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[12px] text-fg-subtle">
                        共 {sem.totalWeeks} 周 ·{" "}
                        {sem.isStartDateConfirmed && sem.startDate
                          ? `开学日 ${sem.startDate}`
                          : "未设置开学日"}
                      </p>
                    </button>
                    <div className="flex items-center gap-1">
                      <Link
                        href={`/timetable/start-date?semesterId=${encodeURIComponent(sem.id)}`}
                        onClick={onClose}
                        className="liquid-glass-btn pressable rounded-xl px-2.5 py-1 text-[11px] font-medium text-fg-muted hover:text-fg"
                      >
                        开学日
                      </Link>
                      {sem.isArchived && onRestoreSemester ? (
                        <button
                          type="button"
                          onClick={() => void onRestoreSemester(sem.id)}
                          className="rounded-lg p-1.5 text-primary hover:bg-primary/10"
                          title="还原整学期"
                          aria-label={`还原学期 ${sem.name}`}
                        >
                          <ArchiveRestore className="h-4 w-4" />
                        </button>
                      ) : !sem.isArchived && onArchiveSemester ? (
                        <button
                          type="button"
                          onClick={() => void onArchiveSemester(sem.id)}
                          className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                          title="归档整学期"
                          aria-label={`归档学期 ${sem.name}`}
                        >
                          <Archive className="h-4 w-4" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setPendingDeleteSem(sem)}
                        className="rounded-lg p-1.5 text-fg-subtle hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                        aria-label={`删除学期 ${sem.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-3 border-t border-stroke/60 pt-4">
            <p className="text-[13px] font-semibold text-fg">新建学期</p>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="输入学期名称"
                className="input-base col-span-2"
                required
              />
              <input
                type="number"
                min={1}
                max={30}
                value={newTotalWeeks}
                onChange={(e) => setNewTotalWeeks(Math.max(1, Math.min(30, Number(e.target.value) || 20)))}
                className="input-base"
                title="总周数"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="liquid-glass-primary pressable inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-[13px] font-semibold disabled:opacity-45"
            >
              <Plus className="h-4 w-4" />
              {busy ? "创建中..." : "创建并切换为当前学期"}
            </button>
          </form>
        </div>
      </Dialog>

      <ConfirmDialog
        open={pendingDeleteSem !== null}
        onClose={() => setPendingDeleteSem(null)}
        onConfirm={async () => {
          if (!pendingDeleteSem) return;
          const targetId = pendingDeleteSem.id;
          setPendingDeleteSem(null);
          await onDeleteSemester(targetId);
        }}
        title="删除该学期及其课表？"
        consequence={
          pendingDeleteSem
            ? `将永久删除「${pendingDeleteSem.name}」及该学期内的排课记录，操作不可恢复。如仅想隐藏旧学期，建议改用归档。`
            : ""
        }
        destructiveLabel="确认删除学期"
        keepLabel="取消"
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// 4. Custom Section Bell Schedule Editor
// ---------------------------------------------------------------------------
/** 处理minuteshhmm。 */
function minutesToHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const hh = String(Math.floor(safe / 60)).padStart(2, "0");
  const mm = String(safe % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** UI 组件：渲染bell调度editor模态框界面与交互。 */
export function BellScheduleEditorModal({
  isOpen,
  periods,
  totalWeeks,
  onClose,
  onSave,
}: {
  isOpen: boolean;
  periods: PeriodTime[];
  totalWeeks: number;
  onClose: () => void;
  onSave: (nextPeriods: PeriodTime[], nextTotalWeeks: number) => Promise<void>;
}) {
  const [rows, setRows] = useState<PeriodTime[]>(periods);
  const [weeks, setWeeks] = useState<number>(totalWeeks);
  const [classDurationMin, setClassDurationMin] = useState<number>(45);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRows(periods);
      setWeeks(totalWeeks);
    }
  }, [isOpen, periods, totalWeeks]);

  const updateRow = (idx: number, field: "startTime" | "endTime", val: string) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const applyAfternoonStart = (startHour: number, startMinute: number, durationMin = classDurationMin) => {
    const breakMin = 10;
    const baseStart = startHour * 60 + startMinute;
    setRows((prev) =>
      prev.map((row) => {
        if (row.period >= 5 && row.period <= 8) {
          const offset = row.period - 5;
          const st = baseStart + offset * (durationMin + breakMin);
          return {
            ...row,
            startTime: minutesToHHMM(st),
            endTime: minutesToHHMM(st + durationMin),
          };
        }
        return row;
      }),
    );
  };

  const handleAddPeriod = () => {
    const nextNum = rows.length > 0 ? rows[rows.length - 1].period + 1 : 1;
    if (nextNum > 16) return;
    setRows([...rows, { period: nextNum, startTime: "20:00", endTime: "20:45" }]);
  };

  const handleRemoveLast = () => {
    if (rows.length <= 4) return;
    setRows(rows.slice(0, -1));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(rows, weeks);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const p5Start = rows.find((r) => r.period === 5)?.startTime;

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      placement="bottom"
      title={
        <span className="inline-flex items-center gap-2">
          <Clock className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <span>上课时间与节次作息设置</span>
        </span>
      }
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary !text-[13px]">
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="liquid-glass-primary pressable rounded-xl px-4 py-2 text-[13px] font-semibold disabled:opacity-45"
          >
            {saving ? "保存中..." : "保存配置"}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="liquid-glass-card flex items-center justify-between !rounded-2xl px-3.5 py-2.5">
          <span className="text-[13px] font-medium text-fg-muted">学期总周数</span>
          <input
            type="number"
            min={1}
            max={30}
            value={weeks}
            onChange={(e) => setWeeks(Math.max(1, Math.min(30, Number(e.target.value) || 20)))}
            className="input-base !w-20 text-center"
          />
        </div>

        <div className="liquid-glass-banner space-y-2 !rounded-2xl p-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-fg">下午第 5 节默认上课时间</span>
            <div className="flex items-center gap-1 text-[11px] text-fg-muted">
              <span>每节</span>
              {[40, 45, 50].map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => {
                    setClassDurationMin(dur);
                    const [h, m] = (p5Start || "13:00").split(":").map(Number);
                    applyAfternoonStart(Number.isFinite(h) ? h : 13, Number.isFinite(m) ? m : 0, dur);
                  }}
                  className={`rounded-lg px-1.5 py-0.5 font-medium transition ${
                    classDurationMin === dur
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted"
                  }`}
                >
                  {dur}m
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: "13:00 (默认)", h: 13, m: 0, code: "13:00" },
              { label: "13:30 开始", h: 13, m: 30, code: "13:30" },
              { label: "14:00 开始", h: 14, m: 0, code: "14:00" },
            ].map((preset) => (
              <button
                key={preset.code}
                type="button"
                onClick={() => applyAfternoonStart(preset.h, preset.m)}
                className={`rounded-xl py-1.5 text-[11.5px] font-semibold transition ${
                  p5Start === preset.code
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg hover:brightness-[1.03]"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          {rows.map((p, idx) => (
            <div key={p.period} className="grid grid-cols-[64px_1fr_auto_1fr] items-center gap-2">
              <span className="text-[12px] font-semibold text-fg-muted">第 {p.period} 节</span>
              <input
                type="time"
                value={p.startTime}
                onChange={(e) => updateRow(idx, "startTime", e.target.value)}
                className="input-base !py-1.5 text-[12px]"
              />
              <span className="text-fg-subtle">-</span>
              <input
                type="time"
                value={p.endTime}
                onChange={(e) => updateRow(idx, "endTime", e.target.value)}
                className="input-base !py-1.5 text-[12px]"
              />
            </div>
          ))}
        </div>
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={handleAddPeriod}
            disabled={rows.length >= 16}
            className="btn-secondary flex-1 justify-center !py-1.5 !text-[12px]"
          >
            + 增加一节
          </button>
          <button
            type="button"
            onClick={handleRemoveLast}
            disabled={rows.length <= 4}
            className="btn-secondary flex-1 justify-center !py-1.5 !text-[12px]"
          >
            - 减少末节
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// 5. Manual Add / Audit Course Form Modal ("手动添课" & "蹭课")
// ---------------------------------------------------------------------------
export function CourseFormModal({
  isOpen,
  mode,
  initialCourse,
  totalWeeks,
  maxSection,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  mode: CourseSource;
  initialCourse?: NormalizedCourse | null;
  totalWeeks: number;
  maxSection: number;
  onClose: () => void;
  onSubmit: (course: NormalizedCourse) => Promise<void>;
}) {
  const [name, setName] = useState(initialCourse?.name ?? "");
  const [teacher, setTeacher] = useState(initialCourse?.teacher ?? "");
  const [location, setLocation] = useState(initialCourse?.location ?? "");
  const [className, setClassName] = useState(initialCourse?.className ?? "");
  const [dayOfWeek, setDayOfWeek] = useState(initialCourse?.dayOfWeek ?? 1);
  const [startSection, setStartSection] = useState(initialCourse?.startSection ?? 1);
  const [endSection, setEndSection] = useState(initialCourse?.endSection ?? 2);
  const [weeks, setWeeks] = useState<number[]>(
    initialCourse?.weeks?.length
      ? initialCourse.weeks
      : Array.from({ length: Math.min(16, totalWeeks) }, (_, i) => i + 1),
  );
  const [colorTouched, setColorTouched] = useState(Boolean(initialCourse));
  const [color, setColor] = useState(() =>
    resolvePastelCourseTheme(initialCourse?.color, initialCourse?.name).swatch,
  );
  const [note, setNote] = useState(initialCourse?.note ?? "");
  const [saving, setSaving] = useState(false);

  const toggleWeek = (w: number) => {
    setWeeks((prev) =>
      prev.includes(w) ? prev.filter((item) => item !== w) : [...prev, w].sort((a, b) => a - b),
    );
  };

  const selectAllWeeks = () => setWeeks(Array.from({ length: totalWeeks }, (_, i) => i + 1));
  const selectOddWeeks = () =>
    setWeeks(Array.from({ length: totalWeeks }, (_, i) => i + 1).filter((w) => w % 2 === 1));
  const selectEvenWeeks = () =>
    setWeeks(Array.from({ length: totalWeeks }, (_, i) => i + 1).filter((w) => w % 2 === 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || weeks.length === 0) return;
    setSaving(true);
    try {
      await onSubmit({
        id: initialCourse?.id,
        courseId: initialCourse?.courseId,
        courseHash: initialCourse?.courseHash ?? "",
        name: name.trim(),
        className: className.trim() || null,
        teacher: teacher.trim() || null,
        location: location.trim() || null,
        dayOfWeek,
        startSection,
        endSection: Math.max(startSection, endSection),
        weeks,
        rawWeekText: `${weeks[0]}-${weeks[weeks.length - 1]}周`,
        credits: initialCourse?.credits ?? null,
        color,
        note: note.trim() || null,
        source: initialCourse?.source ?? mode,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const title = initialCourse
    ? "编辑课程信息"
    : mode === "audit"
      ? "添加蹭课计划"
      : "手动添课";

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      placement="bottom"
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{title}</span>
          {mode === "audit" && !initialCourse ? (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              旁听 / 蹭课（重导不被覆盖）
            </span>
          ) : null}
        </span>
      }
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary !text-[13px]">
            取消
          </button>
          <button
            type="submit"
            form="timetable-course-form"
            disabled={saving || !name.trim() || weeks.length === 0}
            className="liquid-glass-primary pressable rounded-xl px-4 py-2 text-[13px] font-semibold disabled:opacity-45"
          >
            {saving ? "保存中..." : initialCourse ? "保存修改" : "确认添加"}
          </button>
        </div>
      }
    >
      <form id="timetable-course-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1 block text-[12px] font-semibold text-fg-muted">课程名称 *</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => {
              const nextName = e.target.value;
              setName(nextName);
              if (!colorTouched) {
                setColor(resolvePastelCourseTheme(null, nextName).swatch);
              }
            }}
            placeholder="输入课程名称"
            className="input-base"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">任课教师</label>
            <input
              type="text"
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
              placeholder="选填"
              className="input-base"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">上课地点 / 教室</label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="输入上课教室（选填）"
              className="input-base"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">星期</label>
            <select
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(Number(e.target.value))}
              className="input-base"
            >
              {DAY_LABELS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">开始节次</label>
            <select
              value={startSection}
              onChange={(e) => {
                const s = Number(e.target.value);
                setStartSection(s);
                if (endSection < s) setEndSection(s);
              }}
              className="input-base"
            >
              {Array.from({ length: maxSection }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  第 {n} 节
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">结束节次</label>
            <select
              value={endSection}
              onChange={(e) => setEndSection(Number(e.target.value))}
              className="input-base"
            >
              {Array.from({ length: maxSection }, (_, i) => i + 1)
                .filter((n) => n >= startSection)
                .map((n) => (
                  <option key={n} value={n}>
                    第 {n} 节
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-[12px] font-semibold text-fg-muted">
              上课周次（已选 {weeks.length} 周）
            </label>
            <div className="flex gap-1.5 text-[11px]">
              <button type="button" onClick={selectAllWeeks} className="text-primary hover:underline">
                全选
              </button>
              <button type="button" onClick={selectOddWeeks} className="text-primary hover:underline">
                单周
              </button>
              <button type="button" onClick={selectEvenWeeks} className="text-primary hover:underline">
                双周
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: totalWeeks }, (_, i) => i + 1).map((w) => {
              const selected = weeks.includes(w);
              return (
                <button
                  key={w}
                  type="button"
                  onClick={() => toggleWeek(w)}
                  className={`rounded-xl py-1.5 text-[12px] font-semibold transition ${
                    selected
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg"
                  }`}
                >
                  {w}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">合班/教学班</label>
            <input
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="选填"
              className="input-base"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-fg-muted">
              卡片色标（同课名自动同色）
            </label>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {COURSE_COLOR_PALETTE.map((c: string) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColorTouched(true);
                    setColor(c);
                  }}
                  style={{ backgroundColor: c }}
                  className={`h-6 w-6 rounded-full border border-slate-300/80 transition dark:border-white/25 ${
                    color.toLowerCase() === c.toLowerCase()
                      ? "ring-2 ring-sky-500 ring-offset-1"
                      : "opacity-90 hover:opacity-100"
                  }`}
                  aria-label={`选择颜色 ${c}`}
                />
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[12px] font-semibold text-fg-muted">备注</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="输入课程备注（选填）"
            className="input-base"
          />
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// 6. Overlap / Course Detail Drawer (handles single or stacked conflicting courses)
// ---------------------------------------------------------------------------
/** UI 组件：渲染conflictclustersheet界面与交互。 */
export function ConflictClusterSheet({
  cluster,
  selectedWeek,
  onClose,
  onEditCourse,
  onDeleteCourse,
  onStartClass,
}: {
  cluster: CourseGridCluster | null;
  selectedWeek: number;
  onClose: () => void;
  onEditCourse: (course: NormalizedCourse) => void;
  onDeleteCourse: (course: NormalizedCourse) => Promise<void>;
  onStartClass?: (course: NormalizedCourse) => void;
}) {
  const [pendingDeleteCourse, setPendingDeleteCourse] = useState<NormalizedCourse | null>(null);

  const formatWeekText = (course: CourseWithWeekFlag) => {
    if (course.rawWeekText) {
      const cleaned = course.rawWeekText.trim();
      return cleaned.endsWith("周") ? cleaned : `${cleaned} 周`;
    }
    return `${course.weeks.join(", ")} 周`;
  };

  return (
    <>
      <Dialog
        open={Boolean(cluster)}
        onClose={onClose}
        placement="bottom"
        title={
          cluster
            ? `${DAY_LABELS[cluster.dayOfWeek - 1]} 第 ${cluster.startSection}-${cluster.endSection} 节`
            : "课程时间段详情"
        }
        description={
          cluster
            ? cluster.conflictCount > 1
              ? `该时段共有 ${cluster.conflictCount} 门排课（含重课/跨周排课）`
              : "课程详细排课与课堂操作"
            : undefined
        }
      >
        {cluster ? (
          <div className="space-y-3">
            {cluster.conflictCount > 1 ? (
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>该节次存在 {cluster.conflictCount} 门课程时段重叠，下方可逐一查看或编辑。</span>
              </div>
            ) : null}

            {cluster.courses.map((course: CourseWithWeekFlag) => {
              const isCurrent = course.weeks.includes(selectedWeek);
              return (
                <div
                  key={course.id || course.courseHash}
                  className="liquid-glass-card !rounded-2xl p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full border border-slate-300/70 dark:border-white/25"
                          style={{ backgroundColor: resolvePastelCourseTheme(course.color, course.name).swatch }}
                        />
                        <h4 className="text-[15px] font-bold text-fg">{course.name}</h4>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isCurrent
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : "bg-surface-muted text-fg-subtle"
                          }`}
                        >
                          {isCurrent ? "本周上课" : "非本周"}
                        </span>
                        {course.source === "audit" ? (
                          <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            蹭课
                          </span>
                        ) : course.source === "manual" ? (
                          <span className="liquid-glass-banner rounded-full px-2 py-0.5 text-[10px] font-semibold text-[#4B7BFF]">
                            手动
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 space-y-1 text-[12px] text-fg-muted">
                        {course.teacher ? (
                          <p className="flex items-center gap-1.5">
                            <User className="h-3.5 w-3.5 text-fg-subtle" />
                            <span>{course.teacher}</span>
                            {course.className ? (
                              <span className="text-fg-subtle">· {course.className}</span>
                            ) : null}
                          </p>
                        ) : null}
                        {course.location ? (
                          <p className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 text-fg-subtle" />
                            <span>{course.location}</span>
                          </p>
                        ) : null}
                        <p className="text-fg-subtle">
                          周次：{formatWeekText(course)}
                        </p>
                        {course.note ? <p className="text-fg-subtle">备注：{course.note}</p> : null}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2 border-t border-stroke/50 pt-3">
                    {onStartClass && course.id ? (
                      <button
                        type="button"
                        onClick={() => onStartClass(course)}
                        className="liquid-glass-primary pressable rounded-xl px-3 py-1.5 text-[12px] font-semibold"
                      >
                        开始上课录音
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onEditCourse(course)}
                      className="btn-secondary !px-3 !py-1.5 !text-[12px]"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteCourse(course)}
                      className="rounded-xl border border-rose-500/35 px-3 py-1.5 text-[12px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={pendingDeleteCourse !== null}
        onClose={() => setPendingDeleteCourse(null)}
        onConfirm={async () => {
          if (!pendingDeleteCourse) return;
          const target = pendingDeleteCourse;
          setPendingDeleteCourse(null);
          await onDeleteCourse(target);
        }}
        title="从课表中删除该课程？"
        consequence={
          pendingDeleteCourse
            ? `将从当前学期课表移除「${pendingDeleteCourse.name}」（已生成的课堂笔记与闪卡不会被删除）。`
            : ""
        }
        destructiveLabel="确认删除课程"
        keepLabel="取消"
      />
    </>
  );
}
