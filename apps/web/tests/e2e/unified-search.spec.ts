import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

test.describe("Unified Global Search (全局统一 5 类搜索)", () => {
  test("390px Home instant grouped search -> /search full-screen page -> category filter & deep link", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const courses = [
      {
        id: "c-math",
        name: "高等数学（上）",
        code: "MATH101",
        term: "2026秋",
        disciplineCategory: "science",
        isArchived: false,
      },
      {
        id: "c-la",
        name: "线性代数",
        code: "MATH102",
        term: "2026秋",
        disciplineCategory: "science",
        isArchived: false,
      },
    ];

    const unifiedPayload = {
      query: "拉格朗日",
      total: 5,
      counts: {
        notes: 1,
        courseware: 1,
        audio: 1,
        flashcards: 1,
        terms: 1,
      },
      groups: {
        notes: [
          {
            id: "note-1",
            type: "notes",
            noteId: "note-1",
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
            createdAt: "2026-11-28T02:00:00Z",
          },
        ],
        courseware: [
          {
            id: "cw-1",
            type: "courseware",
            coursewareId: "cw-1",
            title: "第 3 章 微分中值定理与泰勒展开",
            fileName: "ch3_taylor.pdf",
            fileType: "pdf",
            pageCount: 28,
            matchedPage: 2,
            courseId: "c-math",
            courseName: "高等数学（上）",
            isArchived: false,
            snippet: "…通过柯西中值定理反复求导可以得到拉格朗日余项的精确表达式…",
            updatedAt: "2026-11-28T02:00:00Z",
          },
        ],
        audio: [
          {
            id: "aud-1",
            type: "audio",
            segmentId: "aud-1",
            sessionId: "sess-1",
            sessionTitle: "泰勒展开与拉格朗日余项",
            courseId: "c-math",
            courseName: "高等数学（上）",
            isArchived: false,
            startMs: 255000,
            endMs: 271000,
            speakerLabel: "主讲教师",
            snippet: "大家注意，期末压轴题经常考拉格朗日余项里中值点的取值区间。",
            confidence: 0.94,
          },
        ],
        flashcards: [
          {
            id: "fc-1",
            type: "flashcards",
            cardId: "fc-1",
            sessionId: "sess-1",
            courseId: "c-math",
            courseName: "高等数学（上）",
            isArchived: false,
            frontMd: "拉格朗日余项中的中值点 $\\xi$ 位于什么区间？",
            backMd: "$\\xi$ 严格介于展开中心 $x_0$ 与 $x$ 之间。",
            snippet: "拉格朗日余项中的中值点 — 严格介于展开中心与 x 之间。",
            tags: ["泰勒公式"],
            repetitions: 1,
            dueNow: true,
          },
        ],
        terms: [
          {
            id: "term-1",
            type: "terms",
            termId: "term-1",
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
    };

    await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: courses });
    });
    await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: [] });
    });
    await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        json: { currentWeek: 14, currentSlot: null, nextSlot: null, todaySlots: [] },
      });
    });
    await page.route(/\/api\/(v1\/)?sync\/handoff(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        json: {
          dueFlashcardsCount: 4,
          openHomeworkCount: 1,
          pendingReviewCount: 0,
        },
      });
    });
    await page.route(/\/api\/(v1\/)?search\/unified(?:\?.*)?$/, async (route) => {
      const url = new URL(route.request().url());
      const cid = url.searchParams.get("courseId");
      if (cid === "c-la") {
        await route.fulfill({
          json: {
            query: url.searchParams.get("q") || "",
            total: 0,
            counts: { notes: 0, courseware: 0, audio: 0, flashcards: 0, terms: 0 },
            groups: { notes: [], courseware: [], audio: [], flashcards: [], terms: [] },
          },
        });
        return;
      }
      await route.fulfill({ json: unifiedPayload });
    });
    await page.route(/\/api\/(v1\/)?courses\/c-math\/terms(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        json: [
          {
            id: "term-1",
            courseId: "c-math",
            canonicalTerm: "拉格朗日余项",
            aliases: ["Lagrange Remainder"],
            definitionMd: "泰勒公式中以中间点高阶导数给出的定量截断误差项。",
            source: "correction",
            hitCount: 5,
          },
        ],
      });
    });

    // 1. Mobile Home: tap [搜索] -> type keyword -> verify all 5 grouped types appear inline!
    await page.goto("/");
    await page.getByTestId("home-search-toggle").click();
    await expect(page.getByTestId("home-search-form")).toBeVisible();
    await page.getByTestId("home-search-input").fill("拉格朗日");

    const homePanel = page.getByTestId("home-unified-search-panel");
    await expect(homePanel).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-notes")).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-courseware")).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-audio")).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-flashcards")).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-terms")).toBeVisible();
    await expect(homePanel.getByTestId("unified-group-courseware")).toContainText("第 2 页命中");
    await expect(homePanel.getByTestId("unified-group-audio")).toContainText("04:15");

    // 2. Click [全屏搜] -> navigate to dedicated /search page
    await homePanel.getByTestId("unified-search-expand-link").click();
    await expect(page).toHaveURL(/\/search\?q=/);
    await expect(page.getByTestId("global-search-page")).toBeVisible();
    await expect(page.getByTestId("unified-group-notes")).toBeVisible();
    await expect(page.getByTestId("unified-group-courseware")).toBeVisible();
    await expect(page.getByTestId("unified-group-audio")).toBeVisible();
    await expect(page.getByTestId("unified-group-flashcards")).toBeVisible();
    await expect(page.getByTestId("unified-group-terms")).toBeVisible();

    // Verify 390px layout integrity: zero horizontal overflow & zero native <select>
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    );
    expect(overflow).toBe(true);
    await expect(page.locator("select")).toHaveCount(0);

    // Capture full-page mobile screenshot for visual verification
    await page.screenshot({ path: `${ARTIFACT_DIR}/unified-search-390.png`, fullPage: true });

    // 3. Filter by single type tab (课件) -> only courseware group visible
    await page.getByTestId("unified-tab-courseware").click();
    await expect(page.getByTestId("unified-group-courseware")).toBeVisible();
    await expect(page.getByTestId("unified-group-notes")).toHaveCount(0);
    await expect(page.getByTestId("unified-group-audio")).toHaveCount(0);

    // Switch back to all -> filter by unrelated course -> empty state shown
    await page.getByTestId("unified-tab-all").click();
    await page.getByTestId("global-search-course-c-la").click();
    await expect(page.getByTestId("unified-search-empty")).toBeVisible();

    // Switch back to all courses -> tap term hit -> opens /terms pre-filtered to term!
    await page.getByTestId("global-search-course-all").click();
    await expect(page.getByTestId("unified-hit-terms")).toBeVisible();
    await page.getByTestId("unified-hit-terms").click();
    await expect(page).toHaveURL(/\/terms\?courseId=c-math&q=/);
    await expect(page.getByText("拉格朗日余项").first()).toBeVisible();
  });
});
