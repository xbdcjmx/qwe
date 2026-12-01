import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Home Compact + Learning Tools Center + Archive Vault", () => {
  test("Home study pulse card + single-row 5-slot dock + /tools customizable pinned bar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          currentWeek: 14,
          dayOfWeek: 6,
          nowTime: "10:15",
          currentSlot: null,
          nextSlot: {
            id: "slot-next-1",
            courseId: "c-la",
            courseName: "线性代数",
            dayOfWeek: 6,
            startPeriod: 3,
            endPeriod: 4,
            startWeek: 1,
            endWeek: 18,
            location: "主楼 A-204",
            teacher: "陈教授",
          },
          minutesToNext: 35,
          todaySlots: [
            {
              id: "slot-next-1",
              courseId: "c-la",
              courseName: "线性代数",
              dayOfWeek: 6,
              startPeriod: 3,
              endPeriod: 4,
              startWeek: 1,
              endWeek: 18,
              location: "主楼 A-204",
            },
          ],
        },
      }),
    );

    await page.route(/\/api\/(v1\/)?sync\/handoff(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          userId: "u-1",
          sessionId: "s-la-1",
          dueFlashcardCount: 12,
          openHomeworkCount: 3,
          pendingReviewCount: 2,
          cursorMs: 0,
          lastSyncSeq: 1,
        },
      }),
    );

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          { id: "c-la", name: "线性代数", createdAt: "2026-09-01T00:00:00Z" },
          { id: "c-prob", name: "概率论", createdAt: "2026-09-02T00:00:00Z" },
        ],
      }),
    );

    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "s-la-1",
            courseId: "c-la",
            courseName: "线性代数",
            title: "特征值与特征向量推导",
            startedAt: "2026-11-27T08:00:00Z",
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "lecture",
            audioSegmentCount: 12,
            visualSnapshotCount: 3,
            noteBlockCount: 14,
            needsReviewCount: 2,
            durationMs: 2700000,
            createdAt: "2026-11-27T08:00:00Z",
          },
          {
            id: "s-meet-1",
            courseId: "c-la",
            courseName: "小组研讨",
            title: "第 14 周实验进度同步",
            startedAt: "2026-11-26T14:00:00Z",
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "meeting",
            audioSegmentCount: 8,
            visualSnapshotCount: 0,
            noteBlockCount: 6,
            needsReviewCount: 0,
            durationMs: 1800000,
            createdAt: "2026-11-26T14:00:00Z",
          },
          {
            id: "s-prob-1",
            courseId: "c-prob",
            courseName: "概率论",
            title: "贝叶斯公式与条件期望",
            startedAt: "2026-11-25T10:00:00Z",
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "lecture",
            audioSegmentCount: 10,
            visualSnapshotCount: 2,
            noteBlockCount: 12,
            needsReviewCount: 0,
            durationMs: 2400000,
            createdAt: "2026-11-25T10:00:00Z",
          },
        ],
      }),
    );

    await page.goto("/");
    await expect(page.getByTestId("home-top-bar")).toContainText("第14周");

    // 课余时段自动展示「今日学习脉搏」紧凑卡，消灭空白
    const pulse = page.getByTestId("home-study-pulse");
    await expect(pulse).toBeVisible();
    await expect(pulse).toContainText("下节 · 线性代数");
    await expect(page.getByTestId("home-pulse-review")).toContainText("12");
    await expect(page.getByTestId("home-pulse-homework")).toContainText("3");
    await expect(page.getByTestId("home-pulse-pending")).toContainText("2");

    // 单排 5 格（4 个默认常用 + 第 5 格固定「更多」）严格齐平在单行
    const grid = page.getByTestId("home-tools-grid");
    const tiles = grid.locator("button");
    await expect(tiles).toHaveCount(5);
    const boxes = await tiles.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { y: Math.round(r.y), h: Math.round(r.height) };
      }),
    );
    for (const b of boxes) {
      expect(Math.abs(b.y - boxes[0].y)).toBeLessThanOrEqual(2);
      expect(Math.abs(b.h - boxes[0].h)).toBeLessThanOrEqual(3);
    }

    // 验证图标浅色圆角底板真实渲染（非透明）
    const reviewIconBg = await page
      .getByTestId("home-tool-review")
      .locator("span")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(reviewIconBg).not.toBe("rgba(0, 0, 0, 0)");
    expect(reviewIconBg).not.toBe("transparent");

    // 静止态下最近记录不展示常驻删除图标，右键/长按弹出操作抽屉
    await expect(page.getByTestId("home-session-delete")).toHaveCount(0);
    await page.getByTestId("home-session-row-s-la-1").click({ button: "right" });
    await expect(page.getByTestId("home-session-action-sheet")).toBeVisible();
    await expect(page.getByTestId("home-session-sheet-delete")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("home-session-action-sheet")).toHaveCount(0);

    // 首屏（844px 高）直接露出最近记录
    const firstSessionTitle = page.getByText("特征值与特征向量推导");
    await expect(firstSessionTitle).toBeVisible();
    const firstBox = await firstSessionTitle.boundingBox();
    expect(firstBox).not.toBeNull();
    expect((firstBox?.y ?? 999) < 760).toBe(true);

    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(homeOverflow).toBe(true);
    await page.screenshot({ path: `${ARTIFACT_DIR}/home-compact-390.png` });

    // 点击「更多」进入 /tools 学习工具中心
    await page.getByTestId("home-tool-more").click();
    await expect(page).toHaveURL(/\/tools/);
    await expect(page.getByTestId("tools-center-page")).toBeVisible();
    await expect(page.getByTestId("tools-section-capture")).toBeVisible();
    await expect(page.getByTestId("tools-section-knowledge")).toBeVisible();
    await expect(page.getByTestId("tools-section-review")).toBeVisible();
    await expect(page.getByTestId("tools-section-archive")).toBeVisible();
    await expect(page.locator("select")).toHaveCount(0);

    const toolsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(toolsOverflow).toBe(true);
    await page.screenshot({ path: `${ARTIFACT_DIR}/tools-center-390.png`, fullPage: true });

    // 搜索过滤：搜「归档」只命中归档库
    await page.getByTestId("tools-search-input").fill("归档");
    await expect(page.getByTestId("tools-item-archive")).toBeVisible();
    await expect(page.getByTestId("tools-item-meetings")).toHaveCount(0);
    await page.getByTestId("tools-search-input").fill("");

    // 自定义首页常用：检查编辑态 − / ← / → 触控热区 >= 32px，移除「拍板书」并固定「归档库」
    await page.getByTestId("tools-edit-toggle").click();
    for (const tid of [
      "tools-unpin-board-photo",
      "tools-move-left-courseware",
      "tools-move-right-courseware",
    ]) {
      const box = await page.getByTestId(tid).boundingBox();
      expect(box).not.toBeNull();
      expect(Math.round(box!.width)).toBeGreaterThanOrEqual(32);
      expect(Math.round(box!.height)).toBeGreaterThanOrEqual(32);
    }
    await page.screenshot({ path: `${ARTIFACT_DIR}/tools-edit-390.png` });
    await page.getByTestId("tools-unpin-board-photo").click();
    await page.getByTestId("tools-item-archive").click();
    await expect(page.getByTestId("tools-pinned-item-archive")).toBeVisible();
    await page.getByTestId("tools-edit-done").click();

    await page.goto("/");
    await expect(page.getByTestId("home-tool-archive")).toBeVisible();
    await expect(page.getByTestId("home-tool-more")).toBeVisible();

    // 恢复默认常用，避免污染后续用例
    await page.goto("/tools");
    await page.getByTestId("tools-edit-toggle").click();
    await page.getByTestId("tools-reset-default").click();
    await page.getByTestId("tools-edit-done").click();
  });

  test("mobile archive vault icon-grid directory: archive semester/course, deep browse, search, restore", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let springArchived = false;
    let electiveArchived = false;

    const buildVaultPayload = (q = "") => {
      const needle = q.trim().toLowerCase();
      const physCourse = {
        id: "c-phys",
        name: "大学物理（下）",
        code: "PHY202",
        term: "2025-2026 春",
        disciplineCategory: "science",
        isArchived: springArchived,
        archivedAt: springArchived ? "2026-11-28T01:00:00Z" : null,
        archivedSemester: "2025-2026 春",
        sessionCount: 6,
        noteCount: 28,
        flashcardCount: 15,
        homeworkCount: 3,
        coursewareCount: 4,
        termCount: 12,
        recentSessions: [
          {
            id: "sess-phys-1",
            title: "麦克斯韦方程组与电磁波",
            startedAt: "2026-06-12T08:00:00Z",
          },
        ],
      };

      const electiveCourse = {
        id: "c-elective",
        name: "数字图像处理",
        code: "CS318",
        term: "2025-2026 春",
        disciplineCategory: "engineering",
        isArchived: electiveArchived,
        archivedAt: electiveArchived ? "2026-11-28T01:05:00Z" : null,
        archivedSemester: "2025-2026 春",
        sessionCount: 4,
        noteCount: 16,
        flashcardCount: 9,
        homeworkCount: 1,
        coursewareCount: 2,
        termCount: 6,
        recentSessions: [
          {
            id: "sess-dip-1",
            title: "频域滤波与傅里叶谱",
            startedAt: "2026-06-10T14:00:00Z",
          },
        ],
      };

      const activeFallCourse = {
        id: "c-ml",
        name: "机器学习导论",
        code: "AI401",
        term: "2026-2027 秋",
        disciplineCategory: "engineering",
        isArchived: false,
        archivedAt: null,
        archivedSemester: "2026-2027 秋",
        sessionCount: 3,
        noteCount: 11,
        flashcardCount: 7,
        homeworkCount: 2,
        coursewareCount: 2,
        termCount: 5,
        recentSessions: [],
      };

      const allCourses = [physCourse, electiveCourse, activeFallCourse];
      const archivedCourses = allCourses.filter((c) => c.isArchived);
      const activeCourses = allCourses
        .filter((c) => !c.isArchived)
        .filter(
          (c) =>
            !needle ||
            c.name.toLowerCase().includes(needle) ||
            c.archivedSemester.toLowerCase().includes(needle),
        );

      const filteredArchived = archivedCourses.filter(
        (c) =>
          !needle ||
          c.name.toLowerCase().includes(needle) ||
          c.archivedSemester.toLowerCase().includes(needle),
      );

      const semesters =
        springArchived || filteredArchived.length > 0
          ? [
              {
                semesterId: "sem-spring",
                semesterName: "2025-2026 春",
                isSemesterArchived: springArchived,
                archivedAt: springArchived ? "2026-11-28T01:00:00Z" : null,
                courses: filteredArchived,
              },
            ].filter((g) => g.courses.length > 0 || (!needle && g.isSemesterArchived))
          : [];

      const activeSemesters = [
        ...(springArchived
          ? []
          : [
              {
                id: "sem-spring",
                name: "2025-2026 春",
                isCurrent: false,
                totalWeeks: 18,
                startDate: "2026-02-23",
                activeCourseCount: electiveArchived ? 1 : 2,
                sessionCount: electiveArchived ? 6 : 10,
                flashcardCount: electiveArchived ? 15 : 24,
                coursewareCount: electiveArchived ? 4 : 6,
              },
            ]),
        {
          id: "sem-fall",
          name: "2026-2027 秋",
          isCurrent: true,
          totalWeeks: 20,
          startDate: "2026-09-07",
          activeCourseCount: 1,
          sessionCount: 3,
          flashcardCount: 7,
          coursewareCount: 2,
        },
      ];

      return {
        summary: {
          archivedCoursesCount: archivedCourses.length,
          archivedSemestersCount: semesters.length,
          totalSessions: archivedCourses.reduce((s, c) => s + c.sessionCount, 0),
          totalNotes: archivedCourses.reduce((s, c) => s + c.noteCount, 0),
          totalFlashcards: archivedCourses.reduce((s, c) => s + c.flashcardCount, 0),
          totalHomework: archivedCourses.reduce((s, c) => s + c.homeworkCount, 0),
          totalCourseware: archivedCourses.reduce((s, c) => s + c.coursewareCount, 0),
          totalTerms: archivedCourses.reduce((s, c) => s + c.termCount, 0),
        },
        semesters,
        activeSemesters,
        activeCourses,
      };
    };

    await page.route(/\/api\/(v1\/)?archive\/vault(?:\?.*)?$/, async (route) => {
      const url = new URL(route.request().url());
      const q = url.searchParams.get("q") || "";
      await route.fulfill({ json: buildVaultPayload(q) });
    });

    await page.route(/\/api\/(v1\/)?semesters\/sem-spring\/archive(?:\?.*)?$/, async (route) => {
      springArchived = true;
      await route.fulfill({
        json: {
          semesterId: "sem-spring",
          semesterName: "2025-2026 春",
          isArchived: true,
          archivedCoursesCount: 1,
          archivedCourseIds: ["c-phys"],
          skippedSharedCourseIds: ["c-shared-math"],
        },
      });
    });

    await page.route(/\/api\/(v1\/)?semesters\/sem-spring\/restore(?:\?.*)?$/, async (route) => {
      springArchived = false;
      electiveArchived = false;
      await route.fulfill({
        json: {
          semesterId: "sem-spring",
          semesterName: "2025-2026 春",
          isArchived: false,
          restoredCoursesCount: 2,
          restoredCourseIds: ["c-phys", "c-elective"],
        },
      });
    });

    await page.route(/\/api\/(v1\/)?courses\/c-elective\/archive(?:\?.*)?$/, async (route) => {
      electiveArchived = true;
      await route.fulfill({
        json: {
          id: "c-elective",
          name: "数字图像处理",
          isArchived: true,
          archivedSemester: "2025-2026 春",
          createdAt: "2026-03-01T00:00:00Z",
        },
      });
    });

    await page.route(/\/api\/(v1\/)?archive\/courses\/c-phys(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        json: {
          course: {
            id: "c-phys",
            name: "大学物理（下）",
            term: "2025-2026 春",
            isArchived: true,
            archivedSemester: "2025-2026 春",
            createdAt: "2026-03-01T00:00:00Z",
          },
          sessions: [
            {
              id: "sess-phys-1",
              title: "麦克斯韦方程组与电磁波",
              sessionMode: "lecture",
              startedAt: "2026-06-12T08:00:00Z",
            },
          ],
          courseware: [
            {
              id: "cw-phys-1",
              title: "第8章 电磁场与波动光学",
              fileName: "ch08-em.pdf",
              fileType: "pdf",
              pageCount: 42,
            },
          ],
          flashcards: [
            {
              id: "fc-phys-1",
              frontMd: "写出法拉第电磁感应定律的微分形式",
              backMd: "$\\nabla \\times \\mathbf{E} = -\\frac{\\partial \\mathbf{B}}{\\partial t}$",
              repetitions: 3,
            },
          ],
          homework: [
            {
              id: "hw-phys-1",
              sessionId: "sess-phys-1",
              title: "习题集第 8 章 8.1-8.5",
              status: "done",
              dueAt: "2026-06-19T00:00:00Z",
            },
          ],
          terms: [
            {
              id: "term-phys-1",
              canonicalTerm: "位移电流",
              definitionMd: "由变化电场引起的等效电流项",
              hitCount: 5,
            },
          ],
        },
      });
    });

    await page.goto("/archive");
    await expect(page.getByTestId("archive-vault-page")).toBeVisible();
    await expect(page.getByTestId("archive-empty-state")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(overflow).toBe(true);
    await expect(page.locator("select")).toHaveCount(0);

    // 切换至收纳旧学期 -> 一键归档整学期 + 图标网格点选单课归档
    await page.getByTestId("archive-tab-manage").click();
    await expect(page.getByTestId("archive-manage-panel")).toBeVisible();

    await page.getByTestId("archive-semester-sem-spring").click();
    await expect(page.getByTestId("archive-status-notice")).toContainText("2025-2026 春");
    await expect(page.getByTestId("archive-status-notice")).toContainText("自动保留 1 门");

    await page.getByTestId("archive-course-c-elective").click();
    const toast = page.getByTestId("archive-status-notice");
    await expect(toast).toContainText("数字图像处理");
    // 操作反馈为浮动轻提示 Toast，不与顶部蓝色说明条堆叠
    const toastPos = await toast.evaluate((el) => getComputedStyle(el).position);
    expect(toastPos).toBe("fixed");

    // 返回已归档库 -> 3 列图标宫格展示、课程名不拆行断字 + 截图检查
    await page.getByTestId("archive-tab-vault").click();
    await expect(page.getByTestId("archived-semester-group-sem-spring")).toBeVisible();
    await expect(page.getByTestId("archived-course-card-c-phys")).toBeVisible();
    await expect(page.getByTestId("archived-course-card-c-elective")).toBeVisible();

    const dipTitleBox = await page
      .getByTestId("archive-course-detail-c-elective")
      .getByText("数字图像处理")
      .boundingBox();
    expect(dipTitleBox).not.toBeNull();
    expect(Math.round(dipTitleBox!.height)).toBeLessThanOrEqual(22);

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${ARTIFACT_DIR}/archive-vault-390.png`, fullPage: true });

    // 搜索过滤
    await page.getByTestId("archive-search-input").fill("物理");
    await expect(page.getByTestId("archived-course-card-c-phys")).toBeVisible();
    await expect(page.getByTestId("archived-course-card-c-elective")).toHaveCount(0);
    await page.getByTestId("archive-search-input").fill("");
    await expect(page.getByTestId("archived-course-card-c-elective")).toBeVisible();

    // 点击课程图标打开深度资料浏览抽屉
    await page.getByTestId("archive-course-detail-c-phys").click();
    const detailDialog = page.getByTestId("archive-course-detail-dialog");
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog).toContainText("麦克斯韦方程组与电磁波");
    await detailDialog.getByRole("button", { name: /课件/ }).click();
    await expect(detailDialog).toContainText("ch08-em.pdf");
    await detailDialog.getByRole("button", { name: /闪卡/ }).click();
    await expect(detailDialog).toContainText("法拉第电磁感应定律");
    await detailDialog.getByRole("button", { name: /作业\/词/ }).click();
    await expect(detailDialog).toContainText("位移电流");
    await page.keyboard.press("Escape");
    await expect(detailDialog).toHaveCount(0);

    // 验证「编辑还原」态展示快捷还原角标且触控热区 >= 32px
    await page.getByTestId("archive-edit-toggle").click();
    const restoreBtn = page.getByTestId("restore-course-c-phys");
    await expect(restoreBtn).toBeVisible();
    const restoreBox = await restoreBtn.boundingBox();
    expect(restoreBox).not.toBeNull();
    expect(Math.round(restoreBox!.width)).toBeGreaterThanOrEqual(32);
    expect(Math.round(restoreBox!.height)).toBeGreaterThanOrEqual(32);
    await page.getByTestId("archive-edit-toggle").click();

    // 一键还原整学期
    await page.getByTestId("restore-semester-sem-spring").click();
    await expect(page.getByTestId("archive-status-notice")).toContainText("已还原学期");
    await expect(page.getByTestId("archive-empty-state")).toBeVisible();

    // 入口校验：/notes、/settings
    await page.goto("/notes");
    await expect(page.getByTestId("notes-archive-link")).toBeVisible();
    await page.goto("/settings");
    await expect(page.getByTestId("settings-archive-link")).toBeVisible();
  });
});
