export type ToolCategoryId = "capture" | "knowledge" | "review" | "archive";

export type ToolIconKey =
  | "audio-lines"
  | "mic"
  | "camera"
  | "pen-line"
  | "book-open"
  | "file-up"
  | "folder-kanban"
  | "network"
  | "book-marked"
  | "sparkles"
  | "layers"
  | "check-square"
  | "file-text"
  | "bar-chart"
  | "file-bar-chart"
  | "archive"
  | "bell-ring"
  | "flame"
  | "search"
  | "calendar-range"
  | "timer";

export interface ToolCategoryMeta {
  id: ToolCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface LearningToolItem {
  id: string;
  label: string;
  homeLabel: string;
  description: string;
  category: ToolCategoryId;
  href: string;
  action?: "quick-note" | "report";
  iconKey: ToolIconKey;
  iconClass: string;
  badgeKey?: "dueFlashcards" | "openHomework";
  badgeBgClass?: string;
  keywords: string[];
}

export const TOOL_CATEGORIES: ToolCategoryMeta[] = [
  {
    id: "capture",
    label: "采集与记录",
    shortLabel: "采集记录",
    description: "课堂录音、研讨纪要、板书矫正与灵感速记",
  },
  {
    id: "knowledge",
    label: "知识与资料",
    shortLabel: "知识资料",
    description: "课堂笔记、课件仓库、跨课专题、图谱与词库",
  },
  {
    id: "review",
    label: "复习与反馈",
    shortLabel: "复习反馈",
    description: "智能记忆闪卡、期末冲刺计划、专注番茄钟与随堂作业",
  },
  {
    id: "archive",
    label: "写作、统计与归档",
    shortLabel: "写作归档",
    description: "AI 报告写作、学情统计与各科诊断、学习周报与旧学期归档库",
  },
];

/**
 * 统一可扩展学习工具注册表：
 * 后续新增任意功能页面，只需在此数组追加一条配置，
 * 即可自动接入「学习工具中心 (/tools)」、搜索、分类筛选与首页自定义快捷栏。
 */
export const LEARNING_TOOLS: LearningToolItem[] = [
  // 1. 采集与记录 (4)
  {
    id: "capture-audio",
    label: "课堂录音",
    homeLabel: "课堂录音",
    description: "实时分人转写、后台保活与板书协同采集",
    category: "capture",
    href: "/capture",
    iconKey: "audio-lines",
    iconClass: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    keywords: ["录音", "转写", "课堂", "采集", "保活", "audio", "capture"],
  },
  {
    id: "meetings",
    label: "会议纪要",
    homeLabel: "会议纪要",
    description: "小组研讨分人录音、纪要生成与分享协作",
    category: "capture",
    href: "/meetings",
    iconKey: "mic",
    iconClass: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    keywords: ["会议", "纪要", "研讨", "小组", "协作", "分享", "meeting"],
  },
  {
    id: "board-photo",
    label: "拍板书",
    homeLabel: "拍板书",
    description: "四角透视矫正、去反光增强与公式直译",
    category: "capture",
    href: "/agent?scene=photo&from=home",
    iconKey: "camera",
    iconClass: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    keywords: ["板书", "拍照", "透视", "矫正", "去反光", "公式", "OCR", "photo"],
  },
  {
    id: "quick-note",
    label: "随手速记",
    homeLabel: "随手速记",
    description: "随时记下灵感、定理与公式片段并自动归档",
    category: "capture",
    href: "/?quickNote=1",
    action: "quick-note",
    iconKey: "pen-line",
    iconClass: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    keywords: ["速记", "笔记", "灵感", "公式", "quick", "note"],
  },

  // 2. 知识与资料 (6)
  {
    id: "global-search",
    label: "全局搜索",
    homeLabel: "全局搜索",
    description: "一框同查笔记、课件全文、录音逐字稿、闪卡与术语",
    category: "knowledge",
    href: "/search",
    iconKey: "search",
    iconClass: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    keywords: ["搜索", "全局搜索", "全文", "逐字稿", "课件", "闪卡", "术语", "search"],
  },
  {
    id: "notes",
    label: "全部笔记",
    homeLabel: "全部笔记",
    description: "按课程检索、离线浏览近期笔记与证明树",
    category: "knowledge",
    href: "/notes",
    iconKey: "book-open",
    iconClass: "bg-blue-500/12 text-blue-600 dark:text-blue-400",
    keywords: ["笔记", "搜索", "全文", "离线", "证明树", "notes"],
  },
  {
    id: "courseware",
    label: "课件仓库",
    homeLabel: "传课件",
    description: "PPT/PDF 上传、双语对照、实录对齐与版本 Diff",
    category: "knowledge",
    href: "/courseware",
    iconKey: "file-up",
    iconClass: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    keywords: ["课件", "PPT", "PDF", "双语", "对齐", "Diff", "上传", "courseware"],
  },
  {
    id: "topics",
    label: "跨课专题",
    homeLabel: "跨课专题",
    description: "跨课程聚合笔记、课件与研讨纪要形成项目专题",
    category: "knowledge",
    href: "/topics",
    iconKey: "folder-kanban",
    iconClass: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    keywords: ["专题", "跨课", "项目", "复习专题", "聚合", "topic"],
  },
  {
    id: "workspace",
    label: "知识图谱",
    homeLabel: "知识图谱",
    description: "概念关系网络、推导溯源与跨课堂脉络联动",
    category: "knowledge",
    href: "/workspace",
    iconKey: "network",
    iconClass: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    keywords: ["图谱", "知识图谱", "概念", "关系", "网络", "graph", "workspace"],
  },
  {
    id: "terms",
    label: "专业词库",
    homeLabel: "专业词库",
    description: "学科术语沉淀、双语专业释义与纠错词表",
    category: "knowledge",
    href: "/terms",
    iconKey: "book-marked",
    iconClass: "bg-teal-500/12 text-teal-600 dark:text-teal-400",
    keywords: ["词库", "术语", "双语", "释义", "专业词", "terms"],
  },

  // 3. 复习与反馈 (5)
  {
    id: "sprint",
    label: "期末冲刺",
    homeLabel: "期末冲刺",
    description: "考试倒计时、薄弱点逐日排程与「学会了吗」变式攻坚",
    category: "review",
    href: "/sprint",
    iconKey: "flame",
    iconClass: "bg-orange-500/12 text-orange-600 dark:text-orange-400",
    keywords: ["期末", "冲刺", "考试", "倒计时", "计划", "薄弱点", "学会了吗", "备考", "sprint", "exam"],
  },
  {
    id: "review",
    label: "复习与闪卡",
    homeLabel: "今日复习",
    description: "到期闪卡背诵、全部闪卡库管理、变式巩固检验与离线刷卡",
    category: "review",
    href: "/review",
    iconKey: "sparkles",
    iconClass: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    badgeKey: "dueFlashcards",
    badgeBgClass: "bg-violet-600",
    keywords: ["复习", "今日复习", "闪卡", "闪卡仓库", "卡片", "记忆", "学会了吗", "变式题", "离线", "review", "flashcards"],
  },
  {
    id: "focus-timer",
    label: "专注计时",
    homeLabel: "番茄钟",
    description: "复习开启 25/45 分钟番茄钟，时长自动计入学习统计",
    category: "review",
    href: "/review?focus=1",
    iconKey: "timer",
    iconClass: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    keywords: ["专注", "计时", "番茄", "番茄钟", "倒计时", "自习", "pomodoro", "focus"],
  },
  {
    id: "homework",
    label: "随堂作业",
    homeLabel: "随堂作业",
    description: "随堂作业清单、截止提醒与苏格拉底解题辅导",
    category: "review",
    href: "/homework",
    iconKey: "check-square",
    iconClass: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    badgeKey: "openHomework",
    badgeBgClass: "bg-emerald-600",
    keywords: ["作业", "随堂作业", "待办", "截止", "ddl", "homework"],
  },
  {
    id: "reminders",
    label: "提醒小组件",
    homeLabel: "提醒组件",
    description: "课前/截止本地通知提醒与安卓 4×2 桌面小组件",
    category: "review",
    href: "/settings/reminders",
    iconKey: "bell-ring",
    iconClass: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    keywords: ["提醒", "通知", "上课提醒", "截止", "桌面小组件", "widget", "reminder"],
  },

  // 4. 创作、统计与归档 (5)
  {
    id: "weekly-report",
    label: "学习周报",
    homeLabel: "学习周报",
    description: "每周一汇总上周录课时长、复习完成率、薄弱点变化与分享图",
    category: "archive",
    href: "/weekly",
    iconKey: "calendar-range",
    iconClass: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    keywords: ["周报", "学习周报", "每周", "周一", "分享图", "海报", "复盘", "weekly"],
  },
  {
    id: "reports-compose",
    label: "AI 报告写作",
    homeLabel: "AI 写报告",
    description: "结合课堂笔记、课件与会议纪要一键撰写实验报告与综述",
    category: "archive",
    href: "/reports/compose",
    iconKey: "file-text",
    iconClass: "bg-orange-500/12 text-orange-600 dark:text-orange-400",
    keywords: ["写作", "AI报告写作", "合成报告", "实验报告", "综述", "多源", "DOCX", "report"],
  },
  {
    id: "analytics",
    label: "学情统计",
    homeLabel: "学情统计",
    description: "全局学习趋势、个人薄弱点画像与单门学科诊断",
    category: "archive",
    href: "/analytics",
    iconKey: "bar-chart",
    iconClass: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    keywords: ["统计", "学习统计", "学情统计", "学科报告", "诊断", "薄弱点", "画像", "分析", "analytics", "report"],
  },
  {
    id: "archive",
    label: "归档库",
    homeLabel: "归档库",
    description: "旧学期课程一键收纳与还原，知识永久保留可检索",
    category: "archive",
    href: "/archive",
    iconKey: "archive",
    iconClass: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
    keywords: ["归档", "归档库", "旧学期", "历史", "收纳", "还原", "archive", "vault"],
  },
];

export const LEARNING_TOOL_MAP: Record<string, LearningToolItem> = Object.fromEntries(
  LEARNING_TOOLS.map((tool) => [tool.id, tool]),
);

export const DEFAULT_HOME_PINNED_TOOL_IDS: string[] = [
  "review",
  "courseware",
  "homework",
  "board-photo",
];

export const MAX_HOME_PINNED_TOOLS = 4;

const PINNED_STORAGE_KEY = "scholarpulse_home_pinned_tools_v1";
export const PINNED_TOOLS_EVENT = "sp:home-pinned-tools-changed";

/** 清洗转义常用固定学习工具ids。 */
export function sanitizePinnedToolIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_HOME_PINNED_TOOL_IDS];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && LEARNING_TOOL_MAP[item] && !seen.has(item)) {
      seen.add(item);
      valid.push(item);
      if (valid.length >= MAX_HOME_PINNED_TOOLS) break;
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_HOME_PINNED_TOOL_IDS];
}

/** 读取常用固定首页学习工具ids。 */
export function readPinnedHomeToolIds(): string[] {
  if (typeof window === "undefined") return [...DEFAULT_HOME_PINNED_TOOL_IDS];
  try {
    const raw = window.localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return [...DEFAULT_HOME_PINNED_TOOL_IDS];
    return sanitizePinnedToolIds(JSON.parse(raw));
  } catch {
    return [...DEFAULT_HOME_PINNED_TOOL_IDS];
  }
}

/** 写入常用固定首页学习工具ids。 */
export function writePinnedHomeToolIds(ids: string[]): string[] {
  const clean = ids
    .filter((id, idx) => Boolean(LEARNING_TOOL_MAP[id]) && ids.indexOf(id) === idx)
    .slice(0, MAX_HOME_PINNED_TOOLS);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(PINNED_TOOLS_EVENT, { detail: clean }));
    } catch {
      // Ignore quota / privacy mode failures
    }
  }
  return clean;
}

/** 重置常用固定首页学习工具ids。 */
export function resetPinnedHomeToolIds(): string[] {
  return writePinnedHomeToolIds([...DEFAULT_HOME_PINNED_TOOL_IDS]);
}
