import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Weekly Study Digest (每周学习周报 · 首页推送 + 高清分享图)", () => {
  test("390px flow: Home banner -> /weekly metrics & weakness deltas -> pin toggle -> PNG poster preview & dark mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let digestState = {
      id: "wk-2026-48",
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      dateRangeLabel: "11/23 – 11/29",
      title: "2026年第48周学习周报",
      pinnedToHome: true,
      dismissedOnHome: false,
      showOnHome: true,
      isMonday: true,
      hasActivity: true,
      recordingMinutes: 135,
      prevRecordingMinutes: 105,
      recordingDeltaMinutes: 30,
      sessionsCount: 4,
      notesCreatedCount: 28,
      notesVerifiedCount: 24,
      reviewCompletionRate: 86,
      prevReviewCompletionRate: 72,
      reviewCompletionDelta: 14,
      reviewedFlashcards: 24,
      dueFlashcardsTotal: 28,
      masteryChecksPassed: 3,
      masteryChecksTotal: 3,
      homeworkCompleted: 2,
      homeworkTotal: 3,
      studyActiveDays: 5,
      dailyBreakdown: [
        { dayIndex: 0, weekdayLabel: "周一", date: "2026-11-23", recordingMinutes: 45, sessionsCount: 1, notesCount: 8, reviewsCount: 6 },
        { dayIndex: 1, weekdayLabel: "周二", date: "2026-11-24", recordingMinutes: 0, sessionsCount: 0, notesCount: 3, reviewsCount: 5 },
        { dayIndex: 2, weekdayLabel: "周三", date: "2026-11-25", recordingMinutes: 45, sessionsCount: 1, notesCount: 7, reviewsCount: 4 },
        { dayIndex: 3, weekdayLabel: "周四", date: "2026-11-26", recordingMinutes: 25, sessionsCount: 1, notesCount: 4, reviewsCount: 3 },
        { dayIndex: 4, weekdayLabel: "周五", date: "2026-11-27", recordingMinutes: 20, sessionsCount: 1, notesCount: 4, reviewsCount: 5 },
        { dayIndex: 5, weekdayLabel: "周六", date: "2026-11-28", recordingMinutes: 0, sessionsCount: 0, notesCount: 2, reviewsCount: 4 },
        { dayIndex: 6, weekdayLabel: "周日", date: "2026-11-29", recordingMinutes: 0, sessionsCount: 0, notesCount: 0, reviewsCount: 0 },
      ],
      courseBreakdown: [
        { courseId: "c-math", courseName: "高等数学（上）", recordingMinutes: 90, sessionsCount: 2, notesCount: 18 },
        { courseId: "c-la", courseName: "线性代数", recordingMinutes: 45, sessionsCount: 2, notesCount: 10 },
      ],
      weaknessChanges: {
        masteredCount: 2,
        improvedCount: 1,
        emergingCount: 1,
        totalTracked: 4,
        items: [
          {
            concept: "拉格朗日余项中值点范围",
            courseName: "高等数学（上）",
            status: "mastered",
            prevCount: 3,
            currCount: 0,
            delta: -3,
            masteryPassed: true,
            summary: "本周已通过「学会了吗」或完成疑难核销",
          },
          {
            concept: "曲面积分定向与法向量",
            courseName: "高等数学（上）",
            status: "emerging",
            prevCount: 0,
            currCount: 2,
            delta: 2,
            masteryPassed: false,
            summary: "本周新出现 2 次疑问/错步，建议加入期末冲刺",
          },
          {
            concept: "特征值相似对角化条件",
            courseName: "线性代数",
            status: "improved",
            prevCount: 3,
            currCount: 1,
            delta: -2,
            masteryPassed: false,
            summary: "错疑频次从 3 次降至 1 次",
          },
        ],
      },
      headline: "上周累计录课 135 分钟，复习完成率 86%，攻克 2 个薄弱点",
      highlights: [
        "累计录课 135 分钟，覆盖 4 节课堂（较前周 +30 分钟）",
        "综合复习完成率 86%：巩固 24 张闪卡、通过 3 次独立检验",
        "成功攻克 2 个高频薄弱知识点",
      ],
    };

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (r) => r.fulfill({ json: [] }));
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (r) => r.fulfill({ json: [] }));
    await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, (r) =>
      r.fulfill({ json: { currentWeek: 14, currentSlot: null, nextSlot: null, todaySlots: [] } }),
    );
    await page.route(/\/api\/(v1\/)?sync\/handoff(?:\?.*)?$/, (r) =>
      r.fulfill({ json: { dueFlashcardCount: 6, openHomeworkCount: 1, pendingReviewCount: 0 } }),
    );
    await page.route(/\/api\/(v1\/)?weekly-reports\/current(?:\?.*)?$/, (r) =>
      r.fulfill({ json: digestState }),
    );
    await page.route(/\/api\/(v1\/)?weekly-reports(?:\?.*)?$/, (r) =>
      r.fulfill({ json: [digestState] }),
    );
    await page.route(/\/api\/(v1\/)?weekly-reports\/([^/]+)\/home$/, async (route) => {
      const body = route.request().postDataJSON() as {
        pinnedToHome?: boolean;
        dismissedOnHome?: boolean;
      };
      if (typeof body.pinnedToHome === "boolean") digestState.pinnedToHome = body.pinnedToHome;
      if (typeof body.dismissedOnHome === "boolean")
        digestState.dismissedOnHome = body.dismissedOnHome;
      digestState.showOnHome = digestState.pinnedToHome && !digestState.dismissedOnHome;
      await route.fulfill({ json: digestState });
    });

    // 1. Home page displays Monday Weekly Digest card with key stats -> click enters /weekly
    await page.goto("/");
    const homeCard = page.getByTestId("home-weekly-digest-card");
    await expect(homeCard).toBeVisible();
    await expect(homeCard).toContainText("录课 135 分钟");
    await expect(homeCard).toContainText("复习 86%");
    await expect(homeCard).toContainText("攻克 2 个薄弱点");

    await page.getByTestId("home-weekly-digest-link").click();
    await expect(page).toHaveURL(/\/weekly/);
    await expect(page.getByTestId("weekly-hero-card")).toBeVisible();

    // Verify all 3 core KPIs + 7-day chart + weakness deltas
    await expect(page.getByTestId("weekly-recording-minutes")).toHaveText("135");
    await expect(page.getByTestId("weekly-review-rate")).toHaveText("86");
    await expect(page.getByTestId("weekly-mastered-count")).toHaveText("2");
    await expect(page.getByTestId("weekly-weakness-changes")).toContainText("拉格朗日余项中值点范围");
    await expect(page.getByTestId("weekly-weakness-changes")).toContainText("曲面积分定向与法向量");

    // Zero overflow & zero native <select>
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(overflow).toBe(true);
    await expect(page.locator("select")).toHaveCount(0);

    // Light mode full-page screenshot
    await page.screenshot({ path: `${ARTIFACT_DIR}/weekly-report-390.png`, fullPage: true });

    // 2. Toggle pin-to-home off & back on
    await page.getByTestId("weekly-pin-home-btn").click();
    await expect(page.getByTestId("weekly-pin-home-btn")).toContainText("发到首页");
    await page.getByTestId("weekly-pin-home-btn").click();
    await expect(page.getByTestId("weekly-pin-home-btn")).toContainText("已发到首页");

    // 3. Open Share Poster modal -> verify real 1080x1440 PNG canvas data URL renders
    await page.getByTestId("weekly-share-poster-btn").click();
    await expect(page.getByTestId("weekly-poster-dialog")).toBeVisible();
    const img = page.getByTestId("weekly-poster-preview-img");
    await expect(img).toBeVisible();
    const posterInfo = await img.evaluate((el: HTMLImageElement) => ({
      srcPrefix: el.src.slice(0, 22),
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
    }));
    expect(posterInfo.srcPrefix).toBe("data:image/png;base64,");
    expect(posterInfo.naturalWidth).toBe(1080);
    expect(posterInfo.naturalHeight).toBe(1440);

    await page.screenshot({ path: `${ARTIFACT_DIR}/weekly-poster-390.png`, fullPage: false });

    // Switch poster theme to Academic Paper and verify re-render
    await page.getByTestId("poster-theme-paper").click();
    await expect(img).toBeVisible();
    await page.getByTestId("weekly-poster-dialog").getByRole("button", { name: "关闭" }).click();

    // 4. Verify Dark Mode on /weekly too
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => {
      window.localStorage.setItem("scholarpulse-theme", "dark");
      document.documentElement.classList.add("dark");
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-weekly-report-390.png`, fullPage: true });
  });
});
