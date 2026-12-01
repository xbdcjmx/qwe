"use client";

import { useMemo, useState } from "react";
import { Check, Pencil, Play, Users, X } from "lucide-react";

import { errorMessage, typedCall } from "@/lib/api";
import type { AudioSegment } from "@/lib/types";
import { cn, formatClock } from "@/lib/utils";

export interface SpeakerTurnView {
  key: string;
  speakerId: string;
  speakerLabel: string;
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number;
}

const SPEAKER_PALETTES = [
  {
    badge: "bg-sky-500/12 text-sky-700 border-sky-200/80",
    dot: "bg-sky-500",
    border: "border-l-sky-400",
  },
  {
    badge: "bg-violet-500/12 text-violet-700 border-violet-200/80",
    dot: "bg-violet-500",
    border: "border-l-violet-400",
  },
  {
    badge: "bg-emerald-500/12 text-emerald-700 border-emerald-200/80",
    dot: "bg-emerald-500",
    border: "border-l-emerald-400",
  },
  {
    badge: "bg-amber-500/15 text-amber-800 border-amber-200/80",
    dot: "bg-amber-500",
    border: "border-l-amber-400",
  },
  {
    badge: "bg-rose-500/12 text-rose-700 border-rose-200/80",
    dot: "bg-rose-500",
    border: "border-l-rose-400",
  },
  {
    badge: "bg-teal-500/12 text-teal-700 border-teal-200/80",
    dot: "bg-teal-500",
    border: "border-l-teal-400",
  },
];

/** 判断是否placeholder。 */
function isPlaceholder(text: string): boolean {
  const t = text.trim();
  return (
    !t ||
    t === "[未配置ASR]" ||
    t === "[静音略过]" ||
    t === "[暂无语音识别]" ||
    t === "[语音分片待转写]" ||
    t.startsWith("[录音已") ||
    t.startsWith("[音频")
  );
}

const EXPLICIT_SPEAKER_PREFIX_RE =
  /^(说话人\s*\d+|发言人\s*\d+|Speaker\s*\d+|主持人|主讲人|老师|教授|同学|学生|[\u4e00-\u9fa5]{1,3}(?:老师|教授|同学|博士|经理))[：:]\s*(.+)$/i;

/** 判断是否包含说话人diarizationdata。 */
export function hasSpeakerDiarizationData(segments: AudioSegment[]): boolean {
  for (const seg of segments) {
    const rawTs = Array.isArray(seg.wordTimestamps)
      ? (seg.wordTimestamps as unknown as Array<Record<string, unknown>>)
      : [];
    if (rawTs.some((item) => Boolean(item) && typeof item === "object" && item.kind === "turn")) {
      return true;
    }
    if (seg.speakerId === "multi" || (seg.speakerLabel && seg.speakerLabel.startsWith("多人对话"))) {
      return true;
    }
    const rawText = (seg.transcript || "").trim();
    if (rawText) {
      for (const line of rawText.split(/\r?\n/)) {
        const cleaned = line.trim().replace(/^\[\d{2}:\d{2}\]\s*/, "");
        if (EXPLICIT_SPEAKER_PREFIX_RE.test(cleaned)) return true;
      }
    }
  }
  return false;
}

/** 提取说话人turns。 */
export function extractSpeakerTurns(segments: AudioSegment[]): SpeakerTurnView[] {
  const sorted = [...segments].sort((a, b) => (a.startMs || 0) - (b.startMs || 0));
  const out: SpeakerTurnView[] = [];
  const labelToId = new Map<string, string>();
  let autoIdSeq = 1;

  const ensureSpeakerId = (rawId: string | null | undefined, label: string): string => {
    const cleanId = (rawId || "").trim();
    if (cleanId && cleanId !== "multi") return cleanId;
    const existing = labelToId.get(label);
    if (existing) return existing;
    const next = `spk_${autoIdSeq++}`;
    labelToId.set(label, next);
    return next;
  };

  for (const seg of sorted) {
    const rawTs = Array.isArray(seg.wordTimestamps)
      ? (seg.wordTimestamps as unknown as Array<Record<string, unknown>>)
      : [];
    const structured = rawTs.filter(
      (item) => Boolean(item) && typeof item === "object" && item.kind === "turn",
    );

    if (structured.length > 0) {
      structured.forEach((turn, idx) => {
        const text = String(turn.text ?? "").trim();
        if (isPlaceholder(text)) return;
        const label = String(turn.speakerLabel ?? "").trim() || "说话人 1";
        const spkId = ensureSpeakerId(String(turn.speakerId ?? ""), label);
        const startMs = Number(turn.startMs ?? seg.startMs ?? 0);
        const endMs = Number(turn.endMs ?? seg.endMs ?? startMs + 500);
        out.push({
          key: `${seg.id}-t-${idx}`,
          speakerId: spkId,
          speakerLabel: label,
          startMs: Number.isFinite(startMs) ? startMs : 0,
          endMs: Number.isFinite(endMs) ? endMs : 0,
          text,
          confidence: typeof turn.confidence === "number" ? turn.confidence : undefined,
        });
      });
      continue;
    }

    const rawText = (seg.transcript || "").trim();
    if (isPlaceholder(rawText)) continue;

    const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const parsedLines: SpeakerTurnView[] = [];
    let matchedAnySpeakerPrefix = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].replace(/^\[\d{2}:\d{2}\]\s*/, "");
      const m = line.match(EXPLICIT_SPEAKER_PREFIX_RE);
      if (m) {
        matchedAnySpeakerPrefix = true;
        const label = m[1].trim();
        const body = m[2].trim();
        if (!body) continue;
        parsedLines.push({
          key: `${seg.id}-l-${i}`,
          speakerId: ensureSpeakerId(null, label),
          speakerLabel: label,
          startMs: seg.startMs || 0,
          endMs: seg.endMs || seg.startMs || 0,
          text: body,
        });
      }
    }

    if (matchedAnySpeakerPrefix && parsedLines.length > 0) {
      out.push(...parsedLines);
    } else {
      const fallbackLabel =
        seg.speakerLabel && !seg.speakerLabel.startsWith("多人对话")
          ? seg.speakerLabel
          : "说话人 1";
      out.push({
        key: `${seg.id}-raw`,
        speakerId: ensureSpeakerId(seg.speakerId, fallbackLabel),
        speakerLabel: fallbackLabel,
        startMs: seg.startMs || 0,
        endMs: seg.endMs || seg.startMs || 0,
        text: rawText,
      });
    }
  }

  return out;
}

interface SpeakerTranscriptProps {
  sessionId: string;
  segments: AudioSegment[];
  onSeek?: (startMs: number) => void;
  onRenamed?: () => Promise<void> | void;
  className?: string;
}

/** UI 组件：渲染说话人逐字稿界面与交互。 */
export function SpeakerTranscript({
  sessionId,
  segments,
  onSeek,
  onRenamed,
  className,
}: SpeakerTranscriptProps) {
  const turns = useMemo(() => extractSpeakerTurns(segments), [segments]);
  const [filterSpeakerId, setFilterSpeakerId] = useState<string>("all");
  const [editingSpeaker, setEditingSpeaker] = useState<{ id: string; label: string } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [localLabelOverrides, setLocalLabelOverrides] = useState<Record<string, string>>({});

  const speakers = useMemo(() => {
    const map = new Map<string, { id: string; label: string; count: number; colorIndex: number }>();
    let idx = 0;
    for (const turn of turns) {
      const resolvedLabel = localLabelOverrides[turn.speakerId] ?? turn.speakerLabel;
      const existing = map.get(turn.speakerId);
      if (existing) {
        existing.count += 1;
        existing.label = resolvedLabel;
      } else {
        map.set(turn.speakerId, {
          id: turn.speakerId,
          label: resolvedLabel,
          count: 1,
          colorIndex: idx % SPEAKER_PALETTES.length,
        });
        idx += 1;
      }
    }
    return Array.from(map.values());
  }, [turns, localLabelOverrides]);

  const colorMap = useMemo(() => {
    const m = new Map<string, number>();
    speakers.forEach((s) => m.set(s.id, s.colorIndex));
    return m;
  }, [speakers]);

  const visibleTurns = useMemo(() => {
    if (filterSpeakerId === "all") return turns;
    return turns.filter((t) => t.speakerId === filterSpeakerId);
  }, [turns, filterSpeakerId]);

  const startRename = (speaker: { id: string; label: string }) => {
    setEditingSpeaker(speaker);
    setRenameInput(speaker.label);
    setRenameError(null);
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSpeaker || !sessionId || renaming) return;
    const trimmed = renameInput.trim();
    if (!trimmed) {
      setRenameError("名称不能为空");
      return;
    }
    if (trimmed === editingSpeaker.label) {
      setEditingSpeaker(null);
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      await typedCall(`/sessions/${encodeURIComponent(sessionId)}/speakers/rename`, {
        method: "PATCH",
        body: JSON.stringify({
          speakerId: editingSpeaker.id,
          fromLabel: editingSpeaker.label,
          newLabel: trimmed,
        }),
      });
      setLocalLabelOverrides((prev) => ({ ...prev, [editingSpeaker.id]: trimmed }));
      setEditingSpeaker(null);
      await onRenamed?.();
    } catch (caught) {
      setRenameError(errorMessage(caught).message);
    } finally {
      setRenaming(false);
    }
  };

  if (turns.length === 0) {
    return null;
  }

  return (
    <div className={cn("space-y-2.5", className)} data-testid="speaker-transcript">
      {/* 说话人统计与筛选 + 点击改名入口 */}
      <div className="flex flex-wrap items-center gap-1.5" data-testid="speaker-chips">
        <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-medium text-fg-subtle">
          <Users className="h-3 w-3 text-primary" />
          已区分 {speakers.length} 位说话人
        </span>

        {speakers.length > 1 ? (
          <button
            type="button"
            onClick={() => setFilterSpeakerId("all")}
            className={cn(
              "rounded-full px-2.5 py-1 text-[11px] font-medium transition",
              filterSpeakerId === "all"
                ? "liquid-glass-primary"
                : "liquid-glass-btn text-fg-muted hover:text-fg",
            )}
          >
            全部 ({turns.length})
          </button>
        ) : null}

        {speakers.map((spk) => {
          const palette = SPEAKER_PALETTES[spk.colorIndex] ?? SPEAKER_PALETTES[0];
          const isSelected = filterSpeakerId === spk.id;
          return (
            <div
              key={spk.id}
              className={cn(
                "inline-flex items-center overflow-hidden rounded-full border text-[11px] font-medium transition",
                isSelected ? "ring-2 ring-primary/30" : "",
                palette.badge,
              )}
            >
              <button
                type="button"
                onClick={() =>
                  setFilterSpeakerId((prev) => (prev === spk.id ? "all" : spk.id))
                }
                className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5"
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", palette.dot)} />
                <span>{spk.label}</span>
                <span className="opacity-65">({spk.count})</span>
              </button>
              <button
                type="button"
                data-testid={`speaker-rename-trigger-${spk.id}`}
                aria-label={`重命名 ${spk.label}`}
                title="点击修改发言人姓名"
                onClick={() => startRename(spk)}
                className="border-l border-current/15 px-1.5 py-1 opacity-75 hover:opacity-100"
              >
                <Pencil className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* 说话人重命名内联表单 */}
      {editingSpeaker ? (
        <form
          onSubmit={(e) => void submitRename(e)}
          data-testid="speaker-rename-form"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-sky-50/75 p-2.5 text-[12px]"
        >
          <span className="text-fg-muted">将「{editingSpeaker.label}」命名为：</span>
          <input
            type="text"
            data-testid="speaker-rename-input"
            value={renameInput}
            onChange={(e) => setRenameInput(e.target.value)}
            maxLength={32}
            placeholder="如 王老师 / 主持人"
            className="min-h-[34px] min-w-[120px] flex-1 rounded-xl border border-white/80 bg-white px-2.5 text-[12.5px] text-fg outline-none focus:border-primary"
            autoFocus
          />
          <button
            type="submit"
            data-testid="speaker-rename-submit"
            disabled={renaming}
            className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1 rounded-xl px-3 text-[12px] font-medium disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {renaming ? "保存中…" : "保存"}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingSpeaker(null);
              setRenameError(null);
            }}
            className="inline-flex min-h-[34px] items-center rounded-xl px-2 text-fg-subtle hover:text-fg"
            aria-label="取消重命名"
          >
            <X className="h-4 w-4" />
          </button>
          {renameError ? <p className="w-full text-[11px] text-danger">{renameError}</p> : null}
        </form>
      ) : null}

      {/* 分人对话气泡流 */}
      <div className="max-h-[340px] space-y-2 overflow-y-auto pr-0.5" data-testid="speaker-turn-list">
        {visibleTurns.map((turn) => {
          const cIdx = colorMap.get(turn.speakerId) ?? 0;
          const palette = SPEAKER_PALETTES[cIdx] ?? SPEAKER_PALETTES[0];
          const label = localLabelOverrides[turn.speakerId] ?? turn.speakerLabel;
          return (
            <div
              key={turn.key}
              data-testid="speaker-turn-item"
              className={cn(
                "rounded-2xl border border-white/75 border-l-[3px] bg-white/80 px-3 py-2.5 shadow-2xs",
                palette.border,
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => startRename({ id: turn.speakerId, label })}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-95",
                    palette.badge,
                  )}
                  title="点击可重命名该发言人"
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", palette.dot)} />
                  <span>{label}</span>
                </button>
                {onSeek ? (
                  <button
                    type="button"
                    onClick={() => onSeek(turn.startMs)}
                    className="inline-flex items-center gap-1 rounded-full bg-surface-muted/80 px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-fg-subtle transition hover:bg-primary/10 hover:text-primary"
                    title="从此处播放原声"
                  >
                    <Play className="h-2.5 w-2.5 fill-current" />
                    {formatClock(turn.startMs)}
                  </button>
                ) : (
                  <span className="font-mono text-[10.5px] tabular-nums text-fg-subtle">
                    {formatClock(turn.startMs)}
                  </span>
                )}
              </div>
              <p className="mt-1.5 break-words text-[13px] leading-6 text-fg">{turn.text}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
