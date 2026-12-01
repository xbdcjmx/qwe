import { expect, test, type Page } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

async function assertDarkModeHealthy(page: Page) {
  const info = await page.evaluate(() => {
    const html = document.documentElement;
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const match = bodyBg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    const maxChannel = match
      ? Math.max(Number(match[1]), Number(match[2]), Number(match[3]))
      : 255;
    const overflow = html.scrollWidth <= html.clientWidth + 2;
    return {
      isDark: html.classList.contains("dark"),
      bodyBg,
      maxChannel,
      overflow,
      selectCount: document.querySelectorAll("select").length,
    };
  });
  expect(info.isDark).toBe(true);
  expect(info.maxChannel).toBeLessThan(48);
  expect(info.overflow).toBe(true);
  expect(info.selectCount).toBe(0);
}

test.describe("Dark Mode Visual Audit & Horizontal Scroll Fade Masks (390px)", () => {
  test("systematically verifies dark mode across Home, Tools, Archive, Sprint, Reminders, and Unified Search", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("scholarpulse-theme", "dark");
        window.localStorage.setItem("sp-theme", "dark");
      } catch {
        // Ignore
      }
    });

    const today = new Date();
    const fmt = (offset: number) => {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`;
    };

    const courses = [
      { id: "c-math", name: "高等数学（上）", code: "MATH101", term: "2026秋", disciplineCategory: "science", isArchived: false },
      { id: "c-la", name: "线性代数", code: "MATH102", term: "2026秋", disciplineCategory: "science", isArchived: false },
      { id: "c-prob", name: "概率论与数理统计", code: "MATH201", term: "2026秋", disciplineCategory: "science", isArchived: false },
      { id: "c-phy", name: "大学物理", code: "PHY101", term: "2026秋", disciplineCategory: "science", isArchived: false },
    ];

    // Mock core APIs across all 6 screens
    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (r) => r.fulfill({ json: courses }));
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: [
          {
            id: "sess-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            title: "泰勒展开与拉格朗日余项",
            sessionMode: "lecture",
            status: "compiled",
            noteBlockCount: 14,
            needsReviewCount: 2,
            startedAt: "2026-11-28T01:00:00Z",
          },
          {
            id: "sess-2",
            courseId: "c-la",
            courseName: "线性代数",
            title: "特征值与相似对角化",
            sessionMode: "lecture",
            status: "compiled",
            noteBlockCount: 9,
            needsReviewCount: 0,
            startedAt: "2026-11-27T06:00:00Z",
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          currentWeek: 14,
          currentSlot: null,
          nextSlot: {
            id: "slot-1",
            courseId: "c-la",
            courseName: "线性代数",
            startPeriod: 3,
            endPeriod: 4,
            location: "主楼 A-204",
          },
          minutesToNext: 35,
          todaySlots: [{ id: "slot-1" }, { id: "slot-2" }],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sync\/handoff(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          dueFlashcardCount: 12,
          openHomeworkCount: 3,
          pendingReviewCount: 2,
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?archive\/vault(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          summary: {
            archivedCoursesCount: 3,
            archivedSemestersCount: 1,
            totalSessions: 24,
            totalNotes: 148,
            totalFlashcards: 86,
            totalHomework: 12,
            totalCourseware: 15,
            totalTerms: 42,
          },
          semesters: [
            {
              semesterId: "sem-2025-fall",
              semesterName: "2025-2026 第一学期",
              isSemesterArchived: true,
              archivedAt: "2026-01-20T00:00:00Z",
              courses: [
                {
                  id: "c-old-1",
                  name: "微积分基础",
                  disciplineCategory: "science",
                  isArchived: true,
                  archivedSemester: "2025-2026 第一学期",
                  sessionCount: 12,
                  noteCount: 68,
                  flashcardCount: 40,
                  homeworkCount: 6,
                  coursewareCount: 8,
                  termCount: 18,
                  recentSessions: [],
                },
                {
                  id: "c-old-2",
                  name: "计算机导论",
                  disciplineCategory: "engineering",
                  isArchived: true,
                  archivedSemester: "2025-2026 第一学期",
                  sessionCount: 8,
                  noteCount: 52,
                  flashcardCount: 28,
                  homeworkCount: 4,
                  coursewareCount: 5,
                  termCount: 15,
                  recentSessions: [],
                },
                {
                  id: "c-old-3",
                  name: "大学英语（一）",
                  disciplineCategory: "humanities",
                  isArchived: true,
                  archivedSemester: "2025-2026 第一学期",
                  sessionCount: 4,
                  noteCount: 28,
                  flashcardCount: 18,
                  homeworkCount: 2,
                  coursewareCount: 2,
                  termCount: 9,
                  recentSessions: [],
                },
              ],
            },
          ],
          activeSemesters: [],
          activeCourses: [],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?sprints(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: [
          {
            id: "sprint-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            title: "高等数学（上）期末冲刺",
            examDate: fmt(7),
            daysLeft: 7,
            targetScore: 90,
            dailyMinutes: 60,
            status: "active",
            totalTasks: 6,
            completedTasks: 2,
            progressPct: 33,
            readinessScore: 54,
            highPriorityWeakCount: 2,
            dueFlashcards: 12,
            openHomeworkCount: 1,
            todayPlan: null,
            days: [
              {
                dayIndex: 1,
                date: fmt(0),
                phase: "薄弱点攻坚",
                focusLabel: "优先攻克高频错步与课堂疑问点",
                estimatedMinutes: 55,
                tasks: [
                  {
                    id: "t-1",
                    kind: "mastery",
                    title: "攻坚薄弱点：拉格朗日余项与中值点估计",
                    subtitle: "隐藏提示独立完成一道同构变式题，核验是否真正掌握",
                    estimatedMin: 20,
                    done: false,
                    completedAt: null,
                    conceptLabel: "拉格朗日余项",
                    sourceProblemMd: "写出 $e^x$ 的 3 阶带拉格朗日余项麦克劳林展开。",
                    route: "/review",
                    courseId: "c-math",
                    sessionId: "sess-1",
                  },
                  {
                    id: "t-2",
                    kind: "flashcard",
                    title: "清空 12 张到期闪卡",
                    subtitle: "按 SM-2 遗忘曲线完成主动回忆与评分",
                    estimatedMin: 15,
                    done: true,
                    completedAt: "2026-11-28T01:30:00Z",
                    conceptLabel: null,
                    sourceProblemMd: null,
                    route: "/review",
                    courseId: "c-math",
                    sessionId: null,
                  },
                ],
              },
              { dayIndex: 2, date: fmt(1), phase: "全真强化", focusLabel: "限时推导拉练", estimatedMinutes: 45, tasks: [] },
              { dayIndex: 3, date: fmt(2), phase: "全真强化", focusLabel: "综合题巩固", estimatedMinutes: 45, tasks: [] },
              { dayIndex: 4, date: fmt(6), phase: "考前保温", focusLabel: "核心公式速览", estimatedMinutes: 25, tasks: [] },
            ],
            weakPoints: [
              {
                concept: "拉格朗日余项中值点范围",
                severityScore: 86,
                priority: "high",
                doubtCount: 3,
                correctionCount: 2,
                masteryFailCount: 1,
                courseId: "c-math",
                recommendedAction: "隐藏提示完成独立变式题",
              },
            ],
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?settings\/reminders(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          enabled: true,
          classReminderEnabled: true,
          classLeadMinutes: 15,
          homeworkReminderEnabled: true,
          homeworkLeadHours: 12,
          reviewReminderEnabled: true,
          reviewDailyTime: "20:30",
          quietHoursEnabled: false,
          quietStart: "23:00",
          quietEnd: "07:00",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?reminders\/feed(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          preferences: {
            enabled: true,
            classReminderEnabled: true,
            classLeadMinutes: 15,
            homeworkReminderEnabled: true,
            homeworkLeadHours: 12,
            reviewReminderEnabled: true,
            reviewDailyTime: "20:30",
            quietHoursEnabled: false,
            quietStart: "23:00",
            quietEnd: "07:00",
          },
          widgetSnapshot: {
            weekLabel: "周六 · 第14周",
            status: "upcoming",
            headline: "下节 · 线性代数",
            subline: "10:00-11:40 · 主楼 A-204",
            countdownLabel: "35 分钟后",
            primaryRoute: "/capture",
            dueFlashcardCount: 12,
            openHomeworkCount: 3,
            pendingReviewCount: 2,
            todayClassCount: 3,
            updatedAt: "2026-11-28T09:30:00+08:00",
          },
          reminders: [
            {
              id: "r1",
              kind: "class",
              title: "即将上课 · 线性代数",
              body: "15 分钟后上课（10:00-11:40） · 主楼 A-204",
              triggerAtMs: Date.now() + 900000,
              triggerAtIso: new Date(Date.now() + 900000).toISOString(),
              courseName: "线性代数",
              route: "/capture",
            },
            {
              id: "r2",
              kind: "homework",
              title: "作业截止提醒 · 概率论",
              body: "「第 5 章贝叶斯习题」将于明晚 22:00 截止",
              triggerAtMs: Date.now() + 7200000,
              triggerAtIso: new Date(Date.now() + 7200000).toISOString(),
              courseName: "概率论",
              route: "/homework",
            },
          ],
          generatedAt: new Date().toISOString(),
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?search\/unified(?:\?.*)?$/, (r) =>
      r.fulfill({
        json: {
          query: "拉格朗日",
          total: 5,
          counts: { notes: 1, courseware: 1, audio: 1, flashcards: 1, terms: 1 },
          groups: {
            notes: [
              {
                id: "n1",
                type: "notes",
                noteId: "n1",
                sessionId: "sess-1",
                sessionTitle: "泰勒展开与拉格朗日余项",
                courseId: "c-math",
                courseName: "高等数学（上）",
                isArchived: false,
                blockType: "formula",
                title: "拉格朗日余项误差估计",
                snippet: "带拉格朗日余项的 n 阶泰勒公式用于估计截断误差上界。",
                confidenceScore: 0.96,
                needsReview: false,
              },
            ],
            courseware: [
              {
                id: "cw1",
                type: "courseware",
                coursewareId: "cw1",
                title: "第 3 章 微分中值定理与泰勒展开",
                fileName: "ch3.pdf",
                fileType: "pdf",
                pageCount: 28,
                matchedPage: 2,
                courseId: "c-math",
                courseName: "高等数学（上）",
                isArchived: false,
                snippet: "…通过柯西中值定理反复求导可以得到拉格朗日余项的精确表达式…",
              },
            ],
            audio: [
              {
                id: "a1",
                type: "audio",
                segmentId: "a1",
                sessionId: "sess-1",
                sessionTitle: "泰勒展开与拉格朗日余项",
                courseId: "c-math",
                courseName: "高等数学（上）",
                isArchived: false,
                startMs: 255000,
                endMs: 271000,
                speakerLabel: "主讲教师",
                snippet: "期末压轴题经常考拉格朗日余项里中值点的取值区间。",
                confidence: 0.94,
              },
            ],
            flashcards: [
              {
                id: "f1",
                type: "flashcards",
                cardId: "f1",
                sessionId: "sess-1",
                courseId: "c-math",
                courseName: "高等数学（上）",
                isArchived: false,
                frontMd: "拉格朗日余项中的中值点 $\\xi$ 位于什么区间？",
                backMd: "$\\xi$ 严格介于展开中心 $x_0$ 与 $x$ 之间。",
                snippet: "拉格朗日余项中值点区间",
                tags: [],
                repetitions: 1,
                dueNow: true,
              },
            ],
            terms: [
              {
                id: "tm1",
                type: "terms",
                termId: "tm1",
                courseId: "c-math",
                courseName: "高等数学（上）",
                isArchived: false,
                canonicalTerm: "拉格朗日余项",
                aliases: ["Lagrange Remainder"],
                definitionMd: "泰勒公式中以中间点高阶导数给出的定量截断误差项。",
                snippet: "泰勒公式中以中间点高阶导数给出的定量截断误差项。",
                hitCount: 5,
                source: "correction",
              },
            ],
          },
        },
      }),
    );

    // 1. Dark Home (Study Pulse card gradient + stat tiles + course strip fade + recent sessions)
    await page.goto("/");
    await expect(page.getByTestId("home-study-pulse")).toBeVisible();
    await expect(page.getByText("下节 · 线性代数")).toBeVisible();
    await expect(page.getByText("泰勒展开与拉格朗日余项")).toBeVisible();
    await expect(page.getByTestId("home-course-pills").locator("..")).toHaveAttribute(
      "data-fade-right",
      "true",
    );
    await assertDarkModeHealthy(page);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-home-390.png`, fullPage: true });

    // 2. Dark Tools Center + VERIFY right scroll-fade mask on category pills!
    await page.goto("/tools");
    const toolsPills = page.getByTestId("tools-category-pills");
    await expect(toolsPills).toBeVisible();
    await expect(toolsPills.locator("..")).toHaveAttribute("data-fade-right", "true");
    await assertDarkModeHealthy(page);
    const toolsMask = await toolsPills.evaluate((el) => {
      const st = getComputedStyle(el);
      return st.maskImage || st.webkitMaskImage || "";
    });
    expect(toolsMask).toContain("linear-gradient");
    expect(toolsMask).toMatch(/transparent|rgba\(0,\s*0,\s*0,\s*0\)/);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-tools-390.png`, fullPage: true });

    // 3. Dark Archive Vault (summary stats strip + 3-col directory)
    await page.goto("/archive");
    await expect(page.getByTestId("archive-summary-metrics")).toBeVisible();
    await expect(page.getByText("微积分基础")).toBeVisible();
    await assertDarkModeHealthy(page);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-archive-390.png`, fullPage: true });

    // 4. Dark Exam Sprint (readiness bar, KPI boxes, day pills fade, mastery dialog)
    await page.goto("/sprint");
    await expect(page.getByTestId("sprint-hero-card")).toBeVisible();
    await expect(page.getByTestId("sprint-day-pills").locator("..")).toHaveAttribute(
      "data-fade-right",
      "true",
    );
    await assertDarkModeHealthy(page);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-sprint-390.png`, fullPage: true });

    // Open inline 「学会了吗」 dialog to verify MasteryCheckCard dark styling too!
    await page.getByTestId("sprint-task-mastery-t-1").click();
    await expect(page.getByTestId("sprint-mastery-dialog")).toBeVisible();
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-sprint-mastery-390.png`, fullPage: false });
    await page.getByTestId("sprint-mastery-dialog").getByRole("button", { name: "关闭" }).click();

    // 5. Dark Reminders & Android Widget Preview
    await page.goto("/settings/reminders");
    await expect(page.getByTestId("widget-live-preview")).toBeVisible();
    await expect(page.getByText("即将上课 · 线性代数")).toBeVisible();
    await assertDarkModeHealthy(page);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-reminders-390.png`, fullPage: true });

    // 6. Dark Unified Global Search + VERIFY right scroll-fade mask on 5-type pills!
    await page.goto("/search?q=%E6%8B%89%E6%A0%BC%E6%9C%97%E6%97%A5");
    await expect(page.getByTestId("unified-group-terms")).toBeVisible();
    await expect(page.getByTestId("unified-search-tabs").locator("..")).toHaveAttribute(
      "data-fade-right",
      "true",
    );
    await assertDarkModeHealthy(page);
    const searchMask = await page.getByTestId("unified-search-tabs").evaluate((el) => {
      const st = getComputedStyle(el);
      return st.maskImage || st.webkitMaskImage || "";
    });
    expect(searchMask).toContain("linear-gradient");
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-search-390.png`, fullPage: true });
  });
});
