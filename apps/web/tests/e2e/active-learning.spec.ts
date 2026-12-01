import { expect, test } from "@playwright/test";

const AUTH_SESSION = {
  token: "test-token",
  mediaToken: "test-media-token",
  account: { id: "acc-1", username: "student", displayName: "测试同学" },
};

test.describe("Active learning & knowledge organization suite", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((session) => {
      window.localStorage.setItem("scholarpulse:auth", JSON.stringify(session));
    }, AUTH_SESSION);

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          { id: "c-math", name: "高等数学", code: "MATH101", term: "2026秋", description: null, createdAt: "2026-11-01T00:00:00Z" },
          { id: "c-ml", name: "机器学习", code: "CS301", term: "2026秋", description: null, createdAt: "2026-11-01T00:00:00Z" },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          {
            id: "s-math-1",
            courseId: "c-math",
            courseName: "高等数学",
            title: "链式求导与多元梯度",
            startedAt: "2026-11-27T08:00:00Z",
            endedAt: null,
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "lecture",
            noteBlockCount: 5,
            needsReviewCount: 1,
          },
          {
            id: "s-ml-1",
            courseId: "c-ml",
            courseName: "机器学习",
            title: "梯度下降与收敛性分析",
            startedAt: "2026-11-27T10:00:00Z",
            endedAt: null,
            syncStatus: "synced",
            deviceOrigin: "phone",
            sessionMode: "lecture",
            noteBlockCount: 4,
            needsReviewCount: 0,
          },
        ],
      }),
    );
    await page.route(/\/api\/(v1\/)?homework(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/(v1\/)?flashcards(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: { currentWeek: 12, dayOfWeek: 5, nowTime: "14:00", currentSlot: null, nextSlot: null, todaySlots: [] },
      }),
    );
    await page.route(/\/api\/(v1\/)?sync\/handoff(?:\?.*)?$/, (route) =>
      route.fulfill({ json: { sessionId: null, dueFlashcardCount: 0 } }),
    );
  });

  test("Socratic tutor hides hints for '学会了吗' isomorphic mastery check and updates personal weakness profile", async ({ page }) => {
    await page.route(/\/api\/(v1\/)?tutor\/socratic(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          firstErrorStep: "漏乘内层导数 $6x$",
          errorType: "derivation",
          explanationMd: "复合函数求导必须应用链式法则。",
          hintMd: "请先设 $u = 3x^2 + 2$，分别写出 $\\frac{df}{du}$ 与 $\\frac{du}{dx}$。",
          nextHintAvailable: true,
          citations: [],
          model: "deepseek-chat",
          latencyMs: 320,
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?tutor\/mastery\/generate(?:\?.*)?$/, (route) =>
      route.fulfill({
        status: 201,
        json: {
          id: "mc-1",
          courseId: "c-math",
          sessionId: "s-math-1",
          conceptLabel: "链式求导法则",
          sourceProblemMd: "求 $f(x)=(3x^2+2)^4$ 的导数",
          variantQuestionMd: "【同构变式题】独立求 $g(x) = (5x^2 + 3)^5$ 的导数 $g'(x)$。",
          expectedKeyStepsMd: "",
          referenceAnswerMd: "",
          studentAnswerMd: "",
          status: "pending",
          score: 0,
          feedbackMd: "",
          errorTags: [],
          createdAt: "2026-11-27T12:00:00Z",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?tutor\/mastery\/mc-1\/submit(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          id: "mc-1",
          courseId: "c-math",
          sessionId: "s-math-1",
          conceptLabel: "链式求导法则",
          sourceProblemMd: "求 $f(x)=(3x^2+2)^4$ 的导数",
          variantQuestionMd: "【同构变式题】独立求 $g(x) = (5x^2 + 3)^5$ 的导数 $g'(x)$。",
          expectedKeyStepsMd: "外层求导后乘以内层导数 $10x$",
          referenceAnswerMd: "$$g'(x) = 5(5x^2+3)^4 \\cdot 10x = 50x(5x^2+3)^4$$",
          studentAnswerMd: "g'(x) = 5(5x^2+3)^4 * 10x = 50x(5x^2+3)^4",
          status: "mastered",
          score: 94,
          feedbackMd: "外层与内层导数完全正确，已独立掌握链式法则！",
          errorTags: [],
          createdAt: "2026-11-27T12:00:00Z",
          completedAt: "2026-11-27T12:02:00Z",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?analytics\/weakness-profile(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          totalWeakPoints: 2,
          highPriorityCount: 1,
          totalMasteryChecks: 3,
          masteredChecks: 2,
          masteryRate: 0.667,
          totalDoubts: 2,
          totalCorrections: 1,
          items: [
            {
              conceptLabel: "链式求导法则",
              courseId: "c-math",
              courseName: "高等数学",
              weaknessScore: 76,
              severity: "high",
              doubtCount: 2,
              correctionCount: 1,
              failedChecksCount: 1,
              passedChecksCount: 0,
              hardFlashcardCount: 1,
              quizMissCount: 0,
              samplePrompt: "求 $f(x)=(3x^2+2)^4$ 的导数",
              suggestedAction: "隐藏提示重做一道同构变式题，验证关键推导不卡壳",
              evidences: [
                { kind: "doubt", label: "课堂疑问", excerpt: "复合函数总忘乘内层导数", sessionId: "s-math-1" },
              ],
            },
          ],
          generatedAt: "2026-11-27T12:02:00Z",
        },
      }),
    );

    await page.goto("/review");
    await expect(page.getByTestId("weakness-profile-card")).toBeVisible();
    await expect(page.getByTestId("weakness-items-list")).toContainText("链式求导法则");
    await expect(page.getByTestId("weakness-items-list")).toContainText("高优先");

    // Verify 0 native <select> and 0 horizontal overflow on /review
    expect(await page.locator("select").count()).toBe(0);
    const revOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(revOverflow).toBeLessThanOrEqual(2);
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/review-weakness-390.png",
    });

    // Open Socratic drawer via ?mode=socratic and test full hint-hiding mastery loop
    await page.goto("/review?mode=socratic");
    const drawer = page.getByTestId("socratic-drawer");
    await expect(drawer).toBeVisible();
    await drawer.locator("textarea").fill("f(x) = (3x^2 + 2)^4, f'(x) = 4(3x^2+2)^3");
    await drawer.getByRole("button", { name: "提示 1 (找漏洞)" }).click();
    await expect(page.getByTestId("socratic-hints-box")).toBeVisible();

    // Start "学会了吗" independent mastery check -> prior hints MUST disappear!
    await page.getByTestId("mastery-start-btn").click();
    await expect(page.getByTestId("socratic-hints-box")).toHaveCount(0);
    await expect(page.getByTestId("mastery-hints-hidden-badge")).toBeVisible();
    await expect(page.getByTestId("mastery-variant-question")).toContainText("同构变式题");

    await page.getByTestId("mastery-answer-input").fill("g'(x) = 5(5x^2+3)^4 * 10x = 50x(5x^2+3)^4");
    await page.getByTestId("mastery-submit-btn").click();
    await expect(page.getByTestId("mastery-verdict")).toContainText("已真正独立掌握");
    await expect(page.getByTestId("mastery-result-panel")).toContainText("94");
  });

  test("Courseware supports session alignment, v1->v2 diff, and formula-safe bilingual reading with 1-tap glossary save", async ({ page }) => {
    const cwV2 = {
      id: "cw-2",
      courseId: "c-math",
      courseName: "高等数学",
      folderName: "默认仓库",
      title: "Linear Algebra & Fourier (v2)",
      fileName: "ch3_v2.pptx",
      fileType: "pptx",
      fileSize: 204800,
      pageCount: 3,
      storageUrl: "/media/courseware/cw_2.pptx",
      aiSummaryMd: "",
      keyPoints: [],
      linkedSessionId: "s-math-1",
      versionGroupId: "cw-1",
      versionNumber: 2,
      parentVersionId: "cw-1",
      createdAt: "2026-11-27T11:00:00Z",
      updatedAt: "2026-11-27T11:00:00Z",
      slides: [
        { page: 1, title: "Eigenvalue Theorem", text: "An Eigenvalue $\\lambda$ satisfies $A\\mathbf{v} = \\lambda\\mathbf{v}$." },
        { page: 2, title: "Fourier Transform", text: "$$X(\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$$" },
      ],
      extractedText: "Eigenvalue Theorem",
      versions: [
        { id: "cw-1", versionNumber: 1, title: "Linear Algebra & Fourier", fileName: "ch3_v1.pptx", pageCount: 2, fileSize: 180000, createdAt: "2026-11-20T10:00:00Z" },
        { id: "cw-2", versionNumber: 2, title: "Linear Algebra & Fourier (v2)", fileName: "ch3_v2.pptx", pageCount: 3, fileSize: 204800, createdAt: "2026-11-27T11:00:00Z" },
      ],
    };

    await page.route(/\/api\/(v1\/)?courseware(?:\?.*)?$/, (route) => route.fulfill({ json: [cwV2] }));
    await page.route(/\/api\/(v1\/)?courseware\/cw-2(?:\?.*)?$/, (route) => route.fulfill({ json: cwV2 }));
    await page.route(/\/api\/(v1\/)?courseware\/cw-2\/align-session(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          coursewareId: "cw-2",
          coursewareTitle: cwV2.title,
          sessionId: "s-math-1",
          sessionTitle: "链式求导与多元梯度",
          coveragePct: 0.85,
          oralSupplementCount: 1,
          derivationGapCount: 1,
          symbolDiffCount: 1,
          summaryMd: "共发现 **1** 处口头补充、**1** 处推导跳步、**1** 处符号差异。",
          items: [
            {
              category: "oral_supplement",
              slidePage: 1,
              title: "老师口头补充期末必考反例",
              slideExcerpt: "课件未展开说明",
              lectureExcerpt: "非绝对可积信号需引入冲激函数",
              detailMd: "老师强调作业与期末会考冲激函数频谱。",
              audioStartMs: 125000,
            },
            {
              category: "derivation_gap",
              slidePage: 2,
              title: "推导跳步补全 · 换元积分中间步骤",
              slideExcerpt: "由定义直接得出时移结论",
              lectureExcerpt: "令 u = t - t_0 代入积分上下限",
              detailMd: "课堂板书补全了换元步骤。",
            },
            {
              category: "symbol_diff",
              slidePage: 2,
              title: "角频率记号：ω vs 2πf",
              slideExcerpt: "课件：ω",
              lectureExcerpt: "板书：2πf",
              detailMd: "复习时注意频率变量换算。",
              slideSymbol: "ω",
              lectureSymbol: "2πf",
            },
          ],
          usedLlm: false,
          model: "local-aligner",
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?courseware\/cw-2\/diff(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          baseId: "cw-1",
          baseTitle: "Linear Algebra & Fourier",
          baseVersion: 1,
          targetId: "cw-2",
          targetTitle: cwV2.title,
          targetVersion: 2,
          addedPages: 1,
          removedPages: 0,
          modifiedPages: 1,
          unchangedPages: 1,
          summaryMd: "v1 → v2：新增 **1** 页、修改 **1** 页、无变更 1 页。",
          pageDiffs: [
            {
              changeType: "modified",
              oldPage: 1,
              newPage: 1,
              title: "Eigenvalue Theorem",
              summary: "新增 1 处要点，公式变更 1 处",
              addedLines: ["补充实对称矩阵特征值必为实数"],
              removedLines: [],
              formulaChanges: ["+ Av = λv"],
            },
            {
              changeType: "added",
              oldPage: null,
              newPage: 3,
              title: "Parseval Energy Theorem",
              summary: "新版新增页面",
              addedLines: ["时域与频域总能量守恒"],
              removedLines: [],
              formulaChanges: ["+ E = (1/2π) ∫ |X(ω)|^2 dω"],
            },
          ],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?bilingual\/translate(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          targetLang: "zh",
          formulaCount: 3,
          usedLlm: false,
          model: "formula-safe-local",
          pairs: [
            {
              index: 0,
              sourceMd: "An Eigenvalue $\\lambda$ satisfies $A\\mathbf{v} = \\lambda\\mathbf{v}$.",
              translatedMd: "特征值 $\\lambda$ 满足线性变换方程 $A\\mathbf{v} = \\lambda\\mathbf{v}$。",
              preservedFormulas: ["$\\lambda$", "$A\\mathbf{v} = \\lambda\\mathbf{v}$"],
            },
          ],
        },
      }),
    );
    await page.route(/\/api\/(v1\/)?bilingual\/define-term(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          term: "Eigenvalue",
          canonicalTerm: "特征值",
          englishTerm: "Eigenvalue",
          aliases: ["Eigenvalue"],
          phonetic: "/ˈaɪɡənˌvæljuː/",
          conciseZh: "特征值（Eigenvalue）",
          definitionMd: "满足 $A\\mathbf{v} = \\lambda\\mathbf{v}$ 的标量 $\\lambda$。",
          domainTag: "线性代数",
          alreadyInGlossary: false,
          usedLlm: false,
          model: "local-lexicon",
        },
      }),
    );
    const savedTerms: Array<Record<string, unknown>> = [];
    await page.route(/\/api\/(v1\/)?courses\/c-math\/terms(?:\?.*)?$/, async (route) => {
      savedTerms.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        json: { id: "term-new", courseId: "c-math", canonicalTerm: "特征值", aliases: ["Eigenvalue"], definitionMd: "满足 $A\\mathbf{v} = \\lambda\\mathbf{v}$", hitCount: 1 },
      });
    });

    await page.goto("/courseware");
    await expect(page.getByTestId("courseware-inspector")).toBeVisible();
    expect(await page.locator("select").count()).toBe(0);

    // 1) 实录对齐 tab
    await page.getByTestId("courseware-tab-align").click();
    await page.getByTestId("courseware-run-align-btn").click();
    await expect(page.getByTestId("align-item-oral_supplement")).toBeVisible();
    await expect(page.getByTestId("align-item-derivation_gap")).toBeVisible();
    await expect(page.getByTestId("align-item-symbol_diff")).toBeVisible();
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/courseware-align-390.png",
    });

    // 2) 版本 Diff tab
    await page.getByTestId("courseware-tab-diff").click();
    await page.getByTestId("courseware-run-diff-btn").click();
    await expect(page.getByTestId("diff-page-modified")).toBeVisible();
    await expect(page.getByTestId("diff-page-added")).toBeVisible();

    // 3) 轻量双语对照 + 划词释义一键沉淀词库
    await page.getByTestId("courseware-tab-bilingual").click();
    await expect(page.getByTestId("bilingual-formula-badge")).toContainText("3 处公式");
    await expect(page.getByTestId("bilingual-pairs-list")).toContainText("特征值");
    await page.getByTestId("bilingual-term-input").fill("Eigenvalue");
    await page.getByTestId("bilingual-term-lookup-btn").click();
    await expect(page.getByTestId("bilingual-term-popover")).toContainText("特征值");
    await page.getByTestId("bilingual-save-term-btn").click();
    await expect(page.getByTestId("bilingual-term-saved-badge")).toBeVisible();
    expect(savedTerms[0]?.canonicalTerm).toBe("特征值");

    const cwOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(cwOverflow).toBeLessThanOrEqual(2);
  });

  test("Cross-course study topics aggregate sessions and courseware across multiple courses with zero overflow", async ({ page }) => {
    const topicsStore: Array<{
      id: string;
      title: string;
      kind: "review" | "project";
      description: string;
      color: string;
      itemCount: number;
      courseNames: string[];
      createdAt: string;
      updatedAt: string;
      items: Array<Record<string, unknown>>;
    }> = [];

    await page.route(/\/api\/(v1\/)?topics\/candidates(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          sessions: [
            { itemType: "session", itemId: "s-math-1", courseId: "c-math", courseName: "高等数学", title: "链式求导与多元梯度", snippet: "课堂笔记 · 高等数学" },
          ],
          meetings: [
            { itemType: "meeting", itemId: "m-ml-1", courseId: "c-ml", courseName: "机器学习", title: "大作业实验研讨纪要", snippet: "研讨纪要 · 机器学习" },
          ],
          courseware: [
            { itemType: "courseware", itemId: "cw-ml-1", courseId: "c-ml", courseName: "机器学习", title: "最优化算法讲义", snippet: "PPTX · 12 页 · v1" },
          ],
        },
      }),
    );

    await page.route(/\/api\/(v1\/)?topics(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        const created = {
          id: "topic-1",
          title: body.title,
          kind: body.kind || "review",
          description: body.description || "",
          color: body.color || "#7C3AED",
          itemCount: 0,
          courseNames: [],
          createdAt: "2026-11-27T12:00:00Z",
          updatedAt: "2026-11-27T12:00:00Z",
          items: [],
        };
        topicsStore.unshift(created);
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: topicsStore });
    });

    await page.route(/\/api\/(v1\/)?topics\/topic-1\/items(?:\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON();
      const target = topicsStore[0];
      const courseName = body.itemId === "s-math-1" ? "高等数学" : "机器学习";
      const added = {
        id: `ti-${target.items.length + 1}`,
        topicId: "topic-1",
        itemType: body.itemType,
        itemId: body.itemId,
        courseId: courseName === "高等数学" ? "c-math" : "c-ml",
        courseName,
        title: body.title || "资料",
        snippet: body.snippet || "",
        href: body.itemType === "courseware" ? `/courseware?id=${body.itemId}` : `/session/${body.itemId}`,
        pinned: false,
        createdAt: "2026-11-27T12:05:00Z",
      };
      target.items.push(added);
      target.itemCount = target.items.length;
      if (!target.courseNames.includes(courseName)) target.courseNames.push(courseName);
      return route.fulfill({ status: 201, json: added });
    });

    await page.route(/\/api\/(v1\/)?topics\/topic-1(?:\?.*)?$/, (route) =>
      route.fulfill({ json: topicsStore[0] }),
    );

    // Start from Home and follow the discoverable 跨课专题 entry
    await page.goto("/");
    await page.getByTestId("home-topics-link").click();
    await expect(page).toHaveURL(/\/topics/);

    // Create a cross-course topic
    await page.getByTestId("topics-create-open").click();
    await page.getByTestId("topic-title-input").fill("期中跨课复习 · 最优化专题");
    await page.getByTestId("topics-create-submit").click();
    await expect(page.getByTestId("topic-detail-panel")).toContainText("期中跨课复习 · 最优化专题");

    // Aggregate items from 2 different courses (高等数学 session + 机器学习 courseware)
    await page.getByTestId("topic-add-items-btn").click();
    await page.getByTestId("picker-toggle-s-math-1").click();
    await page.getByTestId("picker-tab-courseware").click();
    await page.getByTestId("picker-toggle-cw-ml-1").click();
    await page.getByRole("button", { name: "完成添加" }).click();

    await expect(page.getByTestId("topic-items-list")).toContainText("链式求导与多元梯度");
    await expect(page.getByTestId("topic-items-list")).toContainText("最优化算法讲义");
    const courseBadges = await page.getByTestId("topic-course-badge").allTextContents();
    expect(courseBadges).toContain("高等数学");
    expect(courseBadges).toContain("机器学习");

    expect(await page.locator("select").count()).toBe(0);
    const topicOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(topicOverflow).toBeLessThanOrEqual(2);
    await page.screenshot({
      path: "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056/topics-mobile-390.png",
    });
  });
});
