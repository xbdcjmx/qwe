"use client";

import {
  Archive,
  AudioLines,
  BarChart3,
  BellRing,
  BookMarked,
  BookOpen,
  CalendarRange,
  Camera,
  CheckSquare,
  FileBarChart2,
  FileText,
  FileUp,
  Flame,
  FolderKanban,
  Layers,
  Mic,
  Network,
  PenLine,
  Search,
  Sparkles,
  Timer,
  type LucideIcon,
} from "lucide-react";

import type { ToolIconKey } from "@/lib/tools-registry";

const ICON_MAP: Record<ToolIconKey, LucideIcon> = {
  "audio-lines": AudioLines,
  mic: Mic,
  camera: Camera,
  "pen-line": PenLine,
  "book-open": BookOpen,
  "file-up": FileUp,
  "folder-kanban": FolderKanban,
  network: Network,
  "book-marked": BookMarked,
  sparkles: Sparkles,
  layers: Layers,
  "check-square": CheckSquare,
  "file-text": FileText,
  "bar-chart": BarChart3,
  "file-bar-chart": FileBarChart2,
  archive: Archive,
  "bell-ring": BellRing,
  flame: Flame,
  search: Search,
  "calendar-range": CalendarRange,
  timer: Timer,
};

/** UI 组件：渲染学习工具图标界面与交互。 */
export function ToolIcon({
  iconKey,
  className = "h-5 w-5",
  strokeWidth = 1.9,
}: {
  iconKey: ToolIconKey;
  className?: string;
  strokeWidth?: number;
}) {
  const Icon = ICON_MAP[iconKey] ?? Sparkles;
  return <Icon className={className} strokeWidth={strokeWidth} />;
}
