"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  HelpCircle,
  Pencil,
  Volume2,
  X,
} from "lucide-react";

import { popDialog, pushDialog } from "@/components/ui/dialog-stack";
import { fetchReviewQueue, typedCall } from "@/lib/api";
import { buildSessionLink } from "@/lib/session-link";
import { KatexMarkdown } from "./katex-markdown";
import type { ReviewQueueOut, NoteBlock, CorrectionOut, SessionSummary } from "@/lib/types";

interface ReviewQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  sessionId?: string;
  /** 可选传入含待核对项的多堂课，允许用户直接在抽屉内切换 */
  sessions?: SessionSummary[];
  onUpdated?: () => void;
}

/** UI 组件：渲染复习页离线队列抽屉面板界面与交互。 */
export function ReviewQueueDrawer({
  open,
  onClose,
  sessionId,
  sessions = [],
  onUpdated,
}: ReviewQueueDrawerProps) {
  const [activeSessionId, setActiveSessionId] = useState(sessionId || "");
  const [data, setData] = useState<ReviewQueueOut | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteBlock | null>(null);
  const [editContent, setEditContent] = useState("");
  const [learnTerm, setLearnTerm] = useState(true);
  const [wrongWord, setWrongWord] = useState("");
  const [correctWord, setCorrectWord] = useState("");
  const [saving, setSaving] = useState(false);
  const [resolvingDoubtId, setResolvingDoubtId] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (sessionId) setActiveSessionId(sessionId);
  }, [sessionId]);

  const pendingSessions = sessions.filter((s) => (s.needsReviewCount || 0) > 0);

  useEffect(() => {
    if (!open) return;
    pushDialog("review-queue-drawer", onClose, { inertAppRoot: false });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      popDialog("review-queue-drawer");
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    const targetSid = activeSessionId || sessionId;
    if (!open || !targetSid) return;
    let cancelled = false;
    setLoading(true);
    fetchReviewQueue(targetSid)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => console.error("加载待复核队列失败:", err))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeSessionId, sessionId]);

  if (!open) return null;

  const targetSid = activeSessionId || sessionId || "";

  /** 在待复盘抽屉中一键将指定疑问标记置为已解决。 */
  async function handleResolveDoubt(doubtId: string) {
    if (resolvingDoubtId) return;
    setResolvingDoubtId(doubtId);
    setSaveError(null);
    try {
      await typedCall(`/doubt-markers/${encodeURIComponent(doubtId)}`, {
        method: "PATCH",
        body: JSON.stringify({ resolved: true }),
      });
      if (targetSid) {
        const refreshed = await fetchReviewQueue(targetSid);
        setData(refreshed);
      }
      onUpdated?.();
    } catch {
      setSaveError("标记疑问已解决失败，请稍后重试。");
    } finally {
      setResolvingDoubtId(null);
    }
  }

  /** 在待复盘抽屉中展开单条低置信度笔记块的纠错编辑器。 */
  function startEdit(note: NoteBlock) {
    setEditingNote(note);
    setEditContent(note.contentMd);
    setWrongWord("");
    setCorrectWord("");
    setLearnTerm(true);
    setSaveNotice(null);
  }

  /** 提交对低置信度笔记块的人工纠错修订并更新置信状态。 */
  async function handleSaveCorrection() {
    if (!editingNote) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        correctedText: editContent,
        errorType: "asr",
      };
      if (learnTerm && correctWord.trim()) {
        payload.termCorrections = [
          {
            wrongText: wrongWord.trim() || undefined,
            canonicalTerm: correctWord.trim(),
          },
        ];
      }
      const res = await typedCall<CorrectionOut>(`/notes/${editingNote.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const count = res.termsLearned ?? 0;
      setSaveNotice(
        count > 0
          ? `修正成功，并已沉淀 ${count} 条专业学科术语`
          : "修正成功",
      );
      setTimeout(() => {
        setEditingNote(null);
        setSaveNotice(null);
        if (targetSid) {
          fetchReviewQueue(targetSid).then(setData);
        }
        onUpdated?.();
      }, 900);
    } catch {
      setSaveError("保存修正失败，请检查网络连接后重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-slate-950/35 backdrop-blur-[8px] transition-opacity"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="liquid-glass-sheet flex h-full w-full max-w-lg flex-col border-l border-white/35 dark:border-white/10">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stroke px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <h2 className="text-[16px] font-semibold text-fg">课堂转写校对</h2>
            {data ? (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600">
                {data.totalPending} 条待核对
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="关闭校对抽屉"
            onClick={onClose}
            className="liquid-glass-btn flex h-10 w-10 items-center justify-center rounded-full text-fg-subtle hover:text-fg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 多堂课切换条 */}
        {pendingSessions.length > 1 ? (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-stroke/50 px-5 py-2.5">
            {pendingSessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSessionId(s.id)}
                className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                  targetSid === s.id
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg"
                }`}
              >
                {s.title} ({s.needsReviewCount})
              </button>
            ))}
          </div>
        ) : null}

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {saveError ? (
            <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-[12px] text-danger">
              {saveError}
            </div>
          ) : null}
          {loading ? (
            <div className="py-12 text-center text-[13px] text-fg-subtle">
              正在获取待复核内容…
            </div>
          ) : !data || data.totalPending === 0 ? (
            <div className="py-16 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
              <p className="mt-3 text-[14px] font-medium text-fg">当前课堂没有待复核项</p>
              <p className="mt-1 text-[12px] text-fg-subtle">
                所有推导置信度均达标，疑问已全部解答
              </p>
            </div>
          ) : (
            <>
              {/* 低置信度笔记 */}
              {data.lowConfidenceNotes.length > 0 && (
                <div className="space-y-3">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <BookOpen className="h-4 w-4 text-primary" />
                    需复核的推导与概念（{data.lowConfidenceNotes.length}条）
                  </h3>
                  {data.lowConfidenceNotes.map((note) => (
                    <div
                      key={note.id}
                      className="rounded-xl border border-stroke bg-surface-muted/40 p-3.5 text-[13px]"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600">
                          置信度 {Math.round(note.confidenceScore * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => startEdit(note)}
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                        >
                          <Pencil className="h-3 w-3" />
                          修正
                        </button>
                      </div>
                      <KatexMarkdown content={note.contentMd} />
                    </div>
                  ))}
                </div>
              )}

              {/* 低置信度录音片段 */}
              {data.lowConfidenceAudio.length > 0 && (
                <div className="space-y-3">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <Volume2 className="h-4 w-4 text-primary" />
                    待核对原声录音（{data.lowConfidenceAudio.length}段）
                  </h3>
                  {data.lowConfidenceAudio.map((aud) => (
                    <div
                      key={aud.segmentId}
                      className="rounded-xl border border-stroke bg-surface-muted/40 p-3.5 text-[13px]"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-fg-subtle">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {Math.floor(aud.startMs / 1000)}秒 - {Math.floor(aud.endMs / 1000)}秒
                        </span>
                        <div className="flex items-center gap-2">
                          <span>置信度 {Math.round(aud.confidence * 100)}%</span>
                          {targetSid ? (
                            <Link
                              href={buildSessionLink(targetSid, { t: Math.max(0, Math.round(aud.startMs)) })}
                              onClick={onClose}
                              className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                            >
                              去原课堂回听
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : null}
                        </div>
                      </div>
                      <p className="text-fg">{aud.transcript}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* 课堂疑问 */}
              {data.unresolvedDoubts.length > 0 && (
                <div className="space-y-3">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <HelpCircle className="h-4 w-4 text-amber-600" />
                    待解答随堂疑问（{data.unresolvedDoubts.length}条）
                  </h3>
                  {data.unresolvedDoubts.map((d) => (
                    <div
                      key={d.id}
                      className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-[13px]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-fg">{d.label}</p>
                          {d.note && <p className="mt-1 text-[12px] text-fg-subtle">{d.note}</p>}
                        </div>
                        <button
                          type="button"
                          disabled={resolvingDoubtId === d.id}
                          onClick={() => void handleResolveDoubt(d.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/25 disabled:opacity-50 dark:text-emerald-300"
                        >
                          <Check className="h-3 w-3" />
                          {resolvingDoubtId === d.id ? "处理中…" : "已弄懂"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* 修正抽屉/对话框 */}
        {editingNote && (
          <div className="border-t border-stroke bg-surface p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-fg">修正推导内容</span>
              <button
                type="button"
                onClick={() => setEditingNote(null)}
                className="text-[12px] text-fg-subtle hover:text-fg"
              >
                取消
              </button>
            </div>
            <textarea
              rows={3}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full rounded-lg border border-stroke bg-surface-muted/30 p-2.5 text-[13px] text-fg outline-none focus:border-primary"
            />
            <div className="rounded-lg border border-stroke bg-surface-muted/30 p-3 space-y-2">
              <label className="flex items-center gap-2 text-[12px] text-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={learnTerm}
                  onChange={(e) => setLearnTerm(e.target.checked)}
                  className="rounded text-primary focus:ring-primary"
                />
                记住该专业术语，反哺后续识别与笔记整理
              </label>
              {learnTerm && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <input
                    type="text"
                    value={wrongWord}
                    onChange={(e) => setWrongWord(e.target.value)}
                    placeholder="误识词（如：老四判据）"
                    className="rounded border border-stroke bg-surface px-2 py-1.5 text-[12px] outline-none"
                  />
                  <input
                    type="text"
                    value={correctWord}
                    onChange={(e) => setCorrectWord(e.target.value)}
                    placeholder="标准术语（如：劳斯判据）"
                    className="rounded border border-stroke bg-surface px-2 py-1.5 text-[12px] outline-none"
                  />
                </div>
              )}
            </div>
            {saveNotice && (
              <p className="text-[12px] text-emerald-600 font-medium">{saveNotice}</p>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveCorrection}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2.5 text-[13px] font-medium text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {saving ? "正在保存…" : "保存并完成复核"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
