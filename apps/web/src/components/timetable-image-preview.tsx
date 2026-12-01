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

/** UI 组件：渲染截图识别后的课程预览与确认导入弹窗，默认勾选所有有效非冲突条目并支持全选切换。 */
export function TimetableImagePreview({
  preview,
  semesterId,
  title = "核对截图识别结果",
  onClose,
  onImported,
}: {
  preview: Preview;
  semesterId?: string | null;
  title?: string;
  onClose: () => void;
  onImported: (importedCount: number, skippedDuplicates: number) => void;
}) {
  // 默认勾选所有非重复、无格式错误的条目（即使 requiresReview=true 也默认勾选并附带醒目核对提示，避免按钮置灰为 0 项）
  const selectableIndexes = useMemo(
    () =>
      preview.rows.flatMap((row, index) =>
        row.duplicate || row.problems.length > 0 ? [] : [index],
      ),
    [preview.rows],
  );

  const [selected, setSelected] = useState(
    () =>
      new Set(
        preview.rows.flatMap((row, index) =>
          row.duplicate || row.problems.length > 0 || row.conflicts.length > 0 ? [] : [index],
        ),
      ),
  );
  const [allowConflicts, setAllowConflicts] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const conflicting = preview.rows.some(
    (row, index) =>
      selected.has(index) &&
      row.conflicts.some((conflict) => conflict.rowIndex == null || selected.has(conflict.rowIndex)),
  );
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

  /** 将已勾选的课表解析条目提交给父级完成最终入库。 */
  async function confirm() {
    if (pending.current || !selected.size || (conflicting && !allowConflicts)) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      const slots = preview.rows
        .filter((_, index) => selected.has(index))
        .map((row) => ({
          ...row.slot,
          ...(semesterId ? { semesterId } : {}),
        }));
      const result = await confirmTimetableImage(slots, allowConflicts, semesterId);
      void syncRemindersAndWidget().catch(() => {});
      onImported(result.importedCount, result.skippedDuplicates);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      title={title}
      description="核对课程名、节次和周次，勾选要导入当前学期的排课。"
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
            disabled={saving || !selected.size || (conflicting && !allowConflicts)}
            onClick={() => void confirm()}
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
      <ul className="max-h-[52vh] space-y-2 overflow-y-auto pr-0.5">
        {preview.rows.map((row, index) => {
          const slot = row.slot;
          return (
            <li key={index} className="liquid-glass-card !rounded-2xl p-3">
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-primary"
                  checked={selected.has(index)}
                  disabled={saving || row.duplicate || row.problems.length > 0}
                  onChange={() => toggle(index)}
                />
                <span className="min-w-0 flex-1">
                  <strong className="block break-words text-[14px] text-fg">{slot.courseName}</strong>
                  <span className="block text-[12px] text-fg-muted">
                    {weekdays[slot.dayOfWeek]} · 第 {slot.startPeriod}–{slot.endPeriod} 节 ·{" "}
                    {describeWeeks(slot)}
                  </span>
                  {(slot.teacher || slot.location) && (
                    <span className="block text-[12px] text-fg-muted">
                      {[slot.teacher, slot.location].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
              </label>
              {row.duplicate && (
                <p className="mt-1 text-[12px] text-fg-subtle">已存在相同排课，将自动跳过</p>
              )}
              {row.requiresReview && !row.duplicate && (
                <p className="mt-1 text-[12px] text-warning">
                  {row.confidence == null
                    ? "部分周次采用了默认 1–16 周，请核对后导入"
                    : `识别置信度 ${Math.round(row.confidence * 100)}%，请核对课程与节次`}
                </p>
              )}
              {[...row.problems, ...new Set(row.conflicts.map((conflict) => conflict.label))].map(
                (problem) => (
                  <p key={problem} className="mt-1 text-[12px] text-danger">
                    {problem}
                  </p>
                ),
              )}
            </li>
          );
        })}
      </ul>
      {conflicting && (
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
  );
}
