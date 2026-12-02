"use client";

import { useMemo, useRef, useState } from "react";
import type { TimetableImagePreview as Preview, TimetableSlotCreate } from "@scholarpulse/shared";
import { Dialog } from "@/components/ui";
import { confirmTimetableImage, errorMessage } from "@/lib/api";
import { syncRemindersAndWidget } from "@/lib/study-reminders";

const weekdays = ["", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];

/** 格式化课程上课周次区间说明文本。 */
function describeWeeks(slot: TimetableSlotCreate): string {
  if (slot.weekType === "custom") return `第 ${slot.customWeeks?.join("、") || "—"} 周`;
  const qualifier = slot.weekType === "odd" ? "（单周）" : slot.weekType === "even" ? "（双周）" : "";
  return `第 ${slot.startWeek ?? 1}–${slot.endWeek ?? 16} 周${qualifier}`;
}

/** UI 组件：渲染截图/Word/PDF 识别后的课程预览与确认导入弹窗；当前已有排课时主动询问是否覆盖。 */
export function TimetableImagePreview({
  preview,
  semesterId,
  existingCourseCount = 0,
  title = "核对截图识别结果",
  onClose,
  onImported,
}: {
  preview: Preview;
  semesterId?: string | null;
  existingCourseCount?: number;
  title?: string;
  onClose: () => void;
  onImported: (importedCount: number, skippedDuplicates: number, replaced: boolean) => void;
}) {
  const hasExisting = existingCourseCount > 0;
  const [overwritePromptOpen, setOverwritePromptOpen] = useState(false);

  // 有既有课表时，重复项也允许被勾选（用于“覆盖原有课表”模式）；仅格式错误的条目不可选
  const selectableIndexes = useMemo(
    () =>
      preview.rows.flatMap((row, index) =>
        row.problems.length > 0 || (!hasExisting && row.duplicate) ? [] : [index],
      ),
    [hasExisting, preview.rows],
  );

  const [selected, setSelected] = useState(() => {
    const initial = preview.rows.flatMap((row, index) =>
      row.problems.length > 0 || (!hasExisting && (row.duplicate || row.conflicts.length > 0))
        ? []
        : [index],
    );
    return new Set(initial);
  });
  const [allowConflicts, setAllowConflicts] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // 内部冲突（本次导入的新课彼此重叠）
  const internalConflicting = preview.rows.some(
    (row, index) =>
      selected.has(index) &&
      row.conflicts.some((conflict) => conflict.rowIndex != null && selected.has(conflict.rowIndex)),
  );
  // 全部冲突（含与旧课表重叠）
  const anyConflicting = preview.rows.some(
    (row, index) =>
      selected.has(index) &&
      row.conflicts.some((conflict) => conflict.rowIndex == null || selected.has(conflict.rowIndex)),
  );
  const needsConflictConfirm = hasExisting ? internalConflicting : anyConflicting;
  const allSelectableChecked =
    selectableIndexes.length > 0 && selectableIndexes.every((idx) => selected.has(idx));

  /** 在课表图片/文档解析预览弹窗中切换单节候选课程的导入勾选态。 */
  function toggle(index: number) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
    setAllowConflicts(false);
    setError(null);
  }

  /** 一键全选或全不选所有合法可导入的解析课程条目。 */
  function toggleAllSelectable() {
    if (allSelectableChecked) {
      setSelected(new Set());
    } else {
      setSelected(new Set(selectableIndexes));
    }
    setAllowConflicts(false);
    setError(null);
  }

  /** 执行入库（replaceExisting=true 覆盖旧课表；false 追加合并）。 */
  async function executeImport(replaceExisting: boolean) {
    if (pending.current || !selected.size) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    setOverwritePromptOpen(false);
    try {
      const slots = preview.rows
        .filter((_, index) => selected.has(index))
        .map((row) => ({
          ...row.slot,
          ...(semesterId ? { semesterId } : {}),
        }));
      const effectiveAllowConflicts = replaceExisting ? allowConflicts : allowConflicts || anyConflicting;
      const result = await confirmTimetableImage(
        slots,
        effectiveAllowConflicts,
        semesterId,
        replaceExisting,
      );
      void syncRemindersAndWidget().catch(() => {});
      onImported(result.importedCount, result.skippedDuplicates, replaceExisting);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  /** 点击确认导入：若当前已有课表，先弹窗询问是否覆盖之前课程；否则直接导入。 */
  function handleConfirmClick() {
    if (pending.current || !selected.size || (needsConflictConfirm && !allowConflicts)) return;
    if (hasExisting) {
      setOverwritePromptOpen(true);
      return;
    }
    void executeImport(false);
  }

  return (
    <>
      <Dialog
        open
        title={title}
        description="核对课程名、节次、周次、教师和教室，勾选要导入当前学期的排课。"
        testId="timetable-image-preview"
        onClose={() => {
          if (!pending.current) onClose();
        }}
        footer={
          <>
            <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              data-testid="timetable-image-confirm-btn"
              disabled={saving || !selected.size || (needsConflictConfirm && !allowConflicts)}
              onClick={handleConfirmClick}
            >
              {saving ? "正在保存…" : `确认导入（${selected.size} 项）`}
            </button>
          </>
        }
      >
        {preview.warnings.map((warning) => (
          <p key={warning} className="mb-2 text-[12px] text-warning">
            {warning}
          </p>
        ))}
        {hasExisting ? (
          <p className="mb-2.5 rounded-xl border border-amber-300/60 bg-amber-50/85 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200">
            当前学期已有 <strong>{existingCourseCount}</strong> 门排课，点击「确认导入」后会询问是否覆盖原有课表或追加合并。
          </p>
        ) : null}
        {selectableIndexes.length > 0 ? (
          <div className="mb-2.5 flex items-center justify-between text-[12px] text-fg-muted">
            <span>
              共识别 {preview.rows.length} 门排课 · 已选 {selected.size} 项
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={toggleAllSelectable}
              className="font-medium text-primary hover:underline"
            >
              {allSelectableChecked ? "取消全选" : "全选可导入项"}
            </button>
          </div>
        ) : null}
        <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-0.5">
          {preview.rows.map((row, index) => {
            const slot = row.slot;
            const disabled = saving || row.problems.length > 0 || (!hasExisting && row.duplicate);
            return (
              <li key={index} className="liquid-glass-card !rounded-2xl p-3">
                <label className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-primary"
                    checked={selected.has(index)}
                    disabled={disabled}
                    onChange={() => toggle(index)}
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="block break-words text-[14px] text-fg">{slot.courseName}</strong>
                    <span className="mt-0.5 block text-[12px] text-fg-muted">
                      {weekdays[slot.dayOfWeek]} · 第 {slot.startPeriod}
                      {slot.endPeriod > slot.startPeriod ? `–${slot.endPeriod}` : ""} 节 ·{" "}
                      {describeWeeks(slot)}
                    </span>
                    {(slot.teacher || slot.location) && (
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-fg-muted">
                        {slot.teacher ? <span>教师：{slot.teacher}</span> : null}
                        {slot.location ? <span>教室：{slot.location}</span> : null}
                      </span>
                    )}
                  </span>
                </label>
                {row.duplicate && (
                  <p className="mt-1 text-[11.5px] text-fg-subtle">
                    {hasExisting
                      ? "与当前课表存在相同排课（选择“覆盖”时将全新写入，“追加合并”时自动跳过）"
                      : "已存在相同排课，将自动跳过"}
                  </p>
                )}
                {row.requiresReview && !row.duplicate && (
                  <p className="mt-1 text-[11.5px] text-warning">
                    {row.confidence == null
                      ? "部分周次采用了默认 1–16 周，请核对后导入"
                      : `识别置信度 ${Math.round(row.confidence * 100)}%，请核对课程与节次`}
                  </p>
                )}
                {[...row.problems, ...new Set(row.conflicts.map((conflict) => conflict.label))].map(
                  (problem) => (
                    <p key={problem} className="mt-1 text-[11.5px] text-danger">
                      {problem}
                    </p>
                  ),
                )}
              </li>
            );
          })}
        </ul>
        {needsConflictConfirm && (
          <label className="mt-4 flex items-start gap-2 text-[12px] text-danger">
            <input
              type="checkbox"
              checked={allowConflicts}
              disabled={saving}
              onChange={(event) => setAllowConflicts(event.target.checked)}
            />
            我已核对，仍保留所选的冲突课程
          </label>
        )}
        {error && (
          <p role="alert" className="mt-3 text-[12px] text-danger">
            {error}
          </p>
        )}
      </Dialog>

      {/* 已有课程时二次确认：覆盖原有课表 vs 追加合并 */}
      <Dialog
        open={overwritePromptOpen}
        onClose={() => {
          if (!saving) setOverwritePromptOpen(false);
        }}
        title="已有课程，是否覆盖原课表？"
        description={`当前学期已有 ${existingCourseCount} 门排课。请选择用本次识别的 ${selected.size} 门课程覆盖旧课表，或追加合并到现有课表。`}
        testId="timetable-overwrite-confirm-dialog"
        preventBackdropClose={saving}
      >
        <div className="flex flex-col gap-2.5 pt-1">
          <button
            type="button"
            disabled={saving}
            data-testid="timetable-overwrite-replace-btn"
            onClick={() => void executeImport(true)}
            className="pressable inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl bg-rose-600 px-4 text-[13.5px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
          >
            覆盖原有课表（清空旧排课后导入）
          </button>
          <button
            type="button"
            disabled={saving}
            data-testid="timetable-overwrite-merge-btn"
            onClick={() => void executeImport(false)}
            className="liquid-glass-primary pressable inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl px-4 text-[13.5px] font-semibold disabled:opacity-50"
          >
            追加合并（保留原有课程）
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => setOverwritePromptOpen(false)}
            className="btn-ghost w-full"
          >
            取消
          </button>
        </div>
      </Dialog>
    </>
  );
}
