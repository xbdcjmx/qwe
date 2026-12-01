import { expect, test } from "@playwright/test";

function hit(noteId: string, snippet: string, index: number) {
  return {
    noteId,
    sessionId: "session-demo",
    sessionTitle: "梯度下降",
    courseId: "course-demo",
    courseName: "工程数学",
    blockType: "concept",
    snippet,
    confidenceScore: 0.9,
    needsReview: false,
    createdAt: `2026-01-0${index + 1}T00:00:00Z`,
  };
}

const courses = [
  {
    id: "course-demo",
    name: "工程数学",
    code: null,
    term: null,
    description: null,
    createdAt: "2026-01-01T00:00:00Z",
  },
];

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

test("notes: debounced search keeps only the latest response", async ({ page }) => {
  let searchCount = 0;
  await page.route(/\/api\/(v1\/)?courses$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(courses) }),
  );
  await page.route(/\/api\/(v1\/)?sessions$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(sessions) }),
  );
  await page.route(/\/api\/(v1\/)?sessions\/session-demo\/detail$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        session: sessions[0],
        audioSegments: [],
        snapshots: [],
        noteBlocks: [
          {
            id: "note-1",
            sessionId: "session-demo",
            contentMd: "梯度下降沿负梯度方向更新。",
            blockType: "concept",
            confidenceScore: 0.9,
            needsReview: false,
            userVerified: false,
            orderIndex: 0,
            evidence: [],
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
        doubtMarkers: [],
      }),
    }),
  );
  await page.route(/\/api\/(v1\/)?search\?.*$/, async (route) => {
    searchCount += 1;
    const url = new URL(route.request().url());
    const query = url.searchParams.get("q") || "";
    const hits = [hit("note-1", `“${query}” 的匹配片段`, searchCount)];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ query, total: hits.length, hits }),
    });
  });

  await page.goto("/notes");
  await expect(page.getByTestId("notes-search-input")).toBeVisible({ timeout: 6000 });
  const input = page.getByTestId("notes-search-input");
  await input.click();
  await input.type("梯度", { delay: 40 });
  await expect(page.getByTestId("notes-results")).toBeVisible({ timeout: 6000 });
  await expect.poll(() => searchCount).toBe(1);
  await expect(page.getByTestId("notes-hit").first()).toContainText("“梯度” 的匹配片段");
});

test("session: static entry without id explains the required parameter", async ({ page }) => {
  await page.goto("/session");
  await expect(page.getByTestId("session-query-missing")).toBeVisible({ timeout: 6000 });
  await expect(page.getByText("缺少课堂标识")).toBeVisible();
});

test("notes: recent note links carry noteId deep link", async ({ page }) => {
  await page.route(/\/api\/(v1\/)?courses$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(courses) }),
  );
  await page.route(/\/api\/(v1\/)?sessions$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(sessions) }),
  );
  await page.route(/\/api\/(v1\/)?sessions\/session-demo\/detail$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        session: sessions[0],
        audioSegments: [],
        snapshots: [],
        noteBlocks: [
          {
            id: "note-1",
            sessionId: "session-demo",
            contentMd: "梯度下降沿负梯度方向更新。",
            blockType: "concept",
            confidenceScore: 0.9,
            needsReview: false,
            userVerified: false,
            orderIndex: 0,
            evidence: [],
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
        doubtMarkers: [],
      }),
    }),
  );

  await page.goto("/notes");
  const link = page.getByTestId("notes-recent-note").first();
  await expect(link).toHaveAttribute("href", /\/session\/session-demo\?noteId=note-1/);
});