"use client";

import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Dialog } from "@/components/ui/dialog";
import { errorMessage, typedCallRaw } from "@/lib/api";
import { getDb } from "@/lib/db";
import { isOnline } from "@/lib/device";
import { enqueueCapture } from "@/lib/offline-queue";
import { useIdempotency } from "@/lib/use-idempotency";
import { formatClock } from "@/lib/utils";

import type { ClassEventType } from "@/lib/types";

export type EventDrawerMode = ClassEventType | "note";

interface QuickNoteDrawerProps {
  open: boolean;
  sessionId: string;
  atMs: number;
  initialMode?: EventDrawerMode;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const DRAFT_PREFIX = "draft:quick-note:";

interface QuickNoteDraft {
  title: string;
  text: string;
  mode?: EventDrawerMode;
  updatedAt: number;
}

/** 解析草稿。 */
function parseDraft(raw: string | undefined): QuickNoteDraft {
  if (!raw) return { title: "", text: "", updatedAt: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<QuickNoteDraft>;
    if (typeof parsed?.text === "string") {
      return {
        title: typeof parsed.title === "string" ? parsed.title : "",
        text: parsed.text,
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
      };
    }
  } catch {
    /* 旧版仅保存正文的字符串草稿 */
  }
  return { title: "", text: raw, updatedAt: 0 };
}

/** 读取草稿。 */
async function readDraft(sessionId: string): Promise<QuickNoteDraft> {
  try {
    const row = await getDb().meta.get(`${DRAFT_PREFIX}${sessionId}`);
    return parseDraft(row?.value);
  } catch {
    return { title: "", text: "", updatedAt: 0 };
  }
}

/** 写入草稿。 */
async function writeDraft(sessionId: string, draft: Omit<QuickNoteDraft, "updatedAt">): Promise<void> {
  try {
    await getDb().meta.put({
      key: `${DRAFT_PREFIX}${sessionId}`,
      value: JSON.stringify({ ...draft, updatedAt: Date.now() }),
    });
  } catch {
    /* storage unavailable：正文仍保留在当前组件状态 */
  }
}

/** 清空草稿。 */
async function clearDraft(sessionId: string): Promise<void> {
  try {
    await getDb().meta.delete(`${DRAFT_PREFIX}${sessionId}`);
  } catch {
    /* ignore */
  }
}

/** UI 组件：渲染快捷笔记抽屉面板界面与交互。 */
export function QuickNoteDrawer({
  open,
  sessionId,
  atMs,
  initialMode = "note",
  onClose,
  onSaved,
}: QuickNoteDrawerProps) {
  const [mode, setMode] = useState<EventDrawerMode>(initialMode);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [draftReady, setDraftReady] = useState(!open);
  const { run, reset } = useIdempotency();
  const editVersionRef = useRef(0);
  const draftSessionRef = useRef("");
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (open && initialMode) {
      setMode(initialMode);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) {
      setDraftReady(false);
      return;
    }
    const sessionChanged = draftSessionRef.current !== sessionId;
    if (sessionChanged) {
      draftSessionRef.current = sessionId;
      setText("");
      setTitle("");
      setError(null);
      dirtyRef.current = false;
    }
    editVersionRef.current = 0;
    setDraftReady(false);
    let cancelled = false;
    void readDraft(sessionId).then((draft) => {
      if (cancelled) return;
      setDraftReady(true);
      if (editVersionRef.current > 0) return;
      setText(draft.text);
      setTitle(draft.title);
      dirtyRef.current = Boolean(draft.text || draft.title);
    });
    return () => {
      cancelled = true;
    };
  }, [open, sessionId]);

  const persist = useCallback(
    (nextTitle: string, nextText: string) => {
      if (!sessionId) return;
      void writeDraft(sessionId, { title: nextTitle, text: nextText });
    },
    [sessionId],
  );

  const handleText = useCallback(
    (value: string) => {
      editVersionRef.current += 1;
      dirtyRef.current = true;
      setText(value);
      persist(title, value);
    },
    [persist, title],
  );

  const handleTitle = useCallback(
    (value: string) => {
      editVersionRef.current += 1;
      dirtyRef.current = true;
      setTitle(value);
      persist(value, text);
    },
    [persist, text],
  );

  /** 提交随手速记或随堂事件（作业/疑问/考试）表单到后端。 */
  async function submit() {
    const trimmed = text.trim();
    if (!trimmed || !sessionId || !draftReady) return;
    const submittedText = trimmed;
    const submittedTitle = title.trim();
    setSaving(true);
    setError(null);

    const safeAtMs = Math.max(0, Math.round(atMs));

    try {
      if (mode === "note") {
        const payload = {
          text: submittedText,
          title: submittedTitle || undefined,
          atMs: safeAtMs,
        };
        if (isOnline()) {
          const key = crypto.randomUUID ? crypto.randomUUID() : `qn-${Date.now()}`;
          await run(async () =>
            typedCallRaw(`/sessions/${sessionId}/quick-note`, {
              method: "POST",
              body: JSON.stringify(payload),
              headers: { "Idempotency-Key": key },
            }),
          );
          await finishSuccess("速记已保存", submittedText, submittedTitle);
        } else {
          const result = await enqueueCapture({
            sessionId,
            kind: "quick-note",
            endpoint: `/sessions/${sessionId}/quick-note`,
            payload,
          });
          if (result.status === "storage_unavailable" || result.status === "invalid_media") {
            setError("本地队列不可用，内容保留为草稿");
            return;
          }
          await finishSuccess("已存入离线队列，联网后自动同步", submittedText, submittedTitle);
        }
      } else {
        const payload = {
          eventType: mode,
          title: submittedTitle || (mode === "homework" ? "课后作业" : mode === "question" ? "课堂提问" : "课堂重点"),
          promptMd: submittedText,
          atMs: safeAtMs,
        };
        await typedCallRaw(`/sessions/${sessionId}/events`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        const modeLabel = mode === "question" ? "提问" : mode === "homework" ? "作业" : "重点标记";
        await finishSuccess(`${modeLabel}已保存`, submittedText, submittedTitle);
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSaving(false);
    }
  }

  /** 速记提交成功后重置表单、触发触觉反馈并通知父组件刷新。 */
  async function finishSuccess(message: string, submittedText: string, submittedTitle: string) {
    const unchanged = text.trim() === submittedText && title.trim() === submittedTitle;
    if (unchanged) {
      await clearDraft(sessionId);
      dirtyRef.current = false;
    } else {
      await writeDraft(sessionId, { title, text });
    }
    onSaved(message);
    reset();
    if (unchanged) {
      setText("");
      setTitle("");
      onClose();
    }
  }

  const modeName =
    mode === "question" ? "记提问" : mode === "homework" ? "记作业" : mode === "highlight" ? "标重点" : "课堂速记";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span>
          {modeName} <span className="caption">· {formatClock(atMs)}</span>
        </span>
      }
      testId="quick-note-drawer"
      placement="bottom"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            data-testid="quick-note-close"
            className="btn-ghost"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving || !draftReady || !text.trim()}
            data-testid="quick-note-save"
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            保存{modeName.replace(/^[记标]/, "")}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {/* 类型切换 */}
        <div className="flex items-center gap-1.5 rounded-lg border border-stroke bg-surface-muted/50 p-1">
          {(
            [
              { id: "question", label: "提问" },
              { id: "homework", label: "作业" },
              { id: "highlight", label: "重点" },
              { id: "note", label: "速记" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={`flex-1 rounded-md py-1 text-center text-[12px] font-medium transition ${
                mode === item.id
                  ? "bg-surface text-primary shadow-xs"
                  : "text-fg-subtle hover:text-fg"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <label className="block text-[12px] text-fg-muted">
          标题（可选）
          <input
            value={title}
            onChange={(event) => handleTitle(event.target.value)}
            data-testid="quick-note-title"
            placeholder={mode === "homework" ? "如：第三章课后习题 1-4" : "可选输入简要主题"}
            className="mt-1 min-h-[40px] w-full rounded-lg border border-stroke bg-surface px-3 text-[13px] text-fg outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/30"
          />
        </label>

        <label className="block text-[12px] text-fg-muted">
          内容
          <textarea
            value={text}
            onChange={(event) => handleText(event.target.value)}
            rows={4}
            data-autofocus
            data-testid="quick-note-text"
            placeholder={
              mode === "question"
                ? "记录老师的课堂提问或自己没听懂的问题…"
                : mode === "homework"
                  ? "记录作业要求、题号、提交截止时间…"
                  : mode === "highlight"
                    ? "记录老师强调的重点、易错点或考点…"
                    : "记录随堂想法或公式要点…"
            }
            className="mt-1 w-full rounded-lg border border-stroke bg-surface px-3 py-2 text-[13px] leading-relaxed text-fg outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/30"
          />
        </label>

        {!draftReady ? (
          <p className="text-[11px] text-fg-subtle" data-testid="quick-note-restoring">
            正在恢复草稿…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}