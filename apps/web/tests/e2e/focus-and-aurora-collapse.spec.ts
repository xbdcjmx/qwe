import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("专注计时番茄钟（计入学习统计）+ 首页极光沉浸视图隐藏/展开", () => {
  test("首页正在上课极光沉浸卡右上角「隐藏」收起为精简条、持久化并可一键「展开」", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.route("**/api/v1/timetable/current**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          currentWeek: 14,
          currentSlot: {
            id: "slot-live-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            location: "主楼 A-110",
            startPeriod: 3,
            endPeriod: 4,
            dayOfWeek: 6,
          },
          nextSlot: null,
          minutesToNext: null,
          todaySlots: [
            {
              id: "slot-live-1",
              courseId: "c-math",
              courseName: "高等数学（上）",
              location: "主楼 A-110",
              startPeriod: 3,
              endPeriod: 4,
              dayOfWeek: 6,
            },
          ],
        }),
      });
    });

    await page.route("**/api/v1/courses**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { id: "c-math", name: "高等数学（上）", color: "#2563eb", sessionCount: 1 },
        ]),
      });
    });

    await page.route("**/api/v1/sessions**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "sess-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            title: "泰勒公式与拉格朗日余项",
            sessionMode: "lecture",
            noteBlockCount: 5,
            audioSegmentCount: 12,
            needsReviewCount: 0,
            createdAt: "2026-11-28T02:00:00Z",
          },
        ]),
      });
    });

    await page.route("**/api/v1/device/handoff**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ dueFlashcardCount: 3, openHomeworkCount: 1, pendingReviewCount: 0 }),
      });
    });

    await page.route("**/api/v1/reports/weekly/current**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "wk-1", showOnHome: false }),
      });
    });

    await page.addInitScript(() => {
      window.localStorage.removeItem("scholarpulse_home_aurora_hidden_v1");
      window.localStorage.setItem("scholarpulse-theme", "light");
    });

    await page.goto("/", { waitUntil: "networkidle" });

    // 1. 展开态极光卡右上角为「隐藏」按钮（替代旧「课表 ↗」）
    const expandedCard = page.getByTestId("home-aurora-expanded-card");
    await expect(expandedCard).toBeVisible();
    const hideBtn = page.getByTestId("home-aurora-hide-btn");
    await expect(hideBtn).toBeVisible();
    await expect(hideBtn).toContainText("隐藏");
    await page.screenshot({ path: `${ARTIFACT_DIR}/home-aurora-expanded-390.png` });

    // 2. 点击「隐藏」收起为单行精简条，且随时保留「展开」按钮
    await hideBtn.click();
    await expect(expandedCard).toBeHidden();
    const collapsedBar = page.getByTestId("home-aurora-collapsed-bar");
    await expect(collapsedBar).toBeVisible();
    await expect(collapsedBar).toContainText("高等数学（上）");
    await expect(page.getByTestId("home-aurora-expand-btn")).toBeVisible();
    await page.screenshot({ path: `${ARTIFACT_DIR}/home-aurora-collapsed-390.png` });

    // 3. 点击「展开」立即还原完整极光沉浸视图
    await page.getByTestId("home-aurora-expand-btn").click();
    await expect(expandedCard).toBeVisible();
    await expect(collapsedBar).toBeHidden();
  });

  test("复习页开番茄钟计时 -> 打卡计入统计 -> 学习统计页展示专注时长与 7 天柱图", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let todayMinutes = 25;
    let todayPomodoros = 1;
    let totalMinutes = 70;
    let totalSessions = 2;
    const captured: { body: Record<string, unknown> | null } = { body: null };

    const buildSummary = () => ({
      todayMinutes,
      todayPomodoros,
      weekMinutes: totalMinutes,
      weekPomodoros: todayPomodoros + 1,
      totalMinutes,
      totalSessions,
      completedPomodoros: todayPomodoros + 1,
      streakDays: 3,
      dailyBreakdown: [
        { date: "2026-11-22", label: "11/22", minutes: 0, sessions: 0, pomodoros: 0 },
        { date: "2026-11-23", label: "11/23", minutes: 25, sessions: 1, pomodoros: 1 },
        { date: "2026-11-24", label: "11/24", minutes: 0, sessions: 0, pomodoros: 0 },
        { date: "2026-11-25", label: "11/25", minutes: 0, sessions: 0, pomodoros: 0 },
        { date: "2026-11-26", label: "11/26", minutes: 20, sessions: 1, pomodoros: 1 },
        { date: "2026-11-27", label: "11/27", minutes: 25, sessions: 1, pomodoros: 1 },
        { date: "2026-11-28", label: "11/28", minutes: todayMinutes, sessions: todayPomodoros, pomodoros: todayPomodoros },
      ],
      courseBreakdown: [
        { courseId: "c-math", courseName: "高等数学（上）", minutes: todayMinutes, sessions: todayPomodoros, sharePct: 55.6 },
        { courseId: null, courseName: "自主复习", minutes: 45, sessions: 1, sharePct: 44.4 },
      ],
      recentSessions: [],
    });

    await page.route("**/api/v1/focus/summary**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildSummary()),
      });
    });

    await page.route("**/api/v1/focus/sessions**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        captured.body = body;
        const addedMin = Math.round(Number(body.durationSeconds || 1500) / 60);
        todayMinutes += addedMin;
        todayPomodoros += 1;
        totalMinutes += addedMin;
        totalSessions += 1;
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "focus-1",
            courseId: body.courseId ?? null,
            courseName: body.courseName ?? "自主复习",
            mode: body.mode ?? "pomodoro",
            label: body.label ?? "标准番茄",
            plannedMinutes: body.plannedMinutes ?? 25,
            durationSeconds: body.durationSeconds ?? 1500,
            durationMinutes: addedMin,
            completed: true,
            source: "review",
            startedAt: "2026-11-28T03:00:00Z",
            endedAt: "2026-11-28T03:25:00Z",
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.route("**/api/v1/flashcards**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });

    await page.route("**/api/v1/sessions**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "s-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            title: "泰勒公式复习",
            sessionMode: "lecture",
            noteBlockCount: 4,
            needsReviewCount: 0,
          },
        ]),
      });
    });

    await page.route("**/api/v1/analytics**", async (route) => {
      if (route.request().url().includes("weakness-profile")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ items: [], totalWeakPoints: 0, totalMasteryChecks: 0, masteredChecks: 0, totalDoubts: 0, totalCorrections: 0 }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sessions: 4,
          notes: 18,
          lowConfidenceNotes: 1,
          verifiedNotes: 15,
          corrections: 3,
          evidenceLinks: 16,
          evidenceCoverage: 0.89,
          lowConfidenceRecall: 0.92,
          postCorrectionAccuracyDelta: 0.14,
          edgeFilter: { bytesTotal: 204800, bytesAvoided: 81920, bandwidthSavingsPct: 0.4, vadSkipEvents: 12, blurWarnEvents: 2, eventCount: 14 },
          syncLatency: { count: 10, p50Ms: 42, p95Ms: 88, maxMs: 112 },
          modelLatency: [],
          tokenBreakdown: [],
          focusSummary: buildSummary(),
          generatedAt: "2026-11-28T03:30:00Z",
          demoDataset: false,
        }),
      });
    });

    await page.addInitScript(() => {
      window.localStorage.removeItem("scholarpulse_focus_timer_v1");
      window.localStorage.setItem("scholarpulse-theme", "light");
    });

    // 1. 进入复习页并展开番茄钟
    await page.goto("/review?focus=1", { waitUntil: "networkidle" });
    await expect(page.getByTestId("focus-pomodoro-bar")).toBeVisible();
    await expect(page.getByTestId("focus-expanded-panel")).toBeVisible();
    await expect(page.getByTestId("focus-clock-display")).toHaveText("25:00");

    // 切换 45 分钟深度预设再切回 25 分钟番茄
    await page.getByTestId("focus-preset-deep").click();
    await expect(page.getByTestId("focus-clock-display")).toHaveText("45:00");
    await page.getByTestId("focus-preset-pomodoro").click();
    await expect(page.getByTestId("focus-clock-display")).toHaveText("25:00");

    // 开始计时，验证倒计时真实推进
    await page.getByTestId("focus-toggle-btn").click();
    await page.waitForTimeout(1200);
    await expect(page.getByTestId("focus-clock-display")).not.toHaveText("25:00");

    // 截图浅色番茄钟面板
    await page.screenshot({ path: `${ARTIFACT_DIR}/review-pomodoro-390.png` });

    // 打卡计入学习统计
    await page.getByTestId("focus-complete-btn").click();
    await expect(page.getByTestId("focus-toast")).toContainText("已记录 25 分钟");
    expect(captured.body).not.toBeNull();
    expect(captured.body?.durationSeconds).toBe(1500);

    // 2. 前往学习统计页验证专注时长已汇总显示
    await page.getByTestId("focus-to-analytics-link").click();
    await page.waitForURL("**/analytics");
    const focusSection = page.getByTestId("analytics-focus-section");
    await expect(focusSection).toBeVisible();
    await expect(page.getByTestId("analytics-focus-today")).toHaveText("50 分钟");
    await expect(page.getByTestId("analytics-focus-total")).toHaveText("95 分钟");

    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      nativeSelects: document.querySelectorAll("select").length,
    }));
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(metrics.nativeSelects).toBe(0);

    await page.screenshot({ path: `${ARTIFACT_DIR}/analytics-focus-390.png` });

    // 深色模式验证学习统计专注区块
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      window.localStorage.setItem("scholarpulse-theme", "dark");
    });
    await page.waitForTimeout(160);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-analytics-focus-390.png` });
  });
});
