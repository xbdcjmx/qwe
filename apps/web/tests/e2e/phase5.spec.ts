import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  analyticsFixtures,
  mockSessionSummary,
  phase4Fixtures,
  phase4Routes,
} from "../fixtures/contracts.fixtures";

const API_BASE = "http://127.0.0.1:8000";

const PNG_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const analyticsRoute = /\/api\/(v1\/)?analytics$/;
const sessionsRoute = phase4Routes.sessions;

const demoMathSession = {
  ...mockSessionSummary,
  id: "sess-demo-math",
  courseId: "course-demo-math",
  courseName: "工程数学（示例）",
  title: "梯度下降与偏导数",
  audioSegmentCount: 1,
  visualSnapshotCount: 1,
  noteBlockCount: 2,
  needsReviewCount: 1,
};

const demoPhysicsSession = {
  ...mockSessionSummary,
  id: "sess-demo-physics",
  courseId: "course-demo-physics",
  courseName: "大学物理（示例）",
  title: "静电场与电势",
  audioSegmentCount: 1,
  visualSnapshotCount: 1,
  noteBlockCount: 2,
  needsReviewCount: 0,
};

const realSession = {
  ...mockSessionSummary,
  id: "sess-real-data",
  courseId: "course-real-data",
  courseName: "数据结构",
  title: "红黑树旋转与插入",
};

const pageErrors: string[] = [];
const consoleErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
});

test.afterEach(() => {
  const errors = [...pageErrors];
  // 用例 4 刻意注入 500；浏览器会记录一条资源加载失败日志，应用层仍不得产生 console.error。
  const logs = consoleErrors.filter(
    (line) => !/Failed to load resource: the server responded with a status of 500/.test(line),
  );
  pageErrors.length = 0;
  consoleErrors.length = 0;
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
  expect(logs, `console errors:\n${logs.join("\n")}`).toEqual([]);
});

test.beforeAll(async ({ request }) => {
  const health = await request.get(`${API_BASE}/api/v1/health`).catch(() => null);
  const fallback = health?.ok() ? health : await request.get(`${API_BASE}/api/health`).catch(() => null);
  if (!fallback || !fallback.ok()) {
    throw new Error(
      "Phase 5 门禁要求 API 可达。请先启动后端：python -m uvicorn main:app --app-dir apps/api --port 8000",
    );
  }
  const web = await request.get("http://127.0.0.1:3000/").catch(() => null);
  if (!web || !web.ok()) {
    throw new Error("Phase 5 门禁要求 Web 可达。请先启动前端：npm --prefix apps/web run dev");
  }
});

interface AnalyticsStep {
  status?: number;
  body: unknown;
}

async function installAnalytics(
  page: Page,
  steps: AnalyticsStep[],
): Promise<() => number> {
  let count = 0;
  await page.route(analyticsRoute, async (route) => {
    const index = Math.min(count, steps.length - 1);
    const step = steps[index];
    count += 1;
    if (step.status && step.status >= 400) {
      await route.fulfill({
        status: step.status,
        headers: {
          "Content-Type": "application/problem+json",
          "X-Request-ID": "req-phase5-analytics-500",
        },
        body: JSON.stringify(step.body),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(step.body),
    });
  });
  return () => count;
}

async function installSessions(page: Page, sessions: unknown[]): Promise<void> {
  await page.route(sessionsRoute, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(sessions),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(sessions[0]),
    });
  });
  await page.route(/\/api\/(v1\/)?sessions\/[^/]+\/doubt-markers$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
}

async function mockMedia(page: Page): Promise<void> {
  await page.route(/\/media\/[^?]+/, async (route) => {
    await route.fulfill({ status: 200, contentType: "image/png", body: PNG_PIXEL });
  });
}

async function mockGraph(page: Page): Promise<void> {
  await page.route(phase4Routes.graph, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(phase4Fixtures.graph),
    });
  });
}

async function mockDetail(page: Page, courseName: string): Promise<void> {
  await page.route(phase4Routes.sessionDetail, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...phase4Fixtures.sessionDetail,
        session: { ...phase4Fixtures.sessionDetail.session, courseName },
      }),
    });
  });
}

function findRepoRoot(): string {
  let current = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    if (fs.existsSync(path.join(current, "scripts", "start_dev.ps1"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`无法从 ${process.cwd()} 定位仓库根目录（需要 scripts/start_dev.ps1）`);
}

test("analytics: demo dataset badge visible and metrics match API", async ({ page }) => {
  const requestCount = await installAnalytics(page, [{ body: analyticsFixtures.demo }]);
  await page.goto("/analytics");

  const banner = page.getByTestId("analytics-demo-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("示例基准数据");

  await expect(page.getByTestId("kpi-sessions")).toHaveText("3");
  await expect(page.getByTestId("kpi-notes")).toHaveText("24");
  await expect(page.getByTestId("kpi-evidence-coverage")).toHaveText("100%");
  await expect(page.getByTestId("kpi-low-confidence-recall")).toHaveText("80%");
  await expect(page.getByTestId("kpi-correction-delta")).toHaveText("+16%");
  await expect(page.getByTestId("kpi-corrections")).toHaveText("4");
  await expect(page.getByTestId("edge-savings")).toHaveText("20%");
  await expect(page.getByTestId("sync-p50")).toHaveText("45ms");
  await expect(page.getByTestId("sync-p95")).toHaveText("90ms");

  const generated = page.getByTestId("analytics-generated-at");
  await expect(generated).toHaveAttribute("data-generated-at", analyticsFixtures.demo.generatedAt);
  expect(requestCount(), "看板加载只允许一次聚合请求").toBe(1);
});

test("analytics: empty dataset shows placeholders not zeros", async ({ page }) => {
  await installAnalytics(page, [{ body: analyticsFixtures.empty }]);
  await page.goto("/analytics");

  await expect(page.getByTestId("kpi-low-confidence-recall")).toHaveText("—");
  await expect(page.getByTestId("kpi-correction-delta")).toHaveText("—");
  await expect(page.getByTestId("kpi-evidence-coverage")).toHaveText("—");
  await expect(page.getByTestId("edge-savings")).toHaveText("—");
  await expect(page.getByTestId("sync-p50")).toHaveText("—");
  await expect(page.getByTestId("sync-p95")).toHaveText("—");
  await expect(page.getByTestId("sync-sample-note")).toContainText("n=0");

  const main = page.getByTestId("main-content");
  await expect(main).not.toContainText("0%");
  await expect(main).toContainText("暂无遥测数据");
});

test("analytics: refresh issues exactly one aggregate request", async ({ page }) => {
  const updated = {
    ...analyticsFixtures.demo,
    sessions: 9,
    generatedAt: "2026-11-21T11:30:00Z",
  };
  const requestCount = await installAnalytics(page, [
    { body: analyticsFixtures.demo },
    { body: updated },
  ]);
  await page.goto("/analytics");

  const generated = page.getByTestId("analytics-generated-at");
  await expect(generated).toHaveAttribute("data-generated-at", analyticsFixtures.demo.generatedAt);
  expect(requestCount(), "首屏只发一次聚合请求").toBe(1);

  await expect(page.getByTestId("kpi-sessions")).toHaveText("3");
  await page.getByTestId("analytics-refresh").click();

  await expect(generated).toHaveAttribute("data-generated-at", updated.generatedAt);
  await expect(page.getByTestId("kpi-sessions")).toHaveText("9");
  expect(requestCount(), "一次刷新只增加一次聚合请求").toBe(2);
});

test("analytics: failure does not keep stale data", async ({ page }) => {
  await installAnalytics(page, [
    { body: analyticsFixtures.demo },
    {
      status: 500,
      body: {
        type: "about:blank",
        title: "聚合失败",
        status: 500,
        detail: "遥测聚合查询失败。",
        errorCode: "ANALYTICS_QUERY_FAILED",
        requestId: "req-phase5-analytics-500",
      },
    },
  ]);
  await page.goto("/analytics");

  await expect(page.getByTestId("kpi-sessions")).toHaveText("3");
  await page.getByTestId("analytics-refresh").click();

  const errorBanner = page.getByTestId("error-routing");
  await expect(errorBanner).toBeVisible();
  await expect(errorBanner).toContainText("遥测聚合查询失败");
  await expect(page.getByTestId("kpi-sessions"), "失败后旧指标必须清空").toHaveCount(0);
  await expect(page.getByTestId("analytics-demo-banner"), "演示标识不得因失败而消失").toBeVisible();
});

test("benchmark: unavailable source is labeled with expected path", async ({ page }) => {
  await installAnalytics(page, [{ body: analyticsFixtures.real }]);
  await page.goto("/analytics");

  const benchmark = page.getByTestId("benchmark-summary");
  await expect(benchmark).toBeVisible();
  await expect(benchmark).toHaveAttribute("data-benchmark-source", "unavailable");
  await expect(page.getByTestId("benchmark-status")).toHaveText("暂未接入");
  await expect(benchmark).toContainText("docs/benchmarks/");
  await expect(benchmark).toContainText("来源说明");
  await expect(benchmark).not.toContainText("零锁错误");
  await expect(benchmark).not.toContainText("serverErrors: 0");
});

test("demo: demo session badged in capture, review and workspace", async ({ page }) => {
  await installSessions(page, [demoMathSession, demoPhysicsSession]);

  await page.goto("/capture");
  await expect(page.getByTestId("demo-badge")).toBeVisible();
  await expect(page.getByTestId("demo-badge")).toContainText("示例");
  await expect(page.getByTestId("demo-course-list")).toContainText("工程数学（示例）");
  await expect(page.getByTestId("demo-course-list")).toContainText("大学物理（示例）");
  await expect(page.getByTestId("demo-course-option")).toHaveCount(2);

  await mockDetail(page, "工程数学（示例）");
  await mockMedia(page);
  await page.goto("/session/sess-phase4-fixture");
  await expect(page.getByTestId("demo-badge")).toBeVisible();
  await expect(page.getByTestId("demo-badge")).toContainText("工程数学（示例）");

  await mockGraph(page);
  await page.goto("/workspace");
  await expect(page.getByTestId("demo-badge")).toBeVisible();
  await expect(page.getByTestId("demo-badge")).toContainText("示例课堂");

  await page.unroute(sessionsRoute);
  await installSessions(page, [realSession]);
  await page.goto("/capture");
  await expect(page.getByTestId("demo-badge")).toHaveCount(0);
  await page.goto("/workspace");
  await expect(page.getByTestId("demo-badge")).toHaveCount(0);

  await page.unroute(phase4Routes.sessionDetail);
  await mockDetail(page, "数据结构");
  await page.goto("/session/sess-phase4-fixture");
  await expect(page.getByTestId("demo-badge")).toHaveCount(0);
});

test("launcher: start_dev health check times out non-zero", async () => {
  const repoRoot = findRepoRoot();
  const script = path.join(repoRoot, "scripts", "start_dev.ps1");
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        SCHOLARPULSE_SKIP_START: "1",
        SCHOLARPULSE_HEALTH_TIMEOUT_SEC: "4",
        SCHOLARPULSE_API_PORT: "65530",
        SCHOLARPULSE_WEB_PORT: "65531",
        SCHOLARPULSE_LOG_DIR: path.join(repoRoot, ".dev-logs"),
      },
      timeout: 45000,
      encoding: "utf8",
    },
  );

  expect(result.error, `无法执行启动脚本：${String(result.error)}`).toBeUndefined();
  expect(result.status, "不可达端口必须非零退出").not.toBe(0);
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  expect(output).toContain("services not ready");
  expect(output).toContain("65530");
});