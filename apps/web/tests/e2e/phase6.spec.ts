import { expect, test } from "@playwright/test";

const modelSettings = {
  deepseekConfigured: true,
  deepseekKeyMasked: "sk-****abcd",
  deepseekBaseUrl: "https://api.deepseek.com",
  deepseekReasoningModel: "deepseek-v4-pro",
  deepseekFastModel: "deepseek-v4-flash",
  dashscopeConfigured: false,
  dashscopeKeyMasked: null,
  dashscopeBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  qwenVlModel: "qwen-vl-max-latest",
  asrRealtimeModel: "paraformer-realtime-v2",
  asrFileModel: "paraformer-v2",
  embeddingModel: "text-embedding-v3",
  rerankModel: "gte-rerank-v2",
  enableRerank: true,
  presets: [
    {
      id: "deepseek-official",
      name: "DeepSeek 官方",
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com",
      reasoningModel: "deepseek-v4-pro",
      fastModel: "deepseek-v4-flash",
    },
  ],
};

const card = {
  id: "card-1",
  sessionId: "session-demo",
  courseId: "course-demo",
  noteBlockId: "note-1",
  frontMd: "问题：梯度下降的更新方向由什么决定？",
  backMd: "答案内容：由损失函数对权重的偏导决定。",
  tags: ["梯度"],
  easeFactor: 2.5,
  intervalDays: 1,
  repetitions: 0,
  nextReviewAt: "2026-01-01T00:00:00Z",
  lastReviewedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
};

const sessions = [
  {
    id: "session-demo",
    courseId: "course-demo",
    title: "梯度下降",
    startedAt: "2026-01-01T00:00:00Z",
    syncStatus: "synced",
    deviceOrigin: "phone",
    createdAt: "2026-01-01T00:00:00Z",
    courseName: "工程数学",
    audioSegmentCount: 1,
    visualSnapshotCount: 0,
    noteBlockCount: 2,
    needsReviewCount: 0,
    durationMs: 60000,
  },
];

test("review: flip card and grade once", async ({ page }) => {
  let reviews = 0;
  let due: Array<typeof card> = [card];
  await page.route(/\/api\/(v1\/)?flashcards\?dueOnly=true$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(due) }),
  );
  await page.route(/\/api\/(v1\/)?sessions$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(sessions) }),
  );
  await page.route(/\/api\/(v1\/)?flashcards\/card-1\/review$/, async (route) => {
    reviews += 1;
    due = [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...card, repetitions: 1 }),
    });
  });

  await page.goto("/review");
  await expect(page.getByTestId("flashcard-review")).toBeVisible({ timeout: 6000 });
  await page.getByTestId("flashcard-card").click();
  await expect(page.getByText("答案内容：由损失函数对权重的偏导决定。")).toBeVisible();
  const ratings = page.getByTestId("flashcard-ratings").getByRole("button");
  await expect(ratings).toHaveCount(4);
  await ratings.nth(2).evaluate((element) => {
    const button = element as HTMLButtonElement;
    button.click();
    button.click();
  });
  await expect.poll(() => reviews).toBe(1);
  await expect(page.getByText("今日没有到期卡片")).toBeVisible({ timeout: 10000 });
});

test("model settings: retries after the API proxy fails", async ({ page }) => {
  let apiAvailable = false;
  await page.route(/\/api\/(v1\/)?settings\/models$/, (route) =>
    apiAvailable
      ? route.fulfill({ json: modelSettings })
      : route.fulfill({ status: 500, body: "Internal Server Error" }),
  );

  await page.goto("/settings/models");
  const retry = page.getByRole("button", { name: "重试加载" });
  await expect(retry).toBeVisible();
  await expect(page.getByText("暂时无法连接配置服务。", { exact: false })).toBeVisible();
  apiAvailable = true;
  await retry.click();
  await expect(page.getByTestId("settings-form")).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test("settings: masked key is display-only and theme persists", async ({ page }) => {
  await page.route(/\/api\/(v1\/)?settings\/models$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(modelSettings),
    }),
  );
  await page.route(/\/api\/(v1\/)?sessions$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(sessions) }),
  );

  await page.goto("/settings");
  await expect(page.getByTestId("model-settings-form")).toBeVisible({ timeout: 6000 });
  await expect(page.getByTestId("settings-deepseek-key")).toHaveAttribute(
    "placeholder",
    "sk-****abcd",
  );

  const themeSection = page.getByTestId("settings-theme");
  const toggles = page.getByTestId("theme-toggle");
  await expect(toggles).toHaveCount(3);
  await toggles.first().getByTestId("theme-dark").click();
  for (let index = 0; index < 3; index += 1) {
    await expect(toggles.nth(index)).toHaveAttribute("data-theme-mode", "dark");
    await expect(toggles.nth(index).getByTestId("theme-dark")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(
    true,
  );
  await page.reload();
  const reloadedToggles = page.getByTestId("theme-toggle");
  await expect(reloadedToggles).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    await expect(reloadedToggles.nth(index)).toHaveAttribute("data-theme-mode", "dark");
  }
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(true);
  await themeSection.getByTestId("theme-light").click();
  for (let index = 0; index < 3; index += 1) {
    await expect(reloadedToggles.nth(index)).toHaveAttribute("data-theme-mode", "light");
  }
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(false);
});
