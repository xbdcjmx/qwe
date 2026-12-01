"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Download,
  FileDiff,
  FileText,
  FolderKanban,
  FolderPlus,
  GitCompareArrows,
  HardDrive,
  Languages,
  Layers,
  Loader2,
  Mic,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AddToTopicModal } from "@/components/add-to-topic-modal";
import { AppShell } from "@/components/app-shell";
import { BilingualReader } from "@/components/bilingual-reader";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import {
  alignCoursewareWithSession,
  errorMessage,
  fetchCoursewareDiff,
  mediaUrl,
  typedCall,
  typedCallRaw,
  uploadCoursewareNewVersion,
} from "@/lib/api";
import { buildSessionLink } from "@/lib/session-link";
import { filterRealCourses } from "@/lib/course-filters";
import type {
  Course,
  CoursewareAlignOut,
  CoursewareAnalyzeOut,
  CoursewareDetailOut,
  CoursewareDiffOut,
  CoursewareOut,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

const IMPORTANCE_STYLE: Record<"core" | "formula" | "exam", { label: string; badge: string }> = {
  core: { label: "核心概念", badge: "bg-sky-50 text-sky-700 border-sky-200" },
  formula: { label: "重点公式", badge: "bg-violet-50 text-violet-700 border-violet-200" },
  exam: { label: "考点难点", badge: "bg-amber-50 text-amber-700 border-amber-200" },
};

const ALIGN_CAT_STYLE = {
  oral_supplement: {
    label: "口头补充（课件未写）",
    short: "口头补充",
    badge: "border-amber-200 bg-amber-50 text-amber-800",
  },
  derivation_gap: {
    label: "推导跳步补全",
    short: "推导跳步",
    badge: "border-violet-200 bg-violet-50 text-violet-800",
  },
  symbol_diff: {
    label: "符号差异提醒",
    short: "符号差异",
    badge: "border-rose-200 bg-rose-50 text-rose-800",
  },
} as const;

const DIFF_CHANGE_STYLE = {
  added: { label: "新增页", badge: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  modified: { label: "修改页", badge: "border-amber-200 bg-amber-50 text-amber-800" },
  removed: { label: "删减页", badge: "border-rose-200 bg-rose-50 text-rose-700" },
  unchanged: { label: "无变化", badge: "border-slate-200 bg-slate-50 text-slate-600" },
} as const;

type InspectorTab = "keypoints" | "slides" | "align" | "diff" | "bilingual";

/** 格式化文件size。 */
function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 格式化ms。 */
function formatMs(ms?: number | null): string {
  if (ms === null || ms === undefined || ms < 0) return "00:00";
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** UI 组件：渲染课件repocontent界面与交互。 */
function CoursewareRepoContent() {
  const searchParams = useSearchParams();
  const initialCourseId = searchParams.get("courseId") || "all";
  const initialItemId = searchParams.get("id") || "";

  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const courses = useMemo(
    () => filterRealCourses((coursesQuery.data ?? []) as Course[]),
    [coursesQuery.data],
  );
  const lectureSessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).filter(
        (s) => s.sessionMode !== "assistant_cards" && s.sessionMode !== "assistant_notes",
      ),
    [sessionsQuery.data],
  );

  const [items, setItems] = useState<CoursewareOut[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialItemId);
  const [activeDetail, setActiveDetail] = useState<CoursewareDetailOut | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("keypoints");

  const [courseFilter, setCourseFilter] = useState<string>(initialCourseId);
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("scholarpulse_courseware_custom_folders_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setCustomFolders(parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0));
        }
      }
    } catch {
      /* ignore */
    }
  }, []);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [generatingCards, setGeneratingCards] = useState(false);
  const [flashcardsCreatedCount, setFlashcardsCreatedCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // 课件 <-> 课堂实录对齐状态
  const [alignSessionId, setAlignSessionId] = useState<string>("");
  const [alignLoading, setAlignLoading] = useState(false);
  const [alignResult, setAlignResult] = useState<CoursewareAlignOut | null>(null);
  const [alignCatFilter, setAlignCatFilter] = useState<"all" | "oral_supplement" | "derivation_gap" | "symbol_diff">("all");

  // 课件版本 v1 -> v2 Diff 状态
  const [diffCompareId, setDiffCompareId] = useState<string>("");
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffResult, setDiffResult] = useState<CoursewareDiffOut | null>(null);
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const versionFileRef = useRef<HTMLInputElement | null>(null);

  // 加入跨课程专题弹窗
  const [topicModalOpen, setTopicModalOpen] = useState(false);

  // 上传课件模态框
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFileObj, setUploadFileObj] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadCourseId, setUploadCourseId] = useState("");
  const [uploadCourseName, setUploadCourseName] = useState("");
  const [uploadFolder, setUploadFolder] = useState("默认仓库");
  const [uploading, setUploading] = useState(false);
  const filePickerRef = useRef<HTMLInputElement | null>(null);

  // 新建自建仓库目录模态框
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState("");

  // 重要度分级删除确认
  const [deleteTarget, setDeleteTarget] = useState<CoursewareOut | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const rows = await typedCall<CoursewareOut[]>("/courseware");
      const list = Array.isArray(rows) ? rows : [];
      setItems(list);
      try {
        localStorage.setItem("scholarpulse:courseware-cache", JSON.stringify(list));
      } catch {
        /* ignore quota */
      }
      setSelectedId((prev) => {
        if (initialItemId && list.some((i) => i.id === initialItemId)) return initialItemId;
        return prev && list.some((i) => i.id === prev) ? prev : list[0]?.id || "";
      });
    } catch (caught) {
      try {
        const cached = localStorage.getItem("scholarpulse:courseware-cache");
        if (cached) {
          const parsed = JSON.parse(cached) as CoursewareOut[];
          setItems(parsed);
          setSelectedId((prev) => prev || parsed[0]?.id || "");
        }
      } catch {
        /* ignore */
      }
      setError(errorMessage(caught).message);
    } finally {
      setLoadingList(false);
    }
  }, [initialItemId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) {
      setActiveDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setFlashcardsCreatedCount(null);
    setAlignResult(null);
    setDiffResult(null);
    void typedCall<CoursewareDetailOut>(`/courseware/${encodeURIComponent(selectedId)}`)
      .then((detail) => {
        if (cancelled) return;
        setActiveDetail(detail);
        const preferredSession =
          detail.linkedSessionId ||
          lectureSessions.find((s) => detail.courseId && s.courseId === detail.courseId)?.id ||
          lectureSessions[0]?.id ||
          "";
        setAlignSessionId(preferredSession);
        const prevVersion = detail.parentVersionId || detail.versions?.find((v) => v.id !== detail.id)?.id || "";
        setDiffCompareId(prevVersion);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught).message);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, lectureSessions]);

  const folderNames = useMemo(() => {
    const set = new Set<string>(["默认仓库", ...customFolders]);
    items.forEach((item) => {
      if (item.folderName) set.add(item.folderName);
    });
    return Array.from(set);
  }, [customFolders, items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (courseFilter !== "all" && (item.courseId || "general") !== courseFilter) return false;
      if (folderFilter !== "all" && item.folderName !== folderFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.courseName} ${item.folderName} ${item.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [courseFilter, folderFilter, items, searchQuery]);

  const totalBytes = useMemo(() => items.reduce((sum, i) => sum + (i.fileSize || 0), 0), [items]);
  const analyzedCount = useMemo(
    () => items.filter((i) => Boolean(i.aiSummaryMd || i.keyPoints.length > 0)).length,
    [items],
  );

  const bilingualBlocks = useMemo(() => {
    if (!activeDetail) return [];
    return activeDetail.slides
      .map((s) => `**P${s.page} · ${s.title}**\n\n${s.text || ""}`.trim())
      .filter(Boolean);
  }, [activeDetail]);

  const comparableCourseware = useMemo(() => {
    const map = new Map<string, { id: string; title: string; versionNumber: number }>();
    (activeDetail?.versions ?? []).forEach((v) => {
      if (v.id !== activeDetail?.id) {
        map.set(v.id, { id: v.id, title: v.title, versionNumber: v.versionNumber });
      }
    });
    items.forEach((it) => {
      if (it.id !== activeDetail?.id && !map.has(it.id)) {
        map.set(it.id, { id: it.id, title: it.title, versionNumber: it.versionNumber ?? 1 });
      }
    });
    return Array.from(map.values());
  }, [items, activeDetail?.id, activeDetail?.versions]);

  /** 提交用户选择的 PDF/PPT 课件文件并刷新课件资料库。 */
  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFileObj || uploading) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("file", uploadFileObj);
      if (uploadCourseId) form.append("course_id", uploadCourseId);
      if (!uploadCourseId && uploadCourseName.trim()) form.append("course_name", uploadCourseName.trim());
      if (uploadFolder.trim()) form.append("folder_name", uploadFolder.trim());
      if (uploadTitle.trim()) form.append("title", uploadTitle.trim());

      const res = await typedCallRaw<CoursewareDetailOut>("/courseware", {
        method: "POST",
        body: form,
      });
      const created = res.data;
      setItems((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setActiveDetail(created);
      setUploadOpen(false);
      setUploadFileObj(null);
      setUploadTitle("");
      setUploadCourseName("");
      setNotice(`课件「${created.title}」已保存至本机仓库（共 ${created.pageCount} 页），支持 AI 提炼、课堂对齐与双语对照。`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setUploading(false);
    }
  }

  /** 触发当前选中课件的 AI 逐页结构化解析与重点提取。 */
  async function handleAnalyzeActive() {
    if (!activeDetail || analyzing) return;
    setAnalyzing(true);
    setError(null);
    setNotice("正在调用统一 AI 接口提炼课件知识点与公式…");
    try {
      const res = await typedCall<CoursewareAnalyzeOut>(
        `/courseware/${encodeURIComponent(activeDetail.id)}/analyze`,
        { method: "POST", body: JSON.stringify({ saveToNotes: true }) },
      );
      setActiveDetail(res.courseware);
      setItems((prev) => prev.map((it) => (it.id === res.courseware.id ? res.courseware : it)));
      setInspectorTab("keypoints");
      setNotice(
        `已完成分析：提炼 ${res.courseware.keyPoints.length} 个知识点，并同步生成 ${res.createdNotes} 条课程笔记（模型：${res.model}）。`,
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
      setNotice(null);
    } finally {
      setAnalyzing(false);
    }
  }

  /** 将当前课件页面与指定课堂录音时间轴进行智能对齐。 */
  async function handleRunAlign() {
    if (!activeDetail || alignLoading) return;
    setAlignLoading(true);
    setError(null);
    try {
      const data = await alignCoursewareWithSession(activeDetail.id, alignSessionId || null);
      setAlignResult(data);
      setAlignCatFilter("all");
      setInspectorTab("align");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setAlignLoading(false);
    }
  }

  /** 为当前课件上传新版本文件并保存版本历史记录。 */
  async function handleUploadVersionFile(file: File) {
    if (!activeDetail || uploadingVersion) return;
    setUploadingVersion(true);
    setError(null);
    try {
      const res = await uploadCoursewareNewVersion(activeDetail.id, file);
      setItems((prev) => [res.courseware, ...prev]);
      setSelectedId(res.courseware.id);
      setActiveDetail(res.courseware);
      setDiffResult(res.diff ?? null);
      setInspectorTab("diff");
      setNotice(
        `已上传新版 v${res.courseware.versionNumber ?? 2}「${res.courseware.title}」，并自动生成页级变更摘要！`,
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setUploadingVersion(false);
    }
  }

  /** 对比当前课件两个版本之间的页面增删与内容变化。 */
  async function handleRunDiff(compareWith?: string) {
    if (!activeDetail || diffLoading) return;
    setDiffLoading(true);
    setError(null);
    try {
      const data = await fetchCoursewareDiff(activeDetail.id, compareWith ?? (diffCompareId || null));
      setDiffResult(data);
      setInspectorTab("diff");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setDiffLoading(false);
    }
  }

  /** 基于当前课件核心知识点一键生成复习闪卡。 */
  async function handleGenerateFlashcards() {
    if (!activeDetail || generatingCards) return;
    setGeneratingCards(true);
    setError(null);
    try {
      const cards = await typedCall<Array<{ id: string }>>(
        `/courseware/${encodeURIComponent(activeDetail.id)}/flashcards/generate`,
        { method: "POST", body: JSON.stringify({ maxCards: 8 }) },
      );
      setFlashcardsCreatedCount(cards.length);
      await loadList();
      setNotice(`已从「${activeDetail.title}」提炼 ${cards.length} 张记忆闪卡并存入闪卡仓库。`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setGeneratingCards(false);
    }
  }

  /** 确认删除指定课件文件并同步清理选中状态与列表。 */
  async function confirmDeleteCourseware() {
    if (!deleteTarget) return;
    await typedCall(`/courseware/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
    setItems((prev) => {
      const next = prev.filter((it) => it.id !== deleteTarget.id);
      if (selectedId === deleteTarget.id) {
        setSelectedId(next[0]?.id || "");
      }
      return next;
    });
    setNotice(`已从本地仓库永久删除课件「${deleteTarget.title}」。`);
  }

  /** 在课件仓库中新建自定义分类文件夹。 */
  function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newFolderInput.trim();
    if (!cleaned) return;
    if (!customFolders.includes(cleaned)) {
      const next = [...customFolders, cleaned];
      setCustomFolders(next);
      try {
        window.localStorage.setItem(
          "scholarpulse_courseware_custom_folders_v1",
          JSON.stringify(next),
        );
      } catch {
        /* ignore */
      }
    }
    setFolderFilter(cleaned);
    setUploadFolder(cleaned);
    setNewFolderInput("");
    setFolderModalOpen(false);
    setNotice(`已新建自建仓库「${cleaned}」，可立即上传 PPT / PPTX / PDF 归档至此分类。`);
  }

  const visibleAlignItems = useMemo(() => {
    if (!alignResult) return [];
    if (alignCatFilter === "all") return alignResult.items;
    return alignResult.items.filter((it) => it.category === alignCatFilter);
  }, [alignCatFilter, alignResult]);

  return (
    <AppShell
      active="courseware"
      title="课件仓库"
      subtitle="PPT / PDF · 实录对齐 · 版本 Diff · 双语对照"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        <Link
          href="/topics"
          className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
        >
          <FolderKanban className="h-3.5 w-3.5 text-violet-600" />
          <span>跨课专题</span>
        </Link>
      }
    >
      <input
        ref={filePickerRef}
        type="file"
        data-testid="courseware-file-input"
        accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="hidden"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) {
            setUploadFileObj(picked);
            setUploadTitle((prev) => prev || picked.name.replace(/\.[^.]+$/, ""));
            setUploadOpen(true);
          }
        }}
      />

      <input
        ref={versionFileRef}
        type="file"
        data-testid="courseware-version-file-input"
        accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="hidden"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) void handleUploadVersionFile(picked);
        }}
      />

      <div className="space-y-4 pb-6">
        {/* 顶部统计与仓库操作 */}
        <section className="liquid-glass-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid w-full grid-cols-3 divide-x divide-stroke/50 text-center sm:flex sm:w-auto sm:items-center sm:gap-5 sm:divide-x-0 sm:text-left">
              <div className="px-1 sm:px-0">
                <p className="kpi-label">本地课件数</p>
                <p className="kpi-value mt-1">{items.length}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">已 AI 提炼</p>
                <p className="kpi-value mt-1 text-primary">{analyzedCount}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">存储占用</p>
                <p className="mt-1 font-sans text-[18px] font-semibold leading-none tracking-tight tabular-nums text-fg sm:text-[20px]">
                  {formatFileSize(totalBytes)}
                </p>
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
              <button
                type="button"
                data-testid="courseware-new-folder"
                onClick={() => setFolderModalOpen(true)}
                className="liquid-glass-action !min-h-[38px] justify-center !rounded-2xl !px-3.5 !text-[12.5px]"
              >
                <FolderPlus className="h-3.5 w-3.5 text-sky-600" />
                自建仓库
              </button>
              <button
                type="button"
                data-testid="courseware-upload-open"
                onClick={() => setUploadOpen(true)}
                className="liquid-glass-primary inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-2xl px-4 text-[12.5px] font-medium"
              >
                <Plus className="h-4 w-4" />
                上传 PPT / PDF
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
              <input
                type="search"
                data-testid="courseware-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索课件标题、课程或关键词…"
                className="w-full rounded-2xl border border-white/70 bg-white/75 py-2.5 pl-9 pr-3 text-[13px] text-fg outline-none focus:border-primary/40"
              />
            </div>

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5" data-testid="courseware-folder-tabs">
              <button
                type="button"
                onClick={() => setFolderFilter("all")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                  folderFilter === "all"
                    ? "liquid-glass-primary"
                    : "liquid-glass-btn text-fg-muted hover:text-fg",
                )}
              >
                全部仓库 ({items.length})
              </button>
              {folderNames.map((fn) => (
                <button
                  key={fn}
                  type="button"
                  onClick={() => setFolderFilter(fn)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                    folderFilter === fn
                      ? "liquid-glass-primary"
                      : "liquid-glass-btn text-fg-muted hover:text-fg",
                  )}
                >
                  <FolderKanban className="h-3 w-3 opacity-75" />
                  {fn}
                </button>
              ))}
            </div>

            {courses.length > 0 ? (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setCourseFilter("all")}
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                    courseFilter === "all"
                      ? "bg-primary/12 text-primary"
                      : "bg-white/60 text-fg-subtle hover:text-fg",
                  )}
                >
                  全部课程
                </button>
                {courses.map((c: Course) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCourseFilter(c.id)}
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                      courseFilter === c.id
                        ? "bg-primary/12 text-primary"
                        : "bg-white/60 text-fg-subtle hover:text-fg",
                    )}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />
        {notice ? (
          <p role="status" className="rounded-2xl border border-emerald-300/60 bg-emerald-50/85 px-4 py-2.5 text-[12.5px] text-emerald-700">
            {notice}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[0.9fr_1.1fr]">
          {/* 左侧：课件列表 */}
          <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="heading-section">本地课件文件 ({filteredItems.length})</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/75 px-2.5 py-0.5 text-[10.5px] text-fg-subtle">
                <HardDrive className="h-3 w-3 text-emerald-600" />
                支持 .ppt / .pptx / .pdf
              </span>
            </div>

            {loadingList ? (
              <div className="flex items-center justify-center py-12 text-[12.5px] text-fg-subtle">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                正在读取本地课件仓库…
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-stroke bg-white/45 px-4 py-10 text-center">
                <FolderKanban className="mx-auto h-8 w-8 text-primary/65" />
                <p className="mt-2.5 text-[13.5px] font-medium text-fg">当前仓库暂无课件</p>
                <p className="mt-1 text-[11.5px] text-fg-subtle">
                  支持直接上传 .ppt、.pptx 或 .pdf，安全存在本机并一键 AI 提炼、对齐课堂、版本对比与双语对照
                </p>
                <button
                  type="button"
                  onClick={() => filePickerRef.current?.click()}
                  className="liquid-glass-primary mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
                >
                  <Plus className="h-4 w-4" />
                  选择本机课件上传
                </button>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {filteredItems.map((cw) => {
                  const isSelected = cw.id === selectedId;
                  return (
                    <li key={cw.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        data-testid="courseware-item"
                        onClick={() => {
                          setSelectedId(cw.id);
                          if (typeof window !== "undefined" && window.innerWidth < 1024) {
                            window.setTimeout(() => {
                              document
                                .getElementById("courseware-inspector-pane")
                                ?.scrollIntoView({ behavior: "smooth" });
                            }, 80);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedId(cw.id);
                          }
                        }}
                        className={cn(
                          "cursor-pointer rounded-2xl border p-3.5 transition",
                          isSelected
                            ? "border-primary/45 bg-sky-50/75 shadow-xs"
                            : "border-white/70 bg-white/65 hover:bg-white/85",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md bg-slate-900/8 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-fg">
                                {cw.fileType}
                              </span>
                              <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
                                v{cw.versionNumber ?? 1}
                              </span>
                              <span className="truncate text-[13.5px] font-semibold text-fg">{cw.title}</span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                              <span className="rounded bg-white/80 px-1.5 py-0.5 font-medium text-fg">
                                {cw.courseName}
                              </span>
                              <span>·</span>
                              <span>{cw.folderName}</span>
                              <span>·</span>
                              <span>{cw.pageCount} 页</span>
                              <span>·</span>
                              <span>{formatFileSize(cw.fileSize)}</span>
                            </div>
                            {cw.keyPoints.length > 0 ? (
                              <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                                <Sparkles className="h-2.5 w-2.5" />
                                已提炼 {cw.keyPoints.length} 个核心知识点
                              </p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            data-testid="courseware-delete-btn"
                            aria-label={`删除 ${cw.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(cw);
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

          {/* 右侧：AI 知识点 / 原文 / 实录对齐 / 版本 Diff / 双语对照 */}
          <section
            id="courseware-inspector-pane"
            className={cn(
              "liquid-glass-card min-w-0 p-4 sm:p-5",
              !activeDetail && !loadingDetail && "hidden lg:block",
            )}
            data-testid="courseware-inspector"
          >
            {loadingDetail ? (
              <div className="flex items-center justify-center py-16 text-[13px] text-fg-subtle">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                正在加载课件详情…
              </div>
            ) : !activeDetail ? (
              <div className="py-16 text-center text-[13px] text-fg-subtle">
                选择一份课件，即可查看逐页原文、实录对齐、版本 Diff 或双语学术对照。
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stroke/40 pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-indigo-700">
                        v{activeDetail.versionNumber ?? 1}
                      </span>
                      <h3 className="truncate text-[16px] font-semibold text-fg">{activeDetail.title}</h3>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                      {activeDetail.fileName} · {activeDetail.pageCount} 页 · 更新于 {formatDateTime(activeDetail.updatedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="courseware-add-topic-btn"
                      onClick={() => setTopicModalOpen(true)}
                      className="liquid-glass-action !min-h-[32px] !rounded-full !px-2.5 !text-[11.5px]"
                    >
                      <FolderKanban className="h-3.5 w-3.5 text-violet-600" />
                      加入专题
                    </button>
                    <a
                      href={mediaUrl(activeDetail.storageUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="liquid-glass-action !min-h-[32px] !rounded-full !px-2.5 !text-[11.5px]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      原文件
                    </a>
                    <button
                      type="button"
                      data-testid="courseware-analyze-btn"
                      onClick={() => void handleAnalyzeActive()}
                      disabled={analyzing}
                      className="liquid-glass-primary inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium disabled:opacity-55"
                    >
                      {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {analyzing ? "分析中…" : activeDetail.keyPoints.length > 0 ? "重提炼" : "AI 提炼"}
                    </button>
                  </div>
                </div>

                {/* 5 项横向可滑页签：AI 知识点 | 逐页原文 | 实录对齐 | 版本 Diff | 双语对照 */}
                <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-2xl bg-white/70 p-1">
                  {(
                    [
                      { id: "keypoints", label: `知识点 (${activeDetail.keyPoints.length})`, icon: Sparkles },
                      { id: "slides", label: `原文 (${activeDetail.slides.length})`, icon: FileText },
                      { id: "align", label: "实录对齐", icon: GitCompareArrows },
                      { id: "diff", label: "版本 Diff", icon: FileDiff },
                      { id: "bilingual", label: "双语对照", icon: Languages },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-testid={`courseware-tab-${tab.id}`}
                        onClick={() => setInspectorTab(tab.id)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-[11.5px] font-medium transition",
                          inspectorTab === tab.id
                            ? "liquid-glass-primary"
                            : "text-fg-muted hover:text-fg",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* 页签 1: AI 知识点 */}
                {inspectorTab === "keypoints" ? (
                  activeDetail.keyPoints.length === 0 && !activeDetail.aiSummaryMd ? (
                    <div className="rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-8 text-center">
                      <Sparkles className="mx-auto h-7 w-7 text-primary/70" />
                      <p className="mt-2 text-[13px] font-medium text-fg">尚未提炼本课件知识点</p>
                      <p className="mt-1 text-[11.5px] text-fg-subtle">
                        点击上方「AI 提炼」，将自动梳理知识脉络、公式结论，并同步写入课程笔记
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3" data-testid="courseware-keypoints-view">
                      <div className="space-y-2">
                        {activeDetail.keyPoints.map((kp, idx) => {
                          const style = IMPORTANCE_STYLE[kp.importance] || IMPORTANCE_STYLE.core;
                          return (
                            <div
                              key={`${kp.title}-${idx}`}
                              className="rounded-2xl border border-white/75 bg-white/75 p-3.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4 className="text-[13.5px] font-semibold text-fg">
                                  {idx + 1}. {kp.title}
                                </h4>
                                <div className="flex items-center gap-1.5">
                                  {kp.slideRange ? (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                      {kp.slideRange}
                                    </span>
                                  ) : null}
                                  <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-medium", style.badge)}>
                                    {style.label}
                                  </span>
                                </div>
                              </div>
                              <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg-muted">{kp.summary}</p>
                              {kp.formulas?.length > 0 ? (
                                <div className="mt-2 space-y-1 rounded-xl bg-white/80 p-2">
                                  {kp.formulas.map((f, fIdx) => (
                                    <KatexMarkdown key={fIdx} content={`$$${f}$$`} compact />
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>

                      {activeDetail.aiSummaryMd ? (
                        <div className="rounded-2xl border border-white/70 bg-white/70 p-3.5">
                          <p className="mb-1.5 text-[11.5px] font-semibold text-fg-subtle">完整讲义提纲</p>
                          <KatexMarkdown content={activeDetail.aiSummaryMd} compact />
                        </div>
                      ) : null}
                    </div>
                  )
                ) : null}

                {/* 页签 2: 逐页原文 */}
                {inspectorTab === "slides" ? (
                  <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1" data-testid="courseware-slides-view">
                    {activeDetail.slides.map((slide) => (
                      <div key={slide.page} className="rounded-2xl border border-white/70 bg-white/70 p-3 text-[12.5px]">
                        <p className="font-mono text-[10.5px] font-semibold text-primary">
                          第 {slide.page} 页 · {slide.title}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap leading-relaxed text-fg">
                          {slide.text || "（此页暂无可提取的文本内容，可能为纯图或公式图片）"}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* 页签 3: 课件 <-> 课堂实录对齐 */}
                {inspectorTab === "align" ? (
                  <div className="space-y-3" data-testid="courseware-align-view">
                    <div className="rounded-2xl border border-white/75 bg-white/75 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-[13px] font-semibold text-fg">课件 ↔ 课堂实录自动对齐</h4>
                          <p className="text-[11px] text-fg-subtle">
                            自动标注「口头补充」「推导跳步」与「符号差异」
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="courseware-run-align-btn"
                          disabled={alignLoading || lectureSessions.length === 0}
                          onClick={() => void handleRunAlign()}
                          className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-50"
                        >
                          {alignLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitCompareArrows className="h-3.5 w-3.5" />}
                          <span>{alignLoading ? "对齐分析中…" : "一键对齐课堂实录"}</span>
                        </button>
                      </div>

                      {lectureSessions.length > 0 ? (
                        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                          <span className="shrink-0 text-[10.5px] text-fg-subtle">目标课堂：</span>
                          {lectureSessions.slice(0, 12).map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => setAlignSessionId(s.id)}
                              className={cn(
                                "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition",
                                alignSessionId === s.id
                                  ? "bg-primary text-white"
                                  : "bg-slate-100 text-fg-muted hover:text-fg",
                              )}
                            >
                              {s.courseName} · {s.title.slice(0, 14)}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11.5px] text-fg-subtle">
                          暂无可对齐的课堂录音/笔记，请先前往「课堂录音」录制一节课堂。
                        </p>
                      )}
                    </div>

                    {alignResult ? (
                      <div className="space-y-3" data-testid="courseware-align-result">
                        <div className="rounded-2xl border border-sky-200/70 bg-sky-50/70 p-3 text-[12.5px] text-fg">
                          <KatexMarkdown content={alignResult.summaryMd} compact />
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {(
                              [
                                { id: "all", label: `全部 (${alignResult.items.length})` },
                                { id: "oral_supplement", label: `口头补充 (${alignResult.oralSupplementCount})` },
                                { id: "derivation_gap", label: `推导跳步 (${alignResult.derivationGapCount})` },
                                { id: "symbol_diff", label: `符号差异 (${alignResult.symbolDiffCount})` },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setAlignCatFilter(f.id)}
                                className={cn(
                                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                                  alignCatFilter === f.id
                                    ? "bg-primary text-white"
                                    : "bg-white/85 text-fg-muted hover:text-fg",
                                )}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <ul className="space-y-2.5">
                          {visibleAlignItems.map((it, idx) => {
                            const st = ALIGN_CAT_STYLE[it.category];
                            return (
                              <li
                                key={`${it.category}-${idx}`}
                                data-testid={`align-item-${it.category}`}
                                className="rounded-2xl border border-white/80 bg-white/80 p-3.5 space-y-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className={cn("rounded-full border px-2 py-0.5 text-[10.5px] font-semibold", st.badge)}>
                                    {st.label}
                                  </span>
                                  <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-fg-subtle">
                                    {it.slidePage ? (
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5">课件 P{it.slidePage}</span>
                                    ) : null}
                                    {it.audioStartMs !== null && it.audioStartMs !== undefined ? (
                                      <Link
                                        href={buildSessionLink(alignResult.sessionId, {
                                          t: Math.max(0, Math.round(it.audioStartMs)),
                                        })}
                                        className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-primary hover:underline"
                                      >
                                        <Volume2 className="h-3 w-3" />
                                        原声 {formatMs(it.audioStartMs)}
                                      </Link>
                                    ) : null}
                                  </div>
                                </div>
                                <h5 className="text-[13px] font-semibold text-fg">{it.title}</h5>
                                {it.slideSymbol && it.lectureSymbol ? (
                                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono">
                                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700">
                                      课件：{it.slideSymbol}
                                    </span>
                                    <ArrowRight className="h-3.5 w-3.5 text-rose-500" />
                                    <span className="rounded-lg bg-rose-50 px-2 py-0.5 text-rose-700">
                                      课堂：{it.lectureSymbol}
                                    </span>
                                  </div>
                                ) : null}
                                <div className="text-[12px] text-fg">
                                  <KatexMarkdown content={it.detailMd} compact />
                                </div>
                                {it.slideExcerpt || it.lectureExcerpt ? (
                                  <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                                    <div className="rounded-xl bg-slate-50/85 p-2 text-fg-muted">
                                      <span className="font-semibold text-fg-subtle">课件侧：</span>
                                      {it.slideExcerpt || "未提及"}
                                    </div>
                                    <div className="rounded-xl bg-amber-50/55 p-2 text-fg-muted">
                                      <span className="font-semibold text-amber-800">课堂侧：</span>
                                      {it.lectureExcerpt || "—"}
                                    </div>
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* 页签 4: 课件版本 v1 -> v2 Diff */}
                {inspectorTab === "diff" ? (
                  <div className="space-y-3" data-testid="courseware-diff-view">
                    <div className="rounded-2xl border border-white/75 bg-white/75 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-[13px] font-semibold text-fg">课件版本管理 & 页级变更 Diff</h4>
                          <p className="text-[11px] text-fg-subtle">
                            上传新版自动比对 v1 → v2 新增页、删减页与公式修改
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="courseware-upload-version-btn"
                          disabled={uploadingVersion}
                          onClick={() => versionFileRef.current?.click()}
                          className="liquid-glass-primary inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:opacity-50"
                        >
                          {uploadingVersion ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                          <span>{uploadingVersion ? "解析新版中…" : `上传新版 (v${(activeDetail.versionNumber ?? 1) + 1})`}</span>
                        </button>
                      </div>

                      {/* 版本历史链 */}
                      {activeDetail.versions && activeDetail.versions.length > 1 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10.5px] text-fg-subtle">版本链：</span>
                          {activeDetail.versions.map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => setSelectedId(v.id)}
                              className={cn(
                                "rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium transition",
                                v.id === activeDetail.id
                                  ? "bg-indigo-600 text-white"
                                  : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100",
                              )}
                            >
                              v{v.versionNumber} ({v.pageCount}p)
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {/* 任意对比另一版本或另一份课件 */}
                      {comparableCourseware.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            <span className="shrink-0 text-[10.5px] text-fg-subtle">对比基准：</span>
                            {comparableCourseware.slice(0, 10).map((cw) => (
                              <button
                                key={cw.id}
                                type="button"
                                onClick={() => setDiffCompareId(cw.id)}
                                className={cn(
                                  "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition",
                                  diffCompareId === cw.id
                                    ? "bg-primary text-white"
                                    : "bg-slate-100 text-fg-muted hover:text-fg",
                                )}
                              >
                                v{cw.versionNumber ?? 1} · {cw.title.slice(0, 14)}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            data-testid="courseware-run-diff-btn"
                            disabled={diffLoading}
                            onClick={() => void handleRunDiff()}
                            className="liquid-glass-action !min-h-[32px] !rounded-full !px-3.5 !text-[11.5px]"
                          >
                            {diffLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDiff className="h-3.5 w-3.5 text-primary" />}
                            <span>{diffLoading ? "生成 Diff 中…" : "生成页级变更摘要"}</span>
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {diffResult ? (
                      <div className="space-y-3" data-testid="courseware-diff-result">
                        <div className="rounded-2xl border border-indigo-200/70 bg-indigo-50/70 p-3 text-[12.5px] text-fg">
                          <KatexMarkdown content={diffResult.summaryMd} compact />
                          <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800">
                              +{diffResult.addedPages} 新增页
                            </span>
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">
                              ~{diffResult.modifiedPages} 修改页
                            </span>
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-800">
                              -{diffResult.removedPages} 删减页
                            </span>
                          </div>
                        </div>

                        <ul className="space-y-2">
                          {diffResult.pageDiffs.map((pd, idx) => {
                            const st = DIFF_CHANGE_STYLE[pd.changeType];
                            return (
                              <li
                                key={`${pd.changeType}-${idx}`}
                                data-testid={`diff-page-${pd.changeType}`}
                                className="rounded-2xl border border-white/80 bg-white/80 p-3 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="text-[12.5px] font-semibold text-fg">
                                    {pd.oldPage && pd.newPage
                                      ? `P${pd.oldPage} → P${pd.newPage}`
                                      : pd.newPage
                                        ? `新版 P${pd.newPage}`
                                        : `原版 P${pd.oldPage}`}{" "}
                                    · {pd.title}
                                  </span>
                                  <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", st.badge)}>
                                    {st.label}
                                  </span>
                                </div>
                                <p className="text-[11.5px] text-fg-muted">{pd.summary}</p>
                                {pd.formulaChanges.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {pd.formulaChanges.map((fc, fIdx) => (
                                      <span
                                        key={fIdx}
                                        className="rounded-md bg-violet-50 px-2 py-0.5 font-mono text-[10.5px] text-violet-800"
                                      >
                                        {fc}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                                {pd.addedLines.length > 0 ? (
                                  <div className="rounded-xl bg-emerald-50/70 p-2 text-[11px] text-emerald-900 space-y-0.5">
                                    {pd.addedLines.map((ln, lIdx) => (
                                      <p key={lIdx}>+ {ln}</p>
                                    ))}
                                  </div>
                                ) : null}
                                {pd.removedLines.length > 0 ? (
                                  <div className="rounded-xl bg-rose-50/70 p-2 text-[11px] text-rose-900 space-y-0.5">
                                    {pd.removedLines.map((ln, lIdx) => (
                                      <p key={lIdx}>- {ln}</p>
                                    ))}
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* 页签 5: 公式保护双语学术对照 + 划词一键沉淀词库 */}
                {inspectorTab === "bilingual" ? (
                  <BilingualReader
                    blocks={bilingualBlocks}
                    courseId={activeDetail.courseId}
                    courseName={activeDetail.courseName}
                    courses={courses}
                  />
                ) : null}

                {/* 跨模块学习闭环联动栏 */}
                <div className="flex flex-wrap items-center gap-2 border-t border-stroke/40 pt-3">
                  <button
                    type="button"
                    data-testid="courseware-to-flashcards"
                    onClick={() => void handleGenerateFlashcards()}
                    disabled={generatingCards}
                    className="liquid-glass-action !min-h-[34px] !text-[12px]"
                  >
                    {generatingCards ? <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" /> : <Layers className="h-3.5 w-3.5 text-teal-600" />}
                    <span>
                      {flashcardsCreatedCount !== null
                        ? `已生成 ${flashcardsCreatedCount} 张闪卡`
                        : generatingCards
                          ? "提炼闪卡中…"
                          : "生成记忆闪卡"}
                    </span>
                  </button>
                  {activeDetail.linkedSessionId ? (
                    <>
                      <Link
                        href={buildSessionLink(activeDetail.linkedSessionId)}
                        className="liquid-glass-action !min-h-[34px] !text-[12px]"
                      >
                        <BookOpen className="h-3.5 w-3.5 text-primary" />
                        查看笔记
                      </Link>
                      <Link
                        href={`/capture?sessionId=${encodeURIComponent(activeDetail.linkedSessionId)}`}
                        className="liquid-glass-action !min-h-[34px] !text-[12px]"
                      >
                        <Mic className="h-3.5 w-3.5 text-rose-500" />
                        配对录记
                      </Link>
                    </>
                  ) : null}
                  <Link
                    href={
                      activeDetail.courseId
                        ? `/flashcards?courseId=${encodeURIComponent(activeDetail.courseId)}`
                        : "/flashcards"
                    }
                    className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-teal-700 hover:underline"
                  >
                    <span>闪卡仓库</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* 上传课件对话框（零原生 select，全部采用胶囊选择） */}
      <Dialog
        open={uploadOpen}
        onClose={() => !uploading && setUploadOpen(false)}
        title="上传并存储课件"
        description="支持 .ppt / .pptx / .pdf，将保存至本地仓库并自动提取幻灯片内容"
        placement="bottom"
        testId="courseware-upload-dialog"
        footer={
          <>
            <button type="button" onClick={() => setUploadOpen(false)} disabled={uploading} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={!uploadFileObj || uploading}
              onClick={(e) => void handleUploadSubmit(e)}
              data-testid="courseware-upload-submit"
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {uploading ? "解析存储中…" : "确认上传并解析"}
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => void handleUploadSubmit(e)}>
          <div>
            <button
              type="button"
              onClick={() => filePickerRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/45 bg-sky-50/55 px-4 py-4 text-[13px] font-medium text-primary hover:bg-sky-50"
            >
              <FileText className="h-4 w-4" />
              <span>{uploadFileObj ? `${uploadFileObj.name} (${formatFileSize(uploadFileObj.size)})` : "点击选择 .ppt / .pptx / .pdf 文件"}</span>
            </button>
          </div>
          <label className="block text-[12.5px] text-fg-muted">
            课件标题
            <input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              data-testid="courseware-title-input"
              placeholder="输入课件标题"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
            />
          </label>
          <div className="space-y-1.5">
            <span className="block text-[12.5px] text-fg-muted">归属课程</span>
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setUploadCourseId("")}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                  !uploadCourseId ? "liquid-glass-primary" : "bg-slate-100 text-fg-muted hover:text-fg",
                )}
              >
                新建 / 通用课件
              </button>
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setUploadCourseId(c.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                    uploadCourseId === c.id ? "liquid-glass-primary" : "bg-slate-100 text-fg-muted hover:text-fg",
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          {!uploadCourseId ? (
            <label className="block text-[12.5px] text-fg-muted">
              或直接输入新课程名
              <input
                value={uploadCourseName}
                onChange={(e) => setUploadCourseName(e.target.value)}
                placeholder="留空则归入「通用课件」"
                className="mt-1 min-h-[40px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
              />
            </label>
          ) : null}
          <label className="block text-[12.5px] text-fg-muted">
            自建仓库/文件夹
            <input
              value={uploadFolder}
              onChange={(e) => setUploadFolder(e.target.value)}
              list="courseware-folders-list"
              data-testid="courseware-folder-input"
              placeholder="默认仓库"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-stroke bg-white px-3 text-[13.5px] text-fg outline-none focus:border-primary"
            />
            <datalist id="courseware-folders-list">
              {folderNames.map((fn) => (
                <option key={fn} value={fn} />
              ))}
            </datalist>
          </label>
        </form>
      </Dialog>

      {/* 自建仓库分类对话框 */}
      <Dialog
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        title="新建自建课件仓库"
        description="按专题、学期或考试阶段自建本地分类目录"
        placement="bottom"
        testId="courseware-folder-dialog"
        footer={
          <>
            <button type="button" onClick={() => setFolderModalOpen(false)} className="liquid-glass-action">
              取消
            </button>
            <button
              type="button"
              disabled={!newFolderInput.trim()}
              onClick={(e) => handleCreateFolder(e)}
              data-testid="courseware-folder-submit"
              className="liquid-glass-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium disabled:opacity-50"
            >
              确认新建
            </button>
          </>
        }
      >
        <form onSubmit={handleCreateFolder}>
          <input
            value={newFolderInput}
            onChange={(e) => setNewFolderInput(e.target.value)}
            data-testid="courseware-new-folder-input"
            data-autofocus
            placeholder="输入新建仓库名称"
            className="min-h-[42px] w-full rounded-xl border border-stroke bg-white px-3 text-[14px] text-fg outline-none focus:border-primary"
          />
        </form>
      </Dialog>

      {activeDetail ? (
        <AddToTopicModal
          open={topicModalOpen}
          onClose={() => setTopicModalOpen(false)}
          itemType="courseware"
          itemId={activeDetail.id}
          itemTitle={activeDetail.title}
          itemSnippet={`${activeDetail.courseName} · ${activeDetail.pageCount} 页 · v${activeDetail.versionNumber ?? 1}`}
        />
      ) : null}

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteCourseware}
        importance={deleteTarget && (deleteTarget.aiSummaryMd || deleteTarget.linkedSessionId) ? "high" : "medium"}
        title={deleteTarget ? `删除本地课件「${deleteTarget.title}」？` : "删除课件？"}
        description={
          deleteTarget
            ? `文件：${deleteTarget.fileName}（${deleteTarget.pageCount} 页，${formatFileSize(deleteTarget.fileSize)}），将同步清理本机存储的原文件与 AI 提炼结果。`
            : undefined
        }
      />
    </AppShell>
  );
}

/** 页面组件：渲染课件视图并管理页面交互状态。 */
export default function CoursewarePage() {
  return (
    <Suspense fallback={<p className="p-4 text-[13px] text-fg-muted">正在加载课件仓库…</p>}>
      <CoursewareRepoContent />
    </Suspense>
  );
}
