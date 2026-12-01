"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  CheckSquare,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Layers,
  Loader2,
  Mic,
  Save,
  Search,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { ConfirmDialog } from "@/components/ui/dialog";
import {
  deleteSynthesizedReport,
  errorMessage,
  fetchReportSources,
  fetchSynthesizedReport,
  fetchSynthesizedReports,
  generateSynthesizedReport,
  updateSynthesizedReport,
} from "@/lib/api";
import { exportSynthesizedReport } from "@/lib/export-service";
import type {
  MultiReportOut,
  MultiReportSummaryOut,
  ReportEvidenceOut,
  ReportSourcesOut,
  ReportTopicPresetOut,
  ReportType,
} from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const REPORT_TYPES: Array<{ id: ReportType; label: string; desc: string }> = [
  { id: "lab_report", label: "实验报告", desc: "背景·推导·方案·误差分析" },
  { id: "literature_review", label: "综述草稿", desc: "多课框架·方法对比·展望" },
  { id: "exam_summary", label: "专题总结", desc: "知识全景·易错辨析·清单" },
];

const EVIDENCE_KIND_META = {
  note: { label: "课堂笔记", badge: "bg-sky-50 text-sky-700 border-sky-200" },
  audio: { label: "课堂原声", badge: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  courseware: { label: "课件资料", badge: "bg-violet-50 text-violet-700 border-violet-200" },
  meeting: { label: "研讨纪要", badge: "bg-teal-50 text-teal-700 border-teal-200" },
} as const;

const CITATION_RE = /\[(E\d+)\]/g;

/** 提取citationlabels。 */
function extractCitationLabels(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(CITATION_RE)) {
    const lbl = m[1];
    if (!found.includes(lbl)) found.push(lbl);
  }
  return found;
}

/** UI 组件：渲染学习报告合成content界面与交互。 */
function ReportComposeContent() {
  const searchParams = useSearchParams();
  const initialTopicId = searchParams.get("topicId") || "";
  const initialMeetingId = searchParams.get("meetingId") || "";
  const initialSessionId = searchParams.get("sessionId") || "";

  const [sources, setSources] = useState<ReportSourcesOut | null>(null);
  const [savedList, setSavedList] = useState<MultiReportSummaryOut[]>([]);
  const [activeReport, setActiveReport] = useState<MultiReportOut | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);

  // 多源勾选状态
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>(
    initialSessionId ? [initialSessionId] : [],
  );
  const [selectedCoursewareIds, setSelectedCoursewareIds] = useState<string[]>([]);
  const [selectedMeetingIds, setSelectedMeetingIds] = useState<string[]>(
    initialMeetingId ? [initialMeetingId] : [],
  );
  const [selectedTopicId, setSelectedTopicId] = useState<string>(initialTopicId);
  const [sourceTab, setSourceTab] = useState<"sessions" | "courseware" | "meetings">("sessions");
  const [sourceSearch, setSourceSearch] = useState("");

  // 生成配置
  const [reportType, setReportType] = useState<ReportType>("lab_report");
  const [titleInput, setTitleInput] = useState("");
  const [instructions, setInstructions] = useState("");
  const [generating, setGenerating] = useState(false);

  // 阅读、溯源与编辑
  const [selectedEvidenceLabel, setSelectedEvidenceLabel] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editMarkdown, setEditMarkdown] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<"md" | "docx" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MultiReportSummaryOut | null>(null);
  const [pendingSwitchId, setPendingSwitchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyTopicPreset = useCallback((preset: ReportTopicPresetOut) => {
    setSelectedTopicId(preset.id);
    setSelectedSessionIds(preset.sessionIds);
    setSelectedCoursewareIds(preset.coursewareIds);
    setSelectedMeetingIds(preset.meetingIds);
    setTitleInput((prev) => prev || `${preset.title} · 综合报告`);
    setNotice(
      `已从专题「${preset.title}」导入 ${preset.sessionIds.length} 节课堂、${preset.coursewareIds.length} 份课件、${preset.meetingIds.length} 份研讨纪要。`,
    );
  }, []);

  const loadAll = useCallback(async () => {
    setLoadingInit(true);
    setError(null);
    try {
      const [src, list] = await Promise.all([
        fetchReportSources(),
        fetchSynthesizedReports(),
      ]);
      setSources(src);
      setSavedList(list);
      if (initialTopicId) {
        const matched = src.topics.find((t) => t.id === initialTopicId);
        if (matched) applyTopicPreset(matched);
      }
      if (list.length > 0 && !activeReport) {
        try {
          const full = await fetchSynthesizedReport(list[0].id);
          setActiveReport(full);
          setEditTitle(full.title);
          setEditMarkdown(full.contentMd);
        } catch {
          /* ignore */
        }
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoadingInit(false);
    }
  }, [activeReport, applyTopicPreset, initialTopicId]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleId = (id: string, list: string[], setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const totalSelected =
    selectedSessionIds.length + selectedCoursewareIds.length + selectedMeetingIds.length;

  /** 汇总勾选的多源课堂与课件素材，调用 AI 生成综合报告。 */
  async function handleGenerate() {
    if (totalSelected === 0 || generating) return;
    setGenerating(true);
    setError(null);
    setNotice("正在跨源汇聚课堂笔记、课件要点与小组纪要，生成带 [Evidence] 溯源脚注的文档草稿…");
    try {
      const created = await generateSynthesizedReport({
        title: titleInput.trim() || undefined,
        reportType,
        topicId: selectedTopicId || null,
        sessionIds: selectedSessionIds,
        coursewareIds: selectedCoursewareIds,
        meetingIds: selectedMeetingIds,
        customInstructions: instructions.trim() || undefined,
      });
      setActiveReport(created);
      setEditTitle(created.title);
      setEditMarkdown(created.contentMd);
      setEditMode(false);
      setSelectedEvidenceLabel(created.evidences[0]?.label ?? null);
      setSavedList((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setNotice(
        `已生成「${created.title}」（共关联 ${created.evidences.length} 条可点击溯源证据），支持直接导出 DOCX / Markdown！`,
      );
    } catch (caught) {
      setError(errorMessage(caught).message);
      setNotice(null);
    } finally {
      setGenerating(false);
    }
  }

  const hasUnsavedDraft =
    Boolean(activeReport) &&
    (editTitle !== activeReport!.title || editMarkdown !== activeReport!.contentMd);

  /** 按报告 ID 加载已保存的综合报告正文与证据来源详情。 */
  async function loadSavedReportById(id: string) {
    setError(null);
    try {
      const full = await fetchSynthesizedReport(id);
      setActiveReport(full);
      setEditTitle(full.title);
      setEditMarkdown(full.contentMd);
      setEditMode(false);
      setSelectedEvidenceLabel(full.evidences[0]?.label ?? null);
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        document.getElementById("report-preview-pane")?.scrollIntoView({ behavior: "smooth" });
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    }
  }

  /** 点击历史报告列表项后打开对应报告并重置编辑态。 */
  async function handleOpenSaved(id: string) {
    if (hasUnsavedDraft && activeReport?.id !== id) {
      setPendingSwitchId(id);
      return;
    }
    await loadSavedReportById(id);
  }

  /** 保存用户在线修订的综合报告标题与 Markdown 正文。 */
  async function handleSaveEdit() {
    if (!activeReport || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      const updated = await updateSynthesizedReport(activeReport.id, {
        title: editTitle.trim() || activeReport.title,
        contentMd: editMarkdown,
      });
      setActiveReport(updated);
      setSavedList((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setEditMode(false);
      setNotice("草稿修改已保存，导出 DOCX / MD 将立即生效。");
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingEdit(false);
    }
  }

  /** 将当前综合报告导出为 Markdown 或 Word (.docx) 文件。 */
  async function handleExport(format: "md" | "docx") {
    if (!activeReport || exportingFmt) return;
    setExportingFmt(format);
    setError(null);
    try {
      const outcome = await exportSynthesizedReport(activeReport.id, format, activeReport.title);
      if (outcome.status === "error") {
        throw new Error(outcome.message);
      }
      if (outcome.status === "shared" || outcome.status === "web") {
        setNotice(`已导出 ${format.toUpperCase()} 文档（包含完整出处脚注）！`);
      }
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setExportingFmt(null);
    }
  }

  const evidenceMap = useMemo(() => {
    const map = new Map<string, ReportEvidenceOut>();
    (activeReport?.evidences ?? []).forEach((ev) => map.set(ev.label, ev));
    return map;
  }, [activeReport?.evidences]);

  const reportParagraphs = useMemo(() => {
    const md = activeReport?.contentMd || "";
    return md
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [activeReport?.contentMd]);

  const activeEvidence = selectedEvidenceLabel
    ? evidenceMap.get(selectedEvidenceLabel) ?? null
    : null;

  const currentSourceList = useMemo(() => {
    const raw = sources ? sources[sourceTab] : [];
    const q = sourceSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((item) =>
      `${item.title} ${item.courseName} ${item.meta}`.toLowerCase().includes(q),
    );
  }, [sourceSearch, sourceTab, sources]);

  return (
    <AppShell
      active="reports"
      title="AI 报告写作"
      subtitle="自由勾选课堂笔记、课件与会议纪要 · 一键撰写带出处脚注的实验报告与综述"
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
      <div className="mx-auto max-w-2xl min-w-0 space-y-4 pb-8 lg:max-w-5xl">
        <InlineErrorBanner message={error} onDismiss={() => setError(null)} />
        {notice ? (
          <p role="status" className="rounded-2xl border border-emerald-300/60 bg-emerald-50/85 px-4 py-2.5 text-[12.5px] text-emerald-700">
            {notice}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[0.92fr_1.08fr]">
          {/* 左侧：多源证据选择器 & 生成配置 */}
          <div className="min-w-0 space-y-4">
            <section className="liquid-glass-card min-w-0 p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="heading-section">1. 勾选多源证据素材</h2>
                  <p className="text-[11px] text-fg-subtle">
                    跨课程自由组合课堂笔记、PPT 课件与小组研讨纪要
                  </p>
                </div>
                <span
                  data-testid="report-selected-count"
                  className="rounded-full bg-primary/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                >
                  已选 {totalSelected} 项
                </span>
              </div>

              {/* 从跨课专题一键导入素材 */}
              {sources && sources.topics.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-fg-subtle">从跨课专题一键导入：</p>
                  <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {sources.topics.map((tp) => (
                      <button
                        key={tp.id}
                        type="button"
                        data-testid={`report-topic-preset-${tp.id}`}
                        onClick={() => applyTopicPreset(tp)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition",
                          selectedTopicId === tp.id
                            ? "liquid-glass-primary"
                            : "bg-violet-50 text-violet-700 hover:bg-violet-100",
                        )}
                      >
                        <FolderKanban className="h-3 w-3" />
                        <span>{tp.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* 三类素材切换胶囊 */}
              <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/75 p-1 text-[11.5px]">
                {(
                  [
                    { id: "sessions", label: `笔记 (${selectedSessionIds.length}/${sources?.sessions.length ?? 0})`, icon: BookOpen },
                    { id: "courseware", label: `课件 (${selectedCoursewareIds.length}/${sources?.courseware.length ?? 0})`, icon: FileText },
                    { id: "meetings", label: `纪要 (${selectedMeetingIds.length}/${sources?.meetings.length ?? 0})`, icon: Mic },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`report-src-tab-${tab.id}`}
                      onClick={() => setSourceTab(tab.id)}
                      className={cn(
                        "inline-flex items-center justify-center gap-1 rounded-xl py-1.5 font-medium transition",
                        sourceTab === tab.id ? "liquid-glass-primary" : "text-fg-muted hover:text-fg",
                      )}
                    >
                      <Icon className="h-3 w-3" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="search"
                  value={sourceSearch}
                  onChange={(e) => setSourceSearch(e.target.value)}
                  placeholder="按课程或标题筛选素材…"
                  className="min-h-[36px] w-full rounded-xl border border-white/80 bg-white/85 pl-8 pr-3 text-[12px] text-fg outline-none focus:border-primary"
                />
              </div>

              {loadingInit ? (
                <div className="flex items-center justify-center py-8 text-[12px] text-fg-subtle">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
                  正在汇集全部可选课程资料…
                </div>
              ) : currentSourceList.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stroke py-6 text-center text-[12px] text-fg-subtle">
                  当前分类暂无可选素材。
                </p>
              ) : (
                <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                  {currentSourceList.map((item) => {
                    const checked =
                      sourceTab === "sessions"
                        ? selectedSessionIds.includes(item.id)
                        : sourceTab === "courseware"
                          ? selectedCoursewareIds.includes(item.id)
                          : selectedMeetingIds.includes(item.id);
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          data-testid={`report-src-item-${item.id}`}
                          onClick={() => {
                            if (sourceTab === "sessions") toggleId(item.id, selectedSessionIds, setSelectedSessionIds);
                            else if (sourceTab === "courseware") toggleId(item.id, selectedCoursewareIds, setSelectedCoursewareIds);
                            else toggleId(item.id, selectedMeetingIds, setSelectedMeetingIds);
                          }}
                          className={cn(
                            "flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition",
                            checked
                              ? "border-primary/45 bg-sky-50/75"
                              : "border-white/75 bg-white/75 hover:bg-white",
                          )}
                        >
                          {checked ? (
                            <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          ) : (
                            <Square className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[12.5px] font-medium text-fg">{item.title}</p>
                            <p className="mt-0.5 truncate text-[10.5px] text-fg-subtle">
                              {item.courseName} · {item.meta}
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* 模板与生成 */}
              <div className="space-y-2.5 border-t border-stroke/50 pt-3">
                <p className="text-[12px] font-semibold text-fg">2. 选择报告模板</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {REPORT_TYPES.map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      data-testid={`report-type-${rt.id}`}
                      onClick={() => setReportType(rt.id)}
                      className={cn(
                        "rounded-xl border px-2 py-2 text-center transition",
                        reportType === rt.id
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-white/80 bg-white/75 text-fg-muted hover:text-fg",
                      )}
                    >
                      <p className="text-[12px] font-semibold">{rt.label}</p>
                      <p className="mt-0.5 truncate text-[9.5px] opacity-80">{rt.desc}</p>
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  data-testid="report-title-input"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="报告标题（留空则自动命名）"
                  className="min-h-[38px] w-full rounded-xl border border-stroke bg-white/90 px-3 text-[12.5px] text-fg outline-none focus:border-primary"
                />
                <input
                  type="text"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="可选写作要求，如：重点保留误差推导公式与小组分工…"
                  className="min-h-[36px] w-full rounded-xl border border-stroke bg-white/90 px-3 text-[12px] text-fg outline-none focus:border-primary"
                />
                <button
                  type="button"
                  data-testid="report-generate-btn"
                  disabled={totalSelected === 0 || generating}
                  onClick={() => void handleGenerate()}
                  className="liquid-glass-primary inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-medium disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  <span>
                    {generating ? "正在合成带 [Evidence] 溯源草稿…" : "一键生成多源证据报告"}
                  </span>
                </button>
              </div>
            </section>

            {/* 历史生成草稿 */}
            {savedList.length > 0 ? (
              <section className="liquid-glass-card min-w-0 p-4">
                <h3 className="text-[13px] font-semibold text-fg-muted">
                  已生成的报告草稿 ({savedList.length})
                </h3>
                <ul className="mt-2 space-y-1.5">
                  {savedList.slice(0, 8).map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition",
                        activeReport?.id === item.id
                          ? "border-primary/40 bg-sky-50/75"
                          : "border-white/75 bg-white/70 hover:bg-white",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenSaved(item.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-[12.5px] font-semibold text-fg">{item.title}</p>
                        <p className="text-[10.5px] text-fg-subtle">
                          {item.evidenceCount} 处溯源证据 · {formatDateTime(item.updatedAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`删除报告 ${item.title}`}
                        onClick={() => setDeleteTarget(item)}
                        className="shrink-0 rounded-lg p-1.5 text-fg-subtle hover:bg-rose-50 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          {/* 右侧：可点击 [Evidence] 溯源草稿阅读器 + DOCX/MD 导出 */}
          <section
            data-testid="report-preview-panel"
            className="liquid-glass-card min-w-0 p-4 sm:p-5"
          >
            {!activeReport ? (
              <div id="report-preview-pane" className="py-16 text-center">
                <FileSpreadsheet className="mx-auto h-9 w-9 text-primary/65" />
                <p className="mt-3 text-[14px] font-semibold text-fg">
                  AI 一键撰写实验报告 / 综述草稿
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-[12px] text-fg-subtle">
                  勾选任意课程的课堂笔记、PPT 课件与小组研讨纪要，即可生成带可点击出处脚注的文档草稿并导出 DOCX / Markdown
                </p>
              </div>
            ) : (
              <div id="report-preview-pane" className="space-y-4">
                {/* 头部操作：导出 DOCX / MD + 编辑切换 */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stroke/50 pb-3">
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-semibold text-fg">{activeReport.title}</h3>
                    <p className="mt-0.5 text-[11px] text-fg-subtle">
                      关联 {activeReport.evidences.length} 条可点击溯源证据 · 更新于{" "}
                      {formatDateTime(activeReport.updatedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="report-export-docx"
                      disabled={exportingFmt !== null}
                      onClick={() => void handleExport("docx")}
                      className="liquid-glass-primary inline-flex min-h-[32px] items-center gap-1 rounded-full px-3 text-[11.5px] font-medium disabled:opacity-50"
                    >
                      {exportingFmt === "docx" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>导出 DOCX</span>
                    </button>
                    <button
                      type="button"
                      data-testid="report-export-md"
                      disabled={exportingFmt !== null}
                      onClick={() => void handleExport("md")}
                      className="liquid-glass-action !min-h-[32px] !rounded-full !px-3 !text-[11.5px]"
                    >
                      {exportingFmt === "md" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileCode2 className="h-3.5 w-3.5 text-primary" />
                      )}
                      <span>导出 MD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditMode((v) => !v)}
                      className="liquid-glass-action !min-h-[32px] !rounded-full !px-2.5 !text-[11.5px]"
                    >
                      {editMode ? <Eye className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
                      <span>{editMode ? "预览" : "编辑"}</span>
                    </button>
                  </div>
                </div>

                {/* 当前激活的 [Evidence] 溯源卡片（点击文中任意 [E#] 即时切换） */}
                {activeEvidence ? (
                  <div
                    data-testid="active-evidence-card"
                    className="rounded-2xl border border-primary/30 bg-sky-50/80 p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                          [{activeEvidence.label}]
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            EVIDENCE_KIND_META[activeEvidence.sourceType].badge,
                          )}
                        >
                          {EVIDENCE_KIND_META[activeEvidence.sourceType].label}
                        </span>
                        <span className="text-[11.5px] font-semibold text-fg">
                          {activeEvidence.courseName} · {activeEvidence.locator}
                        </span>
                      </div>
                      <Link
                        href={activeEvidence.href}
                        data-testid="active-evidence-jump"
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline"
                      >
                        <span>直达原处</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    <p className="text-[12px] font-medium text-fg">{activeEvidence.title}</p>
                    <p className="text-[11.5px] leading-relaxed text-fg-muted">
                      {activeEvidence.excerpt}
                    </p>
                  </div>
                ) : null}

                {/* 正文渲染（每段下方带可点击 [E#] 胶囊）或 Markdown 编辑器 */}
                {editMode ? (
                  <div className="space-y-3">
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="input-base font-semibold"
                    />
                    <textarea
                      value={editMarkdown}
                      onChange={(e) => setEditMarkdown(e.target.value)}
                      rows={14}
                      className="input-base font-mono !text-[12px] leading-relaxed"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTitle(activeReport.title);
                          setEditMarkdown(activeReport.contentMd);
                          setEditMode(false);
                        }}
                        className="liquid-glass-action"
                      >
                        放弃修改
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleSaveEdit()}
                        className="liquid-glass-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-medium"
                      >
                        {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        <span>保存草稿</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3" data-testid="report-rendered-body">
                    {reportParagraphs.map((para, pIdx) => {
                      const refs = extractCitationLabels(para).filter((l) => evidenceMap.has(l));
                      return (
                        <div
                          key={pIdx}
                          className="rounded-2xl border border-white/75 bg-white/75 p-3.5"
                        >
                          <KatexMarkdown content={para} compact />
                          {refs.length > 0 ? (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-stroke/40 pt-2">
                              <span className="text-[10.5px] text-fg-subtle">点击溯源：</span>
                              {refs.map((lbl) => {
                                const ev = evidenceMap.get(lbl)!;
                                const isSel = selectedEvidenceLabel === lbl;
                                return (
                                  <button
                                    key={lbl}
                                    type="button"
                                    data-testid={`evidence-pill-${lbl}`}
                                    onClick={() => setSelectedEvidenceLabel(lbl)}
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold transition",
                                      isSel
                                        ? "bg-primary text-white shadow-2xs"
                                        : "bg-sky-50 text-primary hover:bg-sky-100",
                                    )}
                                  >
                                    <span>[{lbl}]</span>
                                    <span className="max-w-[110px] truncate font-sans font-normal">
                                      {ev.locator || ev.title}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 底部完整可点击 [Evidence] 脚注清单 */}
                {activeReport.evidences.length > 0 ? (
                  <div
                    data-testid="report-footnotes-list"
                    className="rounded-2xl border border-white/75 bg-white/70 p-3.5 space-y-2"
                  >
                    <h4 className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                      <Layers className="h-3.5 w-3.5 text-primary" />
                      <span>证据溯源脚注总览 ({activeReport.evidences.length})</span>
                    </h4>
                    <ul className="space-y-1.5">
                      {activeReport.evidences.map((ev) => {
                        const isSel = selectedEvidenceLabel === ev.label;
                        const meta = EVIDENCE_KIND_META[ev.sourceType];
                        return (
                          <li
                            key={ev.label}
                            className={cn(
                              "flex items-start justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11.5px] transition",
                              isSel
                                ? "border-primary/45 bg-sky-50/75"
                                : "border-stroke/40 bg-white/85",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedEvidenceLabel(ev.label)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-primary">[{ev.label}]</span>
                                <span className={cn("rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium", meta.badge)}>
                                  {meta.label}
                                </span>
                                <span className="font-medium text-fg">{ev.courseName}</span>
                                <span className="text-fg-subtle">· {ev.locator}</span>
                              </div>
                              <p className="mt-0.5 line-clamp-1 text-fg-muted">{ev.excerpt}</p>
                            </button>
                            <Link
                              href={ev.href}
                              className="shrink-0 rounded-lg p-1 text-primary hover:bg-sky-50"
                              aria-label={`跳转到 ${ev.title}`}
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={pendingSwitchId !== null}
        onClose={() => setPendingSwitchId(null)}
        onConfirm={async () => {
          const targetId = pendingSwitchId;
          setPendingSwitchId(null);
          if (targetId) await loadSavedReportById(targetId);
        }}
        title="放弃当前未保存的草稿修改？"
        consequence="你对当前报告的正文或标题有尚未保存的修改，切换其他草稿将会丢弃这些修改。"
        destructiveLabel="放弃并切换"
        keepLabel="留下来保存"
      />

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        importance="medium"
        title={deleteTarget ? `删除报告草稿「${deleteTarget.title}」？` : "删除报告草稿？"}
        description="仅删除这份合成报告草稿，不会影响原始课堂笔记、课件或小组会议纪要。"
        onConfirm={async () => {
          if (!deleteTarget) return;
          await deleteSynthesizedReport(deleteTarget.id);
          setSavedList((prev) => prev.filter((r) => r.id !== deleteTarget.id));
          if (activeReport?.id === deleteTarget.id) setActiveReport(null);
          setNotice(`已删除报告草稿「${deleteTarget.title}」。`);
        }}
      />
    </AppShell>
  );
}

/** 页面组件：渲染学习报告合成视图并管理页面交互状态。 */
export default function ReportComposePage() {
  return (
    <Suspense fallback={<p className="p-4 text-[13px] text-fg-muted">正在载入多源证据报告工坊…</p>}>
      <ReportComposeContent />
    </Suspense>
  );
}
