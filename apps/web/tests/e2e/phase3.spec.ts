import { expect, test, type Page } from "@playwright/test";

import {
  mockSessionSummary,
  sseFrames,
} from "../fixtures/contracts.fixtures";

const API_BASE = "http://127.0.0.1:8000";
const SESSION_ID = "sess-phase3-fixture";

const PNG_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => pageErrors.push(error.message));
});

test.afterEach(() => {
  const errors = [...pageErrors];
  pageErrors.length = 0;
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test.beforeAll(async ({ request }) => {
  let health = await request.get(`${API_BASE}/api/v1/health`).catch(() => null);
  if (!health || !health.ok()) {
    health = await request.get(`${API_BASE}/api/health`);
  }
  if (!health.ok()) {
    throw new Error(
      "Phase 3 门禁要求 API 可达。请先启动后端：python -m uvicorn main:app --app-dir apps/api --port 8000",
    );
  }
  const web = await request.get("http://127.0.0.1:3000/");
  if (!web.ok()) {
    throw new Error("Phase 3 门禁要求 Web 可达。请先启动前端：npm --prefix apps/web run dev");
  }
});

async function mockSessionsList(page: Page): Promise<void> {
  await page.route("**/api/v1/sessions", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([mockSessionSummary]),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(mockSessionSummary),
    });
  });
}

async function forceOfflineNavigator(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __forceOnline: boolean }).__forceOnline = false;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => Boolean((window as unknown as { __forceOnline: boolean }).__forceOnline),
    });
  });
}

async function goOnline(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __forceOnline: boolean }).__forceOnline = true;
    window.dispatchEvent(new Event("online"));
  });
}

interface SseMockOptions {
  firstChunkMs?: number;
  interChunkMs?: number;
}

async function installStreamMock(page: Page, options: SseMockOptions = {}): Promise<void> {
  await page.addInitScript((budget) => {
    const state = window as unknown as {
      __sseController?: ReadableStreamDefaultController<Uint8Array>;
      __sseAborted: boolean;
      __sseOpenCount: number;
      __ssePush: (frame: string) => void;
      __SCHOLARPULSE_STREAM_BUDGET__?: { firstChunkMs?: number; interChunkMs?: number };
    };
    state.__sseAborted = false;
    state.__sseOpenCount = 0;
    if (budget.firstChunkMs || budget.interChunkMs) {
      state.__SCHOLARPULSE_STREAM_BUDGET__ = budget;
    }
    const encoder = new TextEncoder();
    state.__ssePush = (frame: string) => {
      if (!state.__sseController) return;
      try {
        state.__sseController.enqueue(encoder.encode(frame));
      } catch {
        /* stream already closed after abort */
      }
    };
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/live-summary/stream")) {
        state.__sseOpenCount += 1;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            state.__sseController = controller;
            init?.signal?.addEventListener("abort", () => {
              state.__sseAborted = true;
              try {
                controller.error(new DOMException("Aborted", "AbortError"));
              } catch {
                /* stream already closed */
              }
            });
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream; charset=utf-8" },
        });
      }
      return realFetch(input as RequestInfo, init);
    };
  }, options);
}

async function mockSessionDetail(page: Page): Promise<void> {
  await page.route(`**/api/v1/sessions/${SESSION_ID}/detail`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        session: mockSessionSummary,
        audioSegments: [],
        snapshots: [],
        noteBlocks: [],
        doubtMarkers: [],
      }),
    });
  });
}

async function openSessionPage(page: Page): Promise<void> {
  await mockSessionDetail(page);
  await page.goto(`/session/${SESSION_ID}`);
  await expect(page.getByTestId("summary-start")).toBeVisible();
}

test("outbox: offline capture queues then replays with identical idempotency key", async ({ page }) => {
  const requests: Array<{ key: string }> = [];
  const attemptsByKey = new Map<string, number>();
  const successByKey = new Map<string, number>();

  await forceOfflineNavigator(page);
  await mockSessionsList(page);
  await page.route("**/api/v1/sessions/*/doubt-marker", async (route) => {
    const key = route.request().headers()["idempotency-key"] ?? "";
    requests.push({ key });
    const attempts = (attemptsByKey.get(key) ?? 0) + 1;
    attemptsByKey.set(key, attempts);
    if (attempts === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        headers: { "X-Request-ID": `req-${key}-retry` },
        body: JSON.stringify({
          type: "about:blank",
          title: "临时故障",
          status: 500,
          detail: "上游暂时不可用。",
          errorCode: "INTERNAL_ERROR",
          requestId: `req-${key}-retry`,
        }),
      });
      return;
    }
    successByKey.set(key, (successByKey.get(key) ?? 0) + 1);
    await route.fulfill({
      status: 202,
      headers: { "X-Idempotent-Replay": "true", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" }),
    });
  });

  await page.goto("/capture");
  const doubt = page.getByTestId("doubt-button");
  await expect(doubt).toBeVisible();
  await doubt.click();
  await doubt.click();
  await doubt.click();
  await expect(page.getByTestId("outbox-pending")).toHaveText("3");
  expect(requests.length, "离线时不得发网络请求").toBe(0);

  await page.reload();
  await expect(page.getByTestId("outbox-pending")).toHaveText("3");

  await goOnline(page);
  await expect(page.getByTestId("outbox-pending")).toHaveText("0", { timeout: 20000 });

  expect(new Set(requests.map((item) => item.key)).size, "三项各一个幂等键").toBe(3);
  for (const key of attemptsByKey.keys()) {
    expect(attemptsByKey.get(key), `幂等键 ${key} 的重试次数`).toBe(2);
    expect(successByKey.get(key), `幂等键 ${key} 的后端记录数`).toBe(1);
  }
  const uniqueSequence = requests.map((item) => item.key);
  expect(uniqueSequence[0]).toBe(uniqueSequence[1]);
  expect(uniqueSequence[2]).toBe(uniqueSequence[3]);
  expect(uniqueSequence[4]).toBe(uniqueSequence[5]);
});

test("outbox: duplicate content is deduplicated by fingerprint", async ({ page }) => {
  await forceOfflineNavigator(page);
  await mockSessionsList(page);
  await page.goto("/capture");

  const input = page.getByTestId("photo-input");
  await input.setInputFiles({ name: "board.png", mimeType: "image/png", buffer: PNG_PIXEL });
  const upload = page.getByTestId("photo-upload");
  await expect(upload).toBeVisible();
  await upload.click();
  await expect(page.getByTestId("outbox-pending")).toHaveText("1");

  await input.setInputFiles({ name: "board.png", mimeType: "image/png", buffer: PNG_PIXEL });
  await expect(page.getByTestId("photo-upload")).toBeVisible();
  await page.getByTestId("photo-upload").click();
  await expect(page.getByTestId("capture-notice")).toContainText("内容已入队");
  await expect(page.getByTestId("outbox-pending")).toHaveText("1");
});

test("outbox: 415 parks item without further retries", async ({ page }) => {
  await forceOfflineNavigator(page);
  await mockSessionsList(page);
  let requestCount = 0;

  await page.route("**/api/v1/sessions/*/doubt-marker", async (route) => {
    requestCount += 1;
    await route.fulfill({
      status: 415,
      contentType: "application/problem+json",
      headers: { "X-Request-ID": "req-park-415" },
      body: JSON.stringify({
        type: "about:blank",
        title: "无效媒体",
        status: 415,
        detail: "不支持的媒体格式。",
        errorCode: "INVALID_MEDIA_FORMAT",
        requestId: "req-park-415",
      }),
    });
  });

  await page.goto("/capture");
  await expect(page.getByTestId("doubt-button")).toBeVisible();
  await page.getByTestId("doubt-button").click();
  await expect(page.getByTestId("outbox-pending")).toHaveText("1");

  await goOnline(page);
  await expect(page.getByTestId("outbox-failed")).toHaveText("1", { timeout: 10000 });
  await expect(page.locator('[data-error-kind="media"]')).toBeVisible();
  expect(requestCount).toBe(1);

  await page.waitForTimeout(1500);
  expect(requestCount, "停放后不得继续重试").toBe(1);
});

test("outbox: single-flight ignores triple sync clicks", async ({ page }) => {
  await forceOfflineNavigator(page);
  await mockSessionsList(page);
  let requestCount = 0;

  await page.route("**/api/v1/sessions/*/doubt-marker", async (route) => {
    requestCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 250));
    await route.fulfill({
      status: 202,
      headers: { "X-Idempotent-Replay": "true", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "accepted" }),
    });
  });

  await page.goto("/capture");
  await expect(page.getByTestId("doubt-button")).toBeVisible();
  await page.getByTestId("doubt-button").click();
  await page.getByTestId("doubt-button").click();
  await page.getByTestId("doubt-button").click();
  await expect(page.getByTestId("outbox-pending")).toHaveText("3");

  await goOnline(page);
  await page.evaluate(() => {
    const button = document.querySelector('[data-testid="outbox-sync"]');
    for (let index = 0; index < 3; index += 1) {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  });

  await expect(page.getByTestId("outbox-pending")).toHaveText("0", { timeout: 15000 });
  expect(requestCount, "上传序列只应发生一轮").toBe(3);
});

test("sse: thinking and token render in separate regions", async ({ page }) => {
  await installStreamMock(page);
  await openSessionPage(page);

  await page.getByTestId("summary-start").click();
  await expect(page.getByTestId("stream-state")).toHaveText("connecting");

  for (const chunk of sseFrames.thinkingSeparated.match(/data: [^\n]+\n\n|: ping\n\n/g) ?? []) {
    await page.evaluate((frame) => (window as unknown as { __ssePush: (value: string) => void }).__ssePush(frame), chunk);
  }

  await expect(page.getByTestId("stream-state")).toHaveText("done", { timeout: 10000 });
  await expect(page.getByTestId("stream-thinking")).toContainText("THINK-ONLY");
  await expect(page.getByTestId("stream-thinking")).not.toContainText("正文开始");
  await expect(page.getByTestId("stream-tokens")).toContainText("正文开始");
  await expect(page.getByTestId("stream-tokens")).not.toContainText("THINK-ONLY");
  await expect(page.getByTestId("stream-tokens")).not.toContainText("ping");
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await expect(page.getByTestId("stream-citations")).toContainText("00:12");
});

test("sse: abort stops rendering and closes connection", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await installStreamMock(page);
  await openSessionPage(page);

  await page.getByTestId("summary-start").click();
  await page.waitForFunction(
    () => (window as unknown as { __sseController?: unknown }).__sseController !== undefined,
  );
  const frames = sseFrames.watchdogIdle.match(/data: [^\n]+\n\n/g) ?? [];
  for (const chunk of frames) {
    await page.evaluate((frame) => (window as unknown as { __ssePush: (value: string) => void }).__ssePush(frame), chunk);
  }
  await expect(page.getByTestId("stream-tokens")).toContainText("正文已保留。");

  await page.getByTestId("stream-stop").click();
  await expect(page.getByTestId("stream-state")).toHaveText("aborted");
  const before = await page.getByTestId("stream-tokens").textContent();

  await page.evaluate(() =>
    (window as unknown as { __ssePush: (value: string) => void }).__ssePush(
      'data: {"type":"token","delta":"LATE-FRAME-不应出现"}\n\n',
    ),
  );
  await page.waitForTimeout(300);

  const after = await page.getByTestId("stream-tokens").textContent();
  expect(after).toBe(before);
  expect(after).not.toContain("LATE-FRAME");
  const aborted = await page.evaluate(
    () => (window as unknown as { __sseAborted: boolean }).__sseAborted,
  );
  expect(aborted, "中止后连接应被关闭").toBe(true);
  expect(consoleErrors, `console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
});

test("sse: watchdog surfaces retryable failure", async ({ page }) => {
  await installStreamMock(page, { firstChunkMs: 800, interChunkMs: 500 });
  await openSessionPage(page);

  const startedAt = Date.now();
  await page.getByTestId("summary-start").click();
  await expect(page.getByTestId("stream-state")).toHaveText("error", { timeout: 5000 });
  expect(Date.now() - startedAt, "首块看门狗应在预算内触发").toBeLessThan(2500);
  await expect(page.getByTestId("stream-retry")).toBeVisible();
  await expect(page.getByTestId("stream-error")).toContainText("STREAM_INTERRUPTED");
  await expect(page.getByTestId("stream-state")).not.toHaveText("streaming");

  await page.getByTestId("stream-retry").click();
  await expect(page.getByTestId("stream-state")).toHaveText("connecting");
  await page.waitForFunction(
    () =>
      (window as unknown as { __sseOpenCount: number }).__sseOpenCount >= 2 &&
      (window as unknown as { __sseController?: unknown }).__sseController !== undefined,
  );

  for (const chunk of sseFrames.watchdogIdle.match(/data: [^\n]+\n\n/g) ?? []) {
    await page.evaluate((frame) => (window as unknown as { __ssePush: (value: string) => void }).__ssePush(frame), chunk);
  }
  await expect(page.getByTestId("stream-tokens")).toContainText("正文已保留。");

  await expect(page.getByTestId("stream-state")).toHaveText("error", { timeout: 5000 });
  await expect(page.getByTestId("stream-tokens")).toContainText("正文已保留。");
  await expect(page.getByTestId("stream-thinking")).toContainText("THINK-ONLY");
});

test("api: problem detail and legacy body both surface readable error", async ({ page }) => {
  type Mode = "standard" | "legacy" | "html";
  let mode: Mode = "standard";

  await page.route("**/api/v1/sessions", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(mockSessionSummary),
      });
      return;
    }
    if (mode === "standard") {
      await route.fulfill({
        status: 422,
        contentType: "application/problem+json",
        headers: { "X-Request-ID": "req-problem-standard" },
        body: JSON.stringify({
          type: "about:blank",
          title: "证据不足",
          status: 422,
          detail: "证据不足，无法生成可验证回答。",
          errorCode: "CITATION_GROUNDING_FAILED",
          requestId: "req-problem-standard",
        }),
      });
      return;
    }
    if (mode === "legacy") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "X-Request-ID": "req-problem-legacy" },
        body: JSON.stringify({
          error: {
            code: "ai_provider_unconfigured",
            message: "AI 凭证未配置，请填写 DEEPSEEK_API_KEY。",
            hint: "在仓库根目录 .env 填写后重启 API。",
          },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 502,
      contentType: "text/html; charset=utf-8",
      headers: { "X-Request-ID": "req-problem-html" },
      body: "<html><body><h1>502 Bad Gateway</h1><p>nginx</p></body></html>",
    });
  });

  await page.goto("/capture");
  const routing = page.getByTestId("error-routing");
  await expect(routing).toBeVisible();
  await expect(page.getByTestId("error-citation-headline")).toContainText("证据不足");
  await expect(page.getByTestId("error-request-id")).toHaveText("req-problem-standard");

  mode = "legacy";
  await page.reload();
  await expect(page.getByTestId("error-routing")).toContainText("AI 凭证未配置");
  await expect(page.getByTestId("error-request-id")).toHaveText("req-problem-legacy");
  await expect(page.locator('[data-error-kind="auth"] button')).toHaveCount(0);

  mode = "html";
  await page.reload();
  await expect(page.getByTestId("error-code")).toHaveText("HTTP_ERROR");
  await expect(page.getByTestId("error-request-id")).toHaveText("req-problem-html");
  const text = (await page.getByTestId("error-routing").textContent()) ?? "";
  expect(text).not.toMatch(/Traceback/i);
  expect(text).not.toMatch(/sqlite/i);
  expect(text).not.toMatch(/[A-Za-z]:\\/);
});