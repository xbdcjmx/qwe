"use client";

import { Check, Loader2, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { errorMessage, typedCall } from "@/lib/api";
import type { DoubtMarker } from "@/lib/types";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { cn, formatClock } from "@/lib/utils";

/** UI 组件：渲染疑问点标记点列出界面与交互。 */
export function DoubtMarkerList({
  sessionId,
  refreshKey = 0,
}: {
  sessionId: string;
  refreshKey?: number;
}) {
  const [markers, setMarkers] = useState<DoubtMarker[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DoubtMarker | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setMarkers([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void typedCall<DoubtMarker[]>(`/sessions/${sessionId}/doubt-markers`)
      .then((rows) => {
        if (!cancelled) {
          setMarkers(rows);
          setError(null);
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, refreshKey]);

  /** 切换单条课堂疑问标记的“已解决/待复盘”状态。 */
  async function toggle(marker: DoubtMarker) {
    try {
      const next = await typedCall<DoubtMarker>(`/doubt-markers/${marker.id}`, {
        method: "PATCH",
        body: JSON.stringify({ resolved: !marker.resolved }),
      });
      setMarkers((previous) =>
        previous.map((item) => (item.id === next.id ? next : item)),
      );
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 执行二次确认后的课堂疑问标记删除操作。 */
  async function removeConfirmed() {
    if (!deleteTarget) return;
    await typedCall<{ deleted: boolean; id: string }>(`/doubt-markers/${deleteTarget.id}`, {
      method: "DELETE",
    });
    setMarkers((previous) => previous.filter((item) => item.id !== deleteTarget.id));
    setError(null);
  }

  if (markers.length === 0 && !error) {
    return null;
  }

  return (
    <>
      <section className="liquid-glass-card rounded-2xl p-4 sm:p-5" data-testid="doubt-timeline">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-fg">课堂疑问标记</h2>
          <span className="rounded-full bg-white/75 px-2 py-0.5 font-mono text-[10.5px] text-fg-subtle">
            {markers.length} 条
          </span>
        </div>
        {loading ? <Loader2 className="h-4 w-4 animate-spin text-fg-subtle" /> : null}
      </div>

      {error ? (
        <p className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-[12px] text-danger">{error}</p>
      ) : null}

      {markers.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {markers.map((marker) => (
            <li
              key={marker.id}
              data-testid="doubt-item"
              className={cn(
                "flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 transition-colors duration-150",
                marker.resolved
                  ? "border-success-border bg-success-soft/30 text-fg"
                  : "border-white/60 bg-white/65 text-fg",
              )}
            >
              <button
                type="button"
                onClick={() => void toggle(marker)}
                data-testid="doubt-toggle"
                className="min-h-[40px] min-w-0 flex-1 text-left"
              >
                <span className="flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle">
                  <span className="font-mono tabular-nums">{formatClock(marker.atMs)}</span>
                  <span
                    className={cn(
                      "rounded-md border px-2 py-0.5 font-mono text-[10px]",
                      marker.resolved ? "border-success-border bg-success-soft text-success" : "border-warning-border bg-warning-soft text-warning",
                    )}
                  >
                    {marker.resolved ? "已解决" : "待解答"}
                  </span>
                  {marker.resolved ? <Check className="h-3 w-3 text-success" /> : null}
                </span>
                <span className="mt-1 block break-words text-[13px] leading-relaxed text-fg">
                  {marker.label || "课堂疑问"}
                  {marker.note ? ` · ${marker.note}` : ""}
                </span>
              </button>
              <button
                type="button"
                aria-label="删除疑问"
                onClick={() => setDeleteTarget(marker)}
                className="touch-target inline-flex items-center justify-center rounded-lg text-fg-subtle hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      </section>
      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={removeConfirmed}
        importance="low"
        title="删除这条课堂疑问？"
        description={deleteTarget ? `时间点 ${formatClock(deleteTarget.atMs)} · 「${deleteTarget.label || "课堂疑问"}」` : undefined}
      />
    </>
  );
}