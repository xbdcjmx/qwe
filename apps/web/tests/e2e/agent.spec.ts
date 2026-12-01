import { expect, test } from "@playwright/test";

test("Agent uses a configured model with automatic web search permanently enabled", async ({ page }) => {
  await page.addInitScript(() => {
    const key = "scholarpulse_agent_preferences_v2";
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ model: "DeepSeek V4 Flash 0731" }));
    }
  });
  await page.route(/\/api\/(v1\/)?settings\/models$/, (route) => route.fulfill({ json: {
    deepseekConfigured: true,
    deepseekFastModel: "custom/fast",
    deepseekReasoningModel: "custom/pro",
    dashscopeConfigured: true,
    qwenVlModel: "qwen-vl-max-latest",
    disabledModels: [" CUSTOM/FAST "],
  } }));
  await page.route(/\/api\/(v1\/)?agent\/chat\/stream$/, async (route) => {
    const { question } = route.request().postDataJSON();
    const isLookup = String(question || "").includes("Python");
    const citation = { type: "citation", evidenceId: "W1", sessionTitle: "Python 官网", url: "https://www.python.org/" };
    const events = [
      ...(isLookup ? [citation] : []),
      { type: "token", delta: isLookup ? "联网回答" : "直接回答" },
      { type: "done" },
    ];
    await route.fulfill({
      contentType: "text/event-stream",
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    });
  });

  await page.goto("/agent");
  await expect(page.getByRole("button", { name: "联网搜索" })).toHaveCount(0);
  await page.getByRole("button", { name: "回答设置" }).click();
  await page.getByRole("button", { name: /模型.*custom\/pro/ }).click();
  await expect(page.getByRole("button", { name: /custom\/pro/ })).toHaveAttribute("aria-pressed", "true");
  for (const model of ["custom/fast", "0731", "0813", "qwen"]) {
    await expect(page.getByRole("button", { name: new RegExp(model, "i") })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");

  async function ask(question: string) {
    await page.getByRole("textbox", { name: "消息输入框" }).fill(question);
    const sent = page.waitForRequest(/\/agent\/chat\/stream$/);
    await page.getByRole("button", { name: "发送消息" }).click();
    expect((await sent).postDataJSON()).toMatchObject({
      question, model_id: "custom/pro", discipline_override: "general", web_search: true,
    });
  }

  await ask("查找 Python 官网");
  const firstFoldBtn = page.getByRole("button", { name: /思考与分析/ }).last();
  await expect(firstFoldBtn).toBeVisible();
  await firstFoldBtn.click();
  await expect(page.getByRole("button", { name: /Python 官网/ })).toBeVisible();
  await page.getByRole("button", { name: "发送消息" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "回答设置" }).click();
  await expect(page.getByRole("button", { name: /模型.*custom\/pro/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await ask("解释二分查找");
  await expect(page.getByText("直接回答")).toBeVisible();

  let saveAttempts = 0;
  await page.route(/\/api\/(v1\/)?notes\/from-agent$/, async (route) => {
    saveAttempts += 1;
    expect(route.request().postDataJSON()).toMatchObject({ title: "解释二分查找", content: "直接回答" });
    if (saveAttempts === 1) {
      await route.fulfill({ status: 422, json: { errorCode: "VALIDATION_ERROR", detail: "课程已删除，请重新选择" } });
    } else {
      await route.fulfill({ status: 201, json: { id: "saved-answer-note" } });
    }
  });
  await page.getByLabel("更多回答操作").last().click();
  await page.getByRole("button", { name: "存为笔记", exact: true }).click();
  await expect(page.getByText("课程已删除，请重新选择")).toBeVisible();
  await expect(page.getByRole("button", { name: "已保存笔记" })).toHaveCount(0);
  await page.getByLabel("更多回答操作").last().click();
  await page.getByRole("button", { name: "存为笔记", exact: true }).click();
  await expect(page.getByText("已保存，可在笔记中查看。")).toBeVisible();
  await page.reload();
  await page.getByLabel("更多回答操作").last().click();
  await expect(page.getByRole("button", { name: "已保存笔记" })).toBeDisabled();
  expect(saveAttempts).toBe(2);

  await page.getByRole("button", { name: "历史对话" }).click();
  await expect(page.getByTestId("agent-history-drawer")).toBeVisible();
  await page.getByTitle("删除此会话").click();
  await expect(page.getByTestId("agent-delete-confirm")).toBeVisible();
  await page.getByTestId("agent-delete-confirm-btn").click();
  await page.reload();
  await page.getByRole("button", { name: "历史对话" }).click();
  await expect(page.getByTitle("删除此会话")).toHaveCount(1);
});

test("Agent answers in background across navigation, merges thinking+steps, renders bracket math, and supports continuation", async ({ page }) => {
  await page.route(/\/api\/(v1\/)?settings\/models$/, (route) => route.fulfill({ json: {
    deepseekConfigured: true,
    deepseekFastModel: "deepseek-chat",
    deepseekReasoningModel: "deepseek-reasoner",
    dashscopeConfigured: false,
    qwenVlModel: "qwen-vl-max-latest",
    disabledModels: [],
  } }));

  let callCount = 0;
  let releaseFirstStream!: () => void;
  const secondHalfReady = new Promise<void>((resolve) => {
    releaseFirstStream = resolve;
  });

  await page.route(/\/api\/(v1\/)?agent\/chat\/stream$/, async (route) => {
    callCount += 1;
    if (callCount === 1) {
      await secondHalfReady;
      const bodyEvents = [
        { type: "agent_step", step: "web", label: "联网检索资料", detail: "已核对 2 篇文献" },
        { type: "thinking", delta: "先梳理 Li 判据与 ζ 函数非平凡零点的关系。" },
        {
          type: "token",
          delta:
            "此外还有 Li 判据：定义\n\\[\n\\lambda_n=\\sum_{\\rho}\\left[1-\\left(1-\\frac{1}{\\rho}\\right)^n\\right]\n\\]\n，",
        },
        { type: "done", finishReason: "length", truncated: true },
      ];
      await route.fulfill({
        contentType: "text/event-stream",
        body: bodyEvents.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
      });
    } else {
      const continueEvents = [
        { type: "token", delta: "等价于对所有正整数 $n$ 有 $\\lambda_n \\ge 0$。" },
        { type: "done", finishReason: "stop" },
      ];
      await route.fulfill({
        contentType: "text/event-stream",
        body: continueEvents.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
      });
    }
  });

  await page.goto("/agent");
  await page.getByRole("textbox", { name: "消息输入框" }).fill("解释黎曼猜想中的 Li 判据");
  const reqPromise = page.waitForRequest(/\/agent\/chat\/stream$/);
  await page.getByRole("button", { name: "发送消息" }).click();
  await reqPromise;

  // Navigate to "我的" (/settings) while the Agent request is still running in the background
  const navSettings = page.locator("[data-nav-item='settings'], [data-nav-item-mobile='settings']").first();
  await navSettings.click();
  await expect(page).toHaveURL(/\/settings$/);

  // Release the background SSE response while user is on /settings, then navigate back to /agent
  releaseFirstStream();
  await page.waitForTimeout(250);
  const navAgent = page.locator("[data-nav-item='agent'], [data-nav-item-mobile='agent']").first();
  await navAgent.click();
  await expect(page).toHaveURL(/\/agent$/);

  // Conversation persisted across navigation & finished in background
  await expect(page.getByText("解释黎曼猜想中的 Li 判据")).toBeVisible();
  await expect(page.getByText("此外还有 Li 判据：定义")).toBeVisible();

  // Single merged collapsible "思考与分析" pill instead of two separate boxes
  const mergedBtn = page.getByRole("button", { name: /思考与分析/ });
  await expect(mergedBtn).toHaveCount(1);
  await mergedBtn.click();
  await expect(page.getByText("联网检索资料")).toBeVisible();
  await expect(page.getByText("先梳理 Li 判据与 ζ 函数非平凡零点的关系。")).toBeVisible();

  // Verify Li criterion bracket formula rendered via KaTeX without broken ember errors
  await expect(page.locator("[data-math-root] .katex").first()).toBeVisible();
  await expect(page.locator("[data-math-root] .katex-error")).toHaveCount(0);

  // Click "继续生成" on the truncated answer and verify seamless continuation
  await page.getByRole("button", { name: "继续生成" }).click();
  await expect(page.getByText(/等价于对所有正整数/)).toBeVisible();
});
