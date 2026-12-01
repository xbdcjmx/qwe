"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CheckSquare,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Square,
  User,
  Users,
} from "lucide-react";

import { KatexMarkdown } from "@/components/katex-markdown";
import {
  errorMessage,
  fetchPublicMeetingShare,
  guestAddMeetingComment,
  guestToggleMeetingAction,
} from "@/lib/api";
import type { PublicMeetingShareOut } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const SECTION_TAGS = ["讨论要点", "已定事项", "行动项", "待确认"] as const;

/** UI 组件：渲染public小组会议分享导入view界面与交互。 */
export function PublicMeetingShareView({ shareToken }: { shareToken: string }) {
  const [data, setData] = useState<PublicMeetingShareOut | null>(null);
  const [loading, setLoading] = useState(Boolean(shareToken));
  const [error, setError] = useState<string | null>(
    shareToken ? null : "缺少分享链接令牌，请确认链接完整。",
  );
  const [notice, setNotice] = useState<string | null>(null);

  const [guestName, setGuestName] = useState("");
  const [sectionRef, setSectionRef] = useState<string>("行动项");
  const [commentInput, setCommentInput] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("scholarpulse:guest-name");
      if (saved) setGuestName(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const persistGuestName = (name: string) => {
    setGuestName(name);
    try {
      window.localStorage.setItem("scholarpulse:guest-name", name);
    } catch {
      /* ignore */
    }
  };

  const loadShare = useCallback(async () => {
    if (!shareToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPublicMeetingShare(shareToken);
      setData(res);
    } catch (caught) {
      setError(errorMessage(caught).message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [shareToken]);

  useEffect(() => {
    void loadShare();
  }, [loadShare]);

  /** 协作者在免登录分享页中勾选或取消会议行动项完成状态。 */
  async function handleToggle(actionId: string, nextDone: boolean) {
    if (!data?.allowActionToggle || togglingId) return;
    const actor = guestName.trim() || "组员";
    setTogglingId(actionId);
    setError(null);
    try {
      const updated = await guestToggleMeetingAction(shareToken, actionId, {
        done: nextDone,
        actorName: actor,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              actionItems: prev.actionItems.map((a) => (a.id === actionId ? updated : a)),
            }
          : prev,
      );
      setNotice(
        nextDone
          ? `已由「${actor}」勾选完成并同步回主端！`
          : "已更新行动项状态并同步回主端。",
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setTogglingId(null);
    }
  }

  /** 协作者在免登录分享页中署名提交讨论留言。 */
  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.allowComments || !commentInput.trim() || submittingComment) return;
    const actor = guestName.trim() || "组员";
    setSubmittingComment(true);
    setError(null);
    try {
      const created = await guestAddMeetingComment(shareToken, {
        authorName: actor,
        sectionRef,
        content: commentInput.trim(),
      });
      setData((prev) => (prev ? { ...prev, comments: [created, ...prev.comments] } : prev));
      setCommentInput("");
      setNotice("批注已提交并同步回发起人会议纪要！");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSubmittingComment(false);
    }
  }

  const doneCount = (data?.actionItems ?? []).filter((a) => a.done).length;
  const totalActions = data?.actionItems.length ?? 0;

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip px-3.5 pb-10 pt-[calc(env(safe-area-inset-top,0px)+1rem)] sm:px-6">
      <div className="mx-auto max-w-2xl min-w-0 space-y-4">
        <header className="liquid-glass-card flex flex-wrap items-center justify-between gap-2 p-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary">
              <Users className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-primary">ScholarPulse · 小组纪要轻量协作</p>
              <h1 className="truncate text-[16px] font-semibold text-fg">
                {data?.title || "小组会议纪要"}
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadShare()}
              className="liquid-glass-action !min-h-[36px] !rounded-full !px-3 !text-[12px]"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              <span>刷新最新</span>
            </button>
          </div>
        </header>

        <section className="liquid-glass-card flex items-center gap-2.5 px-4 py-3">
          <User className="h-4 w-4 shrink-0 text-primary" />
          <label className="shrink-0 text-[12px] font-medium text-fg-muted" htmlFor="guest-nickname">
            你的称呼
          </label>
          <input
            id="guest-nickname"
            data-testid="guest-name-input"
            type="text"
            value={guestName}
            onChange={(e) => persistGuestName(e.target.value)}
            placeholder="输入昵称（如：小王），勾选与批注将署名同步"
            className="input-base !min-h-[36px] min-w-0 flex-1 !text-[12.5px]"
          />
        </section>

        {error ? (
          <div
            data-testid="guest-share-error"
            className="rounded-2xl border border-danger-border bg-danger-soft px-4 py-3 text-[12.5px] text-danger"
          >
            {error}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            data-testid="guest-share-notice"
            className="flex items-center gap-1.5 rounded-2xl border border-success-border bg-success-soft px-4 py-2.5 text-[12.5px] text-success"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}

        {loading && !data ? (
          <div className="liquid-glass-card flex items-center justify-center py-14 text-[13px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在载入共享会议纪要…
          </div>
        ) : data ? (
          <>
            <section className="liquid-glass-card p-4 sm:p-5" data-testid="guest-minutes-body">
              <div className="mb-3 flex items-center justify-between border-b border-stroke/50 pb-2.5">
                <h2 className="heading-section">会议纪要全文</h2>
                {data.updatedAt ? (
                  <span className="text-[11px] text-fg-subtle">
                    更新于 {formatDateTime(data.updatedAt)}
                  </span>
                ) : null}
              </div>
              <KatexMarkdown content={data.minutesMd || "（发起人尚未生成纪要正文）"} />
            </section>

            <section className="liquid-glass-card space-y-3 p-4 sm:p-5" data-testid="guest-actions-section">
              <div className="flex items-center justify-between gap-2">
                <h2 className="heading-section">
                  小组行动项 ({doneCount}/{totalActions})
                </h2>
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                  勾选自动实时同步
                </span>
              </div>
              {totalActions === 0 ? (
                <p className="rounded-xl border border-dashed border-stroke px-3 py-5 text-center text-[12px] text-fg-subtle">
                  本次会议暂无待办行动项。
                </p>
              ) : (
                <ul className="space-y-2">
                  {data.actionItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-testid={`guest-action-toggle-${item.id}`}
                        disabled={!data.allowActionToggle || togglingId === item.id}
                        onClick={() => void handleToggle(item.id, !item.done)}
                        className={cn(
                          "flex w-full items-start gap-2.5 rounded-2xl border p-3 text-left transition",
                          item.done
                            ? "border-emerald-300/60 bg-emerald-500/10 dark:border-emerald-500/30 dark:bg-emerald-500/15"
                            : "border-stroke/60 bg-surface/85 hover:border-primary/35 dark:border-white/12 dark:bg-white/[0.06]",
                        )}
                      >
                        {item.done ? (
                          <CheckSquare className="mt-0.5 h-4.5 w-4.5 shrink-0 text-emerald-600" />
                        ) : (
                          <Square className="mt-0.5 h-4.5 w-4.5 shrink-0 text-fg-subtle" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p
                            className={cn(
                              "text-[13px] leading-relaxed",
                              item.done ? "text-fg-subtle line-through" : "text-fg",
                            )}
                          >
                            {item.content}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                            {item.assignee ? (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                                @{item.assignee}
                              </span>
                            ) : null}
                            {item.dueLabel ? (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">
                                {item.dueLabel}
                              </span>
                            ) : null}
                            {item.done && item.checkedBy ? (
                              <span className="font-medium text-emerald-700">
                                ✓ 由 {item.checkedBy} 完成
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="liquid-glass-card space-y-3 p-4 sm:p-5" data-testid="guest-comments-section">
              <h2 className="heading-section inline-flex items-center gap-1.5">
                <MessageSquarePlus className="h-4 w-4 text-primary" />
                <span>补充批注 ({data.comments.length})</span>
              </h2>

              {data.allowComments ? (
                <form onSubmit={(e) => void handleAddComment(e)} className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-fg-subtle">关联章节：</span>
                    {SECTION_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setSectionRef(tag)}
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                          sectionRef === tag
                            ? "liquid-glass-primary"
                            : "bg-white/80 text-fg-muted hover:text-fg",
                        )}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  <textarea
                    data-testid="guest-comment-input"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    rows={3}
                    placeholder="补充会议遗漏细节、实验数据反馈或分工变更建议…"
                    className="w-full rounded-2xl border border-stroke bg-white/90 p-3 text-[13px] text-fg outline-none focus:border-primary"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      data-testid="guest-comment-submit"
                      disabled={!commentInput.trim() || submittingComment}
                      className="liquid-glass-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium disabled:opacity-50"
                    >
                      {submittingComment ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>提交批注并同步</span>
                    </button>
                  </div>
                </form>
              ) : null}

              {data.comments.length > 0 ? (
                <ul className="space-y-2" data-testid="guest-comments-list">
                  {data.comments.map((cm) => (
                    <li
                      key={cm.id}
                      className="rounded-2xl border border-white/80 bg-white/85 px-3.5 py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-fg">{cm.authorName}</span>
                          {cm.sectionRef ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-fg-subtle">
                              @{cm.sectionRef}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[10.5px] text-fg-subtle">
                          {formatDateTime(cm.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-fg">{cm.content}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
