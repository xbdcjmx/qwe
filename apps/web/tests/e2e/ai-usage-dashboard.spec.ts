import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/30326/.gemini/antigravity/brain/f2fe4be7-2adf-4bef-9f62-6ded03b25056";

function buildMockUsagePayload(overrides?: {
  budget?: number | null;
  customDeepseek?: boolean;
  empty?: boolean;
}) {
  if (overrides?.empty) {
    return {
      period: "month",
      month: "2026-11",
      monthLabel: "2026年11月",
      availableMonths: ["2026-11"],
      usdToCny: 7.25,
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      requestCount: 0,
      successCount: 0,
      avgLatencyMs: 0,
      estimatedCostCny: 0,
      estimatedCostUsd: 0,
      cacheSavedCny: 0,
      cacheSavedUsd: 0,
      projectedMonthCostCny: 0,
      projectedMonthCostUsd: 0,
      monthlyBudgetCny: null,
      budgetUsedPct: null,
      models: [],
      dailyBreakdown: [],
      taskBreakdown: [],
      customPrices: {},
      pricingCatalog: [
        {
          id: "deepseek-flash",
          provider: "deepseek",
          providerName: "DeepSeek",
          displayName: "DeepSeek-V4.1 Flash / Chat / V3",
          currency: "CNY",
          inputPer1M: 2.0,
          cachedInputPer1M: 0.5,
          outputPer1M: 8.0,
          note: "DeepSeek 通用高速官方标准价（缓存命中 ¥0.5/M）",
        },
      ],
    };
  }

  const dsCost = overrides?.customDeepseek ? 1.8 : 3.25;
  const totalCny = Number((dsCost + 5.4375 + 1.12).toFixed(4));
  const totalUsd = Number((totalCny / 7.25).toFixed(4));
  const budget = overrides?.budget !== undefined ? overrides.budget : 30;
  const budgetPct = budget ? Number(((totalCny / budget) * 100).toFixed(1)) : null;

  return {
    period: "month",
    month: "2026-11",
    monthLabel: "2026年11月",
    availableMonths: ["2026-11", "2026-10"],
    usdToCny: 7.25,
    totalTokens: 2_080_000,
    promptTokens: 1_550_000,
    completionTokens: 530_000,
    cachedTokens: 500_000,
    requestCount: 68,
    successCount: 67,
    avgLatencyMs: 920.5,
    estimatedCostCny: totalCny,
    estimatedCostUsd: totalUsd,
    cacheSavedCny: 0.75,
    cacheSavedUsd: 0.1034,
    projectedMonthCostCny: Number((totalCny * 1.15).toFixed(4)),
    projectedMonthCostUsd: Number((totalUsd * 1.15).toFixed(4)),
    monthlyBudgetCny: budget,
    budgetUsedPct: budgetPct,
    models: [
      {
        model: "gpt-4o",
        provider: "openai",
        providerLabel: "OpenAI",
        requestCount: 14,
        promptTokens: 100_000,
        completionTokens: 50_000,
        totalTokens: 150_000,
        cachedTokens: 0,
        avgLatencyMs: 1420.0,
        currency: "USD",
        inputPricePer1M: 2.5,
        cachedInputPricePer1M: 1.25,
        outputPricePer1M: 10.0,
        pricingSource: "official",
        pricingLabel: "OpenAI 官方定价",
        estimatedCostNative: 0.75,
        estimatedCostCny: 5.4375,
        estimatedCostUsd: 0.75,
        cacheSavedCny: 0,
        sharePct: 55.4,
      },
      {
        model: "deepseek-flash",
        provider: "deepseek",
        providerLabel: "DeepSeek",
        requestCount: 38,
        promptTokens: 1_000_000,
        completionTokens: 250_000,
        totalTokens: 1_250_000,
        cachedTokens: 500_000,
        avgLatencyMs: 780.2,
        currency: "CNY",
        inputPricePer1M: overrides?.customDeepseek ? 1.0 : 2.0,
        cachedInputPricePer1M: overrides?.customDeepseek ? 0.2 : 0.5,
        outputPricePer1M: overrides?.customDeepseek ? 4.0 : 8.0,
        pricingSource: overrides?.customDeepseek ? "custom_override" : "official",
        pricingLabel: overrides?.customDeepseek ? "自定义单价" : "DeepSeek 官方定价",
        estimatedCostNative: dsCost,
        estimatedCostCny: dsCost,
        estimatedCostUsd: Number((dsCost / 7.25).toFixed(4)),
        cacheSavedCny: 0.75,
        sharePct: 33.1,
      },
      {
        model: "qwen-vl-max-latest",
        provider: "dashscope",
        providerLabel: "阿里云百炼",
        requestCount: 9,
        promptTokens: 250_000,
        completionTokens: 40_000,
        totalTokens: 290_000,
        cachedTokens: 0,
        avgLatencyMs: 1180.0,
        currency: "CNY",
        inputPricePer1M: 3.0,
        cachedInputPricePer1M: 0.75,
        outputPricePer1M: 9.0,
        pricingSource: "official",
        pricingLabel: "阿里云百炼 官方定价",
        estimatedCostNative: 1.12,
        estimatedCostCny: 1.12,
        estimatedCostUsd: 0.1545,
        cacheSavedCny: 0,
        sharePct: 11.4,
      },
      {
        model: "qwen3:8b",
        provider: "ollama",
        providerLabel: "Ollama 本地",
        requestCount: 7,
        promptTokens: 200_000,
        completionTokens: 190_000,
        totalTokens: 390_000,
        cachedTokens: 0,
        avgLatencyMs: 410.0,
        currency: "CNY",
        inputPricePer1M: 0,
        cachedInputPricePer1M: 0,
        outputPricePer1M: 0,
        pricingSource: "local_free",
        pricingLabel: "本地零费用",
        estimatedCostNative: 0,
        estimatedCostCny: 0,
        estimatedCostUsd: 0,
        cacheSavedCny: 0,
        sharePct: 0,
      },
    ],
    dailyBreakdown: [
      { date: "2026-11-22", label: "11/22", requestCount: 5, promptTokens: 120000, completionTokens: 40000, totalTokens: 160000, estimatedCostCny: 0.72, estimatedCostUsd: 0.099 },
      { date: "2026-11-23", label: "11/23", requestCount: 9, promptTokens: 240000, completionTokens: 80000, totalTokens: 320000, estimatedCostCny: 1.48, estimatedCostUsd: 0.204 },
      { date: "2026-11-24", label: "11/24", requestCount: 12, promptTokens: 310000, completionTokens: 110000, totalTokens: 420000, estimatedCostCny: 2.05, estimatedCostUsd: 0.283 },
      { date: "2026-11-25", label: "11/25", requestCount: 6, promptTokens: 180000, completionTokens: 60000, totalTokens: 240000, estimatedCostCny: 0.94, estimatedCostUsd: 0.13 },
      { date: "2026-11-26", label: "11/26", requestCount: 14, promptTokens: 340000, completionTokens: 120000, totalTokens: 460000, estimatedCostCny: 2.38, estimatedCostUsd: 0.328 },
      { date: "2026-11-27", label: "11/27", requestCount: 10, promptTokens: 190000, completionTokens: 65000, totalTokens: 255000, estimatedCostCny: 1.15, estimatedCostUsd: 0.159 },
      { date: "2026-11-28", label: "11/28", requestCount: 12, promptTokens: 170000, completionTokens: 55000, totalTokens: 225000, estimatedCostCny: 1.09, estimatedCostUsd: 0.15 },
    ],
    taskBreakdown: [
      { taskGroup: "assistant", label: "AI 助教问答", requestCount: 38, totalTokens: 1_250_000, estimatedCostCny: dsCost, estimatedCostUsd: Number((dsCost / 7.25).toFixed(4)), sharePct: 60.1 },
      { taskGroup: "notes", label: "课堂笔记与纪要", requestCount: 14, totalTokens: 540_000, estimatedCostCny: 5.4375, estimatedCostUsd: 0.75, sharePct: 26.0 },
      { taskGroup: "vision", label: "板书与课件识别", requestCount: 16, totalTokens: 290_000, estimatedCostCny: 1.12, estimatedCostUsd: 0.1545, sharePct: 13.9 },
    ],
    customPrices: overrides?.customDeepseek
      ? { "deepseek:deepseek-flash": { currency: "CNY", inputPer1M: 1.0, cachedInputPer1M: 0.2, outputPer1M: 4.0 } }
      : {},
    pricingCatalog: [
      { id: "deepseek-v4-pro", provider: "deepseek", providerName: "DeepSeek", displayName: "DeepSeek-V4 Pro / Reasoner / R1", currency: "CNY", inputPer1M: 4.0, cachedInputPer1M: 1.0, outputPer1M: 16.0, note: "DeepSeek 深度推理官方标准价" },
      { id: "deepseek-flash", provider: "deepseek", providerName: "DeepSeek", displayName: "DeepSeek-V4.1 Flash / Chat / V3", currency: "CNY", inputPer1M: 2.0, cachedInputPer1M: 0.5, outputPer1M: 8.0, note: "DeepSeek 通用高速官方标准价" },
      { id: "gpt-6.2-astra", provider: "openai", providerName: "OpenAI", displayName: "GPT-6.2 Astra / GPT-5 / GPT-4o", currency: "USD", inputPer1M: 2.5, cachedInputPer1M: 1.25, outputPer1M: 10.0, note: "OpenAI 旗舰多模态与推理定价" },
      { id: "claude-sonnet-5-5", provider: "claude", providerName: "Claude", displayName: "Claude Sonnet 5.5 / Sonnet 4", currency: "USD", inputPer1M: 3.0, cachedInputPer1M: 0.3, outputPer1M: 15.0, note: "Anthropic Sonnet 主力定价" },
      { id: "ollama-local", provider: "ollama", providerName: "Ollama 本地", displayName: "本地部署模型（Ollama / LM Studio）", currency: "CNY", inputPer1M: 0, cachedInputPer1M: 0, outputPer1M: 0, note: "完全离线本地推理，API 费用为 ¥0" },
    ],
  };
}

test.describe("AI 用量看板（设置入口 + 本月 Token 与厂商定价费用预估 + 浅/深色 390px）", () => {
  test("我的入口显示本月费用徽章 -> 进入看板查看明细、切换币种、改单价/预算与深色模式", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    let customDeepseek = false;
    let budget: number | null = 30;
    let lastPrefBody: Record<string, unknown> | null = null;

    await page.route("**/api/v1/settings/usage**", async (route) => {
      if (route.request().url().includes("/preferences") && route.request().method() === "PUT") {
        lastPrefBody = route.request().postDataJSON() as Record<string, unknown>;
        if (typeof lastPrefBody.monthlyBudgetCny === "number") {
          budget = lastPrefBody.monthlyBudgetCny;
        }
        if (lastPrefBody.customPrices) {
          customDeepseek = true;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            monthlyBudgetCny: budget,
            usdToCny: 7.25,
            customPrices: customDeepseek
              ? { "deepseek:deepseek-flash": { currency: "CNY", inputPer1M: 1.0, cachedInputPer1M: 0.2, outputPer1M: 4.0 } }
              : {},
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildMockUsagePayload({ budget, customDeepseek })),
      });
    });

    await page.addInitScript(() => {
      window.localStorage.setItem("scholarpulse-theme", "light");
    });

    // 1. 先从「我的 (/settings)」确认均匀菜单行与本月费用徽章
    await page.goto("/settings", { waitUntil: "networkidle" });
    const usageLink = page.getByTestId("settings-usage-link");
    await expect(usageLink).toBeVisible();
    await expect(page.getByTestId("settings-usage-badge")).toHaveText("本月 ¥9.81");

    // 点击进入 /settings/usage
    await usageLink.click();
    await page.waitForURL("**/settings/usage");
    await expect(page.getByTestId("usage-hero-card")).toBeVisible();
    await expect(page.getByTestId("usage-total-cost")).toHaveText("¥9.81");
    await expect(page.getByTestId("usage-total-tokens")).toHaveText("2.08M");
    await expect(page.getByTestId("usage-cache-saved")).toContainText("¥0.75");
    await expect(page.getByTestId("usage-budget-bar")).toContainText("已用 32.7%");
    await expect(page.getByTestId("usage-daily-chart")).toBeVisible();
    await expect(page.getByTestId("usage-models-section")).toContainText("gpt-4o");
    await expect(page.getByTestId("usage-models-section")).toContainText("deepseek-flash");
    await expect(page.getByTestId("usage-models-section")).toContainText("本地零费用");
    await expect(page.getByTestId("usage-tasks-section")).toContainText("AI 助教问答");

    // 零横向溢出 + 零原生 <select>
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      nativeSelects: document.querySelectorAll("select").length,
    }));
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(metrics.nativeSelects).toBe(0);

    // 浅色模式完整 390px 截图
    await page.screenshot({ path: `${ARTIFACT_DIR}/ai-usage-390.png`, fullPage: true });

    // 2. 切换显示币种 CNY -> USD
    await page.getByTestId("usage-currency-toggle").click();
    await expect(page.getByTestId("usage-total-cost")).toHaveText("$1.35");
    await page.getByTestId("usage-currency-toggle").click();
    await expect(page.getByTestId("usage-total-cost")).toHaveText("¥9.81");

    // 3. 展开厂商参考单价表
    await page.getByTestId("usage-catalog-toggle").click();
    await expect(page.getByText("Claude Sonnet 5.5 / Sonnet 4")).toBeVisible();

    // 4. 修改模型单价与月度预算 -> 触发 PUT 并实时重算费用
    await page.getByTestId("usage-edit-price-1").click();
    await expect(page.getByTestId("usage-prefs-dialog")).toBeVisible();
    await page.getByTestId("usage-budget-input").fill("50");
    await page.getByTestId("usage-custom-input-price").fill("1.0");
    await page.getByTestId("usage-custom-output-price").fill("4.0");
    await page.getByTestId("usage-prefs-save").click();
    await expect(page.getByTestId("usage-prefs-dialog")).toBeHidden();
    expect(lastPrefBody).not.toBeNull();
    await expect(page.getByTestId("usage-total-cost")).toHaveText("¥8.36");
    await expect(page.getByTestId("usage-budget-bar")).toContainText("月度预算 ¥50.00");

    // 5. 深色模式视觉验证与 390px 截图
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      window.localStorage.setItem("scholarpulse-theme", "dark");
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(180);
    await page.screenshot({ path: `${ARTIFACT_DIR}/dark-ai-usage-390.png`, fullPage: true });
  });

  test("本月 0 调用时展示干净空态与参考单价入口", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/v1/settings/usage**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildMockUsagePayload({ empty: true })),
      });
    });

    await page.goto("/settings/usage", { waitUntil: "networkidle" });
    await expect(page.getByTestId("usage-total-cost")).toHaveText("¥0.00");
    await expect(page.getByTestId("usage-empty-state")).toBeVisible();
  });
});
