import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Exam Sprint Mode (期末冲刺模式)", () => {
  test("390px flow: /tools -> /sprint, create plan, check off task, inline mastery check auto-checkoff, and regenerate", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const today = new Date();
    const fmt = (offset: number) => {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`;
    };

    const courses = [
      {
        id: "course-math",
        name: "高等数学（上）",
        code: "MATH101",
        term: "2026秋",
        disciplineCategory: "science",
        isArchived: false,
      },
      {
        id: "course-la",
        name: "线性代数",
        code: "MATH102",
        term: "2026秋",
        disciplineCategory: "science",
        isArchived: false,
      },
    ];

    interface MockTask {
      id: string;
      kind: "mastery" | "flashcard" | "homework" | "notes";
      title: string;
      subtitle: string;
      estimatedMin: number;
      done: boolean;
      completedAt: string | null;
      conceptLabel: string | null;
      sourceProblemMd: string | null;
      route: string;
      courseId: string | null;
      sessionId: string | null;
    }

    interface MockDay {
      dayIndex: number;
      date: string;
      phase: string;
      focusLabel: string;
      estimatedMinutes: number;
      tasks: MockTask[];
    }

    interface MockSprint {
      id: string;
      courseId: string | null;
      courseName: string;
      title: string;
      examDate: string;
      daysLeft: number;
      targetScore: number;
      dailyMinutes: number;
      status: string;
      totalTasks: number;
      completedTasks: number;
      progressPct: number;
      readinessScore: number;
      highPriorityWeakCount: number;
      dueFlashcards: number;
      openHomeworkCount: number;
      todayPlan: MockDay | null;
      days: MockDay[];
      weakPoints: Array<{
        concept: string;
        severityScore: number;
        priority: string;
        doubtCount: number;
        correctionCount: number;
        masteryFailCount: number;
        courseId: string | null;
        recommendedAction: string;
      }>;
    }

    let sprints: MockSprint[] = [];

    const recalc = (sp: MockSprint): MockSprint => {
      const total = sp.days.reduce((acc, d) => acc + d.tasks.length, 0);
      const completed = sp.days.reduce(
        (acc, d) => acc + d.tasks.filter((t) => t.done).length,
        0,
      );
      const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0;
      const readinessScore = Math.min(100, Math.round(progressPct * 0.5 + 32));
      return {
        ...sp,
        totalTasks: total,
        completedTasks: completed,
        progressPct,
        readinessScore,
        todayPlan: sp.days[0] ?? null,
      };
    };

    const buildMockSprint = (
      courseId: string | null,
      examDate: string,
      dailyMinutes: number,
      targetScore: number,
      title?: string,
    ): MockSprint => {
      const courseName =
        courses.find((c) => c.id === courseId)?.name ?? "全科期末冲刺";
      const days: MockDay[] = [
        {
          dayIndex: 1,
          date: fmt(0),
          phase: "薄弱点攻坚",
          focusLabel: "优先攻克高频错步与课堂疑问点",
          estimatedMinutes: 55,
          tasks: [
            {
              id: "task-mastery-1",
              kind: "mastery",
              title: "攻坚薄弱点：拉格朗日余项与中值点估计",
              subtitle: "隐藏提示独立完成一道同构变式题，核验是否真正掌握",
              estimatedMin: 20,
              done: false,
              completedAt: null,
              conceptLabel: "拉格朗日余项",
              sourceProblemMd:
                "写出 $f(x)=e^x$ 在 $x=0$ 处带拉格朗日余项的 $n$ 阶麦克劳林公式，并估计 $|R_3(0.5)|$ 上界。",
              route: "/review",
              courseId,
              sessionId: "sess-1",
            },
            {
              id: "task-fc-1",
              kind: "flashcard",
              title: "清空 12 张到期闪卡",
              subtitle: "按 SM-2 遗忘曲线完成主动回忆与评分",
              estimatedMin: 15,
              done: false,
              completedAt: null,
              conceptLabel: null,
              sourceProblemMd: null,
              route: "/review",
              courseId,
              sessionId: null,
            },
            {
              id: "task-hw-1",
              kind: "homework",
              title: "清零作业：第 3 章泰勒展开综合习题",
              subtitle: `${courseName} · 结清待交习题并复盘错步`,
              estimatedMin: 20,
              done: false,
              completedAt: null,
              conceptLabel: "第 3 章泰勒展开综合习题",
              sourceProblemMd: "用泰勒展开求极限 $\\lim_{x\\to 0}\\frac{\\sin x - x}{x^3}$。",
              route: "/homework",
              courseId,
              sessionId: null,
            },
          ],
        },
        {
          dayIndex: 2,
          date: fmt(1),
          phase: "全真强化",
          focusLabel: "独立变式拉练与限时推导训练",
          estimatedMinutes: 40,
          tasks: [
            {
              id: "task-d2-1",
              kind: "notes",
              title: "核对低置信公式：洛必达法则适用条件",
              subtitle: "来自《微分中值定理与导数应用》· 回听原声确认无误",
              estimatedMin: 20,
              done: false,
              completedAt: null,
              conceptLabel: "洛必达法则",
              sourceProblemMd: null,
              route: "/session?id=sess-1",
              courseId,
              sessionId: "sess-1",
            },
            {
              id: "task-d2-2",
              kind: "flashcard",
              title: "巩固 10 张高频知识闪卡",
              subtitle: "强化常见等价无穷小替换边界条件",
              estimatedMin: 20,
              done: false,
              completedAt: null,
              conceptLabel: null,
              sourceProblemMd: null,
              route: "/review",
              courseId,
              sessionId: null,
            },
          ],
        },
        {
          dayIndex: 3,
          date: fmt(6),
          phase: "考前保温",
          focusLabel: "轻量回顾核心公式与易错清单，保持手感",
          estimatedMinutes: 30,
          tasks: [
            {
              id: "task-d3-1",
              kind: "notes",
              title: `考前 15 分钟速览《${courseName}》公式与错题本`,
              subtitle: "只看核心定理、易错条件与术语词库，保持最佳状态",
              estimatedMin: 15,
              done: false,
              completedAt: null,
              conceptLabel: null,
              sourceProblemMd: null,
              route: "/analytics",
              courseId,
              sessionId: null,
            },
          ],
        },
      ];

      return recalc({
        id: "sprint-math-1",
        courseId,
        courseName,
        title: title || `${courseName}期末冲刺`,
        examDate,
        daysLeft: 7,
        targetScore,
        dailyMinutes,
        status: "active",
        totalTasks: 0,
        completedTasks: 0,
        progressPct: 0,
        readinessScore: 32,
        highPriorityWeakCount: 2,
        dueFlashcards: 12,
        openHomeworkCount: 1,
        todayPlan: days[0],
        days,
        weakPoints: [
          {
            concept: "拉格朗日余项中值点范围",
            severityScore: 86,
            priority: "high",
            doubtCount: 3,
            correctionCount: 2,
            masteryFailCount: 1,
            courseId,
            recommendedAction: "建议用「学会了吗」做一道独立变式题核验",
          },
          {
            concept: "佩亚诺余项阶数对齐",
            severityScore: 68,
            priority: "medium",
            doubtCount: 1,
            correctionCount: 2,
            masteryFailCount: 0,
            courseId,
            recommendedAction: "复盘加减运算中截断阶数规则",
          },
        ],
      });
    };

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: courses });
    });

    await page.route(/\/api\/(v1\/)?sprints(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as {
          courseId?: string | null;
          examDate?: string;
          dailyMinutes?: number;
          targetScore?: number;
          title?: string;
        };
        const created = buildMockSprint(
          body.courseId ?? null,
          body.examDate ?? fmt(7),
          body.dailyMinutes ?? 60,
          body.targetScore ?? 90,
          body.title,
        );
        sprints = [created, ...sprints];
        await route.fulfill({ status: 201, json: created });
        return;
      }
      await route.fulfill({ json: sprints });
    });

    await page.route(
      /\/api\/(v1\/)?sprints\/([^/]+)\/tasks\/([^/]+)$/,
      async (route) => {
        const url = route.request().url();
        const match = url.match(/\/sprints\/([^/]+)\/tasks\/([^/?]+)/);
        const sprintId = match?.[1];
        const taskId = match?.[2];
        const body = route.request().postDataJSON() as { done?: boolean };
        sprints = sprints.map((sp) => {
          if (sp.id !== sprintId) return sp;
          const nextDays = sp.days.map((d) => ({
            ...d,
            tasks: d.tasks.map((t) =>
              t.id === taskId
                ? {
                    ...t,
                    done: Boolean(body.done),
                    completedAt: body.done ? new Date().toISOString() : null,
                  }
                : t,
            ),
          }));
          return recalc({ ...sp, days: nextDays });
        });
        const updated = sprints.find((s) => s.id === sprintId);
        await route.fulfill({ json: updated });
      },
    );

    await page.route(/\/api\/(v1\/)?sprints\/([^/]+)\/regenerate$/, async (route) => {
      const match = route.request().url().match(/\/sprints\/([^/]+)\/regenerate/);
      const sprintId = match?.[1];
      const current = sprints.find((s) => s.id === sprintId);
      await route.fulfill({ json: current });
    });

    await page.route(/\/api\/(v1\/)?tutor\/mastery\/generate$/, async (route) => {
      await route.fulfill({
        json: {
          id: "mc-sprint-1",
          courseId: "course-math",
          sessionId: "sess-1",
          conceptLabel: "拉格朗日余项",
          variantQuestionMd:
            "请独立写出 $\\cos x$ 在 $x=0$ 处带拉格朗日余项的 $4$ 阶麦克劳林展开，并说明中值点 $\\xi$ 的取值区间。",
          status: "pending",
          score: 0,
          feedbackMd: "",
          errorTags: [],
          createdFlashcardId: null,
          referenceAnswerMd: null,
        },
      });
    });

    await page.route(/\/api\/(v1\/)?tutor\/mastery\/mc-sprint-1\/submit$/, async (route) => {
      await route.fulfill({
        json: {
          id: "mc-sprint-1",
          courseId: "course-math",
          sessionId: "sess-1",
          conceptLabel: "拉格朗日余项",
          variantQuestionMd:
            "请独立写出 $\\cos x$ 在 $x=0$ 处带拉格朗日余项的 $4$ 阶麦克劳林展开，并说明中值点 $\\xi$ 的取值区间。",
          status: "mastered",
          score: 96,
          feedbackMd: "推导严谨，余项阶数与中值点区间 $\\xi \\in (0, x)$ 均准确无误！",
          errorTags: [],
          createdFlashcardId: null,
          referenceAnswerMd:
            "$\\cos x = 1 - \\frac{x^2}{2!} + \\frac{x^4}{4!} - \\frac{\\sin \\xi}{5!} x^5$，$\\xi$ 介于 $0$ 与 $x$ 之间。",
        },
      });
    });

    // 1. Enter from /tools -> 期末冲刺
    await page.goto("/tools");
    await expect(page.getByTestId("tools-item-sprint")).toBeVisible();
    await page.getByTestId("tools-item-sprint").click();
    await expect(page).toHaveURL(/\/sprint/);
    await expect(page.getByTestId("sprint-empty-hero")).toBeVisible();

    // Zero native <select> and zero horizontal overflow
    await expect(page.locator("select")).toHaveCount(0);

    // 2. Create a sprint plan for 高等数学（上）
    await page.getByTestId("sprint-course-pill-course-math").click();
    await page.getByTestId("sprint-exam-date-input").fill(fmt(7));
    await page.getByTestId("sprint-create-submit").click();

    await expect(page.getByTestId("sprint-hero-card")).toBeVisible();
    await expect(page.getByTestId("sprint-hero-card")).toContainText("高等数学（上）期末冲刺");
    await expect(page.getByTestId("sprint-countdown-badge")).toContainText("7");
    await expect(page.getByTestId("sprint-progress-fraction")).toHaveText("0/6");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(overflow).toBe(true);
    await expect(page.locator("select")).toHaveCount(0);

    // Capture full-page mobile screenshot for visual inspection
    await page.screenshot({ path: `${ARTIFACT_DIR}/exam-sprint-390.png`, fullPage: true });

    // 3. Check touch target >= 32px & toggle flashcard task
    const toggleBtn = page.getByTestId("sprint-task-toggle-task-fc-1");
    const box = await toggleBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(32);
    expect(box!.height).toBeGreaterThanOrEqual(32);

    await toggleBtn.click();
    await expect(page.getByTestId("sprint-progress-fraction")).toHaveText("1/6");

    // 4. Open inline 「学会了吗」 mastery check modal from task -> pass -> auto checkoff!
    await page.getByTestId("sprint-task-mastery-task-mastery-1").click();
    await expect(page.getByTestId("sprint-mastery-dialog")).toBeVisible();
    await page.getByTestId("mastery-start-btn").click();
    await expect(page.getByTestId("mastery-variant-question")).toBeVisible();
    await page
      .getByTestId("mastery-answer-input")
      .fill("cos x = 1 - x^2/2! + x^4/4! - sin(xi) * x^5 / 5!, xi in (0, x)");
    await page.getByTestId("mastery-submit-btn").click();
    await expect(page.getByTestId("mastery-verdict")).toContainText("已真正独立掌握");

    // Close dialog & verify task was auto-checked off (2/6)
    await page.getByTestId("sprint-mastery-dialog").getByRole("button", { name: "关闭" }).click();
    await expect(page.getByTestId("sprint-progress-fraction")).toHaveText("2/6");

    // 5. Regenerate sprint plan -> toast confirms progress preserved
    await page.getByTestId("sprint-regenerate-btn").click();
    await expect(page.getByTestId("sprint-toast")).toContainText("已完成打卡均已保留");

    // 6. Verify Day 2 pill switches task list
    await page.getByTestId("sprint-day-pill-2").click();
    await expect(page.getByTestId("sprint-day-tasks")).toContainText("洛必达法则适用条件");
  });
});
