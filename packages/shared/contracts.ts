/**
 * ScholarPulse shared wire contracts - Phase 0 frozen baseline.
 *
 * Rules:
 * - Pure type declarations only (no runtime imports, no functions, no side effects).
 * - Every wire field is camelCase and mirrors `apps/api/app/schemas.py` 1:1.
 * - Append-only: new optional fields and new event variants may be added; existing
 *   names and types must never be renamed or removed.
 */

/* -------------------------------------------------------------------------- */
/* Literal unions                                                             */
/* -------------------------------------------------------------------------- */

export type ModelId =
  | "deepseek-v4-pro"
  | "deepseek-v4-flash"
  | "qwen-vl-max-latest"
  | "paraformer-realtime-v2"
  | "paraformer-v2"
  | "text-embedding-v3"
  | "gte-rerank-v2";

export type ErrorCode =
  | "AI_PROVIDER_UNCONFIGURED"
  | "UPSTREAM_CIRCUIT_OPEN"
  | "UPSTREAM_RATE_LIMITED"
  | "INVALID_MEDIA_FORMAT"
  | "CITATION_GROUNDING_FAILED"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "STREAM_INTERRUPTED"
  | "JOB_HEARTBEAT_EXPIRED"
  | "JOB_NOT_RETRYABLE";

export type NoteBlockType = "concept" | "formula" | "example" | "doubt";
export type VisualSourceType = "board" | "ppt" | "handwriting";
export type CorrectionKind = "asr" | "ocr" | "formula" | "logic";
export type SessionStatus = "local" | "syncing" | "synced" | "failed";
export type JobStatus = "queued" | "running" | "partial" | "succeeded" | "failed";
export type RelationType =
  | "prerequisite_of"
  | "derives_from"
  | "contrasts_with"
  | "analogy_to"
  | "applies_to";
export type DeviceOrigin = "phone" | "tablet" | "desktop";
export type AuditVerdictStatus = "verified" | "minor_fix" | "contradiction";

/* -------------------------------------------------------------------------- */
/* Canonical domain entities (spec 6.5)                                       */
/* -------------------------------------------------------------------------- */

export interface Course {
  courseId: string;
  name: string;
  code?: string | null;
  semester?: string | null;
  createdAt: string;
}

export interface LectureSession {
  sessionId: string;
  courseId: string;
  title: string;
  startedAt: string;
  endedAt?: string | null;
  audioSegmentCount: number;
  noteBlockCount: number;
  needsReviewCount: number;
  status: SessionStatus;
}

export interface AudioSegment {
  audioSegmentId: string;
  sessionId: string;
  startMs: number;
  endMs: number;
  transcript: string;
  confidence: number;
  sha256: string;
}

export interface VisualSnapshot {
  snapshotId: string;
  sessionId: string;
  kind: VisualSourceType;
  pptPageNum?: number | null;
  latexBlocks: string[];
  bboxJson: string;
  sha256: string;
}

export interface NoteBlock {
  blockId: string;
  sessionId: string;
  concept?: string | null;
  contentMd: string;
  blockType: NoteBlockType;
  confidenceScore: number;
  needsReview: boolean;
  userVerified: boolean;
  auditVerdict?: AuditVerdictStatus | null;
}

export interface EvidenceLink {
  evidenceLinkId: string;
  noteBlockId: string;
  audioSegmentId?: string | null;
  snapshotId?: string | null;
  audioStartMs?: number | null;
  pptPageNum?: number | null;
}

export interface CorrectionLog {
  correctionId: string;
  noteBlockId: string;
  kind: CorrectionKind;
  beforeMd: string;
  afterMd: string;
  createdAt: string;
}

export interface KnowledgeNode {
  nodeId: string;
  courseId: string;
  normalizedKey: string;
  label: string;
}

export interface KnowledgeEdge {
  edgeId: string;
  courseId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relationType: RelationType;
}

export interface IngestionJob {
  jobId: string;
  sessionId: string;
  type: string;
  status: JobStatus;
  percent: number;
  doneCount: number;
  totalCount: number;
  error?: string | null;
}

export interface ApiTelemetry {
  requestId: string;
  task: string;
  model: ModelId;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  success: boolean;
  errorCode?: ErrorCode | null;
}

/* -------------------------------------------------------------------------- */
/* RFC 7807 problem detail                                                    */
/* content-type: application/problem+json                                     */
/* -------------------------------------------------------------------------- */

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  errorCode: ErrorCode;
  requestId: string;
  code?: string;
  message?: string;
}

/* -------------------------------------------------------------------------- */
/* SSE discriminated union (`data: {...}\n\n`)                                */
/* -------------------------------------------------------------------------- */

export interface ThinkingEvent {
  type: "thinking";
  delta: string;
}

export interface TokenEvent {
  type: "token";
  delta: string;
}

export interface CitationEvent {
  type: "citation";
  evidenceId: string;
  noteBlockId?: string | null;
  audioSegmentId?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  pptPageNum?: number | null;
}

export interface WarningEvent {
  type: "warning";
  code: string;
  message: string;
}

export interface ProgressEvent {
  type: "progress";
  jobId: string;
  percent: number;
  status: JobStatus;
}

export interface ErrorEvent {
  type: "error";
  errorCode: ErrorCode;
  message: string;
}

export interface AgentStepEvent {
  type: "agent_step";
  step: "route" | "parse_files" | "retrieve" | "web_search";
  label: string;
  detail?: string;
}

export interface DoneEvent {
  type: "done";
  usage: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
  };
  latencyMs: number;
}

export type SseEvent =
  | AgentStepEvent
  | ThinkingEvent
  | TokenEvent
  | CitationEvent
  | WarningEvent
  | ProgressEvent
  | ErrorEvent
  | DoneEvent;

/* -------------------------------------------------------------------------- */
/* WebSocket messages: ASR channel + multi-device sync channel                */
/* -------------------------------------------------------------------------- */

export interface AsrStartedMessage {
  type: "started";
  model?: string;
}

export interface AsrSentenceMessage {
  type: "sentence";
  text: string;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface AsrCompleteMessage {
  type: "complete";
}

export interface AsrErrorMessage {
  type: "error";
  code: string;
  message: string;
  hint?: string | null;
}

export interface SyncActiveState {
  sessionId?: string | null;
  cursorMs?: number | null;
  device?: DeviceOrigin | null;
}

export interface SyncHelloMessage {
  type: "hello";
  userId: string;
  state?: SyncActiveState | null;
}

export interface SyncPongMessage {
  type: "pong";
  at: string;
}

export interface SyncStateMessage {
  type: "state";
  sessionId: string;
  cursorMs: number;
  device: DeviceOrigin;
}

export interface SyncNoteSyncedMessage {
  type: "note_synced";
  sessionId: string;
  noteBlockId: string;
}

export interface SyncNotesUpdatedMessage {
  type: "notes_updated";
  sessionId: string;
  noteBlockIds: string[];
}

export interface SyncJobProgressMessage {
  type: "job_progress";
  jobId: string;
  percent: number;
  status: JobStatus;
}

export type SyncMessage =
  | AsrStartedMessage
  | AsrSentenceMessage
  | AsrCompleteMessage
  | AsrErrorMessage
  | SyncHelloMessage
  | SyncPongMessage
  | SyncStateMessage
  | SyncNoteSyncedMessage
  | SyncNotesUpdatedMessage
  | SyncJobProgressMessage;

/* -------------------------------------------------------------------------- */
/* Live API response views (1:1 mirror of apps/api/app/schemas.py)            */
/* -------------------------------------------------------------------------- */

export interface BoundingBox {
  index?: number | null;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ApiCourseOut {
  id: string;
  name: string;
  code?: string | null;
  term?: string | null;
  description?: string | null;
  isArchived?: boolean;
  archivedAt?: string | null;
  archivedSemester?: string | null;
  createdAt: string;
}

export interface ApiSessionOut {
  id: string;
  courseId: string;
  title: string;
  startedAt: string;
  endedAt?: string | null;
  syncStatus: SessionStatus;
  deviceOrigin: string;
  sessionMode?: string;
  createdAt: string;
}

export interface ApiSessionSummary extends ApiSessionOut {
  courseName: string;
  audioSegmentCount: number;
  visualSnapshotCount: number;
  noteBlockCount: number;
  needsReviewCount: number;
  durationMs: number;
  audioEndMs?: number;
}

export interface ApiAudioSegmentOut {
  id: string;
  sessionId: string;
  startMs: number;
  endMs: number;
  transcript: string;
  confidence: number;
  speakerId?: string | null;
  speakerLabel?: string | null;
  emotionTag?: string | null;
  asrEngine?: string;
  audioUrl?: string | null;
  wordTimestamps?: Array<{ text: string; startMs: number; endMs: number }> | null;
  createdAt: string;
}

export interface MeetingMinutesOut {
  title: string;
  transcript: string;
  minutesMd: string;
  audioSegments: ApiAudioSegmentOut[];
  transcriptionAvailable: boolean;
}

export interface ApiVisualSnapshotOut {
  id: string;
  sessionId: string;
  capturedAtMs: number;
  imageUrl: string;
  sourceType: VisualSourceType;
  parsedMarkdown: string;
  latexBlocks: string[];
  boundingBoxes: BoundingBox[];
  confidence: number;
  pptPageNum?: number | null;
  lowConfidenceSpans: string[];
  createdAt: string;
}

export interface ApiEvidenceOut {
  id: string;
  noteBlockId: string;
  audioSegmentId?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  visualSnapshotId?: string | null;
  bbox?: BoundingBox[] | null;
  pptPageNum?: number | null;
}

export interface ApiNoteBlockOut {
  id: string;
  sessionId: string;
  contentMd: string;
  blockType: NoteBlockType;
  confidenceScore: number;
  needsReview: boolean;
  userVerified: boolean;
  orderIndex: number;
  evidence: ApiEvidenceOut[];
  createdAt: string;
}

export interface ApiDoubtMarker {
  id: string;
  sessionId: string;
  atMs: number;
  label?: string | null;
  note?: string | null;
  resolved: boolean;
  createdAt: string;
}

export interface ApiSessionDetail {
  session: ApiSessionSummary;
  audioSegments: ApiAudioSegmentOut[];
  snapshots: ApiVisualSnapshotOut[];
  noteBlocks: ApiNoteBlockOut[];
  doubtMarkers: ApiDoubtMarker[];
}

export interface ApiCorrectionOut {
  noteBlock: ApiNoteBlockOut;
  correctionId: string;
  reembedded: boolean;
  knowledgeEdgesUpdated: number;
  termsLearned?: number;
  warnings: string[];
}

export interface ApiAlignmentReport {
  sessionId: string;
  noteBlocksCreated: number;
  evidenceLinksCreated: number;
  droppedBlocks: number;
  needsReviewCount: number;
  model: string;
  latencyMs: number;
  warnings: string[];
}

export interface ApiCitation {
  label: string;
  sessionId: string;
  sessionTitle: string;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  pptPageNum?: number | null;
  noteBlockId: string;
  evidenceLinkId: string;
}

export interface ApiRagAnswer {
  answerMd: string;
  citations: ApiCitation[];
  retrievedNoteIds: string[];
  model: string;
  latencyMs: number;
}

export interface ApiSocraticAnswer {
  firstErrorStep: string;
  errorType: CorrectionKind;
  explanationMd: string;
  hintMd: string;
  nextHintAvailable: boolean;
  citations: ApiCitation[];
  model: string;
  latencyMs: number;
}

export interface ApiGraphNode {
  id: string;
  label: string;
  courseId?: string | null;
  noteId?: string | null;
  weight: number;
}

export interface ApiGraphEdge {
  id: string;
  source: string;
  target: string;
  relationType: string;
  courseId?: string | null;
}

export interface ApiKnowledgeGraph {
  nodes: ApiGraphNode[];
  edges: ApiGraphEdge[];
}

export interface ApiConceptNote {
  noteId: string;
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  contentMd: string;
  confidenceScore: number;
  needsReview: boolean;
}

export interface ApiConceptDetail {
  concept: string;
  notes: ApiConceptNote[];
}

export interface ApiBucketMetric {
  key: string;
  count: number;
  p50Ms?: number | null;
  p95Ms?: number | null;
}

export interface ApiTokenMetric {
  key: string;
  count: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ApiEdgeFilter {
  bytesTotal: number;
  bytesAvoided: number;
  bandwidthSavingsPct: number;
  vadSkipEvents: number;
  blurWarnEvents: number;
  eventCount: number;
}

export interface ApiSyncLatency {
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

export interface FocusSessionCreate {
  courseId?: string | null;
  courseName?: string | null;
  mode?: "pomodoro" | "deep" | "quick" | "short_break" | "custom";
  label?: string;
  plannedMinutes?: number;
  durationSeconds: number;
  completed?: boolean;
  source?: "review" | "sprint" | "flashcards" | "standalone";
  startedAt?: string;
  endedAt?: string;
}

export interface FocusSessionOut {
  id: string;
  courseId?: string | null;
  courseName: string;
  mode: string;
  label: string;
  plannedMinutes: number;
  durationSeconds: number;
  durationMinutes: number;
  completed: boolean;
  source: string;
  startedAt: string;
  endedAt: string;
}

export interface FocusDailyItem {
  date: string;
  label: string;
  minutes: number;
  sessions: number;
  pomodoros: number;
}

export interface FocusCourseItem {
  courseId?: string | null;
  courseName: string;
  minutes: number;
  sessions: number;
  sharePct: number;
}

export interface FocusSummaryOut {
  todayMinutes: number;
  todayPomodoros: number;
  weekMinutes: number;
  weekPomodoros: number;
  totalMinutes: number;
  totalSessions: number;
  completedPomodoros: number;
  streakDays: number;
  dailyBreakdown: FocusDailyItem[];
  courseBreakdown: FocusCourseItem[];
  recentSessions: FocusSessionOut[];
}

export interface ApiAnalytics {
  sessions: number;
  notes: number;
  lowConfidenceNotes: number;
  verifiedNotes: number;
  corrections: number;
  evidenceLinks: number;
  evidenceCoverage: number;
  lowConfidenceRecall: number | null;
  postCorrectionAccuracyDelta: number | null;
  edgeFilter: ApiEdgeFilter;
  syncLatency: ApiSyncLatency;
  modelLatency: ApiBucketMetric[];
  tokenBreakdown: ApiTokenMetric[];
  focusSummary?: FocusSummaryOut | null;
  generatedAt: string;
  demoDataset: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    hint?: string | null;
    path?: string;
  };
}

/* -------------------------------------------------------------------------- */
/* Health & configuration visibility DTOs                                     */
/* -------------------------------------------------------------------------- */

export interface ApiHealthComponent {
  status: "ok" | "error";
  detail?: string | null;
  latencyMs?: number | null;
  journalMode?: string | null;
  walEnabled?: boolean | null;
  collections?: string[] | null;
}

export interface ApiModelKeyStatus {
  configured: boolean;
  model: string;
  reasoningModel?: string | null;
  fastModel?: string | null;
  visionModel?: string | null;
  asrRealtimeModel?: string | null;
  asrFileModel?: string | null;
  embeddingModel?: string | null;
  rerankModel?: string | null;
}

export interface ApiHealthComponents {
  database: ApiHealthComponent;
  chromadb: ApiHealthComponent;
  modelKeys: {
    deepseek: ApiModelKeyStatus;
    dashscope: ApiModelKeyStatus;
  };
}

export interface ApiHealthStatus {
  status: "ok" | "degraded";
  app: string;
  version: string;
  timestamp: string;
  components: ApiHealthComponents;
  warnings: string[];
}

export interface ApiConfigModels {
  reasoning: string;
  fast: string;
  vision: string;
  asrRealtime: string;
  asrFile: string;
  embedding: string;
  rerank: string;
}

export interface ProofStep {
  stepId: string;
  noteId?: string | null;
  stepOrder: number;
  title: string;
  theoremType: "axiom" | "derivation" | "corollary" | "boundary_condition";
  latexFormula: string;
  plainMath: string;
  explanation: string;
  timestampStartMs?: number | null;
  timestampEndMs?: number | null;
  groundingConfidence: number;
  verified: boolean;
  assumptions: string[];
}

export interface ProofTreeOut {
  sessionId: string;
  sessionTitle: string;
  courseName: string;
  steps: ProofStep[];
  totalTheorems: number;
  rigorScore: number;
}

export interface ApiConfigStatus {
  deepseekConfigured: boolean;
  dashscopeConfigured: boolean;
  deepseekTestedOk?: boolean;
  dashscopeTestedOk?: boolean;
  models: ApiConfigModels;
  lowConfidenceThreshold: number;
}
/* -------------------------------------------------------------------------- */
/* Runtime model settings (Phase 1/2)                                         */
/* Mirrors apps/api/schemas.py: ModelSettingsOut/Update, ModelTest*, Preset.  */
/* Never carry plaintext keys over the wire; maskedKey is display-only.       */
/* -------------------------------------------------------------------------- */

export type AsrMode =
  | "auto"
  | "local_sherpa"
  | "local_whisper"
  | "dashscope"
  | "client_only";

export interface LocalAsrCapabilities {
  asrMode: AsrMode;
  localSherpaReady: boolean;
  localSherpaInstalled: boolean;
  localSherpaModelFound: boolean;
  localWhisperReady: boolean;
  dashscopeReady: boolean;
  vadEnabled: boolean;
}

export interface ProviderPresetOut {
  id: string;
  name: string;
  provider: string;
  baseUrl?: string;
  reasoningModel?: string | null;
  fastModel?: string | null;
  visionModel?: string | null;
  asrRealtimeModel?: string | null;
  asrFileModel?: string | null;
  embeddingModel?: string | null;
  rerankModel?: string | null;
  description?: string;
}

export interface ModelSettingsOut {
  deepseekConfigured: boolean;
  deepseekKeyMasked?: string | null;
  deepseekBaseUrl: string;
  deepseekReasoningModel: string;
  deepseekFastModel: string;
  dashscopeConfigured: boolean;
  dashscopeKeyMasked?: string | null;
  dashscopeBaseUrl: string;
  qwenVlModel: string;
  asrRealtimeModel: string;
  asrFileModel: string;
  embeddingModel: string;
  rerankModel: string;
  enableRerank: boolean;
  asrMode?: AsrMode;
  localAsrModelDir?: string;
  localWhisperModel?: string;
  vadEnabled?: boolean;
  localAsrCapabilities?: LocalAsrCapabilities;
  deepseekTestedOk?: boolean;
  deepseekLastLatency?: number | null;
  deepseekTestedAt?: string | null;
  dashscopeTestedOk?: boolean;
  dashscopeLastLatency?: number | null;
  dashscopeTestedAt?: string | null;
  disabledModels?: string[];
  presets?: ProviderPresetOut[];
}

export interface ModelSettingsUpdate {
  deepseekApiKey?: string | null;
  deepseekBaseUrl?: string | null;
  deepseekReasoningModel?: string | null;
  deepseekFastModel?: string | null;
  dashscopeApiKey?: string | null;
  dashscopeBaseUrl?: string | null;
  qwenVlModel?: string | null;
  asrRealtimeModel?: string | null;
  asrFileModel?: string | null;
  embeddingModel?: string | null;
  rerankModel?: string | null;
  enableRerank?: boolean | null;
  asrMode?: AsrMode;
  localAsrModelDir?: string;
  localWhisperModel?: string;
  vadEnabled?: boolean;
  disabledModels?: string[];
}

export type ProviderProtocol = "openai" | "anthropic" | "gemini";
export type ProviderModelKind = "chat" | "reasoning" | "vision" | "embedding" | "rerank" | "asr";

export interface ProviderModelEntry {
  id: string;
  label?: string;
  kind?: ProviderModelKind;
  enabled?: boolean;
  supportsThinking?: boolean;
  supportsVision?: boolean;
}

export interface ApiProviderCatalogItem {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  domain?: string;
  requiresKey?: boolean;
  description?: string;
  defaultModels: ProviderModelEntry[];
}

export interface ApiProviderConfigOut {
  id: string;
  presetId: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  domain?: string;
  keyConfigured: boolean;
  keyMasked?: string | null;
  models: ProviderModelEntry[];
  enabled: boolean;
  testedOk?: boolean;
  lastLatencyMs?: number | null;
  testedAt?: string | null;
  lastError?: string | null;
  sortOrder?: number;
}

export interface ApiProviderUpsert {
  id?: string | null;
  presetId?: string;
  name: string;
  protocol?: ProviderProtocol;
  baseUrl?: string;
  apiKey?: string | null;
  models: ProviderModelEntry[];
  enabled?: boolean;
  sortOrder?: number | null;
}

export interface ProvidersOverviewOut {
  providers: ApiProviderConfigOut[];
  catalog: ApiProviderCatalogItem[];
}

export interface ApiProviderTestOut {
  id: string;
  name: string;
  ok: boolean;
  model: string;
  latencyMs: number;
  message: string;
  testedAt?: string | null;
}

export interface ModelUsageItem {
  model: string;
  provider?: string;
  providerLabel?: string;
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  avgLatencyMs: number;
  currency?: "CNY" | "USD";
  inputPricePer1M?: number;
  cachedInputPricePer1M?: number;
  outputPricePer1M?: number;
  pricingSource?: "official" | "family_fallback" | "local_free" | "custom_override" | "provider_default" | string;
  pricingLabel?: string;
  estimatedCostNative?: number;
  estimatedCostCny?: number;
  estimatedCostUsd?: number;
  cacheSavedCny?: number;
  sharePct?: number;
}

export interface DailyUsageItem {
  date: string;
  label: string;
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
  estimatedCostUsd: number;
}

export interface TaskUsageItem {
  taskGroup: string;
  label: string;
  requestCount: number;
  totalTokens: number;
  estimatedCostCny: number;
  estimatedCostUsd: number;
  sharePct: number;
}

export interface ModelPricingCatalogItem {
  id: string;
  provider: string;
  providerName: string;
  displayName: string;
  currency: "CNY" | "USD";
  inputPer1M: number;
  cachedInputPer1M: number;
  outputPer1M: number;
  note: string;
}

export interface CustomModelPriceEntry {
  currency: "CNY" | "USD";
  inputPer1M: number;
  cachedInputPer1M?: number | null;
  outputPer1M: number;
}

export interface UsagePreferencesUpdate {
  monthlyBudgetCny?: number | null;
  clearBudget?: boolean;
  usdToCny?: number | null;
  customPrices?: Record<string, CustomModelPriceEntry | null>;
}

export interface UsagePreferencesOut {
  monthlyBudgetCny: number | null;
  usdToCny: number;
  customPrices: Record<string, CustomModelPriceEntry>;
}

export interface UsageStatsOut {
  period?: "month" | "7d" | "30d" | "all";
  month?: string;
  monthLabel?: string;
  availableMonths?: string[];
  usdToCny?: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  requestCount: number;
  successCount: number;
  avgLatencyMs: number;
  estimatedCostCny?: number;
  estimatedCostUsd?: number;
  cacheSavedCny?: number;
  cacheSavedUsd?: number;
  projectedMonthCostCny?: number;
  projectedMonthCostUsd?: number;
  monthlyBudgetCny?: number | null;
  budgetUsedPct?: number | null;
  models: ModelUsageItem[];
  dailyBreakdown?: DailyUsageItem[];
  taskBreakdown?: TaskUsageItem[];
  customPrices?: Record<string, CustomModelPriceEntry>;
  pricingCatalog?: ModelPricingCatalogItem[];
}

export interface ModelTestRequest {
  provider?: "deepseek" | "dashscope" | "all" | string;
}

export interface ModelTestItemOut {
  provider: string;
  ok: boolean;
  model: string;
  latencyMs?: number;
  message: string;
}

export interface ModelTestOut {
  results: ModelTestItemOut[];
}

/* -------------------------------------------------------------------------- */
/* Full-text search                                                           */
/* -------------------------------------------------------------------------- */

export interface SearchHitOut {
  noteId: string;
  sessionId: string;
  sessionTitle: string;
  courseId: string;
  courseName: string;
  blockType: string;
  snippet: string;
  confidenceScore: number;
  needsReview: boolean;
  createdAt: string;
}

export interface SearchOut {
  query: string;
  total: number;
  hits?: SearchHitOut[];
}

/* -------------------------------------------------------------------------- */
/* Flashcards & SM-2                                                          */
/* -------------------------------------------------------------------------- */

export interface FlashcardDraft {
  frontMd: string;
  backMd: string;
  noteBlockId?: string | null;
  tags?: string[];
}

export interface FlashcardBatch {
  cards?: FlashcardDraft[];
}

export interface FlashcardGenerateRequest {
  maxCards?: number;
}

export interface FlashcardReviewRequest {
  quality: number;
}

export interface FlashcardOut {
  id: string;
  sessionId: string;
  courseId: string;
  noteBlockId?: string | null;
  frontMd: string;
  backMd: string;
  tags?: string[];
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewAt: string;
  lastReviewedAt?: string | null;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/* Persistent ingestion jobs                                                  */
/* -------------------------------------------------------------------------- */

export interface JobAcceptedOut {
  jobId: string;
  status: JobStatus;
  percent?: number | null;
  queued?: boolean | null;
  retryOf?: string | null;
}

export interface FailedItem {
  pageNum?: number | null;
  itemIndex?: number | null;
  reason: string;
}

export interface JobDetailOut {
  jobId: string;
  sessionId: string;
  type: string;
  status: JobStatus;
  percent: number;
  doneCount: number;
  totalCount: number;
  heartbeatAt?: string | null;
  result?: Record<string, unknown> | null;
  error?: string | null;
  createdAt: string;
  updatedAt?: string | null;
}

/* -------------------------------------------------------------------------- */
/* Base write payloads                                                        */
/* -------------------------------------------------------------------------- */

export interface NoteCreate {
  title?: string;
  contentMd: string;
  blockType?: string;
  atMs?: number | null;
}

export interface QuickNoteCreate {
  text: string;
  title?: string;
  blockType?: string;
  atMs?: number;
}

export interface DoubtMarkerCreate {
  atMs: number;
  label?: string | null;
  note?: string | null;
}

export interface DoubtMarkerUpdate {
  label?: string | null;
  note?: string | null;
  resolved?: boolean | null;
}

export type DoubtMarkerOut = ApiDoubtMarker;

export interface DeleteResultOut {
  deleted?: boolean;
  id: string;
}

export interface CorrectionCreate {
  correctedText: string;
  errorType?: string;
}

export type CorrectionOut = ApiCorrectionOut;

/* -------------------------------------------------------------------------- */
/* Classroom Events, Audio Search & Transcript Ingest (Phase 3 Backend)       */
/* -------------------------------------------------------------------------- */

export type SessionMode = "lecture" | "voice_note" | "meeting";

export interface TranscriptSegmentIn {
  startMs: number;
  endMs: number;
  transcript: string;
  confidence?: number;
  speakerId?: string | null;
  speakerLabel?: string | null;
  emotionTag?: string | null;
  audioUrl?: string | null;
  wordTimestamps?: Array<{ text: string; startMs: number; endMs: number }> | null;
}

export interface TranscriptIngestRequest {
  segments: TranscriptSegmentIn[];
  asrEngine?: string;
  vadBytesTotal?: number;
  vadBytesAvoided?: number;
}

export interface TranscriptIngestOut {
  sessionId: string;
  insertedCount: number;
  skippedDuplicates: number;
  segments: ApiAudioSegmentOut[];
}

export interface AudioSearchHitOut {
  segmentId: string;
  sessionId: string;
  sessionTitle: string;
  courseId: string;
  courseName: string;
  startMs: number;
  endMs: number;
  speakerLabel: string | null;
  emotionTag: string | null;
  asrEngine: string;
  audioUrl: string | null;
  snippet: string;
  confidence: number;
}

export interface AudioSearchOut {
  query: string;
  total: number;
  hits: AudioSearchHitOut[];
}

export type ClassEventType =
  | "question"
  | "quiz"
  | "homework"
  | "highlight"
  | "discussion";

export type ClassEventStatus = "open" | "answered" | "done";

export interface ClassEventCreate {
  eventType?: ClassEventType;
  title: string;
  promptMd?: string;
  userAnswer?: string | null;
  atMs?: number;
  dueAt?: string | null;
  status?: ClassEventStatus;
}

export interface ClassEventUpdate {
  title?: string;
  promptMd?: string;
  userAnswer?: string | null;
  dueAt?: string | null;
  status?: ClassEventStatus;
}

export interface ClassEventOut {
  id: string;
  sessionId: string;
  courseId: string;
  courseName: string;
  sessionTitle: string;
  eventType: ClassEventType;
  title: string;
  promptMd: string;
  userAnswer: string | null;
  aiFeedbackMd: string | null;
  referenceAnswerMd: string | null;
  score: number | null;
  atMs: number;
  dueAt: string | null;
  status: ClassEventStatus;
  source: "user" | "ai" | string;
  createdAt: string;
  updatedAt: string | null;
}

export interface ClassEventExtractRequest {
  includeTypes?: ClassEventType[];
  maxEvents?: number;
}

export interface ClassEventExtractOut {
  sessionId: string;
  createdCount: number;
  events: ClassEventOut[];
  model: string;
  latencyMs: number;
}

export interface ClassEventAnswerRequest {
  userAnswer: string;
  createFlashcardIfWrong?: boolean;
}

export interface ClassEventAnswerOut {
  event: ClassEventOut;
  isCorrect: boolean;
  flashcardId: string | null;
  model: string;
  latencyMs: number;
}

export interface TermCorrectionIn {
  wrongText?: string;
  canonicalTerm: string;
  definitionMd?: string;
}

export interface CourseTermCreate {
  canonicalTerm: string;
  aliases?: string[];
  definitionMd?: string;
}

export interface CourseTermOut {
  id: string;
  courseId: string;
  canonicalTerm: string;
  aliases: string[];
  definitionMd: string;
  source: string;
  hitCount: number;
  createdAt: string;
  updatedAt?: string | null;
}

export interface ReviewQueueAudioItem {
  segmentId: string;
  startMs: number;
  endMs: number;
  transcript: string;
  confidence: number;
  audioUrl?: string | null;
  asrEngine: string;
}

export interface ReviewQueueSnapshotItem {
  snapshotId: string;
  capturedAtMs: number;
  sourceType: "board" | "ppt" | "handwriting";
  imageUrl: string;
  confidence: number;
  pptPageNum?: number | null;
  lowConfidenceSpans: string[];
  boundingBoxes: Array<Record<string, unknown>>;
}

export interface ReviewQueueOut {
  sessionId: string;
  threshold: number;
  totalPending: number;
  lowConfidenceNotes: ApiNoteBlockOut[];
  lowConfidenceAudio: ReviewQueueAudioItem[];
  lowConfidenceSnapshots: ReviewQueueSnapshotItem[];
  unresolvedDoubts: ApiDoubtMarker[];
}

export interface NormalizedBbox {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string | null;
}

export interface RegionAskRequest {
  snapshotId: string;
  bbox: NormalizedBbox;
  question: string;
  handwritingImageBase64?: string | null;
  mimeType?: string;
  saveAsNote?: boolean;
}

export interface RegionAskOut {
  answerMd: string;
  snapshotId: string;
  bbox: NormalizedBbox;
  matchedLatex: string[];
  handwritingMd?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  citations: ApiCitation[];
  savedNoteId?: string | null;
  model: string;
  latencyMs: number;
}

export type ActiveView = "record" | "notes" | "review" | "homework" | "tutor";

export interface DeviceHandoffUpdate {
  userId?: string;
  sessionId?: string | null;
  activeNoteId?: string | null;
  activeView?: ActiveView;
  cursorMs?: number;
  device?: "phone" | "tablet" | "desktop";
  clientSentAtMs?: number | null;
}

export interface DeviceHandoffOut {
  userId: string;
  sessionId?: string | null;
  sessionTitle?: string | null;
  courseId?: string | null;
  courseName?: string | null;
  activeNoteId?: string | null;
  activeView: string;
  cursorMs: number;
  device?: string | null;
  lastSyncSeq: number;
  pendingReviewCount: number;
  openHomeworkCount: number;
  dueFlashcardCount: number;
  recentTranscriptSnippet?: string | null;
  updatedAt?: string | null;
}

export interface CourseEvaluationOut {
  courseId: string;
  courseName: string;
  courseCode?: string | null;
  sessionCount: number;
  totalAudioMinutes: number;
  asrEngineBreakdown: Record<string, number>;
  avgAudioConfidence?: number | null;
  audioSegmentCount?: number;
  audioConfidenceSamples?: number;
  sampleStartedAt?: string | null;
  sampleEndedAt?: string | null;
  notesTotal: number;
  evidenceCoverage: number;
  verifiedRatio: number;
  correctionsTotal: number;
  correctionsByType: Record<string, number>;
  lowConfidenceRecall?: number | null;
  glossaryTermsCount: number;
  classEventsTotal: number;
  answeredEventsCount: number;
  avgQuizScore?: number | null;
  homeworkTotal: number;
  homeworkDone: number;
  flashcardsTotal: number;
  flashcardsReviewed: number;
  avgEaseFactor?: number | null;
  edgeBandwidthSavingsPct: number;
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// Timetable Schemas (Ad-free, 4-in-1 Import, Real-time Class Tracking)
// ---------------------------------------------------------------------------
export type WeekType = "all" | "odd" | "even" | "custom";

export interface PeriodTime {
  period: number;
  startTime: string;
  endTime: string;
}

export interface TimetableConfigOut {
  semesterName: string;
  firstWeekMonday: string;
  totalWeeks: number;
  showWeekend: boolean;
  periods: PeriodTime[];
  updatedAt?: string | null;
}

export interface TimetableConfigUpdate {
  semesterName?: string;
  firstWeekMonday?: string;
  totalWeeks?: number;
  showWeekend?: boolean;
  periods?: PeriodTime[];
}

export interface TimetableSlotCreate {
  courseId?: string | null;
  semesterId?: string | null;
  courseName: string;
  className?: string | null;
  teacher?: string | null;
  location?: string | null;
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  startWeek?: number;
  endWeek?: number;
  weekType?: WeekType;
  customWeeks?: number[];
  weeks?: number[];
  rawWeekText?: string | null;
  credits?: number | null;
  source?: CourseSource;
  color?: string | null;
  note?: string | null;
}

export interface TimetableSlotUpdate {
  courseName?: string;
  className?: string | null;
  teacher?: string | null;
  location?: string | null;
  dayOfWeek?: number;
  startPeriod?: number;
  endPeriod?: number;
  startWeek?: number;
  endWeek?: number;
  weekType?: WeekType;
  customWeeks?: number[];
  weeks?: number[];
  rawWeekText?: string | null;
  credits?: number | null;
  source?: CourseSource;
  color?: string | null;
  note?: string | null;
}

export interface TimetableSlotOut {
  id: string;
  courseId: string;
  semesterId?: string | null;
  courseHash?: string | null;
  courseName: string;
  className?: string | null;
  teacher?: string | null;
  location?: string | null;
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  startWeek: number;
  endWeek: number;
  weekType: WeekType;
  customWeeks: number[];
  weeks?: number[];
  rawWeekText?: string | null;
  credits?: number | null;
  source?: CourseSource;
  color: string;
  note?: string | null;
  noteCount: number;
  openHomeworkCount: number;
  pendingReviewCount: number;
  createdAt?: string | null;
}

export interface TimetableWeekOut {
  semesterName: string;
  firstWeekMonday: string;
  totalWeeks: number;
  currentWeek: number;
  selectedWeek: number;
  showWeekend: boolean;
  periods: PeriodTime[];
  slots: TimetableSlotOut[];
}

export interface TimetableCurrentOut {
  currentWeek: number;
  dayOfWeek: number;
  nowTime: string;
  currentSlot?: TimetableSlotOut | null;
  suggestedSessionTitle?: string | null;
  nextSlot?: TimetableSlotOut | null;
  minutesToNext?: number | null;
  todaySlots: TimetableSlotOut[];
}

export interface TimetableImportResultOut {
  importedCount: number;
  skippedDuplicates: number;
  coursesCreated: number;
  slots: TimetableSlotOut[];
  warnings: string[];
}

export interface TimetablePreviewRow {
  slot: TimetableSlotCreate;
  confidence: number | null;
  requiresReview: boolean;
  duplicate: boolean;
  problems: string[];
  conflicts: { label: string; rowIndex: number | null }[];
}

export interface TimetableImagePreview {
  rows: TimetablePreviewRow[];
  warnings: string[];
}

export interface TimetableHtmlImportRequest {
  html_or_text: string;
  replace_existing?: boolean;
  school_name?: string | null;
}

export interface DemoPurgeOut {
  purgedCourses: number;
  purgedSessions: number;
  purgedNotes: number;
}

export interface AutopilotStartRequest {
  slotId?: string | null;
  deviceOrigin?: string;
}

export interface AutopilotNoteSnippet {
  id: string;
  blockType: string;
  contentMd: string;
}

export interface AutopilotContextOut {
  session: ApiSessionSummary;
  reusedExistingSession: boolean;
  slot: TimetableSlotOut;
  previousSessionTitle?: string | null;
  previousKeyNotes: AutopilotNoteSnippet[];
  unresolvedDoubts: ApiDoubtMarker[];
  openHomework: ClassEventOut[];
  courseTerms: CourseTermOut[];
  dueFlashcardCount: number;
}

export interface AttachmentUploadOut {
  attachmentId: string;
  filename: string;
  mediaKind: "image" | "pdf" | "code" | "text" | "docx" | "other";
  charCount: number;
  previewText: string;
  pageCount?: number | null;
}

export interface AgentChatRequest {
  question: string;
  courseId?: string | null;
  sessionId?: string | null;
  disciplineOverride?: "general" | "auto" | "engineering" | "science" | "humanities" | "business" | "language";
  modelTier?: "fast" | "reasoning" | "local";
  modelId?: string | null;
  providerId?: string | null;
  thinkingDepth?: "off" | "standard" | "deep";
  verbosity?: "concise" | "standard" | "detailed";
  webSearch?: boolean;
  timeZone?: string | null;
  tutorMode?: "direct" | "socratic";
  attachmentIds?: string[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

/* -------------------------------------------------------------------------- */
/* Canonical Timetable Academic Portal Import Contracts (Upgrade Master Brain) */
/* -------------------------------------------------------------------------- */

export type CourseSource = "jw_import" | "manual" | "audit" | "qrcode";
export type ImportMode = "replace_jw_only" | "overwrite_all" | "merge";
export type UserAgentMode = "desktop" | "mobile" | "custom";
export type ParseMode = "client_js" | "server_html" | "hybrid";
export type ImportIssueType = "wrong_url" | "parse_failed" | "blank_page";

export interface NormalizedCourse {
  id?: string | null;
  courseId?: string | null;
  courseHash: string;
  name: string;
  className?: string | null;
  teacher?: string | null;
  location?: string | null;
  dayOfWeek: number;
  startSection: number;
  endSection: number;
  weeks: number[];
  rawWeekText?: string | null;
  credits?: number | null;
  color?: string | null;
  note?: string | null;
  source?: CourseSource;
}

export interface CourseImportPayload {
  semesterId: string;
  source: CourseSource;
  importMode: ImportMode;
  courses: NormalizedCourse[];
}

export interface CourseImportResultOut {
  semesterId: string;
  importedCount: number;
  replacedCount: number;
  skippedDuplicates: number;
  coursesCreated: number;
  isStartDateConfirmed: boolean;
  courses: NormalizedCourse[];
  warnings: string[];
}

export interface School {
  id: string;
  name: string;
  pinyin?: string | null;
  province?: string | null;
  isActive: boolean;
  createdAt?: string | null;
}

export interface SchoolCreate {
  id?: string | null;
  name: string;
  pinyin?: string | null;
  province?: string | null;
}

export interface SchoolSystem {
  id: string;
  schoolId: string;
  name: string;
  audienceTag: string;
  iconType: string;
  loginUrl: string;
  timetableUrlHint?: string | null;
  systemType: string;
  userAgentMode: UserAgentMode;
  adapterId?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface SchoolSystemCreate {
  id?: string | null;
  name: string;
  audienceTag: string;
  iconType?: string;
  loginUrl: string;
  timetableUrlHint?: string | null;
  systemType: string;
  userAgentMode?: UserAgentMode;
  adapterId?: string | null;
  sortOrder?: number;
}

export interface SchoolSystemUpdate {
  name?: string;
  audienceTag?: string;
  iconType?: string;
  loginUrl?: string;
  timetableUrlHint?: string | null;
  systemType?: string;
  userAgentMode?: UserAgentMode;
  adapterId?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface ParserAdapter {
  id: string;
  systemType: string;
  version: number;
  parseMode: ParseMode;
  clientInjectJs?: string | null;
  serverRuleJson?: Record<string, unknown> | null;
  helpGuideMd?: string | null;
  updatedAt?: string | null;
}

export interface ParserAdapterUpsert {
  id?: string | null;
  systemType: string;
  version?: number;
  parseMode?: ParseMode;
  clientInjectJs?: string | null;
  serverRuleJson?: Record<string, unknown> | null;
  helpGuideMd?: string | null;
}

export interface Semester {
  id: string;
  userId: string;
  name: string;
  startDate?: string | null;
  isStartDateConfirmed: boolean;
  totalWeeks: number;
  sectionTimes: PeriodTime[];
  isCurrent: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SemesterCreate {
  name: string;
  startDate?: string | null;
  isStartDateConfirmed?: boolean;
  totalWeeks?: number;
  sectionTimes?: PeriodTime[];
  isCurrent?: boolean;
}

export interface SemesterConfigPatch {
  name?: string;
  startDate?: string | null;
  isStartDateConfirmed?: boolean;
  totalWeeks?: number;
  sectionTimes?: PeriodTime[];
  isCurrent?: boolean;
}

export interface SemesterCoursesOut {
  semester: Semester;
  courses: NormalizedCourse[];
}

export interface DomSnapshot {
  frameUrl: string;
  frameId: string;
  html: string;
}

export interface InterceptedApiPayload {
  endpoint: string;
  responseJson: string;
}

export interface WebViewCapturePayload {
  url: string;
  title: string;
  systemType: string;
  adapterId?: string | null;
  clientParsedCourses?: NormalizedCourse[];
  domSnapshots: DomSnapshot[];
  interceptedApiPayloads?: InterceptedApiPayload[];
}

export interface ImportParseResultOut {
  status: "ok" | "empty" | "error";
  courses: NormalizedCourse[];
  warnings: string[];
  parseStage?: string | null;
}

export interface ImportFeedbackCreate {
  schoolSystemId?: string | null;
  currentUrl?: string | null;
  issueType: ImportIssueType;
  suggestedUrl?: string | null;
  description?: string | null;
  sanitizedHtml?: string | null;
}

export interface ImportFeedbackOut {
  id: string;
  userId: string;
  schoolSystemId?: string | null;
  currentUrl?: string | null;
  issueType: string;
  suggestedUrl?: string | null;
  description?: string | null;
  status: string;
  createdAt?: string | null;
}
