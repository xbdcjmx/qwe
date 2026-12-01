import type { Page, Route } from "@playwright/test";

function frame(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export const sseFrames = {
  thinkingSeparated: [
    frame({ type: "thinking", delta: "THINK-ONLY-先分析题干。" }),
    frame({ type: "token", delta: "正文开始：$\\frac{1}{2}$" }),
    ": ping\n\n",
    frame({ type: "token", delta: "，继续推导。" }),
    frame({
      type: "citation",
      evidenceId: "ev-1",
      noteBlockId: "nb-1",
      audioStartMs: 12000,
      audioEndMs: 15000,
      pptPageNum: null,
    }),
    frame({
      type: "done",
      usage: { promptTokens: 10, completionTokens: 20, cachedTokens: 0 },
      latencyMs: 120,
      citationGroundingRatio: 0.9,
    }),
  ].join(""),
  watchdogFirstChunk: "",
  watchdogIdle: [
    frame({ type: "thinking", delta: "THINK-ONLY-已收到首块。" }),
    frame({ type: "token", delta: "正文已保留。" }),
  ].join(""),
  errorAndLate: [
    frame({ type: "thinking", delta: "THINK-ONLY-准备失败。" }),
    frame({ type: "error", errorCode: "UPSTREAM_RATE_LIMITED", message: "上游限流。" }),
    frame({ type: "token", delta: "LATE-FRAME-不应出现。" }),
  ].join(""),
  malformed: [
    "data: {this-is-not-json}\n\n",
    frame({ type: "token", delta: "非法帧之后的正文。" }),
    frame({
      type: "done",
      usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0 },
      latencyMs: 10,
    }),
  ].join(""),
};

export const problemFixtures = {
  standard: {
    headers: {
      "Content-Type": "application/problem+json",
      "X-Request-ID": "req-problem-standard",
    },
    body: {
      type: "about:blank",
      title: "证据不足",
      status: 422,
      detail: "证据不足，无法生成可验证回答。",
      errorCode: "CITATION_GROUNDING_FAILED",
      requestId: "req-problem-standard",
    },
  },
  legacy: {
    headers: {
      "Content-Type": "application/json",
      "X-Request-ID": "req-problem-legacy",
    },
    body: {
      error: {
        code: "ai_provider_unconfigured",
        message: "AI 凭证未配置，请填写 DEEPSEEK_API_KEY。",
        hint: "在仓库根目录 .env 填写后重启 API。",
      },
    },
  },
  html: {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Request-ID": "req-problem-html",
    },
    body: "<html><body><h1>502 Bad Gateway</h1><p>nginx</p></body></html>",
  },
};

export const outboxScenarios = {
  replay: {
    status: 202,
    headers: { "X-Idempotent-Replay": "true", "Content-Type": "application/json" },
    body: { status: "accepted" },
    items: 3,
  },
  backsOff: {
    status: 503,
    headers: { "Retry-After": "1", "Content-Type": "application/problem+json" },
    body: {
      type: "about:blank",
      title: "服务繁忙",
      status: 503,
      detail: "上游服务暂不可用，请稍后重试。",
      errorCode: "UPSTREAM_CIRCUIT_OPEN",
      requestId: "req-outbox-503",
    },
  },
  parks: {
    status: 415,
    headers: { "Content-Type": "application/problem+json" },
    body: {
      type: "about:blank",
      title: "无效媒体",
      status: 415,
      detail: "不支持的媒体格式。",
      errorCode: "INVALID_MEDIA_FORMAT",
      requestId: "req-outbox-415",
    },
  },
};

export const analyticsFixtures = {
  demo: {
    sessions: 3,
    notes: 24,
    lowConfidenceNotes: 5,
    verifiedNotes: 12,
    corrections: 4,
    evidenceLinks: 24,
    evidenceCoverage: 1,
    lowConfidenceRecall: 0.8,
    postCorrectionAccuracyDelta: 0.16,
    edgeFilter: {
      bytesTotal: 40960,
      bytesAvoided: 8192,
      bandwidthSavingsPct: 0.2,
      vadSkipEvents: 6,
      blurWarnEvents: 2,
      eventCount: 8,
    },
    syncLatency: { count: 12, p50Ms: 45, p95Ms: 90, maxMs: 140 },
    modelLatency: [{ key: "asr", count: 6, p50Ms: 320, p95Ms: 480 }],
    tokenBreakdown: [
      {
        key: "compile",
        count: 3,
        promptTokens: 900,
        completionTokens: 300,
        totalTokens: 1200,
      },
    ],
    generatedAt: "2026-11-21T10:00:00Z",
    demoDataset: true,
  },
  real: {
    sessions: 1,
    notes: 6,
    lowConfidenceNotes: 1,
    verifiedNotes: 2,
    corrections: 1,
    evidenceLinks: 6,
    evidenceCoverage: 1,
    lowConfidenceRecall: 1,
    postCorrectionAccuracyDelta: 0.1,
    edgeFilter: {
      bytesTotal: 20480,
      bytesAvoided: 0,
      bandwidthSavingsPct: 0,
      vadSkipEvents: 0,
      blurWarnEvents: 0,
      eventCount: 0,
    },
    syncLatency: { count: 0, p50Ms: null, p95Ms: null, maxMs: null },
    modelLatency: [],
    tokenBreakdown: [],
    generatedAt: "2026-11-21T10:00:00Z",
    demoDataset: false,
  },
  empty: {
    sessions: 0,
    notes: 0,
    lowConfidenceNotes: 0,
    verifiedNotes: 0,
    corrections: 0,
    evidenceLinks: 0,
    evidenceCoverage: 0,
    lowConfidenceRecall: null,
    postCorrectionAccuracyDelta: null,
    edgeFilter: {
      bytesTotal: 0,
      bytesAvoided: 0,
      bandwidthSavingsPct: 0,
      vadSkipEvents: 0,
      blurWarnEvents: 0,
      eventCount: 0,
    },
    syncLatency: { count: 0, p50Ms: null, p95Ms: null, maxMs: null },
    modelLatency: [],
    tokenBreakdown: [],
    generatedAt: "2026-11-21T10:00:00Z",
    demoDataset: false,
  },
};

export const mockSessionSummary = {
  id: "sess-phase3-fixture",
  courseId: "course-phase3-fixture",
  title: "Phase 3 门禁课堂",
  startedAt: "2026-11-21T09:00:00Z",
  endedAt: null,
  syncStatus: "active",
  deviceOrigin: "phone",
  createdAt: "2026-11-21T09:00:00Z",
  courseName: "工程数学",
  audioSegmentCount: 0,
  visualSnapshotCount: 0,
  noteBlockCount: 0,
  needsReviewCount: 0,
  durationMs: 0,
};

export interface SseRouteOptions {
  path: string;
  frames: string;
  status?: number;
  contentType?: string;
}

export async function installSseRoutes(page: Page, options: SseRouteOptions): Promise<void> {
  await page.route(`**${options.path}`, async (route: Route) => {
    await route.fulfill({
      status: options.status ?? 200,
      headers: {
        "Content-Type": options.contentType ?? "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      },
      body: options.frames,
    });
  });
}

export type OutboxScenarioName = keyof typeof outboxScenarios;

export async function installOutboxRoutes(
  page: Page,
  scenario: OutboxScenarioName,
): Promise<void> {
  const fixture = outboxScenarios[scenario];
  await page.route(/\/api\/v1\/sessions\/[^/]+\/(doubt-marker|audio-chunk|snapshot|ppt-upload)$/, async (route: Route) => {
    await route.fulfill({
      status: fixture.status,
      headers: fixture.headers,
      body: typeof fixture.body === "string" ? fixture.body : JSON.stringify(fixture.body),
    });
  });
}
/* -------------------------------------------------------------------------- */
/* Phase 4 fixtures（三视图 / 图谱五类关系 / 可验证问答 / 审计只读）           */
/* -------------------------------------------------------------------------- */

export const phase4Fixtures = {
  sessionSummary: {
    ...mockSessionSummary,
    id: "sess-phase4-fixture",
    courseId: "course-phase4-fixture",
    title: "Phase 4 门禁课堂",
    courseName: "工程数学",
    audioSegmentCount: 1,
    visualSnapshotCount: 2,
    noteBlockCount: 1,
    needsReviewCount: 1,
  },
  sessionDetail: {
    session: {
      id: "sess-phase4-fixture",
      courseId: "course-phase4-fixture",
      title: "Phase 4 门禁课堂",
      startedAt: "2026-11-21T09:00:00Z",
      endedAt: null,
      syncStatus: "active",
      deviceOrigin: "tablet",
      createdAt: "2026-11-21T09:00:00Z",
      courseName: "工程数学",
      audioSegmentCount: 1,
      visualSnapshotCount: 2,
      noteBlockCount: 1,
      needsReviewCount: 1,
      durationMs: 120000,
    },
    audioSegments: [
      {
        id: "au-phase4",
        sessionId: "sess-phase4-fixture",
        startMs: 10000,
        endMs: 20000,
        transcript: "梯度方向是函数增长最快的方向。",
        confidence: 0.62,
        speakerId: null,
        audioUrl: null,
        wordTimestamps: null,
        createdAt: "2026-11-21T09:00:10Z",
      },
    ],
    snapshots: [
      {
        id: "snap-board",
        sessionId: "sess-phase4-fixture",
        capturedAtMs: 12000,
        imageUrl: "/media/board-phase4.png",
        sourceType: "board",
        parsedMarkdown: "板书写真",
        latexBlocks: [],
        boundingBoxes: [{ index: 0, label: "公式区", x: 0.1, y: 0.2, width: 0.4, height: 0.2 }],
        confidence: 0.8,
        pptPageNum: null,
        lowConfidenceSpans: [],
        createdAt: "2026-11-21T09:00:12Z",
      },
      {
        id: "snap-ppt-3",
        sessionId: "sess-phase4-fixture",
        capturedAtMs: 16000,
        imageUrl: "/media/ppt-phase4-3.png",
        sourceType: "ppt",
        parsedMarkdown: "第 3 页",
        latexBlocks: [],
        boundingBoxes: [],
        confidence: 0.9,
        pptPageNum: 3,
        lowConfidenceSpans: [],
        createdAt: "2026-11-21T09:00:16Z",
      },
    ],
    noteBlocks: [
      {
        id: "nb-phase4",
        sessionId: "sess-phase4-fixture",
        contentMd: "梯度方向 $\nabla f$ 指向函数增长最快的方向。",
        blockType: "concept",
        confidenceScore: 0.62,
        needsReview: true,
        userVerified: false,
        orderIndex: 0,
        evidence: [
          {
            id: "ev-audio",
            noteBlockId: "nb-phase4",
            audioSegmentId: "au-phase4",
            audioStartMs: 10000,
            audioEndMs: 12000,
            visualSnapshotId: null,
            bbox: null,
            pptPageNum: null,
          },
          {
            id: "ev-ppt",
            noteBlockId: "nb-phase4",
            audioSegmentId: null,
            audioStartMs: null,
            audioEndMs: null,
            visualSnapshotId: "snap-ppt-3",
            bbox: null,
            pptPageNum: 3,
          },
        ],
        createdAt: "2026-11-21T09:00:20Z",
      },
    ],
    doubtMarkers: [],
  },
  audit: {
    recordId: "audit-phase4",
    noteBlockId: "nb-phase4",
    status: "completed",
    verdict: "contradiction",
    issues: ["公式中缺少梯度范数项", "语音与板书通道不一致"],
    correctedMarkdown: "梯度方向 $\nabla f$ 指向函数增长最快的方向。",
    reasoningSummary: "双模型比对后判定板书与语音存在一处矛盾，建议人工复核。",
    missingChannels: ["audio"],
    model: "deepseek-v4-pro",
    errorCode: null,
    createdAt: "2026-11-21T09:01:00Z",
  },
  graph: {
    nodes: [
      { id: "梯度", label: "梯度", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
      { id: "方向导数", label: "方向导数", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
      { id: "偏导数", label: "偏导数", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
      { id: "最速上升", label: "最速上升", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
      { id: "等高线", label: "等高线", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
      { id: "旧关系节点", label: "旧关系节点", courseId: "course-phase4-fixture", noteId: null, weight: 1 },
    ],
    edges: [
      {
        id: "edge-prerequisite",
        source: "偏导数",
        target: "方向导数",
        relationType: "prerequisite_of",
        courseId: "course-phase4-fixture",
      },
      {
        id: "edge-derives",
        source: "方向导数",
        target: "梯度",
        relationType: "derives_from",
        courseId: "course-phase4-fixture",
      },
      {
        id: "edge-contrasts",
        source: "梯度",
        target: "等高线",
        relationType: "contrasts_with",
        courseId: "course-phase4-fixture",
      },
      {
        id: "edge-analogy",
        source: "梯度",
        target: "最速上升",
        relationType: "analogy_to",
        courseId: "course-phase4-fixture",
      },
      {
        id: "edge-applies",
        source: "最速上升",
        target: "等高线",
        relationType: "applies_to",
        courseId: "course-phase4-fixture",
      },
      {
        id: "edge-legacy",
        source: "旧关系节点",
        target: "梯度",
        relationType: "co_occurs",
        courseId: "course-phase4-fixture",
        legacy: true,
      },
    ],
  },
  ragFrames: [
    frame({ type: "thinking", delta: "THINK-ONLY-检索四条证据。" }),
    frame({ type: "token", delta: "梯度方向是 $\nabla f$ 指向的方向。" }),
    frame({
      type: "citation",
      evidenceId: "ev-missing",
      noteBlockId: "nb-phase4",
      audioStartMs: null,
      audioEndMs: null,
      pptPageNum: null,
      resolvable: false,
    }),
    frame({
      type: "citation",
      evidenceId: "ev-ppt",
      noteBlockId: "nb-phase4",
      audioStartMs: 16000,
      audioEndMs: 18000,
      pptPageNum: 3,
      resolvable: true,
    }),
    frame({
      type: "warning",
      code: "LOW_RELEVANCE",
      message: "检索相关性偏低，请补充证据。",
    }),
    frame({
      type: "done",
      usage: { promptTokens: 12, completionTokens: 24, cachedTokens: 0 },
      latencyMs: 180,
      citationGroundingRatio: 0.75,
      rankerUsed: "rrf_fallback",
    }),
  ].join(""),
  socraticFrames: [
    frame({ type: "thinking", delta: "THINK-ONLY-先定位第一处错误。" }),
    frame({ type: "token", delta: "第一处错误在第 2 步：链式法则漏乘。" }),
    frame({
      type: "done",
      usage: { promptTokens: 8, completionTokens: 16, cachedTokens: 0 },
      latencyMs: 90,
    }),
  ].join(""),
  jobFrames: [
    frame({ type: "progress", jobId: "job-phase4", percent: 20, status: "queued" }),
    frame({ type: "progress", jobId: "job-phase4", percent: 60, status: "running" }),
    frame({ type: "progress", jobId: "job-phase4", percent: 100, status: "partial" }),
    frame({ type: "done", usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 }, latencyMs: 10 }),
  ].join(""),
};

export const phase4Routes = {
  sessions: /\/api\/(v1\/)?sessions$/,
  sessionDetail: /\/api\/(v1\/)?sessions\/sess-phase4-fixture\/detail$/,
  graph: /\/api\/(v1\/)?graph$/,
  auditPost: /\/api\/(v1\/)?notes\/[^/]+\/audit$/,
  notePatch: /\/api\/(v1\/)?notes\/[^/]+$/,
  ragStream: /\/api\/(v1\/)?rag\/query\/stream$/,
};
