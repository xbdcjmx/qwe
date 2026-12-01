import type { WeeklyDigestOut } from "@/lib/api";

export type WeeklyPosterTheme = "aurora" | "paper";

const FONT_STACK =
  '"Inter", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif';

/** 处理drawroundedrect。 */
function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** 处理wraplines。 */
function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text || "");
  const lines: string[] = [];
  let line = "";
  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line = next;
    }
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
  }
  if (lines.length === maxLines && chars.join("").length > lines.join("").length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
  }
  return lines;
}

/**
 * 纯本地 HTML5 Canvas 高清学习周报分享图渲染器（1080×1440，3:4 比例）。
 * 无外链依赖、无 CORS 污染，离线及 Capacitor WebView 均可稳定导出 PNG。
 */
export function renderWeeklyPosterDataUrl(
  digest: WeeklyDigestOut,
  theme: WeeklyPosterTheme = "aurora",
): string {
  const width = 1080;
  const height = 1440;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const isDark = theme === "aurora";
  const fg = isDark ? "#F4F6FB" : "#13161E";
  const fgMuted = isDark ? "#A9B4CC" : "#545B6A";
  const fgSubtle = isDark ? "#7F8CA8" : "#7E8595";
  const cardBg = isDark ? "rgba(255, 255, 255, 0.075)" : "#FFFFFF";
  const cardStroke = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.08)";
  const accent = isDark ? "#6692FF" : "#1C42A6";
  const accentSoft = isDark ? "rgba(102, 146, 255, 0.18)" : "rgba(28, 66, 166, 0.10)";

  // 1. Background gradient + subtle ambient radial orbs
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  if (isDark) {
    bgGrad.addColorStop(0, "#0A0F24");
    bgGrad.addColorStop(0.5, "#111A36");
    bgGrad.addColorStop(1, "#0B101E");
  } else {
    bgGrad.addColorStop(0, "#EEF3FD");
    bgGrad.addColorStop(0.55, "#F6F8FC");
    bgGrad.addColorStop(1, "#EDF2FA");
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const orb1 = ctx.createRadialGradient(180, 160, 20, 180, 160, 420);
  orb1.addColorStop(0, isDark ? "rgba(74, 130, 255, 0.28)" : "rgba(59, 130, 246, 0.14)");
  orb1.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, width, 700);

  const orb2 = ctx.createRadialGradient(920, 1180, 20, 920, 1180, 440);
  orb2.addColorStop(0, isDark ? "rgba(139, 92, 246, 0.22)" : "rgba(139, 92, 246, 0.10)");
  orb2.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = orb2;
  ctx.fillRect(400, 700, 680, 740);

  const padX = 72;
  const contentW = width - padX * 2;
  let y = 78;

  // 2. Top badge row (dynamic width for exact symmetric padding)
  const badgeText = "SCHOLARPULSE · 每周学习周报";
  ctx.font = `600 22px ${FONT_STACK}`;
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 48;
  drawRoundedRect(ctx, padX, y, badgeW, 48, 24);
  ctx.fillStyle = accentSoft;
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillText(badgeText, padX + 24, y + 32);

  ctx.textAlign = "right";
  ctx.font = `600 24px ${FONT_STACK}`;
  ctx.fillStyle = fgMuted;
  ctx.fillText(digest.dateRangeLabel || `${digest.weekStart} – ${digest.weekEnd}`, width - padX, y + 32);
  ctx.textAlign = "left";

  y += 88;

  // 3. Title & Headline
  ctx.font = `700 50px ${FONT_STACK}`;
  ctx.fillStyle = fg;
  ctx.fillText(digest.title || "每周学习周报", padX, y + 48);
  y += 74;

  ctx.font = `500 27px ${FONT_STACK}`;
  ctx.fillStyle = fgMuted;
  const headlineLines = wrapLines(ctx, digest.headline || "", contentW, 2);
  headlineLines.forEach((ln) => {
    ctx.fillText(ln, padX, y + 28);
    y += 40;
  });
  y += 28;

  // 4. 3 Big KPI Tiles
  const kpiGap = 22;
  const kpiW = (contentW - kpiGap * 2) / 3;
  const kpiH = 196;
  const kpis = [
    {
      label: "累计录课时长",
      value: `${digest.recordingMinutes}`,
      unit: "分钟",
      delta:
        digest.recordingDeltaMinutes > 0
          ? `较前周 +${digest.recordingDeltaMinutes}m`
          : digest.recordingDeltaMinutes < 0
            ? `较前周 ${digest.recordingDeltaMinutes}m`
            : `${digest.sessionsCount} 节课堂`,
      color: isDark ? "#60A5FA" : "#1C42A6",
    },
    {
      label: "综合复习完成率",
      value: `${digest.reviewCompletionRate}`,
      unit: "%",
      delta:
        digest.reviewCompletionDelta > 0
          ? `较前周 +${digest.reviewCompletionDelta}%`
          : `闪卡 ${digest.reviewedFlashcards} · 检验 ${digest.masteryChecksPassed}`,
      color: isDark ? "#A78BFA" : "#7C3AED",
    },
    {
      label: "薄弱点攻克",
      value: `${digest.weaknessChanges.masteredCount}`,
      unit: "个",
      delta: `本周活跃 ${digest.studyActiveDays}/7 天`,
      color: isDark ? "#34D399" : "#059669",
    },
  ];

  kpis.forEach((item, idx) => {
    const kx = padX + idx * (kpiW + kpiGap);
    drawRoundedRect(ctx, kx, y, kpiW, kpiH, 28);
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.strokeStyle = cardStroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `500 22px ${FONT_STACK}`;
    ctx.fillStyle = fgMuted;
    ctx.fillText(item.label, kx + 26, y + 46);

    ctx.font = `700 58px ${FONT_STACK}`;
    ctx.fillStyle = item.color;
    ctx.fillText(item.value, kx + 26, y + 124);
    const valW = ctx.measureText(item.value).width;
    ctx.font = `600 24px ${FONT_STACK}`;
    ctx.fillStyle = fgMuted;
    ctx.fillText(item.unit, kx + 34 + valW, y + 122);

    ctx.font = `500 20px ${FONT_STACK}`;
    ctx.fillStyle = fgSubtle;
    ctx.fillText(item.delta, kx + 26, y + 168);
  });

  y += kpiH + 34;

  // 5. 7-Day Study Rhythm Chart Card
  const chartH = 310;
  drawRoundedRect(ctx, padX, y, contentW, chartH, 30);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = cardStroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `700 28px ${FONT_STACK}`;
  ctx.fillStyle = fg;
  ctx.fillText("每日学习节律（周一至周日）", padX + 34, y + 52);

  ctx.textAlign = "right";
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillStyle = fgSubtle;
  ctx.fillText(`笔记 ${digest.notesCreatedCount} 条 · 核销 ${digest.notesVerifiedCount} 条`, padX + contentW - 34, y + 52);
  ctx.textAlign = "left";

  const days = digest.dailyBreakdown?.length === 7 ? digest.dailyBreakdown : [];
  const maxRecMin = Math.max(30, ...days.map((d) => d.recordingMinutes));
  const barAreaX = padX + 48;
  const barAreaW = contentW - 96;
  const colW = barAreaW / 7;
  const barBaseY = y + chartH - 64;
  const maxBarH = 148;

  days.forEach((d, i) => {
    const hasRec = d.recordingMinutes > 0;
    const activityOnly = !hasRec && d.notesCount + d.reviewsCount > 0;
    const bh = hasRec
      ? Math.max(24, Math.round((d.recordingMinutes / maxRecMin) * maxBarH))
      : activityOnly
        ? Math.max(20, Math.min(46, (d.notesCount + d.reviewsCount) * 5))
        : 10;
    const bx = barAreaX + i * colW + (colW - 44) / 2;
    const by = barBaseY - bh;

    drawRoundedRect(ctx, bx, by, 44, bh, 14);
    if (hasRec) {
      const bGrad = ctx.createLinearGradient(bx, by, bx, barBaseY);
      bGrad.addColorStop(0, isDark ? "#60A5FA" : "#2563EB");
      bGrad.addColorStop(1, isDark ? "#818CF8" : "#6366F1");
      ctx.fillStyle = bGrad;
    } else if (activityOnly) {
      ctx.fillStyle = isDark ? "rgba(167, 139, 250, 0.45)" : "rgba(124, 58, 237, 0.28)";
    } else {
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)";
    }
    ctx.fill();

    ctx.textAlign = "center";
    if (hasRec) {
      ctx.font = `600 20px ${FONT_STACK}`;
      ctx.fillStyle = fg;
      ctx.fillText(`${d.recordingMinutes}m`, bx + 22, by - 12);
    } else if (activityOnly) {
      ctx.font = `500 18px ${FONT_STACK}`;
      ctx.fillStyle = fgSubtle;
      ctx.fillText("复习", bx + 22, by - 10);
    }
    ctx.font = `500 22px ${FONT_STACK}`;
    ctx.fillStyle = fgMuted;
    ctx.fillText(d.weekdayLabel, bx + 22, barBaseY + 36);
  });
  ctx.textAlign = "left";

  y += chartH + 34;

  // 6. Weakness Changes Card
  const weakH = 360;
  drawRoundedRect(ctx, padX, y, contentW, weakH, 30);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = cardStroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `700 28px ${FONT_STACK}`;
  ctx.fillStyle = fg;
  ctx.fillText("薄弱知识点变化追踪", padX + 34, y + 52);

  ctx.textAlign = "right";
  ctx.font = `600 22px ${FONT_STACK}`;
  ctx.fillStyle = fgMuted;
  ctx.fillText(
    `已攻克 ${digest.weaknessChanges.masteredCount} · 改善 ${digest.weaknessChanges.improvedCount} · 新冒头 ${digest.weaknessChanges.emergingCount}`,
    padX + contentW - 34,
    y + 52,
  );
  ctx.textAlign = "left";

  const weakItems = (digest.weaknessChanges.items || []).slice(0, 3);
  if (weakItems.length === 0) {
    ctx.font = `500 24px ${FONT_STACK}`;
    ctx.fillStyle = fgSubtle;
    ctx.fillText("本周未新增高风险薄弱点，保持当前复习节奏即可。", padX + 34, y + 130);
  } else {
    let wy = y + 88;
    weakItems.forEach((item) => {
      drawRoundedRect(ctx, padX + 30, wy, contentW - 60, 76, 18);
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.055)" : "rgba(15,23,42,0.035)";
      ctx.fill();

      const pillColor =
        item.status === "mastered"
          ? isDark
            ? "#34D399"
            : "#059669"
          : item.status === "improved"
            ? isDark
              ? "#38BDF8"
              : "#0284C7"
            : isDark
              ? "#FB7185"
              : "#E11D48";
      const pillLabel =
        item.status === "mastered"
          ? "已攻克"
          : item.status === "improved"
            ? "风险下降"
            : item.status === "emerging"
              ? "新冒头"
              : "持续关注";

      drawRoundedRect(ctx, padX + 46, wy + 18, 114, 40, 20);
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.1)" : "#FFFFFF";
      ctx.fill();
      ctx.textAlign = "center";
      ctx.font = `700 20px ${FONT_STACK}`;
      ctx.fillStyle = pillColor;
      ctx.fillText(pillLabel, padX + 46 + 57, wy + 45);
      ctx.textAlign = "left";

      ctx.font = `600 25px ${FONT_STACK}`;
      ctx.fillStyle = fg;
      const conceptTxt =
        item.concept.length > 18 ? item.concept.slice(0, 18) + "…" : item.concept;
      ctx.fillText(conceptTxt, padX + 180, wy + 47);

      ctx.textAlign = "right";
      ctx.font = `500 21px ${FONT_STACK}`;
      ctx.fillStyle = fgSubtle;
      ctx.fillText(`${item.prevCount}次 → ${item.currCount}次`, padX + contentW - 50, wy + 46);
      ctx.textAlign = "left";

      wy += 88;
    });
  }

  // 7. Footer signature
  const footY = height - 74;
  ctx.strokeStyle = cardStroke;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footY - 40);
  ctx.lineTo(width - padX, footY - 40);
  ctx.stroke();

  ctx.font = `700 25px ${FONT_STACK}`;
  ctx.fillStyle = fg;
  ctx.fillText("智脉笔记 ScholarPulse", padX, footY);

  ctx.textAlign = "right";
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillStyle = fgSubtle;
  ctx.fillText("让每一次课堂推导都可回溯 · 可验证", width - padX, footY);
  ctx.textAlign = "left";

  return canvas.toDataURL("image/png");
}

/** 构建每周学习周报分享导入text。 */
export function buildWeeklyShareText(digest: WeeklyDigestOut): string {
  const topWeak = (digest.weaknessChanges.items || [])
    .slice(0, 3)
    .map((item) => {
      const tag =
        item.status === "mastered"
          ? "已攻克"
          : item.status === "improved"
            ? "风险下降"
            : item.status === "emerging"
              ? "新冒头"
              : "关注";
      return `· [${tag}] ${item.concept}（${item.prevCount}→${item.currCount}）`;
    })
    .join("\n");

  return [
    `📊 ${digest.title}（${digest.dateRangeLabel}）`,
    `🎙 累计录课：${digest.recordingMinutes} 分钟（${digest.sessionsCount} 节课堂）`,
    `✨ 复习完成率：${digest.reviewCompletionRate}%（闪卡 ${digest.reviewedFlashcards} 张 · 检验通过 ${digest.masteryChecksPassed} 次）`,
    `🎯 薄弱点变化：已攻克 ${digest.weaknessChanges.masteredCount} / 改善 ${digest.weaknessChanges.improvedCount} / 新冒头 ${digest.weaknessChanges.emergingCount}`,
    topWeak ? `\n重点变化：\n${topWeak}` : "",
    "\n—— 来自 智脉笔记 ScholarPulse",
  ]
    .filter(Boolean)
    .join("\n");
}
