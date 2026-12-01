import { expect, test } from "@playwright/test";

test("settings presents one model entry and a usable login dialog", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "模型配置" })).toHaveCount(1);
  await expect(page.getByText("模型与语音识别")).toHaveCount(0);
  await expect(page.getByText("已同步", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "登录 / 注册" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("邮箱", { exact: true }).fill("student@example.com");
  await dialog.getByLabel("密码", { exact: true }).fill("wrong-password");
  await page.route("**/auth/login", (route) => route.fulfill({ status: 401, json: {
    errorCode: "AUTH_REQUIRED", detail: "邮箱或密码不正确。",
  } }));
  await dialog.getByRole("button", { name: "登录邮箱" }).click();
  await expect(dialog.getByRole("alert")).toContainText("邮箱或密码不正确");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "登录 / 注册" })).toBeFocused();
});

test("expired login points to account login instead of model configuration", async ({ page }) => {
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ status: 401, json: {
    errorCode: "AUTH_REQUIRED", detail: "请先登录。",
  } }));
  await page.goto("/capture");
  await expect(page.getByText("请先登录账号", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "前往登录" })).toHaveAttribute("href", "/settings");
});

test("existing classroom links continue in the actual capture page", async ({ page }) => {
  const starts: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith("/autopilot/start")) starts.push(request.url()); });
  await page.goto("/autopilot?sessionId=classroom-1");
  await expect(page).toHaveURL(/\/capture\?sessionId=classroom-1$/);
  expect(starts).toEqual([]);
});

test("capture selects a real classroom instead of the agent notebook", async ({ page }) => {
  const base = { courseId: "course-1", courseName: "线性代数", startedAt: "2026-11-24T08:00:00Z",
    audioCount: 0, snapshotCount: 0, noteCount: 1, reviewCount: 0, durationMs: 0 };
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [
    { ...base, id: "notebook", title: "AI 助教笔记", sessionMode: "assistant_notes" },
    { ...base, id: "lecture", title: "课堂录音", sessionMode: "lecture" },
  ] }));
  await page.goto("/capture");
  await expect(page.getByTestId("capture-session-select")).toHaveCount(0);
  await expect(page.getByTestId("capture-context-title")).toContainText("课堂录音");
  await page.getByTestId("capture-session-picker").click();
  const pickerList = page.getByTestId("capture-sessions-list");
  await expect(pickerList).toBeVisible();
  await expect(pickerList).toContainText("课堂录音");
  await expect(pickerList).not.toContainText("AI 助教笔记");
});

test("API providers screen renders SVG catalog, pre-filled endpoints, and saves multiple vendors", async ({ page }) => {
  const providers: Array<Record<string, unknown>> = [
    {
      id: "provider-deepseek",
      presetId: "deepseek",
      name: "DeepSeek",
      protocol: "openai",
      baseUrl: "https://api.deepseek.com",
      domain: "api.deepseek.com",
      keyConfigured: true,
      keyMasked: "sk-d****9988",
      models: [{ id: "deepseek-chat", label: "DeepSeek Chat", kind: "chat", enabled: true }],
      enabled: true,
      testedOk: true,
      lastLatencyMs: 120,
      sortOrder: 0,
    },
  ];
  const catalog = [
    {
      id: "deepseek", name: "DeepSeek", protocol: "openai", baseUrl: "https://api.deepseek.com", domain: "api.deepseek.com", requiresKey: true,
      defaultModels: [{ id: "deepseek-chat", label: "DeepSeek Chat", kind: "chat", enabled: true }],
    },
    {
      id: "zhipu", name: "智谱 / Z.ai", protocol: "openai", baseUrl: "https://open.bigmodel.cn/api/paas/v4", domain: "open.bigmodel.cn", requiresKey: true,
      defaultModels: [{ id: "glm-4.6", label: "GLM-4.6 旗舰", kind: "reasoning", enabled: true }],
    },
    {
      id: "claude", name: "Claude", protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", domain: "api.anthropic.com", requiresKey: true,
      defaultModels: [{ id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", kind: "reasoning", enabled: true }],
    },
    {
      id: "custom", name: "自定义服务商", protocol: "openai", baseUrl: "", domain: "", requiresKey: true, defaultModels: [],
    },
  ];

  await page.route("**/api/**/settings/models", (route) =>
    route.fulfill({ status: 200, json: {
      deepseekConfigured: true, deepseekKeyMasked: "sk-d****9988", deepseekBaseUrl: "https://api.deepseek.com",
      deepseekReasoningModel: "deepseek-chat", deepseekFastModel: "deepseek-chat",
      dashscopeConfigured: false, dashscopeBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      qwenVlModel: "qwen-vl-max-latest", asrRealtimeModel: "paraformer-realtime-v2", asrFileModel: "paraformer-v2",
      embeddingModel: "text-embedding-v3", rerankModel: "gte-rerank-v2", enableRerank: true, disabledModels: [], presets: [],
    } }),
  );
  await page.route("**/api/**/settings/usage", (route) =>
    route.fulfill({ status: 200, json: { totalTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, requestCount: 0, successCount: 0, avgLatencyMs: 0, models: [] } }),
  );
  await page.route("**/api/**/settings/providers", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const item = {
        id: `provider-${body.presetId}`,
        presetId: body.presetId,
        name: body.name,
        protocol: body.protocol,
        baseUrl: body.baseUrl,
        domain: "open.bigmodel.cn",
        keyConfigured: true,
        keyMasked: "sk-z****1122",
        models: body.models,
        enabled: true,
        sortOrder: providers.length,
      };
      providers.push(item);
      await route.fulfill({ status: 201, json: item });
      return;
    }
    await route.fulfill({ status: 200, json: { providers, catalog } });
  });

  await page.goto("/settings/models");
  await expect(page.getByRole("heading", { name: "API 服务商" })).toBeVisible();
  await expect(page.getByText("语音识别 · 本地离线与向量检索")).toHaveCount(0);
  await expect(page.getByText(/当前转写模式/)).toHaveCount(0);
  await expect(page.getByTestId("provider-row-deepseek")).toContainText("api.deepseek.com");
  await expect(page.getByTestId("provider-row-deepseek")).toContainText("1个模型");

  await page.getByTestId("add-api-provider-btn").click();
  const menu = page.getByTestId("provider-catalog-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /自定义服务商/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Claude/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: /智谱/ }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByPlaceholder("https://api.example.com/v1")).toHaveValue("https://open.bigmodel.cn/api/paas/v4");
  await dialog.getByPlaceholder("sk-...").fill("sk-zhipu-test-1122");
  await dialog.getByRole("button", { name: "保存配置" }).click();

  await expect(page.getByTestId("provider-row-zhipu")).toBeVisible();
  await expect(page.getByTestId("provider-row-zhipu")).toContainText("open.bigmodel.cn");
});

test("home page displays all six expanded learning tools and hero actions cleanly", async ({ page }) => {
  const base = {
    id: "lec-home-1",
    courseId: "course-1",
    courseName: "数值分析",
    title: "矩阵特征值",
    sessionMode: "lecture",
    startedAt: "2026-11-25T08:00:00Z",
    status: "recording",
    audioSegmentCount: 1,
    visualSnapshotCount: 0,
    noteBlockCount: 2,
    needsReviewCount: 0,
    durationMs: 12000,
    audioCount: 1,
    snapshotCount: 0,
    noteCount: 2,
    reviewCount: 0,
  };
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [base] }));
  await page.route(/\/api\/(v1\/)?analytics(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { dueFlashcards: 3, totalSessions: 1 } }),
  );
  await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
    route.fulfill({ json: [{ id: "course-1", name: "数值分析" }] }),
  );

  await page.goto("/");
  await expect(page.getByText("矩阵特征值")).toBeVisible();
  await expect(page.getByTestId("home-search-form")).toHaveCount(0);
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: -60, bubbles: true }));
  });
  await expect(page.getByTestId("home-search-form")).toBeVisible();
  await page.getByTestId("home-search-input").fill("数值分析");
  await expect(page.getByTestId("home-search-clear")).toBeVisible();
  await page.getByTestId("home-search-cancel").click();
  await expect(page.getByTestId("home-search-form")).toHaveCount(0);

  await expect(page.getByRole("button", { name: /课堂录音/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /会议纪要/ })).toBeVisible();
  await expect(page.getByText("更多工具")).toHaveCount(0);
  await expect(page.getByText("待复核要点")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "查看课表" })).toHaveCount(0);
  for (const tool of [
    "今日复习",
    "传课件",
    "随堂作业",
    "拍板书",
    "随手速记",
    "闪卡仓库",
    "知识图谱",
    "学习统计",
    "专业词库",
    "学科报告",
  ]) {
    await expect(page.getByRole("region", { name: "快捷入口" }).getByRole("button", { name: new RegExp(tool) })).toBeVisible();
  }
  await page.getByRole("button", { name: /随手速记/ }).click();
  await expect(page.getByTestId("home-quick-note-dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByTestId("home-tool-board-photo").click();
  await page.waitForURL(/\/agent\?scene=photo/);
  await expect(page.getByTestId("agent-photo-solve-card")).toBeVisible();
  await expect(page.getByTestId("agent-memory-trigger")).toHaveCount(0);
  await expect(page.getByText("课程人设与任务模式")).toHaveCount(0);
  await page.getByTestId("agent-settings-trigger").click();
  await expect(page.getByTestId("agent-verbosity-row")).toContainText("详细解答");
  await expect(page.getByText("保姆级详析")).toHaveCount(0);
  await expect(page.getByTestId("agent-memory-row")).toBeVisible();
  await page.getByTestId("agent-memory-row").click();
  await expect(page.getByTestId("agent-memory-drawer")).toBeVisible();
  await expect(page.getByTestId("agent-memory-switch")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await page.goto("/review?tab=qa&mode=socratic");
  await expect(page.getByTestId("socratic-drawer")).toBeVisible();
});

test("capture page decomposes recognized transcript into structured notes", async ({ page }) => {
  const session = {
    id: "lec-dec-1",
    courseId: "course-1",
    courseName: "高等数学",
    title: "拉格朗日中值定理",
    sessionMode: "lecture",
    startedAt: "2026-11-25T08:00:00Z",
    status: "recording",
    audioSegmentCount: 1,
    visualSnapshotCount: 0,
    noteBlockCount: 0,
    needsReviewCount: 0,
    durationMs: 8000,
    audioCount: 1,
    snapshotCount: 0,
    noteCount: 0,
    reviewCount: 0,
  };
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [session] }));
  await page.route("**/api/**/sessions/lec-dec-1/detail", (route) =>
    route.fulfill({
      status: 200,
      json: {
        session,
        audioSegments: [
          {
            id: "seg-1",
            sessionId: "lec-dec-1",
            startMs: 0,
            endMs: 8000,
            transcript: "定义：若函数在闭区间连续且开区间可导，则存在一点导数等于平均变化率。",
            confidence: 0.92,
            asrEngine: "client_speech",
            audioUrl: null,
          },
        ],
        snapshots: [],
        noteBlocks: [],
        doubtMarkers: [],
      },
    }),
  );
  await page.route("**/api/**/sessions/lec-dec-1/decompose", async (route) => {
    const body = route.request().postDataJSON() as { transcript?: string };
    expect(body.transcript).toContain("闭区间连续");
    await route.fulfill({
      status: 200,
      json: {
        sessionId: "lec-dec-1",
        createdCount: 2,
        usedLlm: false,
        model: null,
        summaryMd: "### 1. 拉格朗日中值定理定义\n闭区间连续、开区间可导。",
        sections: [
          { title: "拉格朗日中值定理定义", blockType: "concept", contentMd: "闭区间连续、开区间可导。", startMs: 0, endMs: 8000 },
          { title: "核心等式", blockType: "formula", contentMd: "$f(\\xi) = \\frac{f(b)-f(a)}{b-a}$", startMs: 0, endMs: 8000 },
        ],
      },
    });
  });

  await page.goto("/capture?sessionId=lec-dec-1");
  await expect(page.getByText("端侧节省")).toHaveCount(0);
  await expect(page.getByText("证据链规范")).toHaveCount(0);
  await expect(page.getByText("离线工作 · 待同步 0")).toHaveCount(0);
  const input = page.getByTestId("decompose-transcript-input");
  await expect(input).toHaveValue(/闭区间连续/);
  await page.getByTestId("capture-decompose-btn").click();
  await expect(page.getByTestId("decompose-result-box")).toBeVisible();
  await expect(page.getByTestId("decompose-result-box")).toContainText("已生成 2 条笔记");
});

test("mobile layout across optimized routes has zero overflow and homework/terms creation works", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const homeworkItems: Array<Record<string, unknown>> = [];

  await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { name: string };
      await route.fulfill({ status: 201, json: { id: "course-auto-1", name: body.name } });
      return;
    }
    await route.fulfill({ json: [] });
  });
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { courseName?: string; title?: string };
      await route.fulfill({
        status: 201,
        json: {
          id: "sess-hw-1",
          courseId: "course-auto-1",
          courseName: body.courseName || "日常作业",
          title: body.title || "随堂作业",
          sessionMode: "lecture",
          startedAt: "2026-11-26T08:00:00Z",
          audioSegmentCount: 0,
          visualSnapshotCount: 0,
          noteBlockCount: 0,
          needsReviewCount: 0,
          durationMs: 0,
        },
      });
      return;
    }
    await route.fulfill({ json: [] });
  });
  await page.route("**/api/**/homework*", (route) => route.fulfill({ json: homeworkItems }));
  await page.route("**/api/**/sessions/*/events", async (route) => {
    const body = route.request().postDataJSON() as { title: string; promptMd: string };
    const created = {
      id: "hw-1",
      sessionId: "sess-hw-1",
      courseId: "course-auto-1",
      courseName: "日常作业",
      eventType: "homework",
      title: body.title,
      promptMd: body.promptMd,
      status: "pending",
      atMs: 0,
    };
    homeworkItems.push(created);
    await route.fulfill({ status: 201, json: created });
  });
  await page.route("**/api/**/courses/*/terms*", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { canonicalTerm: string };
      await route.fulfill({
        status: 201,
        json: { id: "term-1", courseId: "course-auto-1", canonicalTerm: body.canonicalTerm, aliases: [] },
      });
      return;
    }
    await route.fulfill({ json: [] });
  });

  // Homework manual creation + low-importance delete dialog work cleanly
  await page.goto("/homework");
  await page.getByRole("button", { name: /添加作业/ }).click();
  await page.getByPlaceholder(/输入作业内容/).fill("完成第三章习题 1-5");
  await page.getByRole("button", { name: "保存作业" }).click();
  await expect(page.getByText("完成第三章习题 1-5")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);

  // Flashcards repository groups cards cleanly by course and confirms deletions by importance
  const cardsStore: Array<Record<string, unknown>> = [
    {
      id: "fc-1",
      sessionId: "s-math",
      courseId: "c-math",
      noteBlockId: null,
      frontMd: "拉格朗日中值定理条件是什么？",
      backMd: "闭区间连续，开区间可导。",
      tags: ["高等工程数学"],
      easeFactor: 2.5,
      intervalDays: 1,
      repetitions: 2,
      nextReviewAt: "2026-11-26T00:00:00Z",
      lastReviewedAt: null,
      createdAt: "2026-11-25T10:00:00Z",
    },
  ];
  await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
    route.fulfill({ json: [{ id: "c-math", name: "高等工程数学" }] }),
  );
  await page.route(/\/api\/(v1\/)?flashcards(?:\?.*)?$/, (route) =>
    route.fulfill({ json: cardsStore }),
  );
  await page.route(/\/api\/(v1\/)?flashcards\/fc-1$/, async (route) => {
    if (route.request().method() === "DELETE") {
      cardsStore.length = 0;
      await route.fulfill({ json: { deleted: true, id: "fc-1" } });
      return;
    }
    await route.fulfill({ json: cardsStore[0] });
  });
  await page.route(/\/api\/(v1\/)?flashcards\/from-agent$/, async (route) => {
    const body = route.request().postDataJSON() as { courseId?: string | null; frontMd: string; backMd: string };
    const created = {
      id: "fc-2",
      sessionId: "s-agent",
      courseId: body.courseId || "c-math",
      noteBlockId: null,
      frontMd: body.frontMd,
      backMd: body.backMd,
      tags: ["AI 助教"],
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      nextReviewAt: "2026-11-26T00:00:00Z",
      lastReviewedAt: null,
      createdAt: "2026-11-26T10:00:00Z",
    };
    cardsStore.push(created);
    await route.fulfill({ status: 201, json: created });
  });

  await page.goto("/flashcards");
  await expect(page.getByTestId("flashcards-course-group").first()).toContainText("高等工程数学");
  await expect(page.getByText("拉格朗日中值定理条件是什么？")).toBeVisible();
  await page.getByTestId("flashcard-delete-btn").first().click();
  await expect(page.getByTestId("delete-confirm-dialog")).toContainText("重要学习资料");
  await page.getByTestId("delete-confirm-btn").click();
  await expect(page.getByText("拉格朗日中值定理条件是什么？")).toHaveCount(0);

  for (const path of ["/", "/capture", "/meetings", "/notes", "/review", "/flashcards", "/workspace", "/analytics", "/terms", "/report"]) {
    await page.goto(path);
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
        message: `overflow on ${path}`,
      })
      .toBeLessThanOrEqual(2);
  }
});

test("timetable 3-chars/line, Auday 1-tap capture, and Doubao open-and-use meetings work smoothly", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  // 1. Timetable compact mobile font fits 3 Chinese chars on one line
  const semesterPayload = {
    id: "sem-1",
    userId: "default",
    name: "2026-2027 第1学期",
    startDate: new Date().toISOString().slice(0, 10),
    isStartDateConfirmed: true,
    totalWeeks: 20,
    sectionTimes: [
      { period: 1, startTime: "08:00", endTime: "08:45" },
      { period: 2, startTime: "08:55", endTime: "09:40" },
    ],
    isCurrent: true,
  };
  await page.route("**/api/**/semesters", (route) => route.fulfill({ json: [semesterPayload] }));
  await page.route("**/api/**/semesters/sem-1/courses", (route) =>
    route.fulfill({
      json: {
        semester: semesterPayload,
        courses: [
          {
            id: "slot-1",
            courseHash: "h-math-1",
            name: "高等工程数学",
            location: "综合楼 A219",
            teacher: "张教授",
            dayOfWeek: 1,
            startSection: 3,
            endSection: 4,
            weeks: [1, 2, 3, 4],
            rawWeekText: "1-4周",
            source: "manual",
          },
          {
            id: "slot-2",
            courseHash: "h-politics-1",
            name: "思想道德与法治",
            location: "A-311",
            teacher: "李老师",
            dayOfWeek: 1,
            startSection: 1,
            endSection: 2,
            weeks: [1, 2],
            rawWeekText: "1-2周",
            source: "manual",
          },
          {
            id: "slot-2b",
            courseHash: "h-eng-1",
            name: "第一外国语（英）",
            location: "综合楼 A121",
            teacher: "王老师",
            dayOfWeek: 1,
            startSection: 1,
            endSection: 2,
            weeks: [1, 2],
            rawWeekText: "1-2周",
            source: "manual",
          },
          {
            id: "slot-3",
            courseHash: "h-sig-1",
            name: "信号分析与处理",
            location: "综合楼 A124",
            teacher: "陈教授",
            dayOfWeek: 4,
            startSection: 3,
            endSection: 4,
            weeks: [1, 2, 3, 4],
            rawWeekText: "1-4周",
            source: "manual",
          },
          {
            id: "slot-4",
            courseHash: "h-mach-1",
            name: "精密加工技术",
            location: "综合楼 A117",
            teacher: "赵教授",
            dayOfWeek: 6,
            startSection: 2,
            endSection: 4,
            weeks: [1, 2, 3, 4],
            rawWeekText: "1-4周",
            source: "manual",
          },
          {
            id: "slot-5",
            courseHash: "h-marx-1",
            name: "马克思主义与社会科学方法论",
            location: "综合楼 A",
            teacher: "周老师",
            dayOfWeek: 2,
            startSection: 7,
            endSection: 8,
            weeks: [9, 10],
            rawWeekText: "9-10周",
            source: "manual",
          },
        ],
      },
    }),
  );

  await page.goto("/timetable");
  await expect(page.getByRole("button", { name: "打开课表管理侧边栏" })).toHaveCount(0);
  await page.getByTestId("timetable-plus-button").click();
  await page.waitForURL(/\/timetable\/manage/);
  await expect(page.getByRole("link", { name: /教务系统导课/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /切换 \/ 新建学期/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /节次作息与学期总周数/ })).toBeVisible();
  await page.getByTestId("mobile-back").click();
  await page.waitForURL(/\/timetable(\?|$)/);

  const label = page.getByTestId("timetable-course-label").first();
  await expect(label).toBeVisible();
  const labelStyle = await label.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    const parentStyle = el.parentElement ? window.getComputedStyle(el.parentElement) : null;
    const cardStyle = el.closest("button") ? window.getComputedStyle(el.closest("button")!) : null;
    return {
      fontSize: parseFloat(cs.fontSize),
      textAlign: parentStyle?.textAlign ?? cs.textAlign,
      letterSpacing: parentStyle?.letterSpacing ?? cs.letterSpacing,
      backgroundImage: cardStyle?.backgroundImage ?? "",
    };
  });
  expect(labelStyle.fontSize).toBeLessThanOrEqual(10.5);
  expect(labelStyle.textAlign).toBe("left");
  expect(labelStyle.backgroundImage).toContain("linear-gradient");

  // Conflict badge in top-right corner must never overlap any character of course text
  const conflictBadge = page.getByTestId("timetable-conflict-badge").first();
  await expect(conflictBadge).toBeVisible();
  const noOverlap = await conflictBadge.evaluate((badge) => {
    const card = badge.closest("button");
    const textEl = card?.querySelector('[data-testid="timetable-course-label"]');
    if (!card || !textEl) return false;
    const bRect = badge.getBoundingClientRect();
    const tRect = textEl.getBoundingClientRect();
    return bRect.bottom <= tRect.top + 1 || bRect.right <= tRect.left + 1 || bRect.left >= tRect.right - 1;
  });
  expect(noOverlap).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);

  // 2. Auday-style /capture: enabled 1-tap Hero CTA with 0 sessions & streamlined bottom tools
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { title?: string; courseName?: string; sessionMode?: string };
      await route.fulfill({
        status: 201,
        json: {
          id: body.sessionMode === "meeting" ? "meet-auto-1" : "cap-auto-1",
          courseId: "c-1",
          courseName: body.courseName || (body.sessionMode === "meeting" ? "会议记录" : "今日课堂"),
          title: body.title || "即时会话",
          sessionMode: body.sessionMode || "lecture",
          startedAt: "2026-11-26T10:00:00Z",
          audioSegmentCount: 0,
          visualSnapshotCount: 0,
          noteBlockCount: 0,
          needsReviewCount: 0,
          durationMs: 0,
        },
      });
      return;
    }
    await route.fulfill({ json: [] });
  });

  await page.goto("/capture");
  await expect(page.getByTestId("start-capture")).toBeEnabled();
  await expect(page.getByTestId("capture-photo")).toBeVisible();
  await expect(page.getByTestId("capture-ppt")).toBeVisible();
  await expect(page.getByTestId("audio-import-btn")).toBeVisible();
  await expect(page.getByTestId("capture-quick-note")).toBeVisible();
  await expect(page.getByTestId("capture-question")).toHaveCount(0);

  // 3. Doubao-style /meetings: open & immediately generate+save without mandatory pre-create form
  let savedMinutes = "";
  let savedTranscript = "";
  await page.route(/\/api\/(v1\/)?meetings\/meet-auto-1\/minutes\/generate$/, async (route) => {
    const body = route.request().postDataJSON() as { transcript?: string };
    expect(body.transcript).toContain("下周二前完成语音转写联调");
    await route.fulfill({
      status: 200,
      json: {
        minutesMd: "### 讨论要点\n- 完成语音转写联调\n\n### 行动项\n- 下周二前交付上线",
        model: "deepseek-flash",
      },
    });
  });
  await page.route(/\/api\/(v1\/)?meetings\/meet-auto-1\/minutes$/, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { minutesMd: string; transcript?: string };
      savedMinutes = body.minutesMd;
      savedTranscript = body.transcript ?? savedTranscript;
    }
    await route.fulfill({
      status: 200,
      json: {
        transcriptionAvailable: true,
        title: "会议 · 下周二前完成语音转写联调",
        transcript: savedTranscript,
        minutesMd: savedMinutes,
        audioSegments: [],
      },
    });
  });

  await page.goto("/meetings");
  await expect(page.getByTestId("meeting-record-toggle")).toBeEnabled();
  await page.getByTestId("meeting-tab-transcript").click();
  await page.getByTestId("meeting-transcript-input").fill("全员讨论：下周二前完成语音转写联调并保持单一接口。");
  await page.getByTestId("meeting-generate-from-transcript").click();
  await expect(page.getByTestId("meeting-minutes-rendered")).toBeVisible();
  await expect(page.getByTestId("meeting-minutes-rendered")).toContainText("完成语音转写联调");
  expect(savedMinutes).toContain("下周二前交付上线");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);
});

test("home 传课件 opens Courseware repository supporting ppt/pptx/pdf, custom folders, AI extraction, and delete", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) =>
    route.fulfill({ json: [{ id: "c-sig", name: "信号分析与处理" }] }),
  );
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/(v1\/)?timetable\/current(?:\?.*)?$/, (route) => route.fulfill({ status: 404, json: {} }));
  await page.route(/\/api\/(v1\/)?device\/handoff(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { dueFlashcardCount: 0, openHomeworkCount: 0 } }),
  );

  const cwItems: Array<Record<string, unknown>> = [
    {
      id: "cw-1",
      courseId: "c-sig",
      courseName: "信号分析与处理",
      folderName: "默认仓库",
      title: "第三章 采样定理与频谱分析",
      fileName: "sampling.pptx",
      fileType: "pptx",
      fileSize: 204800,
      pageCount: 2,
      storageUrl: "/media/cw_cw-1/courseware/sampling.pptx",
      aiSummaryMd: "",
      keyPoints: [],
      linkedSessionId: null,
      slides: [
        { page: 1, title: "采样定理", text: "连续信号离散化的核心条件" },
        { page: 2, title: "防混叠滤波", text: "f_s >= 2 f_max" },
      ],
      extractedText: "采样定理 连续信号离散化",
      createdAt: "2026-11-26T08:00:00Z",
      updatedAt: "2026-11-26T08:00:00Z",
    },
  ];

  await page.route(/\/api\/(v1\/)?courseware(?:\?.*)?$/, (route) => route.fulfill({ json: cwItems }));
  await page.route(/\/api\/(v1\/)?courseware\/cw-1$/, async (route) => {
    if (route.request().method() === "DELETE") {
      cwItems.length = 0;
      await route.fulfill({ json: { deleted: true, id: "cw-1" } });
      return;
    }
    await route.fulfill({ json: cwItems[0] });
  });
  await page.route(/\/api\/(v1\/)?courseware\/cw-1\/analyze$/, async (route) => {
    cwItems[0] = {
      ...cwItems[0],
      linkedSessionId: "sess-cw-1",
      aiSummaryMd: "### 采样定理重点提炼\n- 保证采样频率至少为最高频率的两倍",
      keyPoints: [
        {
          title: "奈奎斯特采样条件",
          summary: "防止频谱混叠的最低无失真采样频率条件。",
          importance: "formula",
          slideRange: "P1-P2",
          formulas: ["f_s \\ge 2f_{max}"],
        },
      ],
    };
    await route.fulfill({
      status: 200,
      json: {
        courseware: cwItems[0],
        createdNotes: 1,
        sessionId: "sess-cw-1",
        model: "deepseek-flash",
        usedLlm: true,
      },
    });
  });

  // 1. Clicking 传课件 on Home enters /courseware repository instead of immediate file prompt
  await page.goto("/");
  await page.getByTestId("home-tool-courseware").click();
  await page.waitForURL(/\/courseware(?:\?|$)/);
  await expect(page.getByText("支持 .ppt / .pptx / .pdf")).toBeVisible();

  // 2. Self-built repository folder creation
  await page.getByTestId("courseware-new-folder").first().click();
  await page.getByTestId("courseware-new-folder-input").fill("期中高频复习");
  await page.getByTestId("courseware-folder-submit").click();
  await expect(page.getByTestId("courseware-folder-tabs")).toContainText("期中高频复习");
  await page.getByRole("button", { name: /全部仓库/ }).click();

  // 3. AI analyze courseware & switch to slide text view
  await expect(page.getByTestId("courseware-item").first()).toContainText(/pptx/i);
  await page.getByTestId("courseware-analyze-btn").click();
  await expect(page.getByTestId("courseware-keypoints-view")).toContainText("奈奎斯特采样条件");
  await page.getByTestId("courseware-tab-slides").click();
  await expect(page.getByTestId("courseware-slides-view")).toContainText("连续信号离散化");

  // 4. Delete with importance confirmation dialog
  await page.getByTestId("courseware-delete-btn").first().click();
  await expect(page.getByTestId("delete-confirm-dialog")).toContainText("高重要度档案");
  await page.getByTestId("delete-confirm-btn").click();
  await expect(page.getByTestId("courseware-item")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2);
});

test("capture create dialog starts empty without sample defaults and settings verifies device permissions", async ({ page }) => {
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.goto("/capture");
  await page.getByTestId("capture-create-open").click();
  const courseInput = page.getByTestId("create-course-name");
  const titleInput = page.getByTestId("create-session-title");
  await expect(courseInput).toHaveValue("");
  await expect(titleInput).toHaveValue("");
  await expect(courseInput).not.toHaveAttribute("placeholder", /工程数学/);
  await expect(titleInput).not.toHaveAttribute("placeholder", /梯度下降/);

  await page.goto("/settings");
  await page.getByTestId("settings-permissions-btn").click();
  const dialog = page.getByTestId("permissions-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("一键检测并申请权限")).toHaveCount(0);
  for (const key of ["microphone", "camera", "photos", "audioFiles", "notifications", "wakeLock"]) {
    await expect(dialog.getByTestId(`perm-row-${key}`)).toBeVisible();
  }
  const singleReqBtn = dialog.locator('[data-testid^="perm-request-"]').first();
  if (await singleReqBtn.count()) {
    await singleReqBtn.click();
    await expect(dialog.getByRole("status")).toBeVisible();
  }
  await page.keyboard.press("Escape");

  await page.goto("/about");
  await expect(page.getByTestId("about-author-wechat")).toContainText("xbdcjmx");
  await expect(page.getByTestId("about-copy-wechat-btn")).toBeVisible();
});

test("email code registration, login, and profile persistence work end to end", async ({ page }) => {
  const uniqueEmail = `e2e.${Date.now()}@campus.edu.cn`;
  await page.goto("/settings");
  await page.getByRole("button", { name: "登录 / 注册" }).click();
  const authDialog = page.getByRole("dialog");
  await authDialog.getByRole("button", { name: "邮箱注册" }).click();
  await authDialog.getByTestId("auth-email-input").fill(uniqueEmail);
  await authDialog.getByTestId("auth-send-code-btn").click();
  await expect(authDialog.getByTestId("auth-dev-code-hint")).toBeVisible();
  await authDialog.getByRole("button", { name: "填入验证码" }).click();
  await authDialog.getByTestId("auth-password-input").fill("campusPass123");
  await authDialog.getByTestId("auth-reg-nickname").fill("陈同学");
  await authDialog.getByTestId("auth-reg-school").fill("沈阳理工大学");
  await authDialog.getByRole("button", { name: "邮箱注册并登录" }).click();

  await expect(authDialog).toBeHidden();
  await expect(page.getByTestId("account-display-name")).toHaveText("陈同学");
  await expect(page.getByTestId("account-email-text")).toContainText(uniqueEmail);
  await expect(page.getByTestId("account-profile-summary")).toContainText("沈阳理工大学");

  // Edit and persist additional personal info to backend
  await page.getByTestId("settings-edit-profile-btn").click();
  const profDialog = page.getByTestId("profile-dialog");
  await expect(profDialog).toBeVisible();
  await expect(profDialog.getByTestId("profile-nickname-input")).toBeFocused();
  await profDialog.getByTestId("profile-major-input").fill("人工智能");
  await profDialog.getByTestId("profile-grade-input").fill("大三");
  await profDialog.getByTestId("profile-bio-input").fill("坚持每日复习闪卡");
  await expect(profDialog.getByTestId("profile-major-input")).toHaveValue("人工智能");
  await profDialog.getByTestId("profile-save-btn").click();
  await expect(profDialog).toBeHidden();
  await expect(page.getByTestId("account-profile-summary")).toContainText("人工智能");
  await expect(page.getByTestId("account-profile-summary")).toContainText("坚持每日复习闪卡");

  // Reload confirms backend persistence via /auth/me
  await page.reload();
  await expect(page.getByTestId("account-display-name")).toHaveText("陈同学");
  await expect(page.getByTestId("account-profile-summary")).toContainText("人工智能");

  // Logout & re-login with email + password
  await page.getByTestId("settings-logout-btn").click();
  await page.getByRole("dialog").getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("button", { name: "登录 / 注册" })).toBeVisible();

  await page.getByRole("button", { name: "登录 / 注册" }).click();
  const reloginDialog = page.getByRole("dialog");
  await reloginDialog.getByTestId("auth-email-input").fill(uniqueEmail);
  await reloginDialog.getByTestId("auth-password-input").fill("campusPass123");
  await reloginDialog.getByRole("button", { name: "登录邮箱" }).click();
  await expect(reloginDialog).toBeHidden();
  await expect(page.getByTestId("account-display-name")).toHaveText("陈同学");
  await expect(page.getByTestId("account-profile-summary")).toContainText("人工智能");
});

test("unified continuous capture player, click-to-enter session switcher, back-guard, and Agent bottom-pinned layout", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      json: [
        {
          id: "lec-1",
          courseId: "c1",
          courseName: "高等数学",
          title: "导数与偏导数",
          sessionMode: "lecture",
          startedAt: "2026-11-26T08:00:00Z",
          audioSegmentCount: 2,
          visualSnapshotCount: 0,
          noteBlockCount: 0,
          needsReviewCount: 0,
          durationMs: 18000,
        },
        {
          id: "lec-2",
          courseId: "c2",
          courseName: "自动控制原理",
          title: "根轨迹法",
          sessionMode: "lecture",
          startedAt: "2026-11-26T10:00:00Z",
          audioSegmentCount: 1,
          visualSnapshotCount: 0,
          noteBlockCount: 0,
          needsReviewCount: 0,
          durationMs: 9000,
        },
      ],
    });
  });
  await page.route(/\/api\/(v1\/)?sessions\/lec-1\/detail$/, async (route) => {
    await route.fulfill({
      json: {
        id: "lec-1",
        courseId: "c1",
        courseName: "高等数学",
        title: "导数与偏导数",
        sessionMode: "lecture",
        startedAt: "2026-11-26T08:00:00Z",
        audioSegments: [
          { id: "a1", startMs: 0, endMs: 9000, transcript: "偏导数定义。", confidence: 0.9, asrEngine: "mock", audioUrl: "/media/lec-1/audio/a1.wav" },
          { id: "a2", startMs: 9000, endMs: 18000, transcript: "梯度方向。", confidence: 0.9, asrEngine: "mock", audioUrl: "/media/lec-1/audio/a2.wav" },
        ],
        visualSnapshots: [],
        noteBlocks: [],
        doubtMarkers: [],
      },
    });
  });
  await page.route(/\/api\/(v1\/)?sessions\/lec-2\/detail$/, async (route) => {
    await route.fulfill({
      json: {
        id: "lec-2",
        courseId: "c2",
        courseName: "自动控制原理",
        title: "根轨迹法",
        sessionMode: "lecture",
        startedAt: "2026-11-26T10:00:00Z",
        audioSegments: [],
        visualSnapshots: [],
        noteBlocks: [],
        doubtMarkers: [],
      },
    });
  });
  await page.route(/\/api\/(v1\/)?sessions\/lec-1\/audio\/merge$/, async (route) => {
    await route.fulfill({
      json: { mergedAudioUrl: "/media/lec-1/audio/merged.wav", totalDurationMs: 18000, segmentCount: 2 },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: /课堂录音/ }).first().click();
  await expect(page).toHaveURL(/\/capture/);
  await expect(page.getByTestId("capture-session-select")).toHaveCount(0);

  // Unified continuous recording player (ONE audio player instead of segmented cards)
  const audioBox = page.getByTestId("audio-segments-list");
  await expect(audioBox).toContainText("整段课堂录音 · 00:00 - 00:18");
  await expect(audioBox.locator("audio")).toHaveCount(1);
  await expect(audioBox).not.toContainText("第 1 段");

  // Click-to-enter session switcher replaces dropdown
  await page.getByTestId("capture-session-picker").click();
  await page.getByTestId("capture-session-card-lec-2").click();
  await expect(page.getByTestId("capture-context-title")).toContainText("自动控制原理 · 根轨迹法");

  // Hardware back from /capture returns cleanly inside app to / instead of exiting
  await page.evaluate(() => window.dispatchEvent(new Event("scholarpulse:hardware-back")));
  await expect(page).toHaveURL(/\/$/);

  // Agent page composer stays pinned above bottom navigation bar on mobile
  await page.goto("/agent");
  const textboxBox = await page.getByRole("textbox", { name: "消息输入框" }).boundingBox();
  const navBox = await page.getByTestId("mobile-nav").boundingBox();
  expect(textboxBox).not.toBeNull();
  expect(navBox).not.toBeNull();
  expect(navBox!.y - (textboxBox!.y + textboxBox!.height)).toBeLessThan(120);
});

test("multi-speaker dialogue view supports speaker renaming and mobile subpages avoid native selects and dead-end 401 screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  // 1. /settings/models on 401 still renders unified ← 我的 back link + login CTA (no dead-end)
  await page.route("**/api/**/settings/models", (route) =>
    route.fulfill({ status: 401, json: { errorCode: "AUTH_REQUIRED", detail: "请登录后访问，或重新登录。" } }),
  );
  await page.goto("/settings/models");
  await expect(page.getByRole("link", { name: "返回我的" })).toBeVisible();
  await expect(page.getByRole("link", { name: /前往.*登录/ })).toHaveAttribute("href", "/settings");

  // 2. Multi-speaker dialogue view on /capture renders speaker chips + inline speaker rename
  const spkSession = {
    id: "lec-spk-1",
    courseId: "c1",
    courseName: "高等数学",
    title: "双人声纹演示",
    sessionMode: "lecture",
    startedAt: "2026-11-27T08:00:00Z",
    audioSegmentCount: 1,
    visualSnapshotCount: 0,
    noteBlockCount: 0,
    needsReviewCount: 0,
    durationMs: 10000,
  };
  let renamedSpk1 = "说话人 1";
  await page.route(/\/api\/(v1\/)?sessions(?:\?.*)?$/, (route) => route.fulfill({ json: [spkSession] }));
  await page.route(/\/api\/(v1\/)?sessions\/lec-spk-1\/detail$/, (route) =>
    route.fulfill({
      json: {
        session: spkSession,
        audioSegments: [
          {
            id: "seg-spk-1",
            sessionId: "lec-spk-1",
            startMs: 0,
            endMs: 10000,
            transcript: `${renamedSpk1}：今天学习梯度下降与偏导数。\n说话人 2：老师，步长太大会不会震荡？`,
            confidence: 0.94,
            speakerId: "multi",
            speakerLabel: "多人对话（2人）",
            asrEngine: "local_sherpa",
            audioUrl: "/media/lec-spk-1/audio/demo.wav",
            wordTimestamps: [
              { kind: "turn", speakerId: "spk_1", speakerLabel: renamedSpk1, startMs: 0, endMs: 4800, text: "今天学习梯度下降与偏导数。", confidence: 0.94 },
              { kind: "turn", speakerId: "spk_2", speakerLabel: "说话人 2", startMs: 5200, endMs: 9600, text: "老师，步长太大会不会震荡？", confidence: 0.94 },
            ],
          },
        ],
        snapshots: [],
        noteBlocks: [],
        doubtMarkers: [],
      },
    }),
  );
  await page.route(/\/api\/(v1\/)?sessions\/lec-spk-1\/speakers\/rename$/, async (route) => {
    const body = route.request().postDataJSON() as { newLabel: string };
    renamedSpk1 = body.newLabel;
    await route.fulfill({ status: 200, json: { updatedSegments: 1, updatedTurns: 1, newLabel: renamedSpk1 } });
  });

  await page.goto("/capture?sessionId=lec-spk-1");
  await expect(page.getByTestId("speaker-transcript")).toBeVisible();
  await expect(page.getByTestId("speaker-turn-item")).toHaveCount(2);
  await expect(page.getByTestId("speaker-chips")).toContainText("已区分 2 位说话人");
  await page.getByTestId("speaker-rename-trigger-spk_1").click();
  await page.getByTestId("speaker-rename-input").fill("王老师");
  await page.getByTestId("speaker-rename-submit").click();
  await expect(page.getByTestId("speaker-transcript")).toContainText("王老师");

  // 3. Mobile subpages have zero native <select> dropdowns
  await page.route(/\/api\/(v1\/)?courses(?:\?.*)?$/, (route) => route.fulfill({ json: [{ id: "c1", name: "高等数学" }] }));
  await page.route(/\/api\/(v1\/)?flashcards(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/(v1\/)?homework(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/(v1\/)?courseware(?:\?.*)?$/, (route) => route.fulfill({ json: [] }));
  for (const subPath of ["/notes", "/homework", "/review", "/courseware"]) {
    await page.goto(subPath);
    await expect(page.locator("select")).toHaveCount(0);
  }
});
