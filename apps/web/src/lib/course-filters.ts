/**
 * 真实课程与系统容器（随手速记、随堂作业、小组会议等）的过滤与去重工具。
 * 避免速记/作业/会议生成的容器课程污染首页、搜索、笔记、统计等课程筛选条，
 * 并合并课表与手动建课产生的同名重复课程胶囊。
 */

const PSEUDO_COURSE_EXACT = new Set([
  "随手速记",
  "随堂作业",
  "日常作业",
  "会议记录",
  "小组会议",
  "会议纪要",
  "系统分享导入",
]);

const PSEUDO_COURSE_SUFFIX_RE = /[·•\-–—]\s*(随堂作业|随手速记|会议记录|日常作业)$/;

/** 规范化课程名称（去首尾空白、折叠多空格并转小写），用于同名去重比较。 */
export function normalizeCourseNameKey(name?: string | null): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 判断课程名是否属于系统自动生成的容器类伪课程（如随手速记、日常作业、会议记录等）。 */
export function isPseudoCourseName(name?: string | null): boolean {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return true;
  if (PSEUDO_COURSE_EXACT.has(trimmed)) return true;
  if (PSEUDO_COURSE_SUFFIX_RE.test(trimmed)) return true;
  return false;
}

/** 判断一条课堂实录是否为“随手速记”生成的纯文本容器记录。 */
export function isQuickNoteSession(session: {
  courseName?: string | null;
  title?: string | null;
  sessionMode?: string | null;
  durationMs?: number | null;
  audioSegmentCount?: number | null;
}): boolean {
  const course = (session.courseName ?? "").trim();
  const title = (session.title ?? "").trim();
  if (course === "随手速记") return true;
  if (title.startsWith("随手速记") && (session.audioSegmentCount ?? 0) === 0) return true;
  return false;
}

/** 判断一条课堂实录是否为作业系统自动创建的虚拟容器记录。 */
export function isHomeworkContainerSession(session: {
  courseName?: string | null;
  title?: string | null;
}): boolean {
  const course = (session.courseName ?? "").trim();
  const title = (session.title ?? "").trim();
  if (course === "日常作业" || course === "随堂作业") return true;
  if (PSEUDO_COURSE_SUFFIX_RE.test(course)) return true;
  if (PSEUDO_COURSE_SUFFIX_RE.test(title)) return true;
  return false;
}

/**
 * 过滤掉系统容器课程，并按规范化名称去重（保留靠前项，如已关联课表的课程）。
 */
export function filterRealCourses<T extends { name: string }>(courses: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of courses) {
    if (isPseudoCourseName(item.name)) continue;
    const key = normalizeCourseNameKey(item.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * 从任意课程名称列表中过滤伪课程并去重，保持原有顺序。
 */
export function dedupeRealCourseNames(names: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const trimmed = (raw ?? "").trim();
    if (!trimmed || isPseudoCourseName(trimmed)) continue;
    const key = normalizeCourseNameKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
