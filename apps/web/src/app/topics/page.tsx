"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  FileText,
  FlaskConical,
  FolderKanban,
  Layers,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import {
  addStudyTopicItem,
  createStudyTopic,
  deleteStudyTopic,
  errorMessage,
  fetchStudyTopicCandidates,
  fetchStudyTopicDetail,
  fetchStudyTopics,
  removeStudyTopicItem,
  typedCall,
} from "@/lib/api";
import type {
  StudyTopicCandidatesOut,
  StudyTopicDetailOut,
  StudyTopicOut,
  TopicCandidateOut,
  TopicItemType,
  TopicKind,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const TOPIC_COLORS = [
  "#2563EB",
  "#7C3AED",
  "#0D9488",
  "#D97706",
  "#E11D48",
  "#059669",
];

const ITEM_TYPE_META: Record<TopicItemType, { label: string; badge: string; icon: typeof BookOpen }> = {
  session: { label: "课堂笔记", badge: "bg-sky-50 text-sky-700 border-sky-200", icon: BookOpen },
  meeting: { label: "研讨纪要", badge: "bg-teal-50 text-teal-700 border-teal-200", icon: Mic },
  courseware: { label: "课件资料", badge: "bg-violet-50 text-violet-700 border-violet-200", icon: FileText },
  note: { label: "重点笔记", badge: "bg-amber-50 text-amber-700 border-amber-200", icon: Sparkles },
};

/** 页面组件：渲染复习专题列表视图并管理页面交互状态。 */
export default function TopicsPage() {
  const [topics, setTopics] = useState<StudyTopicOut[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<StudyTopicDetailOut | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | TopicKind>("all");
  const [itemTypeFilter, setItemTypeFilter] = useState<"all" | TopicItemType>("all");

  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // 新建专题弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<TopicKind>("review");
  const [newDesc, setNewDesc] = useState("");
  const [newColor, setNewColor] = useState(TOPIC_COLORS[0]);
  const [creating, setCreating] = useState(false);

  // 跨课程添加资料弹窗
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"sessions" | "meetings" | "courseware">("sessions");
  const [pickerSearch, setPickerSearch] = useState("");
  const [candidates, setCandidates] = useState<StudyTopicCandidatesOut | null>(null);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  // 删除专题确认
  const [deleteTarget, setDeleteTarget] = useState<StudyTopicOut | null>(null);

  // 编辑专题弹窗
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editKind, setEditKind] = useState<TopicKind>("review");
  const [editColor, setEditColor] = useState(TOPIC_COLORS[0]);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadTopics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchStudyTopics();
      setTopics(list);
      setSelectedId((prev) => (prev && list.some((t) => t.id === prev) ? prev : list[0]?.id || ""));
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (tid: string) => {
    if (!tid) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const data = await fetchStudyTopicDetail(tid);
      setDetail(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  /** 打开专题素材选择器并加载可关联的课堂、笔记与课件候选项。 */
  async function openPicker() {
    setPickerOpen(true);
    setLoadingCandidates(true);
    try {
      const cands = await fetchStudyTopicCandidates();
      setCandidates(cands);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoadingCandidates(false);
    }
  }

  /** 创建一个新的跨课知识专题并切换至该专题详情。 */
  async function handleCreateTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createStudyTopic({
        title: newTitle.trim(),
        kind: newKind,
        description: newDesc.trim(),
        color: newColor,
      });
      setTopics((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setDetail(created);
      setNewTitle("");
      setNewDesc("");
      setCreateOpen(false);
      setNotice(`已创建${created.kind === "project" ? "实验项目" : "复习专题"}「${created.title}」，现在可跨课程聚合资料！`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  /** 在素材选择器中勾选或取消挂载某条课堂/笔记/课件到当前专题。 */
  async function handleToggleCandidate(cand: TopicCandidateOut) {
    if (!detail) return;
    const key = `${cand.itemType}:${cand.itemId}`;
    setTogglingKey(key);
    setError(null);
    try {
      const existing = detail.items.find(
        (it) => it.itemType === cand.itemType && it.itemId === cand.itemId,
      );
      if (existing) {
        await removeStudyTopicItem(detail.id, existing.id);
      } else {
        await addStudyTopicItem(detail.id, {
          itemType: cand.itemType,
          itemId: cand.itemId,
          title: cand.title,
          snippet: cand.snippet,
        });
      }
      await Promise.all([loadDetail(detail.id), loadTopics()]);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setTogglingKey(null);
    }
  }

  /** 将指定资料条目从当前知识专题中移除。 */
  async function handleRemoveItem(topicItemId: string) {
    if (!detail) return;
    try {
      await removeStudyTopicItem(detail.id, topicItemId);
      await Promise.all([loadDetail(detail.id), loadTopics()]);
      setNotice("已从当前专题移除该资料。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 打开专题信息编辑弹窗并回填标题、简介与颜色标识。 */
  function openEditTopic() {
    if (!detail) return;
    setEditTitle(detail.title);
    setEditDesc(detail.description || "");
    setEditKind(detail.kind);
    setEditColor(detail.color || TOPIC_COLORS[0]);
    setEditOpen(true);
  }

  /** 保存修改后的知识专题元信息并更新列表与详情。 */
  async function handleSaveTopicEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !editTitle.trim() || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      const updated = await typedCall<StudyTopicOut>(`/topics/${encodeURIComponent(detail.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDesc.trim(),
          kind: editKind,
          color: editColor,
        }),
      });
      setTopics((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      setDetail((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
      setEditOpen(false);
      setNotice(`已更新专题「${updated.title}」。`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingEdit(false);
    }
  }

  const filteredTopics = useMemo(
    () => (kindFilter === "all" ? topics : topics.filter((t) => t.kind === kindFilter)),
    [kindFilter, topics],
  );

  const visibleItems = useMemo(() => {
    const arr = detail?.items ?? [];
    if (itemTypeFilter === "all") return arr;
    return arr.filter((it) => it.itemType === itemTypeFilter);
  }, [detail?.items, itemTypeFilter]);

  const activeCandidates = useMemo(() => {
    const list = candidates ? candidates[pickerTab] : [];
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) =>
      `${c.title} ${c.courseName} ${c.snippet}`.toLowerCase().includes(q),
    );
  }, [candidates, pickerSearch, pickerTab]);

  const totalAssets = useMemo(
    () => topics.reduce((sum, t) => sum + (t.itemCount || 0), 0),
    [topics],
  );
  const reviewCount = useMemo(() => topics.filter((t) => t.kind === "review").length, [topics]);
  const projectCount = useMemo(() => topics.filter((t) => t.kind === "project").length, [topics]);

  return (
    <AppShell
      active="topics"
      title="专题与项目"
      subtitle="跨课程聚合笔记、课件与研讨纪要"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <button
          type="button"
          data-testid="topics-create-open"
          onClick={() => setCreateOpen(true)}
          className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1 rounded-full px-3 text-[12px] font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>新建专题</span>
        </button>
      }
    >
      <div className="mx-auto max-w-2xl min-w-0 space-y-4 pb-6 lg:max-w-5xl">
        {/* 顶部 4 栏概览 + 类型胶囊 */}
        <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
          <div className="grid grid-cols-4 divide-x divide-stroke/50 text-center">
            <div className="px-1">
              <p className="kpi-label">全部专题</p>
              <p className="kpi-value mt-1">{topics.length}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">复习专题</p>
              <p className="kpi-value mt-1 text-primary">{reviewCount}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">实验项目</p>
              <p className="kpi-value mt-1 text-violet-600">{projectCount}</p>
            </div>
            <div className="px-1">
              <p className="kpi-label">聚合资料</p>
              <p className="kpi-value mt-1 text-emerald-600">{totalAssets}</p>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-stroke/40 pt-3">
            {(
              [
                { id: "all", label: "全部" },
                { id: "review", label: "复习专题" },
                { id: "project", label: "实验项目" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setKindFilter(tab.id)}
                className={cn(
                  "rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                  kindFilter === tab.id
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />
        {notice ? (
          <p role="status" className="rounded-2xl border border-emerald-300/60 bg-emerald-50/85 px-4 py-2.5 text-[12.5px] text-emerald-700">
            {notice}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[0.88fr_1.12fr]">
          {/* 左侧：专题列表 */}
          <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="heading-section">我的专题与项目 ({filteredTopics.length})</h2>
              <Layers className="h-4 w-4 text-primary" />
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-10 text-[12.5px] text-fg-subtle">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                正在加载专题列表…
              </div>
            ) : filteredTopics.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-10 text-center">
                <FolderKanban className="mx-auto h-8 w-8 text-primary/65" />
                <p className="mt-2.5 text-[13.5px] font-medium text-fg">还没有跨课程专题</p>
                <p className="mt-1 text-[11.5px] text-fg-subtle">
                  打破单一课程限制：把多门课的笔记、课件与研讨纪要聚合成复习专题或实验项目
                </p>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="liquid-glass-primary mt-4 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
                >
                  <Plus className="h-4 w-4" />
                  创建第一个专题
                </button>
              </div>
            ) : (
              <ul className="space-y-2.5" data-testid="topics-list">
                {filteredTopics.map((topic) => {
                  const isActive = topic.id === selectedId;
                  return (
                    <li key={topic.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        data-testid="topic-card"
                        onClick={() => {
                          setSelectedId(topic.id);
                          if (typeof window !== "undefined" && window.innerWidth < 1024) {
                            window.setTimeout(() => {
                              document.getElementById("topic-detail-pane")?.scrollIntoView({ behavior: "smooth" });
                            }, 80);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedId(topic.id);
                          }
                        }}
                        className={cn(
                          "cursor-pointer rounded-2xl border p-3.5 transition",
                          isActive
                            ? "border-primary/45 bg-sky-50/75 shadow-xs"
                            : "border-white/75 bg-white/70 hover:bg-white/90",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: topic.color || "#2563EB" }}
                              />
                              <span className="truncate text-[13.5px] font-semibold text-fg">
                                {topic.title}
                              </span>
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-fg-subtle">
                                {topic.kind === "project" ? (
                                  <>
                                    <FlaskConical className="h-2.5 w-2.5 text-violet-600" />
                                    实验项目
                                  </>
                                ) : (
                                  "复习专题"
                                )}
                              </span>
                            </div>
                            {topic.description ? (
                              <p className="mt-1 line-clamp-2 text-[11.5px] text-fg-muted">
                                {topic.description}
                              </p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                              <span className="rounded-md bg-white/85 px-1.5 py-0.5 font-mono font-medium text-fg">
                                {topic.itemCount} 份资料
                              </span>
                              {topic.courseNames.slice(0, 4).map((cnm) => (
                                <span
                                  key={cnm}
                                  className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700"
                                >
                                  {cnm}
                                </span>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={`删除专题 ${topic.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(topic);
                            }}
                            className="shrink-0 rounded-lg p-1.5 text-fg-subtle hover:bg-rose-50 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 右侧：跨课程专题工作台 */}
          <section
            id="topic-detail-pane"
            data-testid="topic-detail-panel"
            className={cn(
              "liquid-glass-card min-w-0 p-4 sm:p-5",
              !detail && !loadingDetail && "hidden lg:block",
            )}
          >
            {loadingDetail ? (
              <div className="flex items-center justify-center py-14 text-[12.5px] text-fg-subtle">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                正在加载专题聚合资料…
              </div>
            ) : !detail ? (
              <div className="py-14 text-center text-[13px] text-fg-subtle">
                选择或新建一个专题/项目，即可跨课程聚合笔记、课件与研讨纪要。
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stroke/40 pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: detail.color || "#2563EB" }}
                      />
                      <h3 className="text-[16px] font-semibold text-fg">{detail.title}</h3>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-fg-subtle">
                        {detail.kind === "project" ? "实验项目" : "复习专题"}
                      </span>
                    </div>
                    {detail.description ? (
                      <p className="mt-1 text-[12px] text-fg-muted">{detail.description}</p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {detail.courseNames.length > 0 ? (
                        detail.courseNames.map((cnm) => (
                          <span
                            key={cnm}
                            data-testid="topic-course-badge"
                            className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700"
                          >
                            {cnm}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-fg-subtle">尚未关联课程资料</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={openEditTopic}
                      className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
                    >
                      <Pencil className="h-3.5 w-3.5 text-fg-muted" />
                      <span>编辑</span>
                    </button>
                    <Link
                      href={`/reports/compose?topicId=${encodeURIComponent(detail.id)}`}
                      data-testid="topic-compose-report-btn"
                      className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
                    >
                      <FileText className="h-3.5 w-3.5 text-emerald-600" />
                      <span>AI 撰写报告</span>
                    </Link>
                    <button
                      type="button"
                      data-testid="topic-add-items-btn"
                      onClick={() => void openPicker()}
                      className="liquid-glass-primary inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>跨课程添加资料</span>
                    </button>
                  </div>
                </div>

                {/* 类型过滤胶囊 */}
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      { id: "all", label: `全部 (${detail.items.length})` },
                      { id: "session", label: "课堂笔记" },
                      { id: "courseware", label: "课件资料" },
                      { id: "meeting", label: "研讨纪要" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setItemTypeFilter(f.id)}
                      className={cn(
                        "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                        itemTypeFilter === f.id
                          ? "bg-primary text-white"
                          : "bg-white/75 text-fg-muted hover:text-fg",
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {visibleItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-10 text-center">
                    <Layers className="mx-auto h-7 w-7 text-primary/65" />
                    <p className="mt-2 text-[13px] font-medium text-fg">当前专题还没有归档资料</p>
                    <p className="mt-1 text-[11.5px] text-fg-subtle">
                      点击右上角「跨课程添加资料」，自由勾选不同学科的课堂笔记、PPT 课件与组会研讨纪要
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-2.5" data-testid="topic-items-list">
                    {visibleItems.map((item) => {
                      const meta = ITEM_TYPE_META[item.itemType] || ITEM_TYPE_META.session;
                      const Icon = meta.icon;
                      return (
                        <li
                          key={item.id}
                          data-testid="topic-item-row"
                          className="flex items-start justify-between gap-2.5 rounded-2xl border border-white/80 bg-white/80 p-3.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.badge)}>
                                <Icon className="h-3 w-3" />
                                {meta.label}
                              </span>
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-fg-subtle">
                                {item.courseName}
                              </span>
                            </div>
                            <Link
                              href={item.href}
                              className="mt-1.5 inline-flex items-center gap-1 text-[13.5px] font-semibold text-fg hover:text-primary"
                            >
                              <span className="truncate">{item.title}</span>
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-primary" />
                            </Link>
                            {item.snippet ? (
                              <p className="mt-0.5 line-clamp-2 text-[11.5px] text-fg-subtle">
                                {item.snippet}
                              </p>
                            ) : null}
                            <p className="mt-1 text-[10.5px] text-fg-subtle">
                              加入于 {formatDateTime(item.createdAt)}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`移出 ${item.title}`}
                            onClick={() => void handleRemoveItem(item.id)}
                            className="shrink-0 rounded-lg p-1.5 text-fg-subtle hover:bg-rose-50 hover:text-danger"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* 新建跨课程专题/项目弹窗 */}
      <Dialog
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="新建跨课程专题 / 实验项目"
        description="将不同课程的笔记、PPT 课件和研讨纪要聚合到同一目标空间"
        placement="bottom"
        testId="topics-create-dialog"
        footer={
          <>
            <button type="button" onClick={() => setCreateOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              data-testid="topics-create-submit"
              disabled={!newTitle.trim() || creating}
              onClick={(e) => void handleCreateTopic(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>创建专题</span>
            </button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateTopic(e)} className="space-y-3">
          <div className="flex items-center gap-2">
            {(
              [
                { id: "review", label: "复习专题" },
                { id: "project", label: "实验项目" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`topic-kind-${opt.id}`}
                onClick={() => setNewKind(opt.id)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                  newKind === opt.id ? "liquid-glass-primary" : "bg-slate-100 text-fg-muted hover:text-fg",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="block text-[12.5px] text-fg-muted">
            专题 / 项目名称
            <input
              data-testid="topic-title-input"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="例如：期末最优化跨课复习 / 嵌入式大作业项目"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
            />
          </label>

          <label className="block text-[12.5px] text-fg-muted">
            目标说明（选填）
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              rows={2}
              placeholder="简述需要打通哪些学科知识点或实验里程碑…"
              className="mt-1 w-full rounded-xl border border-stroke bg-white px-3 py-2 text-[13px] text-fg outline-none focus:border-primary"
            />
          </label>

          <div className="flex items-center gap-2">
            <span className="text-[12px] text-fg-muted">主题色：</span>
            {TOPIC_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setNewColor(hex)}
                aria-label={`选择颜色 ${hex}`}
                className={cn(
                  "h-6 w-6 rounded-full border-2 transition",
                  newColor === hex ? "scale-110 border-slate-900" : "border-transparent",
                )}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </form>
      </Dialog>

      {/* 跨课程勾选聚合资料弹窗 */}
      <Dialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={detail ? `向「${detail.title}」跨课程添加资料` : "跨课程添加资料"}
        description="支持跨学科勾选课堂笔记、研讨纪要与课件资料"
        placement="bottom"
        testId="topic-picker-dialog"
        footer={
          <button
            type="button"
            onClick={() => setPickerOpen(false)}
            className="liquid-glass-primary rounded-xl px-4 py-2 text-[13px] font-medium"
          >
            完成添加
          </button>
        }
      >
        <div className="space-y-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "sessions", label: `课堂笔记 (${candidates?.sessions.length ?? 0})` },
                { id: "courseware", label: `课件资料 (${candidates?.courseware.length ?? 0})` },
                { id: "meetings", label: `研讨纪要 (${candidates?.meetings.length ?? 0})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`picker-tab-${tab.id}`}
                onClick={() => setPickerTab(tab.id)}
                className={cn(
                  "rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                  pickerTab === tab.id ? "liquid-glass-primary" : "bg-slate-100 text-fg-muted hover:text-fg",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="search"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="按课程名或标题筛选…"
              className="min-h-[36px] w-full rounded-xl border border-stroke bg-white pl-8 pr-3 text-[12.5px] text-fg outline-none focus:border-primary"
            />
          </div>

          {loadingCandidates ? (
            <div className="flex items-center justify-center py-8 text-[12px] text-fg-subtle">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
              正在汇总各课程可用资料…
            </div>
          ) : activeCandidates.length === 0 ? (
            <p className="py-6 text-center text-[12px] text-fg-subtle">该分类下暂无可选资料。</p>
          ) : (
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {activeCandidates.map((cand) => {
                const key = `${cand.itemType}:${cand.itemId}`;
                const linked = Boolean(
                  detail?.items.some(
                    (it) => it.itemType === cand.itemType && it.itemId === cand.itemId,
                  ),
                );
                const busy = togglingKey === key;
                return (
                  <li
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-stroke/60 bg-white px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                          {cand.courseName}
                        </span>
                        <span className="truncate text-[13px] font-medium text-fg">
                          {cand.title}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-fg-subtle">{cand.snippet}</p>
                    </div>
                    <button
                      type="button"
                      data-testid={`picker-toggle-${cand.itemId}`}
                      disabled={busy}
                      onClick={() => void handleToggleCandidate(cand)}
                      className={cn(
                        "inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition",
                        linked
                          ? "bg-emerald-50 text-emerald-700"
                          : "liquid-glass-primary",
                      )}
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : linked ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                      <span>{linked ? "已加入" : "加入"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Dialog>

      {/* 编辑专题弹窗 */}
      <Dialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑专题信息"
        description="修改专题标题、说明、类型或主题色标"
        placement="bottom"
        testId="topics-edit-dialog"
        footer={
          <>
            <button type="button" onClick={() => setEditOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={savingEdit || !editTitle.trim()}
              onClick={(e) => void handleSaveTopicEdit(e)}
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              保存修改
            </button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSaveTopicEdit(e)} className="space-y-3">
          <div className="flex items-center gap-2">
            {(
              [
                { id: "review", label: "复习专题" },
                { id: "project", label: "实验项目" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setEditKind(opt.id)}
                className={cn(
                  "rounded-full px-3 py-1 text-[12px] font-medium transition",
                  editKind === opt.id
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <label className="block text-[12.5px] text-fg-muted">
            专题名称
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="input-base mt-1"
            />
          </label>
          <label className="block text-[12.5px] text-fg-muted">
            专题简介（选填）
            <textarea
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="input-base mt-1"
            />
          </label>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-fg-muted">色标：</span>
            {TOPIC_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setEditColor(c)}
                style={{ backgroundColor: c }}
                className={cn(
                  "h-6 w-6 rounded-full transition",
                  editColor === c ? "ring-2 ring-primary ring-offset-2" : "opacity-80 hover:opacity-100",
                )}
                aria-label={`选择颜色 ${c}`}
              />
            ))}
          </div>
        </form>
      </Dialog>

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        importance="medium"
        title={deleteTarget ? `删除专题「${deleteTarget.title}」？` : "删除专题？"}
        description="仅移除该专题组织与关联列表，不会删除原本的课堂笔记、课件或研讨纪要。"
        onConfirm={async () => {
          if (!deleteTarget) return;
          await deleteStudyTopic(deleteTarget.id);
          setTopics((prev) => {
            const next = prev.filter((t) => t.id !== deleteTarget.id);
            if (selectedId === deleteTarget.id) setSelectedId(next[0]?.id || "");
            return next;
          });
          setNotice(`已删除专题「${deleteTarget.title}」。`);
        }}
      />
    </AppShell>
  );
}
