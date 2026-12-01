"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  GraduationCap,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Target,
  X,
} from "lucide-react";

import { MasteryCheckCard } from "@/components/mastery-check-card";
import { Dialog } from "@/components/ui/dialog";
import { errorMessage, fetchWeaknessProfile } from "@/lib/api";
import type { Course, WeaknessItemOut, WeaknessProfileOut } from "@/lib/types";
import { cn } from "@/lib/utils";

interface WeaknessProfileCardProps {
  courses?: Course[];
  initialCourseId?: string;
  refreshSignal?: number;
  className?: string;
}

const SEVERITY_META = {
  high: {
    label: "高优先",
    badge: "border-rose-200 bg-rose-50 text-rose-700",
    bar: "bg-rose-500",
  },
  medium: {
    label: "需巩固",
    badge: "border-amber-200 bg-amber-50 text-amber-700",
    bar: "bg-amber-500",
  },
  low: {
    label: "轻度观察",
    badge: "border-sky-200 bg-sky-50 text-sky-700",
    bar: "bg-sky-500",
  },
} as const;

/** UI 组件：渲染薄弱点个人资料卡片界面与交互。 */
export function WeaknessProfileCard({
  courses = [],
  initialCourseId = "all",
  refreshSignal = 0,
  className,
}: WeaknessProfileCardProps) {
  const [courseFilter, setCourseFilter] = useState(initialCourseId);
  const [profile, setProfile] = useState<WeaknessProfileOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [practiceTarget, setPracticeTarget] = useState<WeaknessItemOut | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchWeaknessProfile(
        courseFilter === "all" ? undefined : courseFilter,
      );
      setProfile(data);
    } catch (caught) {
      setError(errorMessage(caught).message);
    } finally {
      setLoading(false);
    }
  }, [courseFilter]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile, refreshSignal]);

  return (
    <section
      data-testid="weakness-profile-card"
      className={cn("liquid-glass-card min-w-0 p-4 sm:p-5", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <Target className="h-4 w-4" />
          </span>
          <div>
            <h2 className="heading-section">个人薄弱点画像</h2>
            <p className="text-[11px] text-fg-subtle">
              汇总课堂疑问、笔记纠错、易忘闪卡与变式未掌握记录
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadProfile()}
          aria-label="刷新薄弱点画像"
          className="liquid-glass-action !min-h-[32px] !rounded-full !px-2.5 !text-[11.5px]"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          <span>刷新</span>
        </button>
      </div>

      {/* 课程胶囊筛选（无原生 select） */}
      {courses.length > 0 ? (
        <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setCourseFilter("all")}
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
              courseFilter === "all"
                ? "liquid-glass-primary"
                : "liquid-glass-btn text-fg-muted hover:text-fg",
            )}
          >
            全部学科
          </button>
          {courses.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCourseFilter(c.id)}
              className={cn(
                "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition",
                courseFilter === c.id
                  ? "liquid-glass-primary"
                  : "liquid-glass-btn text-fg-muted hover:text-fg",
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}

      {/* 4 栏紧凑指标 */}
      {profile ? (
        <div className="mt-3.5 grid grid-cols-4 divide-x divide-stroke/50 rounded-2xl border border-white/75 bg-white/65 py-2.5 text-center">
          <div className="px-1">
            <p className="text-[10.5px] text-fg-subtle">薄弱点</p>
            <p className="mt-0.5 font-sans text-[17px] font-bold tabular-nums text-rose-600">
              {profile.totalWeakPoints}
            </p>
          </div>
          <div className="px-1">
            <p className="text-[10.5px] text-fg-subtle">变式掌握率</p>
            <p className="mt-0.5 font-sans text-[17px] font-bold tabular-nums text-emerald-600">
              {profile.totalMasteryChecks > 0
                ? `${Math.round(profile.masteryRate * 100)}%`
                : "—"}
            </p>
          </div>
          <div className="px-1">
            <p className="text-[10.5px] text-fg-subtle">未解疑问</p>
            <p className="mt-0.5 font-sans text-[17px] font-bold tabular-nums text-amber-600">
              {profile.totalDoubts}
            </p>
          </div>
          <div className="px-1">
            <p className="text-[10.5px] text-fg-subtle">笔记纠错</p>
            <p className="mt-0.5 font-sans text-[17px] font-bold tabular-nums text-primary">
              {profile.totalCorrections}
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center py-8 text-[12.5px] text-fg-subtle">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
          正在汇总疑问、纠错与变式检验记录…
        </div>
      ) : !profile || profile.items.length === 0 ? (
        <div className="mt-3 rounded-2xl border border-dashed border-stroke bg-white/50 px-4 py-7 text-center">
          <ShieldCheck className="mx-auto h-7 w-7 text-emerald-500" />
          <p className="mt-2 text-[13px] font-medium text-fg">当前暂无显著薄弱知识点</p>
          <p className="mt-1 text-[11.5px] text-fg-subtle">
            课堂中标记疑问、修正低置信笔记或在辅导后完成「学会了吗」变式检验，画像将自动沉淀
          </p>
        </div>
      ) : (
        <ul className="mt-3.5 space-y-2.5" data-testid="weakness-items-list">
          {profile.items.slice(0, 8).map((item, idx) => {
            const sev = SEVERITY_META[item.severity] || SEVERITY_META.medium;
            const aiPrompt = encodeURIComponent(
              `我在《${item.courseName}》的「${item.conceptLabel}」上多次出错/存疑（参考：${item.samplePrompt || item.conceptLabel}），请帮我拆解核心易错点并带我过一遍关键推导。`,
            );
            return (
              <li
                key={`${item.courseId || "g"}-${item.conceptLabel}-${idx}`}
                data-testid="weakness-item"
                className="rounded-2xl border border-white/75 bg-white/75 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-semibold text-fg">
                        {item.conceptLabel}
                      </span>
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-fg-subtle">
                        {item.courseName}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          sev.badge,
                        )}
                      >
                        {sev.label} · {item.weaknessScore}
                      </span>
                    </div>
                    {/* 薄弱度进度条 */}
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={cn("h-full rounded-full transition-all", sev.bar)}
                        style={{ width: `${Math.min(100, Math.max(8, item.weaknessScore))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* 证据来源拆解 */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  {item.failedChecksCount > 0 ? (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                      变式未过 ×{item.failedChecksCount}
                    </span>
                  ) : null}
                  {item.doubtCount > 0 ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                      课堂疑问 ×{item.doubtCount}
                    </span>
                  ) : null}
                  {item.correctionCount > 0 ? (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-700">
                      笔记纠错 ×{item.correctionCount}
                    </span>
                  ) : null}
                  {item.hardFlashcardCount > 0 ? (
                    <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
                      易忘闪卡 ×{item.hardFlashcardCount}
                    </span>
                  ) : null}
                  {item.quizMissCount > 0 ? (
                    <span className="rounded-full bg-orange-50 px-2 py-0.5 font-medium text-orange-700">
                      随堂错题 ×{item.quizMissCount}
                    </span>
                  ) : null}
                </div>

                <p className="mt-2 text-[11.5px] leading-relaxed text-fg-muted">
                  <AlertTriangle className="mr-1 inline h-3 w-3 text-amber-500" />
                  {item.suggestedAction}
                </p>

                {item.evidences.length > 0 ? (
                  <details className="mt-1.5 text-[11px] text-fg-subtle">
                    <summary className="cursor-pointer font-medium hover:text-fg">
                      查看 {item.evidences.length} 条来源记录
                    </summary>
                    <ul className="mt-1.5 space-y-1 border-l-2 border-stroke pl-2.5">
                      {item.evidences.map((ev, eIdx) => (
                        <li key={eIdx} className="leading-relaxed">
                          <span className="font-medium text-fg">[{ev.label}]</span> {ev.excerpt}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid={`weakness-practice-btn-${idx}`}
                    onClick={() => setPracticeTarget(item)}
                    className="liquid-glass-primary inline-flex min-h-[32px] items-center gap-1 rounded-full px-3 text-[11.5px] font-medium"
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>出变式巩固检验</span>
                  </button>
                  <Link
                    href={`/agent?prompt=${aiPrompt}`}
                    className="liquid-glass-action !min-h-[32px] !rounded-full !px-3 !text-[11.5px]"
                  >
                    <Bot className="h-3.5 w-3.5 text-primary" />
                    <span>找 AI 助教拆解</span>
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 薄弱点一键独立变式检验弹窗 */}
      <Dialog
        open={practiceTarget !== null}
        onClose={() => setPracticeTarget(null)}
        title={practiceTarget ? `攻克薄弱点 · ${practiceTarget.conceptLabel}` : "变式巩固检验"}
        description="隐藏提示独立推导，通过后自动降低该知识点的薄弱优先级"
        placement="bottom"
        testId="weakness-practice-dialog"
        footer={
          <button
            type="button"
            onClick={() => setPracticeTarget(null)}
            className="liquid-glass-action"
          >
            <X className="h-3.5 w-3.5" />
            <span>关闭</span>
          </button>
        }
      >
        {practiceTarget ? (
          <MasteryCheckCard
            sourceProblemMd={
              practiceTarget.samplePrompt ||
              `请独立推导并说明《${practiceTarget.courseName}》中的核心知识点「${practiceTarget.conceptLabel}」及其典型应用。`
            }
            conceptLabel={practiceTarget.conceptLabel}
            courseId={practiceTarget.courseId}
            onCompleted={() => void loadProfile()}
          />
        ) : null}
      </Dialog>
    </section>
  );
}
