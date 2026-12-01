"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BookMarked,
  Check,
  FileBarChart2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { InlineErrorBanner } from "@/components/inline-alert";
import { KatexMarkdown } from "@/components/katex-markdown";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import {
  createCourseTerm,
  deleteCourseTerm,
  errorMessage,
  fetchCourseTerms,
  typedCall,
} from "@/lib/api";
import { filterRealCourses } from "@/lib/course-filters";
import type { Course, CourseTermOut } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCoursesQuery, useSessionsQuery } from "@/queries/hooks";

/** UI 组件：渲染专业词库页面content界面与交互。 */
function TermsPageContent() {
  const searchParams = useSearchParams();
  const initialCourseId = searchParams.get("courseId") || "";
  const initialQuery = searchParams.get("q") || "";

  const coursesQuery = useCoursesQuery();
  const sessionsQuery = useSessionsQuery();
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);

  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialCourseId);
  const [extraCourses, setExtraCourses] = useState<Array<{ id: string; name: string }>>([]);
  const [terms, setTerms] = useState<CourseTermOut[]>([]);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CourseTermOut | null>(null);

  // 新增术语表单
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTerm, setNewTerm] = useState("");
  const [newStandardForm, setNewStandardForm] = useState("");
  const [newDefinition, setNewDefinition] = useState("");
  const [creating, setCreating] = useState(false);

  // 行内编辑术语
  const [editingTermId, setEditingTermId] = useState<string | null>(null);
  const [editCanonical, setEditCanonical] = useState("");
  const [editAliases, setEditAliases] = useState("");
  const [editDefinition, setEditDefinition] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const courses = useMemo(() => {
    const raw: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    (coursesQuery.data ?? []).forEach((c: Course) => {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        raw.push({ id: c.id, name: c.name });
      }
    });
    sessions.forEach((s) => {
      if (s.courseId && s.courseName && !seenIds.has(s.courseId)) {
        seenIds.add(s.courseId);
        raw.push({ id: s.courseId, name: s.courseName });
      }
    });
    extraCourses.forEach((c) => {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        raw.push({ id: c.id, name: c.name });
      }
    });
    return filterRealCourses(raw);
  }, [coursesQuery.data, extraCourses, sessions]);

  useEffect(() => {
    if (initialCourseId) setSelectedCourseId(initialCourseId);
  }, [initialCourseId]);

  useEffect(() => {
    if (!selectedCourseId && courses.length > 0) {
      setSelectedCourseId(courses[0].id);
    }
  }, [selectedCourseId, courses]);

  const loadTerms = useCallback(async (courseId: string) => {
    if (!courseId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCourseTerms(courseId);
      setTerms(Array.isArray(data) ? data : []);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedCourseId) {
      void loadTerms(selectedCourseId);
    }
  }, [selectedCourseId, loadTerms]);

  const filteredTerms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return terms;
    return terms.filter((item) => {
      const hay = `${item.canonicalTerm} ${(item.aliases ?? []).join(" ")} ${item.definitionMd || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [searchQuery, terms]);

  const totalHits = useMemo(
    () => terms.reduce((sum, item) => sum + (item.hitCount || 0), 0),
    [terms],
  );

  /** 向指定课程的专业术语库新增一条术语词条与解释。 */
  async function handleAddTerm(e: React.FormEvent) {
    e.preventDefault();
    if (!newTerm.trim() || creating) return;

    setCreating(true);
    setError(null);
    try {
      let courseId = selectedCourseId;
      if (!courseId) {
        const createdCourse = await typedCall<Course>("/courses", {
          method: "POST",
          body: JSON.stringify({ name: "通用学科" }),
        });
        courseId = createdCourse.id;
        setExtraCourses((prev) => [...prev, { id: createdCourse.id, name: createdCourse.name }]);
        setSelectedCourseId(createdCourse.id);
      }
      const aliases = newStandardForm
        .split(/[,，、;；]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await createCourseTerm(courseId, {
        canonicalTerm: newTerm.trim(),
        aliases: aliases.length > 0 ? aliases : undefined,
        definitionMd: newDefinition.trim() || undefined,
      });
      setTerms((prev) => [created, ...prev]);
      setNewTerm("");
      setNewStandardForm("");
      setNewDefinition("");
      setShowAddForm(false);
      setNotice(`已收录专业术语「${created.canonicalTerm}」`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setCreating(false);
    }
  }

  /** 确认删除指定专业术语词条并刷新术语列表。 */
  async function confirmDeleteTerm() {
    if (!selectedCourseId || !deleteTarget) return;
    await deleteCourseTerm(selectedCourseId, deleteTarget.id);
    setTerms((prev) => prev.filter((t) => t.id !== deleteTarget.id));
    setNotice(`已移除术语「${deleteTarget.canonicalTerm}」`);
  }

  /** 进入单条术语词条的编辑态并回填原有名称与释义。 */
  function startEditTerm(item: CourseTermOut) {
    setEditingTermId(item.id);
    setEditCanonical(item.canonicalTerm);
    setEditAliases((item.aliases ?? []).join(", "));
    setEditDefinition(item.definitionMd || "");
  }

  /** 提交修改后的专业术语名称、别名与解释并更新列表。 */
  async function handleSaveTermEdit(termId: string) {
    if (!selectedCourseId || !editCanonical.trim() || savingEdit) return;
    setSavingEdit(true);
    setError(null);
    try {
      const aliases = editAliases
        .split(/[,，、;；]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await typedCall<CourseTermOut>(
        `/courses/${encodeURIComponent(selectedCourseId)}/terms/${encodeURIComponent(termId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            canonicalTerm: editCanonical.trim(),
            aliases,
            definitionMd: editDefinition.trim(),
          }),
        },
      );
      setTerms((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setEditingTermId(null);
      setNotice(`已更新术语「${updated.canonicalTerm}」`);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <AppShell
      active="terms"
      title="专业词库"
      subtitle="按学科沉淀高频术语 · 提升录音转写与公式识别准确度"
      mobileBack={{ href: "/", label: "首页" }}
      actions={
        selectedCourseId ? (
          <Link
            href={`/report?courseId=${encodeURIComponent(selectedCourseId)}`}
            className="liquid-glass-action !min-h-[34px] !rounded-full !px-3 !text-[12px]"
          >
            <FileBarChart2 className="h-3.5 w-3.5 text-purple-600" />
            学科报告
          </Link>
        ) : undefined
      }
    >
      <div className="mx-auto max-w-2xl min-w-0 space-y-4 pb-6 lg:max-w-4xl">
        <InlineErrorBanner message={error} />
        {notice ? (
          <div className="liquid-glass-banner rounded-2xl border-emerald-300/60 bg-emerald-50/80 px-4 py-2.5 text-[12px] text-emerald-700">
            {notice}
          </div>
        ) : null}

        {/* 顶部统计 + 搜索 + 课程胶囊切换（零原生 select，与课件/闪卡完全一致） */}
        <section className="liquid-glass-card min-w-0 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid w-full grid-cols-3 divide-x divide-stroke/50 text-center sm:flex sm:w-auto sm:items-center sm:gap-5 sm:divide-x-0 sm:text-left">
              <div className="px-1 sm:px-0">
                <p className="kpi-label">当前词条</p>
                <p className="kpi-value mt-1">{terms.length}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">辅助识别</p>
                <p className="kpi-value mt-1 text-primary">{totalHits}</p>
              </div>
              <div className="hidden h-8 w-px bg-stroke/60 sm:block" />
              <div className="px-1 sm:px-0">
                <p className="kpi-label">学科词表</p>
                <p className="kpi-value mt-1">{Math.max(1, courses.length)}</p>
              </div>
            </div>

            <button
              type="button"
              data-testid="terms-add-open"
              onClick={() => setShowAddForm((v) => !v)}
              className="liquid-glass-primary inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-2xl px-4 text-[12.5px] font-medium sm:w-auto"
            >
              <Plus className="h-4 w-4" />
              <span>添加术语</span>
            </button>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
              <input
                type="search"
                data-testid="terms-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索术语名称、英文别名或公式定义…"
                className="w-full rounded-2xl border border-white/70 bg-white/80 py-2.5 pl-9 pr-3 text-[13px] text-fg outline-none focus:border-primary/40"
              />
            </div>

            {courses.length > 0 ? (
              <div
                className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
                data-testid="terms-course-tabs"
              >
                {courses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCourseId(c.id)}
                    className={cn(
                      "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition",
                      selectedCourseId === c.id
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg",
                    )}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="rounded-xl bg-white/60 px-3 py-1.5 text-[11.5px] text-fg-subtle">
                当前默认归属「通用学科」，添加术语时自动创建词表。
              </p>
            )}
          </div>
        </section>

        {/* 新增术语表单 */}
        {showAddForm ? (
          <form
            onSubmit={handleAddTerm}
            data-testid="terms-add-form"
            className="liquid-glass-card space-y-3 rounded-2xl p-4 sm:p-5"
          >
            <h4 className="text-[14px] font-semibold text-fg">添加专业术语</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">
                  术语名称 *
                </label>
                <input
                  type="text"
                  required
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value)}
                  placeholder="输入术语名称（如：拉格朗日中值定理）"
                  className="input-base"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">
                  英文名 / 别名（逗号分隔）
                </label>
                <input
                  type="text"
                  value={newStandardForm}
                  onChange={(e) => setNewStandardForm(e.target.value)}
                  placeholder="例如：Mean Value Theorem, MVT"
                  className="input-base"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-fg-subtle">
                简要释义或 LaTeX 公式
              </label>
              <textarea
                value={newDefinition}
                onChange={(e) => setNewDefinition(e.target.value)}
                rows={2}
                placeholder="支持直接输入 $f'(\xi) = \frac{f(b)-f(a)}{b-a}$ 等公式…"
                className="input-base min-h-[72px]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="liquid-glass-action !min-h-[36px] !rounded-xl !px-3.5 !text-[12px]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating || !newTerm.trim()}
                className="liquid-glass-primary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-[12px] font-medium disabled:opacity-50"
              >
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>保存</span>
              </button>
            </div>
          </form>
        ) : null}

        {/* 术语列表 */}
        {loading ? (
          <div className="liquid-glass-card flex items-center justify-center py-12 text-[12.5px] text-fg-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
            正在加载专业词库…
          </div>
        ) : filteredTerms.length === 0 ? (
          <div className="liquid-glass-card rounded-2xl p-10 text-center text-fg-subtle">
            <BookMarked className="mx-auto h-8 w-8 text-rose-500/70" />
            <p className="mt-2.5 text-[14px] font-semibold text-fg">
              {terms.length === 0 ? "当前学科暂无专业词条" : "未搜索到匹配的术语"}
            </p>
            <p className="mt-1 text-[12px]">
              {terms.length === 0
                ? "添加高频术语与缩写，课堂录音转写与 AI 整理笔记时会自动优先精准识别。"
                : "可尝试更换关键词或清空搜索框。"}
            </p>
          </div>
        ) : (
          <section className="liquid-glass-card min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between border-b border-stroke/50 pb-2.5 text-[11.5px] text-fg-subtle">
              <span>共 {filteredTerms.length} 个词条</span>
              <span>录音与笔记自动热词匹配</span>
            </div>
            <ul className="mt-2 divide-y divide-stroke/40">
              {filteredTerms.map((item) => {
                const isEditing = editingTermId === item.id;
                return (
                  <li key={item.id} className="flex items-start justify-between gap-3 py-3">
                    {isEditing ? (
                      <div className="w-full space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={editCanonical}
                            onChange={(e) => setEditCanonical(e.target.value)}
                            placeholder="术语名称"
                            className="input-base"
                          />
                          <input
                            type="text"
                            value={editAliases}
                            onChange={(e) => setEditAliases(e.target.value)}
                            placeholder="英文名 / 别名（逗号分隔）"
                            className="input-base"
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={editDefinition}
                          onChange={(e) => setEditDefinition(e.target.value)}
                          placeholder="简要释义或 LaTeX 公式"
                          className="input-base"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingTermId(null)}
                            className="btn-secondary !min-h-[32px] !px-3 !py-1 !text-[12px]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit || !editCanonical.trim()}
                            onClick={() => void handleSaveTermEdit(item.id)}
                            className="liquid-glass-primary rounded-xl px-3.5 py-1 text-[12px] font-medium disabled:opacity-50"
                          >
                            {savingEdit ? "保存中…" : "保存修改"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13.5px] font-semibold text-fg">{item.canonicalTerm}</span>
                            {(item.aliases ?? []).map((alias) => (
                              <span
                                key={alias}
                                className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-fg-subtle ring-1 ring-stroke/50"
                              >
                                {alias}
                              </span>
                            ))}
                          </div>
                          {item.definitionMd ? (
                            <div className="mt-1.5 text-[12.5px] leading-relaxed text-fg-muted">
                              <KatexMarkdown content={item.definitionMd} compact />
                            </div>
                          ) : null}
                          {item.hitCount && item.hitCount > 0 ? (
                            <span className="mt-1.5 inline-block rounded-full bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-300">
                              已辅助识别 {item.hitCount} 次
                            </span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => startEditTerm(item)}
                            aria-label={`编辑术语 ${item.canonicalTerm}`}
                            className="touch-target inline-flex items-center justify-center rounded-lg text-fg-subtle hover:text-primary"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            aria-label={`移除术语 ${item.canonicalTerm}`}
                            className="touch-target inline-flex items-center justify-center rounded-lg text-fg-subtle hover:text-danger"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteTerm}
        importance="low"
        title="移除这条专业术语？"
        description={deleteTarget ? `将从当前学科词库移除「${deleteTarget.canonicalTerm}」。` : undefined}
      />
    </AppShell>
  );
}

/** 页面组件：渲染专业词库视图并管理页面交互状态。 */
export default function TermsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center text-[13px] text-fg-subtle">
          正在加载专业词库…
        </div>
      }
    >
      <TermsPageContent />
    </Suspense>
  );
}
