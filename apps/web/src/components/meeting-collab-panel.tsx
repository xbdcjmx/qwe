"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  Link2Off,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Send,
  Share2,
  Square,
  Trash2,
  Users,
} from "lucide-react";

import { ConfirmDialog } from "@/components/ui/dialog";
import {
  createMeetingActionItem,
  createOwnerMeetingComment,
  deleteMeetingActionItem,
  enableMeetingShare,
  errorMessage,
  fetchMeetingCollab,
  patchMeetingActionItem,
  revokeMeetingShare,
} from "@/lib/api";
import { getPublicShareBase } from "@/lib/server-connection";
import { useSyncStore } from "@/lib/sync-store";
import type { MeetingCollabOut } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

interface MeetingCollabPanelProps {
  sessionId: string;
  onSyncNotice?: (msg: string) => void;
}

const SECTION_TAGS = ["讨论要点", "已定事项", "行动项", "待确认"] as const;

/** UI 组件：渲染小组会议collabpanel界面与交互。 */
export function MeetingCollabPanel({ sessionId, onSyncNotice }: MeetingCollabPanelProps) {
  const [collab, setCollab] = useState<MeetingCollabOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyShare, setBusyShare] = useState(false);
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 新增行动项
  const [newActionText, setNewActionText] = useState("");
  const [newAssignee, setNewAssignee] = useState("");
  const [addingAction, setAddingAction] = useState(false);

  // 主理人回复/批注
  const [commentSection, setCommentSection] = useState<string>("行动项");
  const [commentText, setCommentText] = useState("");
  const [sendingComment, setSendingComment] = useState(false);

  const subscribe = useSyncStore((s) => s.subscribe);

  const loadCollab = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMeetingCollab(sessionId);
      setCollab(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void loadCollab();
  }, [loadCollab]);

  useEffect(() => {
    const off = subscribe("meeting_collab_updated", (msg) => {
      if (msg.sessionId === sessionId) {
        void loadCollab();
        onSyncNotice?.("收到组员最新勾选或批注，已自动同步！");
      }
    });
    return () => off();
  }, [loadCollab, onSyncNotice, sessionId, subscribe]);

  const publicBase = getPublicShareBase();
  const sharePath = collab?.shareToken
    ? `/share/meeting?token=${encodeURIComponent(collab.shareToken)}`
    : "";
  const shareUrl = collab?.shareToken
    ? publicBase.origin
      ? `${publicBase.origin}/share/meeting/${collab.shareToken}`
      : sharePath
    : "";

  /** 为当前会议纪要开启或刷新外部免登录只读/协作分享链接。 */
  async function handleEnableShare() {
    if (busyShare) return;
    setBusyShare(true);
    setError(null);
    try {
      const data = await enableMeetingShare(sessionId, {
        allowActionToggle: true,
        allowComments: true,
      });
      setCollab(data);
      onSyncNotice?.("已生成小组协作分享链接，发给组员即可免登录查看、勾选行动项与补充批注。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setBusyShare(false);
    }
  }

  /** 撤销当前会议的公开分享链接，使旧链接立即失效。 */
  async function handleRevokeShare() {
    if (busyShare) return;
    setBusyShare(true);
    setError(null);
    try {
      await revokeMeetingShare(sessionId);
      setCollab((prev) => (prev ? { ...prev, shareActive: false, shareToken: null } : prev));
      onSyncNotice?.("已关闭分享链接，外部组员将无法继续访问。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setBusyShare(false);
    }
  }

  /** 复制当前会议协作用公开分享链接到剪贴板。 */
  async function handleCopyShareUrl() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setError("复制失败，请手动长按复制链接。");
    }
  }

  /** 向当前会议纪要新增一条行动项任务（含负责人与截止日）。 */
  async function handleAddAction(e: React.FormEvent) {
    e.preventDefault();
    if (!newActionText.trim() || addingAction) return;
    setAddingAction(true);
    setError(null);
    try {
      const created = await createMeetingActionItem(sessionId, {
        content: newActionText.trim(),
        assignee: newAssignee.trim(),
      });
      setCollab((prev) =>
        prev ? { ...prev, actionItems: [...prev.actionItems, created] } : prev,
      );
      setNewActionText("");
      setNewAssignee("");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setAddingAction(false);
    }
  }

  /** 切换会议行动项的完成/待办勾选状态。 */
  async function handleToggleAction(actionId: string, nextDone: boolean) {
    try {
      const updated = await patchMeetingActionItem(sessionId, actionId, {
        done: nextDone,
        actorName: "发起人",
      });
      setCollab((prev) =>
        prev
          ? {
              ...prev,
              actionItems: prev.actionItems.map((a) => (a.id === actionId ? updated : a)),
            }
          : prev,
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 删除指定会议行动项并同步刷新协作面板。 */
  async function handleDeleteAction(actionId: string) {
    try {
      await deleteMeetingActionItem(sessionId, actionId);
      setCollab((prev) =>
        prev
          ? { ...prev, actionItems: prev.actionItems.filter((a) => a.id !== actionId) }
          : prev,
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 以会议发起人身份在协作区发表一条补充讨论评论。 */
  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim() || sendingComment) return;
    setSendingComment(true);
    setError(null);
    try {
      const created = await createOwnerMeetingComment(sessionId, {
        authorName: "发起人",
        sectionRef: commentSection,
        content: commentText.trim(),
      });
      setCollab((prev) =>
        prev ? { ...prev, comments: [created, ...prev.comments] } : prev,
      );
      setCommentText("");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSendingComment(false);
    }
  }

  const doneCount = (collab?.actionItems ?? []).filter((a) => a.done).length;
  const totalActions = collab?.actionItems.length ?? 0;

  return (
    <div data-testid="meeting-collab-panel" className="mt-4 space-y-4">
      {error ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {/* 1. 分享链接生成与管理卡 */}
      <div className="rounded-2xl border border-sky-200/70 bg-gradient-to-br from-sky-50/80 via-surface/85 to-indigo-50/70 p-3.5 dark:border-sky-400/20 dark:from-sky-950/45 dark:via-surface/80 dark:to-indigo-950/40 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <Users className="h-4 w-4" />
            </span>
            <div>
              <h4 className="text-[13.5px] font-semibold text-fg">小组轻量协作分享</h4>
              <p className="text-[11px] text-fg-subtle">
                组员免登录即可查看纪要、勾选行动项与补充批注，实时同步回本端
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadCollab()}
            aria-label="同步组员最新协作"
            className="liquid-glass-action !min-h-[30px] !rounded-full !px-2.5 !text-[11px]"
          >
            <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
            <span>同步</span>
          </button>
        </div>

        {collab?.shareActive && collab.shareToken ? (
          <div className="mt-3 space-y-2.5" data-testid="meeting-share-active-box">
            <div className="flex items-center gap-2 rounded-xl border border-stroke/60 bg-surface/90 px-3 py-2 dark:border-white/12 dark:bg-white/[0.06]">
              <span
                data-testid="meeting-share-url"
                className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-primary"
              >
                {shareUrl}
              </span>
              <button
                type="button"
                data-testid="meeting-share-copy-btn"
                onClick={() => void handleCopyShareUrl()}
                className="liquid-glass-primary inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-medium"
              >
                {copiedLink ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copiedLink ? "已复制" : "复制链接"}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                href={sharePath}
                data-testid="meeting-share-open-guest"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>打开组员协作视图</span>
              </Link>
              <button
                type="button"
                data-testid="meeting-share-revoke-btn"
                disabled={busyShare}
                onClick={() => setConfirmRevokeOpen(true)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
              >
                <Link2Off className="h-3.5 w-3.5" />
                <span>关闭分享</span>
              </button>
            </div>
            {publicBase.needsConfig ? (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                提示：当前处于手机本地环境，尚未配置服务端地址；请在「我的 → 后端连接」配置后再发送给组员。
              </p>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-fg-muted">
              当前仅自己可见 · 生成链接后支持发到微信/QQ群协作
            </span>
            <button
              type="button"
              data-testid="meeting-share-create-btn"
              disabled={busyShare}
              onClick={() => void handleEnableShare()}
              className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium disabled:opacity-50"
            >
              {busyShare ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
              <span>生成分享协作链接</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. 协作行动项清单 */}
      <div className="liquid-glass-card space-y-3 rounded-2xl p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13.5px] font-semibold text-fg">
            协作行动项 ({doneCount}/{totalActions})
          </h4>
          {totalActions > 0 ? (
            <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
              完成度 {Math.round((doneCount / totalActions) * 100)}%
            </span>
          ) : null}
        </div>

        {loading && !collab ? (
          <div className="flex items-center justify-center py-6 text-[12px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在同步行动项…
          </div>
        ) : (collab?.actionItems.length ?? 0) === 0 ? (
          <p className="rounded-xl border border-dashed border-stroke px-3 py-4 text-center text-[12px] text-fg-subtle">
            暂无行动项。生成含「行动项」的纪要会自动提取，也可在下方手动添加。
          </p>
        ) : (
          <ul className="space-y-2" data-testid="host-action-items-list">
            {collab!.actionItems.map((item) => (
              <li
                key={item.id}
                data-testid="host-action-item"
                className={cn(
                  "flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 transition",
                  item.done
                    ? "border-emerald-500/30 bg-emerald-500/10"
                    : "border-stroke/60 bg-surface/85 dark:bg-white/[0.04]",
                )}
              >
                <button
                  type="button"
                  onClick={() => void handleToggleAction(item.id, !item.done)}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  {item.done ? (
                    <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Square className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-[12.5px] leading-relaxed",
                        item.done ? "text-fg-subtle line-through" : "text-fg",
                      )}
                    >
                      {item.content}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-fg-subtle">
                      {item.assignee ? (
                        <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 font-medium text-indigo-700 dark:text-indigo-300">
                          @{item.assignee}
                        </span>
                      ) : null}
                      {item.dueLabel ? (
                        <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
                          {item.dueLabel}
                        </span>
                      ) : null}
                      {item.done && item.checkedBy ? (
                        <span className="font-medium text-emerald-700 dark:text-emerald-300">
                          ✓ 由 {item.checkedBy} 勾选
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label="删除行动项"
                  onClick={() => void handleDeleteAction(item.id)}
                  className="shrink-0 rounded-md p-1 text-fg-subtle hover:bg-rose-500/10 hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={(e) => void handleAddAction(e)} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            value={newActionText}
            onChange={(e) => setNewActionText(e.target.value)}
            placeholder="新增一条行动项任务…"
            className="input-base min-h-[34px] min-w-[160px] flex-1 !rounded-xl !px-3 !py-1.5 !text-[12px]"
          />
          <input
            type="text"
            value={newAssignee}
            onChange={(e) => setNewAssignee(e.target.value)}
            placeholder="负责人(选填)"
            className="input-base min-h-[34px] !w-24 !rounded-xl !px-2.5 !py-1.5 !text-[12px]"
          />
          <button
            type="submit"
            disabled={!newActionText.trim() || addingAction}
            className="liquid-glass-primary inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl px-3 text-[12px] font-medium disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加</span>
          </button>
        </form>
      </div>

      {/* 3. 组员批注与讨论流 */}
      <div className="liquid-glass-card space-y-3 rounded-2xl p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-fg">
            <MessageSquarePlus className="h-4 w-4 text-primary" />
            <span>组员批注与同步反馈 ({collab?.comments.length ?? 0})</span>
          </h4>
        </div>

        {(collab?.comments.length ?? 0) === 0 ? (
          <p className="rounded-xl border border-dashed border-stroke px-3 py-4 text-center text-[12px] text-fg-subtle">
            尚无组员批注。分享链接后，组员在外部页提交的补充与批注会自动汇聚在此。
          </p>
        ) : (
          <ul className="space-y-2" data-testid="host-comments-list">
            {collab!.comments.map((cm) => (
              <li
                key={cm.id}
                data-testid="host-comment-item"
                className="rounded-xl border border-stroke/60 bg-surface/85 px-3 py-2.5 dark:bg-white/[0.04]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-fg">{cm.authorName}</span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium",
                        cm.source === "guest"
                          ? "bg-teal-500/12 text-teal-700 dark:text-teal-300"
                          : "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
                      )}
                    >
                      {cm.source === "guest" ? "组员同步" : "发起人"}
                    </span>
                    {cm.sectionRef ? (
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] text-fg-subtle">
                        @{cm.sectionRef}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[10.5px] text-fg-subtle">{formatDateTime(cm.createdAt)}</span>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg">{cm.content}</p>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={(e) => void handleAddComment(e)} className="space-y-2 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] text-fg-subtle">批注章节：</span>
            {SECTION_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setCommentSection(tag)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                  commentSection === tag
                    ? "bg-primary text-white"
                    : "bg-surface-muted text-fg-muted hover:text-fg",
                )}
              >
                {tag}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="补充说明或回复组员批注…"
              className="input-base min-h-[36px] flex-1 !rounded-xl !px-3 !py-1.5 !text-[12.5px]"
            />
            <button
              type="submit"
              disabled={!commentText.trim() || sendingComment}
              className="liquid-glass-primary inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl px-3.5 text-[12px] font-medium disabled:opacity-50"
            >
              {sendingComment ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>发送</span>
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={confirmRevokeOpen}
        onClose={() => setConfirmRevokeOpen(false)}
        onConfirm={async () => {
          setConfirmRevokeOpen(false);
          await handleRevokeShare();
        }}
        title="关闭当前小组分享链接？"
        consequence="关闭后原有链接将立即失效，已收到链接的组员将无法继续查看或勾选行动项；如需再次分享需重新生成新链接。"
        destructiveLabel="确认关闭分享"
        keepLabel="保持开启"
        busy={busyShare}
      />
    </div>
  );
}
