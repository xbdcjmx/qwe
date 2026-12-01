"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import { ConfidenceBadge } from "@/components/confidence-badge";
import { ErrorRouting } from "@/components/error-routing";
import { Dialog } from "@/components/ui/dialog";
import { ApiError, mediaUrl, toApiError, typedCall } from "@/lib/api";
import type { CorrectionResult, ErrorType, NoteBlock, SessionDetail } from "@/lib/types";
import { cn, formatClock } from "@/lib/utils";

interface AuditView {
  recordId: string;
  noteBlockId: string;
  status: string;
  verdict: "verified" | "minor_fix" | "contradiction" | null;
  issues: string[];
  correctedMarkdown?: string | null;
  reasoningSummary?: string | null;
  missingChannels: string[];
  model?: string | null;
  errorCode?: string | null;
  createdAt: string;
}

interface CorrectionDrawerProps {
  block: NoteBlock;
  detail: SessionDetail;
  onClose: () => void;
  onSaved: (updated: NoteBlock, meta: { reembedded: boolean; edges: number; warnings: string[] }) => void;
  onAccepted?: (updated: NoteBlock) => void;
  onRefresh?: () => void;
}

const VERDICT_LABELS: Record<string, string> = {
  verified: "核对通过",
  minor_fix: "建议微调",
  contradiction: "发现矛盾",
};

/** UI 组件：渲染纠偏抽屉面板界面与交互。 */
export function CorrectionDrawer({
  block,
  detail,
  onClose,
  onSaved,
  onAccepted,
  onRefresh,
}: CorrectionDrawerProps) {
  const [text, setText] = useState(block.contentMd);
  const [errorType, setErrorType] = useState<ErrorType>("ocr");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioReady, setAudioReady] = useState(false);

  const [audit, setAudit] = useState<AuditView | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditLoading, setAuditLoading] = useState(true);
  const [accepted, setAccepted] = useState(block.userVerified && !block.needsReview);
  const [conflict, setConflict] = useState(false);

  const dirty = text !== block.contentMd;

  const requestClose = useCallback(() => {
    // 保存进行中不重复提交、不静默关闭。
    if (saving) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [dirty, onClose, saving]);

  const loadExistingAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      // 打开只读取已有审校记录；核验只在用户显式点击时发起。
      const record = await typedCall<AuditView>(`/notes/${block.id}/audit`);
      setAudit(record);
    } catch (caught) {
      const apiError = toApiError(caught);
      if (apiError.status !== 404) {
        setAuditError(apiError.view.errorCode || apiError.message);
      } else {
        setAuditError("NOT_AUDITED");
      }
    } finally {
      setAuditLoading(false);
    }
  }, [block.id]);

  const runAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const created = await typedCall<AuditView>(`/notes/${block.id}/audit`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setAudit(created);
    } catch (caught) {
      const apiError = toApiError(caught);
      setAuditError(apiError.view.errorCode || apiError.message);
    } finally {
      setAuditLoading(false);
    }
  }, [block.id]);

  useEffect(() => {
    void loadExistingAudit();
  }, [loadExistingAudit]);

  const audioLink = block.evidence.find((link) => link.audioSegmentId);
  const segment = audioLink
    ? detail.audioSegments.find((item) => item.id === audioLink.audioSegmentId)
    : null;

  const visualLink = block.evidence.find((link) => link.visualSnapshotId);
  const snapshot = visualLink
    ? detail.snapshots.find((item) => item.id === visualLink.visualSnapshotId)
    : null;
  const bbox = useMemo(() => {
    if (visualLink?.bbox && visualLink.bbox.length > 0) return visualLink.bbox[0];
    if (snapshot?.boundingBoxes && snapshot.boundingBoxes.length > 0) return snapshot.boundingBoxes[0];
    return null;
  }, [snapshot, visualLink]);

  const seekAudio = (offsetMs: number) => {
    const audio = audioRef.current;
    if (!audio || !audioLink || !segment) return;
    const base = Math.max(0, ((audioLink.audioStartMs ?? segment.startMs) - segment.startMs) / 1000);
    audio.currentTime = Math.max(0, base + offsetMs / 1000);
    void audio.play().catch(() => setHint("音频播放失败（该证据暂无关联音频文件）。"));
  };

  const patchNote = async (correctedText: string) => {
    return typedCall<CorrectionResult>(`/notes/${block.id}`, {
      method: "PATCH",
      body: JSON.stringify({ correctedText, errorType }),
    });
  };

  const save = async () => {
    if (!text.trim()) {
      setError(new ApiError("VALIDATION_ERROR", "修正内容不能为空。", 422));
      return;
    }
    setSaving(true);
    setError(null);
    setConflict(false);
    setConfirmDiscard(false);
    try {
      const result = await patchNote(text);
      onSaved(result.noteBlock, {
        reembedded: result.reembedded,
        edges: result.knowledgeEdgesUpdated,
        warnings: result.warnings ?? [],
      });
    } catch (caught) {
      const apiError = toApiError(caught);
      if (apiError.status === 409) setConflict(true);
      setError(apiError);
    } finally {
      setSaving(false);
    }
  };

  /**
   * 「接受」只把条目标记为已核对：提交与原文一致的 correctedText，
   * 后端因此把 needsReview 置 false、userVerified 置 true，正文不变。
   */
  const acceptAudit = async () => {
    setSaving(true);
    setError(null);
    setConflict(false);
    try {
      const result = await patchNote(block.contentMd);
      setAccepted(true);
      if (onAccepted) onAccepted(result.noteBlock);
      else
        onSaved(result.noteBlock, {
          reembedded: result.reembedded,
          edges: result.knowledgeEdgesUpdated,
          warnings: result.warnings ?? [],
        });
    } catch (caught) {
      const apiError = toApiError(caught);
      if (apiError.status === 409) setConflict(true);
      setError(apiError);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={requestClose}
      title="复核与修正"
      description="人工确认与证据对照 · 保存后回到原笔记位置"
      placement="bottom"
      testId="correction-drawer"
      footer={
        <>
          <button type="button" onClick={requestClose} className="btn-ghost">
            取消
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            data-testid="correction-save"
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden />
            {saving ? "保存中…" : "保存并标记已核对"}
          </button>
        </>
      }
    >
      <div data-block-id={block.id} className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <ConfidenceBadge
            score={block.confidenceScore}
            needsReview={block.needsReview && !accepted}
            verified={block.userVerified || accepted}
          />
          <span className="font-mono text-[11px] text-fg-subtle">{block.blockType}</span>
        </div>

        {confirmDiscard ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft px-3 py-2.5 text-[12px] text-warning"
            role="alertdialog"
            aria-label="放弃未保存修改"
            data-testid="correction-discard-confirm"
          >
            <span>有未保存的修改，确定放弃并关闭？</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="rounded-full border border-warning-border px-3 py-1.5 text-[11px]"
              >
                继续编辑
              </button>
              <button
                type="button"
                data-testid="correction-discard"
                onClick={onClose}
                className="rounded-full bg-warning px-3 py-1.5 text-[11px] text-canvas"
              >
                放弃修改
              </button>
            </div>
          </div>
        ) : null}

        <section className="card p-4" data-testid="audit-panel">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
              <ShieldCheck className="h-4 w-4 text-primary" />
              AI 复核建议
            </span>
            <span
              className="rounded-full border border-stroke px-2 py-0.5 text-[10.5px] text-fg-muted"
              data-testid="audit-readonly"
            >
              只读建议 · 不会自动覆盖原文
            </span>
          </div>

          {auditLoading ? (
            <p className="mt-3 text-[12px] text-fg-subtle">正在读取已有复核记录…</p>
          ) : audit ? (
            <div className="mt-3 space-y-2.5">
              <p className="text-[13px] font-medium text-fg" data-testid="audit-verdict">
                结论：{VERDICT_LABELS[audit.verdict ?? ""] ?? audit.verdict ?? audit.status}
              </p>
              {audit.issues.length > 0 ? (
                <ul className="space-y-1 text-[12px] leading-5 text-fg-muted" data-testid="audit-issues">
                  {audit.issues.map((issue, index) => (
                    <li key={`${index}-${issue.slice(0, 8)}`}>· {issue}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-fg-subtle">未发现明显疏漏。</p>
              )}
              <p
                className="whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-[12px] leading-5 text-fg-muted"
                data-testid="audit-reasoning"
              >
                {audit.reasoningSummary || "（暂无补充说明）"}
              </p>
              {audit.correctedMarkdown && audit.correctedMarkdown.trim() ? (
                <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-primary">AI 建议修正稿</span>
                    <button
                      type="button"
                      data-testid="audit-apply-correction"
                      onClick={() => {
                        setText(audit.correctedMarkdown ?? "");
                        setHint("已填入 AI 建议修正稿，请核对无误后点击下方「保存并标记已核对」。");
                      }}
                      className="rounded-full bg-primary px-3 py-1 text-[11.5px] font-medium text-white transition hover:opacity-90"
                    >
                      一键采纳修正稿
                    </button>
                  </div>
                  <div className="mt-2 rounded-lg bg-surface/90 p-2.5 text-[12px] text-fg">
                    <KatexMarkdown content={audit.correctedMarkdown} compact />
                  </div>
                </div>
              ) : null}
              {audit.missingChannels.length > 0 ? (
                <p className="text-[12px] text-danger" data-testid="audit-missing">
                  仅单通道证据：{audit.missingChannels.join("、")}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-fg-subtle">
                <span data-testid="audit-model">复核模型：{audit.model || "默认模型"}</span>
                {auditError ? <span data-testid="audit-error-code">{auditError}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-stroke/60 pt-2">
                <button
                  type="button"
                  data-testid="audit-accept"
                  onClick={() => void acceptAudit()}
                  disabled={saving || accepted}
                  className="btn-ghost !px-3 !py-1.5 !text-[12px] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {accepted ? "已核对" : "原文无误（标记已核对）"}
                </button>
                <button
                  type="button"
                  data-testid="audit-rerun"
                  onClick={() => void runAudit()}
                  className="btn-ghost !px-3 !py-1.5 !text-[12px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新复核
                </button>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    accepted ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                  )}
                  data-testid="audit-accepted"
                >
                  {accepted ? "已核对" : "待核对"}
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-1.5" data-testid="audit-unavailable">
              <p className="text-[12px] text-fg-muted">
                {auditError === "NOT_AUDITED"
                  ? "这条笔记尚未进行 AI 复核。"
                  : "暂时无法获取 AI 复核结果，你仍可直接对照下方音频和板书手动修改。"}
              </p>
              <p className="text-[11px] leading-4 text-fg-subtle">
                打开复核面板不会自动消耗模型额度，点击下方按钮即可按需核对。
              </p>
              <div className="flex flex-wrap gap-2">
                {auditError !== "NOT_AUDITED" ? (
                  <button
                    type="button"
                    onClick={() => void loadExistingAudit()}
                    className="btn-ghost !px-3 !py-1.5 !text-[12px]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重试读取
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="audit-run"
                  onClick={() => void runAudit()}
                  className="btn-ghost !px-3 !py-1.5 !text-[12px]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  开始 AI 复核
                </button>
              </div>
            </div>
          )}
        </section>

        {conflict ? (
          <div
            className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger"
            data-testid="conflict-409"
          >
            内容已被其他端更新，请刷新后重新确认。
            <button
              type="button"
              onClick={() => {
                onRefresh?.();
                setConflict(false);
              }}
              className="ml-2 inline-flex items-center gap-1 underline"
            >
              <RefreshCw className="h-3 w-3" />
              刷新
            </button>
          </div>
        ) : null}

        <section className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
              <Headphones className="h-4 w-4 text-primary" />
              原始音频证据
            </span>
            <span className="font-mono text-[10px] text-fg-subtle">
              {formatClock(block.evidence[0]?.audioStartMs)} → {formatClock(block.evidence[0]?.audioEndMs)}
            </span>
          </div>
          {segment?.audioUrl ? (
            <>
              <audio
                ref={audioRef}
                src={mediaUrl(segment.audioUrl)}
                className="mt-3 w-full"
                controls
                onLoadedMetadata={() => setAudioReady(true)}
                onError={() => setAudioReady(false)}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => seekAudio(-5000)} className="btn-ghost !px-3 !py-1.5 !text-[12px]">
                  <RotateCcw className="h-3.5 w-3.5" /> -5秒
                </button>
                <button type="button" onClick={() => seekAudio(5000)} className="btn-ghost !px-3 !py-1.5 !text-[12px]">
                  <RotateCcw className="h-3.5 w-3.5 scale-x-[-1]" /> +5秒
                </button>
                {!audioReady ? <span className="text-[11px] text-fg-subtle">音频文件需通过 API 提供</span> : null}
              </div>
              <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-fg-subtle">{segment.transcript}</p>
            </>
          ) : (
            <p className="mt-3 rounded-lg bg-surface px-3 py-4 text-[12px] text-fg-subtle">
              该笔记没有关联音频文件。仅保留时间锚点；真实采集会自动附带证据。
            </p>
          )}
        </section>

        <section className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
              <ImageIcon className="h-4 w-4 text-primary" />
              原始图像裁剪
            </span>
            {snapshot?.pptPageNum ? (
              <span className="font-mono text-[10px] text-fg-subtle">Slide {snapshot.pptPageNum}</span>
            ) : null}
          </div>
          {snapshot ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_140px]">
              <div className="relative overflow-hidden rounded-lg border border-stroke">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(snapshot.imageUrl)} alt="证据原图" className="h-40 w-full object-contain" />
                {bbox ? (
                  <div
                    className="pointer-events-none absolute border-2 border-primary bg-primary/10"
                    style={{
                      left: `${bbox.x * 100}%`,
                      top: `${bbox.y * 100}%`,
                      width: `${bbox.width * 100}%`,
                      height: `${bbox.height * 100}%`,
                    }}
                  />
                ) : null}
              </div>
              <div className="relative h-40 overflow-hidden rounded-lg border border-stroke bg-surface">
                {bbox ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={mediaUrl(snapshot.imageUrl)}
                    alt="裁剪区域"
                    className="absolute"
                    style={{
                      width: `${100 / Math.max(0.05, bbox.width)}%`,
                      height: `${100 / Math.max(0.05, bbox.height)}%`,
                      left: `${(-bbox.x / Math.max(0.05, bbox.width)) * 100}%`,
                      top: `${(-bbox.y / Math.max(0.05, bbox.height)) * 100}%`,
                    }}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-[10px] text-fg-subtle">
                    无包围盒
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-surface px-3 py-4 text-[12px] text-fg-subtle">
              该笔记没有关联图像证据。
            </p>
          )}
        </section>

        <section className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium">编辑笔记内容</span>
            <select
              value={errorType}
              onChange={(event) => setErrorType(event.target.value as ErrorType)}
              className="min-h-[40px] rounded-lg border border-stroke bg-surface px-2 text-[12px]"
            >
              <option value="asr">语音听写误差</option>
              <option value="ocr">板书识别误差</option>
              <option value="formula">公式错误</option>
              <option value="logic">逻辑或概念偏差</option>
            </select>
          </div>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={6}
            aria-label="编辑笔记内容"
            className="mt-3 w-full rounded-lg border border-stroke bg-surface p-3 font-mono text-[13px] leading-relaxed text-fg outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/30"
          />
          <div
            className="sp-math-block-card mt-3 min-w-0 max-w-full rounded-lg border border-stroke bg-surface p-3"
            data-testid="correction-math-preview"
          >
            <p className="text-[11px] font-medium text-fg-subtle">公式与排版实时预览</p>
            <KatexMarkdown content={text || "（空）"} className="mt-2" />
          </div>
          <p className="mt-2 text-[11px] text-fg-subtle">
            支持 Markdown 与数学公式实时预览；若公式显示有误，可直接在上方修改。
          </p>
        </section>

        <ErrorRouting error={error} onRetry={() => void save()} />
        {hint ? (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-[11px] text-fg-muted">{hint}</p>
        ) : null}

        <p className={cn("flex items-start gap-1.5 text-[11px] leading-4 text-fg-subtle")}>
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          保存后会更新本条笔记并同步刷新知识关联；AI 复核建议仅供参考，不会自动覆盖你的原文。
        </p>
      </div>
    </Dialog>
  );
}