"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, FolderKanban, Loader2, Plus } from "lucide-react";

import { Dialog } from "@/components/ui/dialog";
import {
  addStudyTopicItem,
  createStudyTopic,
  errorMessage,
  fetchStudyTopics,
} from "@/lib/api";
import type { StudyTopicOut, TopicItemType, TopicKind } from "@/lib/types";
import { cn } from "@/lib/utils";

interface AddToTopicModalProps {
  open: boolean;
  onClose: () => void;
  itemType: TopicItemType;
  itemId: string;
  itemTitle: string;
  itemSnippet?: string;
}

/** UI 组件：渲染新增to复习专题模态框界面与交互。 */
export function AddToTopicModal({
  open,
  onClose,
  itemType,
  itemId,
  itemTitle,
  itemSnippet,
}: AddToTopicModalProps) {
  const [topics, setTopics] = useState<StudyTopicOut[]>([]);
  const [loading, setLoading] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(() => new Set());
  const [quickTitle, setQuickTitle] = useState("");
  const [quickKind, setQuickKind] = useState<TopicKind>("review");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAddedIds(new Set());
  }, [itemId, itemType]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    void fetchStudyTopics()
      .then((list) => setTopics(list))
      .catch((caught) => setError(errorMessage(caught).message))
      .finally(() => setLoading(false));
  }, [open]);

  /** 将当前资料条目加入到选中的目标知识专题。 */
  async function handleAdd(topicId: string) {
    setAddingId(topicId);
    setError(null);
    try {
      await addStudyTopicItem(topicId, {
        itemType,
        itemId,
        title: itemTitle,
        snippet: itemSnippet,
      });
      setAddedIds((prev) => new Set(prev).add(topicId));
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setAddingId(null);
    }
  }

  /** 在弹窗内快速新建专题并将当前资料自动归入其中。 */
  async function handleQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTitle.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createStudyTopic({
        title: quickTitle.trim(),
        kind: quickKind,
      });
      await addStudyTopicItem(created.id, {
        itemType,
        itemId,
        title: itemTitle,
        snippet: itemSnippet,
      });
      setTopics((prev) => [created, ...prev]);
      setAddedIds((prev) => new Set(prev).add(created.id));
      setQuickTitle("");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="加入跨课程专题 / 项目"
      description={`将「${itemTitle}」聚合进复习专题或实验项目`}
      placement="bottom"
      testId="add-to-topic-dialog"
      footer={
        <>
          <Link href="/topics" className="liquid-glass-action">
            <FolderKanban className="h-3.5 w-3.5 text-primary" />
            管理全部专题
          </Link>
          <button type="button" onClick={onClose} className="liquid-glass-primary rounded-xl px-4 py-2 text-[13px] font-medium">
            完成
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {error ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
            {error}
          </p>
        ) : null}

        {/* 快速新建并加入 */}
        <form onSubmit={(e) => void handleQuickCreate(e)} className="space-y-2 rounded-2xl border border-stroke/60 bg-surface-muted/55 p-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "review", label: "复习专题" },
                { id: "project", label: "实验项目" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setQuickKind(opt.id)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                  quickKind === opt.id
                    ? "bg-primary text-white"
                    : "bg-surface text-fg-subtle hover:text-fg",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="新建专题名，如：期末最优化冲刺 / 机器人大作业…"
              className="input-base min-h-[36px] flex-1 !rounded-xl !px-3 !py-1.5 !text-[12.5px]"
            />
            <button
              type="submit"
              disabled={!quickTitle.trim() || creating}
              className="liquid-glass-primary inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl px-3 text-[12px] font-medium disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              <span>新建并加入</span>
            </button>
          </div>
        </form>

        {/* 已有专题列表 */}
        {loading ? (
          <div className="flex items-center justify-center py-6 text-[12px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在读取已有专题…
          </div>
        ) : topics.length === 0 ? (
          <p className="py-4 text-center text-[12px] text-fg-subtle">
            还没有跨课程专题，直接在上方新建一个吧！
          </p>
        ) : (
          <ul className="max-h-56 space-y-2 overflow-y-auto">
            {topics.map((t) => {
              const added = addedIds.has(t.id);
              const busy = addingId === t.id;
              return (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-surface px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color || "#2563EB" }}
                      />
                      <span className="truncate text-[13px] font-semibold text-fg">
                        {t.title}
                      </span>
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] text-fg-subtle">
                        {t.kind === "project" ? "项目" : "专题"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-fg-subtle">
                      已聚 {t.itemCount} 份资料
                      {t.courseNames.length > 0 ? ` · ${t.courseNames.join(" / ")}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || added}
                    onClick={() => void handleAdd(t.id)}
                    className={cn(
                      "inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition",
                      added
                        ? "bg-emerald-50 text-emerald-700"
                        : "liquid-glass-primary",
                    )}
                  >
                    {busy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : added ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Plus className="h-3 w-3" />
                    )}
                    <span>{added ? "已加入" : "加入"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
