"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Command, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Dialog } from "./ui/dialog";
import { cn } from "@/lib/utils";

const UnifiedSearchResults = dynamic(
  () => import("./unified-search-results").then((mod) => mod.UnifiedSearchResults),
  { ssr: false },
);

const commands = [
  { href: "/", label: "首页", hint: "今日课程、学习脉搏与最近记录" },
  { href: "/timetable", label: "我的课表", hint: "周视图、教务导入与多学期切换" },
  { href: "/agent", label: "AI 学习助教", hint: "多模态问答、拍板书识题与资料库记忆" },
  { href: "/search", label: "全局统一搜索", hint: "笔记、课件全文、逐字稿、闪卡、术语" },
  { href: "/capture", label: "课堂录音", hint: "实时分人转写、板书采集与离线队列" },
  { href: "/meetings", label: "会议纪要", hint: "小组研讨录音、AI 纪要与免登录协作分享" },
  { href: "/notes", label: "全部笔记", hint: "按课程浏览课堂笔记与证明树" },
  { href: "/courseware", label: "课件仓库", hint: "PPT/PDF 双语对照与实录对齐" },
  { href: "/topics", label: "跨课专题", hint: "跨课程聚合笔记、课件与会议项目" },
  { href: "/review", label: "复习与闪卡", hint: "今日待背、全部闪卡库、专注番茄钟与答疑" },
  { href: "/homework", label: "随堂作业", hint: "作业截止提醒与启发式解题辅导" },
  { href: "/sprint", label: "期末冲刺", hint: "考试倒计时排程与薄弱点攻坚" },
  { href: "/reports/compose", label: "AI 报告写作", hint: "结合课堂笔记、课件与会议一键撰写实验报告" },
  { href: "/analytics", label: "学情统计与各科诊断", hint: "学习趋势、薄弱点画像与单科诊断" },
  { href: "/weekly", label: "每周学习周报", hint: "本周录课时长、复习完成率与分享图" },
  { href: "/terms", label: "专业词库", hint: "学科术语沉淀与双语释义" },
  { href: "/workspace", label: "知识图谱", hint: "概念关系网络、推导溯源与导出" },
  { href: "/archive", label: "归档库", hint: "旧学期课程收纳与还原" },
  { href: "/tools", label: "学习工具中心", hint: "自定义首页常用入口与全部工具" },
  { href: "/settings/reminders", label: "提醒与小组件", hint: "课前/截止通知提醒设置" },
  { href: "/settings", label: "我的与设置", hint: "AI 模型、账号同步、外观与隐私" },
];

/** UI 组件：渲染commandpalette界面与交互。 */
export function CommandPalette({ hideTrigger = false }: { hideTrigger?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      // 不抢输入法与编辑状态下的按键。
      if (editing || event.isComposing) return;
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter(
      (item) =>
        item.label.toLowerCase().includes(needle) || item.hint.toLowerCase().includes(needle),
    );
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [open]);

  /** 关闭全局命令面板并导航至选中的页面或触发对应快捷动作。 */
  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  /** 处理命令面板输入框的上下方向键选择与回车确认快捷键。 */
  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((value) => Math.min(filtered.length - 1, value + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((value) => Math.max(0, value - 1));
    } else if (event.key === "Enter") {
      const target = filtered[activeIndex];
      if (target) {
        event.preventDefault();
        go(target.href);
      } else if (query.trim()) {
        event.preventDefault();
        go(`/search?q=${encodeURIComponent(query.trim())}`);
      }
    }
  }

  return (
    <>
      {!hideTrigger ? (
        <button
          type="button"
          aria-label="打开命令面板"
          title="快速切换（Ctrl/⌘ + K）"
          data-testid="command-trigger"
          onClick={() => setOpen(true)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-stroke bg-surface text-fg-subtle transition-colors duration-150 hover:bg-surface-muted hover:text-fg"
        >
          <Command className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="全局搜索与快速跳转"
        description="一框搜索页面、笔记、课件全文、录音逐字稿、闪卡与术语（Ctrl/⌘ + K）。"
        placement="bottom"
        testId="command-palette"
      >
        <label className="relative mt-2 block">
          <span className="sr-only">全局搜索</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
            aria-hidden
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            data-autofocus
            data-testid="command-search"
            placeholder="搜页面、笔记、课件、录音逐字稿、闪卡、术语…"
            className="min-h-[44px] w-full rounded-xl border border-stroke bg-surface pl-9 pr-3 text-[14px] text-fg outline-none transition focus:border-stroke-strong focus:ring-1 focus:ring-primary/30"
          />
        </label>
        {filtered.length > 0 ? (
          <ul className="mt-3 space-y-1" data-testid="command-list" role="listbox">
            {filtered.slice(0, query.trim() ? 4 : 8).map((item, index) => (
              <li key={item.href}>
                <button
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  data-active={index === activeIndex ? "true" : "false"}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => go(item.href)}
                  className={cn(
                    "flex min-h-[40px] w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-[13.5px] transition-colors duration-150",
                    index === activeIndex
                      ? "bg-surface-muted font-medium text-fg"
                      : "text-fg-muted hover:bg-surface-muted hover:text-fg",
                  )}
                >
                  <span className="font-medium">{item.label}</span>
                  <span className="caption max-w-[55%] truncate">{item.hint}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {query.trim() ? (
          <div className="mt-4 border-t border-stroke/50 pt-3.5">
            <UnifiedSearchResults
              query={query}
              compact
              limitPerType={3}
              fullPageHref={`/search?q=${encodeURIComponent(query.trim())}`}
              onResultNavigate={() => {
                setOpen(false);
                setQuery("");
              }}
            />
          </div>
        ) : null}
      </Dialog>
    </>
  );
}