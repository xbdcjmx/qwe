/**
 * Frontend compatibility aliases.
 *
 * Every symbol re-exports the frozen contract from `@scholarpulse/shared`.
 * Do not declare fields or interfaces here.
 */
import type {
  ApiCitation,
  ApiGraphEdge,
  ApiRagAnswer,
  DoneEvent,
} from "@scholarpulse/shared";

export type {
  NoteBlockType as BlockType,
  VisualSourceType as SourceType,
  CorrectionKind as ErrorType,
  SessionStatus as SyncStatus,
  ApiHealthComponent as HealthComponent,
  ApiHealthStatus as HealthResponse,
  ApiConfigStatus as ConfigStatus,
  ApiCourseOut as Course,
  ApiSessionSummary as SessionSummary,
  ApiSessionDetail as SessionDetail,
  ApiAudioSegmentOut as AudioSegment,
  ApiVisualSnapshotOut as VisualSnapshot,
  ApiEvidenceOut as EvidenceLink,
  ApiNoteBlockOut as NoteBlock,
  ApiDoubtMarker as DoubtMarker,
  ApiCitation,
  ApiCitation as Citation,
  ApiRagAnswer,
  ApiRagAnswer as RagAnswer,
  ApiSocraticAnswer,
  ApiSocraticAnswer as SocraticAnswer,
  ApiAlignmentReport as AlignmentReport,
  ApiGraphNode as GraphNode,
  ApiGraphEdge as GraphEdge,
  ApiKnowledgeGraph as KnowledgeGraph,
  ApiConceptNote as ConceptNote,
  ApiConceptDetail as ConceptDetail,
  ApiCorrectionOut as CorrectionResult,
  ApiBucketMetric as BucketMetric,
  ApiTokenMetric as TokenMetric,
  ApiAnalytics as Analytics,
  FocusSessionCreate,
  FocusSessionOut,
  FocusDailyItem,
  FocusCourseItem,
  FocusSummaryOut,
  ProofStep,
  ProofTreeOut,
  AsrMode,
  LocalAsrCapabilities,
  SessionMode,
  TranscriptSegmentIn,
  TranscriptIngestRequest,
  TranscriptIngestOut,
  AudioSearchHitOut,
  AudioSearchOut,
  ClassEventType,
  ClassEventStatus,
  ClassEventCreate,
  ClassEventUpdate,
  ClassEventOut,
  ClassEventExtractRequest,
  ClassEventExtractOut,
  ClassEventAnswerRequest,
  ClassEventAnswerOut,
  TermCorrectionIn,
  CourseTermCreate,
  CourseTermOut,
  ReviewQueueAudioItem,
  ReviewQueueSnapshotItem,
  ReviewQueueOut,
  NormalizedBbox,
  RegionAskRequest,
  RegionAskOut,
  ActiveView,
  DeviceHandoffUpdate,
  DeviceHandoffOut,
  CourseEvaluationOut,
} from "@scholarpulse/shared";

export type { ApiErrorBody, BoundingBox } from "@scholarpulse/shared";

export type {
  ModelSettingsOut,
  ModelSettingsUpdate,
  ModelTestOut,
  ModelTestItemOut,
  ModelTestRequest,
  ModelUsageItem,
  DailyUsageItem,
  TaskUsageItem,
  ModelPricingCatalogItem,
  CustomModelPriceEntry,
  UsagePreferencesUpdate,
  UsagePreferencesOut,
  UsageStatsOut,
  ProviderPresetOut,
  ProviderProtocol,
  ProviderModelKind,
  ProviderModelEntry,
  ApiProviderCatalogItem,
  ApiProviderConfigOut,
  ApiProviderUpsert,
  ProvidersOverviewOut,
  ApiProviderTestOut,
  SearchHitOut as SearchHit,
  SearchOut as SearchResult,
  FlashcardDraft,
  FlashcardBatch,
  FlashcardGenerateRequest,
  FlashcardReviewRequest,
  FlashcardOut,
  JobAcceptedOut,
  JobDetailOut,
  FailedItem,
  NoteCreate,
  QuickNoteCreate,
  DoubtMarkerCreate,
  DoubtMarkerUpdate,
  DoubtMarkerOut,
  DeleteResultOut,
  CorrectionCreate,
  CorrectionOut,
  WeekType,
  PeriodTime,
  TimetableConfigOut,
  TimetableConfigUpdate,
  TimetableSlotCreate,
  TimetableSlotUpdate,
  TimetableSlotOut,
  TimetableWeekOut,
  TimetableCurrentOut,
  TimetableImportResultOut,
  TimetableHtmlImportRequest,
  DemoPurgeOut,
  AutopilotStartRequest,
  AutopilotNoteSnippet,
  AutopilotContextOut,
  AgentChatRequest,
  AgentStepEvent,
  AttachmentUploadOut,
  CourseSource,
  ImportMode,
  UserAgentMode,
  ParseMode,
  ImportIssueType,
  NormalizedCourse,
  CourseImportPayload,
  CourseImportResultOut,
  School,
  SchoolCreate,
  SchoolSystem,
  SchoolSystemCreate,
  SchoolSystemUpdate,
  ParserAdapter,
  ParserAdapterUpsert,
  Semester,
  SemesterCreate,
  SemesterConfigPatch,
  SemesterCoursesOut,
  DomSnapshot,
  InterceptedApiPayload,
  WebViewCapturePayload,
  ImportParseResultOut,
  ImportFeedbackCreate,
  ImportFeedbackOut,
} from "@scholarpulse/shared";

export type RagAnswerView = ApiRagAnswer & {
  rankerUsed?: "dashscope_rerank" | "rrf_fallback";
  lowRelevanceWarning?: boolean;
  citationGroundingRatio?: number;
  warnings?: string[];
};

export type CitationView = ApiCitation & {
  audioSegmentId?: string | null;
};

export type GraphEdgeView = ApiGraphEdge & {
  weight?: number;
  legacy?: boolean;
};

export type DoneEventView = DoneEvent & {
  rankerUsed?: string;
  lowRelevanceWarning?: boolean;
  citationGroundingRatio?: number;
};

export interface CoursewareSlideOut {
  page: number;
  title: string;
  text: string;
}

export interface CoursewareKeyPointOut {
  title: string;
  summary: string;
  importance: "core" | "formula" | "exam";
  slideRange: string;
  formulas: string[];
}

export interface CoursewareVersionSummary {
  id: string;
  versionNumber: number;
  title: string;
  fileName: string;
  pageCount: number;
  fileSize: number;
  createdAt: string;
}

export interface CoursewareOut {
  id: string;
  courseId?: string | null;
  courseName: string;
  folderName: string;
  title: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  pageCount: number;
  storageUrl: string;
  aiSummaryMd: string;
  keyPoints: CoursewareKeyPointOut[];
  linkedSessionId?: string | null;
  versionGroupId?: string | null;
  versionNumber?: number;
  parentVersionId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoursewareDetailOut extends CoursewareOut {
  slides: CoursewareSlideOut[];
  extractedText: string;
  versions?: CoursewareVersionSummary[];
}

export interface CoursewareAnalyzeOut {
  courseware: CoursewareDetailOut;
  createdNotes: number;
  sessionId?: string | null;
  model: string;
  usedLlm: boolean;
}

export interface MasteryCheckOut {
  id: string;
  courseId?: string | null;
  sessionId?: string | null;
  noteBlockId?: string | null;
  conceptLabel: string;
  sourceProblemMd: string;
  variantQuestionMd: string;
  expectedKeyStepsMd: string;
  referenceAnswerMd: string;
  studentAnswerMd: string;
  status: "pending" | "mastered" | "needs_work";
  score: number;
  feedbackMd: string;
  errorTags: string[];
  createdFlashcardId?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface WeaknessEvidenceOut {
  kind: "doubt" | "correction" | "mastery_fail" | "hard_flashcard" | "quiz_miss";
  label: string;
  excerpt: string;
  sessionId?: string | null;
  createdAt?: string | null;
}

export interface WeaknessItemOut {
  conceptLabel: string;
  courseId?: string | null;
  courseName: string;
  weaknessScore: number;
  severity: "high" | "medium" | "low";
  doubtCount: number;
  correctionCount: number;
  failedChecksCount: number;
  passedChecksCount: number;
  hardFlashcardCount: number;
  quizMissCount: number;
  samplePrompt: string;
  suggestedAction: string;
  evidences: WeaknessEvidenceOut[];
}

export interface WeaknessProfileOut {
  totalWeakPoints: number;
  highPriorityCount: number;
  totalMasteryChecks: number;
  masteredChecks: number;
  masteryRate: number;
  totalDoubts: number;
  totalCorrections: number;
  items: WeaknessItemOut[];
  generatedAt: string;
}

export interface CoursewareAlignItemOut {
  category: "oral_supplement" | "derivation_gap" | "symbol_diff";
  slidePage?: number | null;
  title: string;
  slideExcerpt: string;
  lectureExcerpt: string;
  detailMd: string;
  audioStartMs?: number | null;
  noteBlockId?: string | null;
  slideSymbol?: string | null;
  lectureSymbol?: string | null;
}

export interface CoursewareAlignOut {
  coursewareId: string;
  coursewareTitle: string;
  sessionId: string;
  sessionTitle: string;
  coveragePct: number;
  oralSupplementCount: number;
  derivationGapCount: number;
  symbolDiffCount: number;
  summaryMd: string;
  items: CoursewareAlignItemOut[];
  usedLlm: boolean;
  model: string;
}

export interface CoursewarePageDiffOut {
  changeType: "added" | "removed" | "modified" | "unchanged";
  oldPage?: number | null;
  newPage?: number | null;
  title: string;
  summary: string;
  addedLines: string[];
  removedLines: string[];
  formulaChanges: string[];
}

export interface CoursewareDiffOut {
  baseId: string;
  baseTitle: string;
  baseVersion: number;
  targetId: string;
  targetTitle: string;
  targetVersion: number;
  addedPages: number;
  removedPages: number;
  modifiedPages: number;
  unchangedPages: number;
  summaryMd: string;
  pageDiffs: CoursewarePageDiffOut[];
}

export interface CoursewareVersionUploadOut {
  courseware: CoursewareDetailOut;
  diff?: CoursewareDiffOut | null;
}

export type TopicKind = "review" | "project";
export type TopicItemType = "session" | "meeting" | "note" | "courseware";

export interface StudyTopicItemOut {
  id: string;
  topicId: string;
  itemType: TopicItemType;
  itemId: string;
  courseId?: string | null;
  courseName: string;
  title: string;
  snippet: string;
  href: string;
  pinned: boolean;
  createdAt: string;
}

export interface StudyTopicOut {
  id: string;
  title: string;
  kind: TopicKind;
  description: string;
  color: string;
  itemCount: number;
  courseNames: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StudyTopicDetailOut extends StudyTopicOut {
  items: StudyTopicItemOut[];
}

export interface TopicCandidateOut {
  itemType: TopicItemType;
  itemId: string;
  courseId?: string | null;
  courseName: string;
  title: string;
  snippet: string;
}

export interface StudyTopicCandidatesOut {
  sessions: TopicCandidateOut[];
  meetings: TopicCandidateOut[];
  courseware: TopicCandidateOut[];
}

export interface BilingualParagraphOut {
  index: number;
  sourceMd: string;
  translatedMd: string;
  preservedFormulas: string[];
}

export interface BilingualTranslateOut {
  targetLang: "zh" | "en";
  pairs: BilingualParagraphOut[];
  formulaCount: number;
  usedLlm: boolean;
  model: string;
}

export interface TermDefineOut {
  term: string;
  canonicalTerm: string;
  englishTerm: string;
  aliases: string[];
  phonetic: string;
  conciseZh: string;
  definitionMd: string;
  domainTag: string;
  alreadyInGlossary: boolean;
  usedLlm: boolean;
  model: string;
}

export interface MeetingActionItemOut {
  id: string;
  sessionId: string;
  content: string;
  assignee: string;
  dueLabel: string;
  done: boolean;
  checkedBy: string;
  checkedAt?: string | null;
  orderIndex: number;
  createdAt: string;
}

export interface MeetingCommentOut {
  id: string;
  sessionId: string;
  authorName: string;
  sectionRef: string;
  content: string;
  source: "owner" | "guest";
  createdAt: string;
}

export interface MeetingCollabOut {
  sessionId: string;
  title: string;
  shareToken?: string | null;
  shareActive: boolean;
  allowActionToggle: boolean;
  allowComments: boolean;
  actionItems: MeetingActionItemOut[];
  comments: MeetingCommentOut[];
  updatedAt?: string | null;
}

export interface PublicMeetingShareOut {
  shareToken: string;
  sessionId: string;
  title: string;
  minutesMd: string;
  allowActionToggle: boolean;
  allowComments: boolean;
  actionItems: MeetingActionItemOut[];
  comments: MeetingCommentOut[];
  updatedAt?: string | null;
}

export type ReportType = "lab_report" | "literature_review" | "exam_summary";

export interface ReportEvidenceOut {
  label: string;
  sourceType: "note" | "audio" | "courseware" | "meeting";
  sourceId: string;
  courseName: string;
  title: string;
  locator: string;
  excerpt: string;
  href: string;
}

export interface MultiReportSummaryOut {
  id: string;
  title: string;
  reportType: ReportType;
  topicId?: string | null;
  evidenceCount: number;
  sourceCounts: Record<string, number>;
  model: string;
  usedLlm: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MultiReportOut extends MultiReportSummaryOut {
  contentMd: string;
  evidences: ReportEvidenceOut[];
  sessionIds: string[];
  coursewareIds: string[];
  meetingIds: string[];
}

export interface ReportSourceItemOut {
  id: string;
  kind: "session" | "courseware" | "meeting";
  courseId?: string | null;
  courseName: string;
  title: string;
  meta: string;
}

export interface ReportTopicPresetOut {
  id: string;
  title: string;
  kind: TopicKind;
  sessionIds: string[];
  coursewareIds: string[];
  meetingIds: string[];
}

export interface ReportSourcesOut {
  sessions: ReportSourceItemOut[];
  courseware: ReportSourceItemOut[];
  meetings: ReportSourceItemOut[];
  topics: ReportTopicPresetOut[];
}