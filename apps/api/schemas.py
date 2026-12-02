"""Pydantic v2 wire contracts.

Python field names stay snake_case; JSON is camelCase via the alias generator.
Includes RFC 7807 ProblemDetail, in-App model settings, full CRUD, global
search, SM-2 flashcards, SSE events, jobs, knowledge graph and audit schemas.
"""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

BlockType = Literal["concept", "formula", "example", "doubt"]
SourceType = Literal["board", "ppt", "handwriting"]
SyncStatus = Literal["local", "syncing", "synced", "failed"]
ErrorType = Literal["asr", "ocr", "formula", "logic"]

ErrorCode = Literal[
    "AUTH_REQUIRED",
    "AUTH_RATE_LIMITED",
    "ACCOUNT_EXISTS",
    "AI_PROVIDER_UNCONFIGURED",
    "UPSTREAM_CIRCUIT_OPEN",
    "UPSTREAM_RATE_LIMITED",
    "INVALID_MEDIA_FORMAT",
    "CITATION_GROUNDING_FAILED",
    "IDEMPOTENCY_KEY_CONFLICT",
    "STREAM_INTERRUPTED",
    "JOB_HEARTBEAT_EXPIRED",
    "JOB_NOT_RETRYABLE",
    "RESOURCE_NOT_FOUND",
    "VALIDATION_FAILED",
    "UPSTREAM_UNAVAILABLE",
    "MODEL_OUTPUT_INVALID",
    "INTERNAL_ERROR",
]


class ApiModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
        str_strip_whitespace=True,
    )


class ProblemError(ApiModel):
    code: str
    message: str
    hint: str | None = None
    path: str | None = None


class ProblemDetail(ApiModel):
    """RFC 7807 body; the nested ``error`` object keeps legacy clients working."""

    type: str = "about:blank"
    title: str
    status: int
    detail: str
    error_code: ErrorCode
    request_id: str
    error: ProblemError | None = None
    code: str | None = None
    message: str | None = None
    hint: str | None = None
    path: str | None = None


class DeleteResultOut(ApiModel):
    deleted: bool = True
    id: str


# ---------------------------------------------------------------------------
# In-App model & provider settings
# ---------------------------------------------------------------------------
class ProviderPresetOut(ApiModel):
    id: str
    name: str
    provider: Literal["deepseek", "dashscope"]
    base_url: str = ""
    reasoning_model: str | None = None
    fast_model: str | None = None
    vision_model: str | None = None
    asr_realtime_model: str | None = None
    asr_file_model: str | None = None
    embedding_model: str | None = None
    rerank_model: str | None = None
    description: str = ""


class ModelSettingsOut(ApiModel):
    deepseek_configured: bool
    deepseek_key_masked: str | None = None
    deepseek_base_url: str
    deepseek_reasoning_model: str
    deepseek_fast_model: str
    dashscope_configured: bool
    dashscope_key_masked: str | None = None
    dashscope_base_url: str
    qwen_vl_model: str
    asr_realtime_model: str
    asr_file_model: str
    embedding_model: str
    rerank_model: str
    enable_rerank: bool
    asr_mode: Literal["auto", "local_sherpa", "local_whisper", "dashscope", "client_only"] = "auto"
    local_asr_model_dir: str = "./data/models/sensevoice"
    local_whisper_model: str = "small"
    vad_enabled: bool = True
    local_asr_capabilities: dict[str, Any] = Field(default_factory=dict)
    deepseek_tested_ok: bool = False
    deepseek_last_latency: float | None = None
    deepseek_tested_at: str | None = None
    dashscope_tested_ok: bool = False
    dashscope_last_latency: float | None = None
    dashscope_tested_at: str | None = None
    disabled_models: list[str] = Field(default_factory=list)
    presets: list[ProviderPresetOut] = Field(default_factory=list)


class ModelSettingsUpdate(ApiModel):
    deepseek_api_key: str | None = None
    deepseek_base_url: str | None = Field(default=None, max_length=300)
    deepseek_reasoning_model: str | None = Field(default=None, max_length=120)
    deepseek_fast_model: str | None = Field(default=None, max_length=120)
    dashscope_api_key: str | None = None
    dashscope_base_url: str | None = Field(default=None, max_length=300)
    qwen_vl_model: str | None = Field(default=None, max_length=120)
    asr_realtime_model: str | None = Field(default=None, max_length=120)
    asr_file_model: str | None = Field(default=None, max_length=120)
    embedding_model: str | None = Field(default=None, max_length=120)
    rerank_model: str | None = Field(default=None, max_length=120)
    enable_rerank: bool | None = None
    asr_mode: Literal["auto", "local_sherpa", "local_whisper", "dashscope", "client_only"] | None = None
    local_asr_model_dir: str | None = Field(default=None, max_length=300)
    local_whisper_model: str | None = Field(default=None, max_length=64)
    vad_enabled: bool | None = None
    disabled_models: list[str] | None = None


class ModelUsageItem(ApiModel):
    model: str
    provider: str = "deepseek"
    provider_label: str = "DeepSeek"
    request_count: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cached_tokens: int
    avg_latency_ms: float
    currency: Literal["CNY", "USD"] = "CNY"
    input_price_per_1m: float = 0.0
    cached_input_price_per_1m: float = 0.0
    output_price_per_1m: float = 0.0
    pricing_source: str = "official"
    pricing_label: str = "官方参考定价"
    estimated_cost_native: float = 0.0
    estimated_cost_cny: float = 0.0
    estimated_cost_usd: float = 0.0
    cache_saved_cny: float = 0.0
    share_pct: float = 0.0


class DailyUsageItem(ApiModel):
    date: str
    label: str
    request_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_cny: float = 0.0
    estimated_cost_usd: float = 0.0


class TaskUsageItem(ApiModel):
    task_group: str
    label: str
    request_count: int = 0
    total_tokens: int = 0
    estimated_cost_cny: float = 0.0
    estimated_cost_usd: float = 0.0
    share_pct: float = 0.0


class ModelPricingCatalogItem(ApiModel):
    id: str
    provider: str
    provider_name: str
    display_name: str
    currency: Literal["CNY", "USD"] = "CNY"
    input_per_1m: float
    cached_input_per_1m: float
    output_per_1m: float
    note: str = ""


class CustomModelPriceEntry(ApiModel):
    currency: Literal["CNY", "USD"] = "CNY"
    input_per_1m: float = Field(ge=0.0, le=10000.0)
    cached_input_per_1m: float | None = Field(default=None, ge=0.0, le=10000.0)
    output_per_1m: float = Field(ge=0.0, le=10000.0)


class UsagePreferencesUpdate(ApiModel):
    monthly_budget_cny: float | None = Field(default=None, ge=0.0, le=100000.0)
    clear_budget: bool = False
    usd_to_cny: float | None = Field(default=None, ge=1.0, le=30.0)
    custom_prices: dict[str, CustomModelPriceEntry | None] | None = None


class UsagePreferencesOut(ApiModel):
    monthly_budget_cny: float | None = None
    usd_to_cny: float = 7.25
    custom_prices: dict[str, CustomModelPriceEntry] = Field(default_factory=dict)


class UsageStatsOut(ApiModel):
    period: Literal["month", "7d", "30d", "all"] = "month"
    month: str = ""
    month_label: str = ""
    available_months: list[str] = Field(default_factory=list)
    usd_to_cny: float = 7.25
    total_tokens: int
    prompt_tokens: int
    completion_tokens: int
    cached_tokens: int
    request_count: int
    success_count: int
    avg_latency_ms: float
    estimated_cost_cny: float = 0.0
    estimated_cost_usd: float = 0.0
    cache_saved_cny: float = 0.0
    cache_saved_usd: float = 0.0
    projected_month_cost_cny: float = 0.0
    projected_month_cost_usd: float = 0.0
    monthly_budget_cny: float | None = None
    budget_used_pct: float | None = None
    models: list[ModelUsageItem] = Field(default_factory=list)
    daily_breakdown: list[DailyUsageItem] = Field(default_factory=list)
    task_breakdown: list[TaskUsageItem] = Field(default_factory=list)
    custom_prices: dict[str, CustomModelPriceEntry] = Field(default_factory=dict)
    pricing_catalog: list[ModelPricingCatalogItem] = Field(default_factory=list)


class ModelTestRequest(ApiModel):
    provider: Literal["all", "deepseek", "dashscope"] = "all"


class ModelTestItemOut(ApiModel):
    provider: Literal["deepseek", "dashscope"]
    ok: bool
    model: str
    latency_ms: float = 0.0
    message: str


class ModelTestOut(ApiModel):
    results: list[ModelTestItemOut]


class ProviderModelEntry(ApiModel):
    id: str = Field(min_length=1, max_length=160)
    label: str = Field(default="", max_length=160)
    kind: Literal["chat", "reasoning", "vision", "embedding", "rerank", "asr"] = "chat"
    enabled: bool = True
    supports_thinking: bool = False
    supports_vision: bool = False


class ApiProviderCatalogItem(ApiModel):
    id: str
    name: str
    protocol: Literal["openai", "anthropic", "gemini"] = "openai"
    base_url: str = ""
    domain: str = ""
    requires_key: bool = True
    description: str = ""
    default_models: list[ProviderModelEntry] = Field(default_factory=list)


class ApiProviderConfigOut(ApiModel):
    id: str
    preset_id: str
    name: str
    protocol: Literal["openai", "anthropic", "gemini"] = "openai"
    base_url: str = ""
    domain: str = ""
    key_configured: bool = False
    key_masked: str | None = None
    models: list[ProviderModelEntry] = Field(default_factory=list)
    enabled: bool = True
    tested_ok: bool = False
    last_latency_ms: float | None = None
    tested_at: str | None = None
    last_error: str | None = None
    sort_order: int = 0


class ApiProviderUpsert(ApiModel):
    id: str | None = Field(default=None, max_length=48)
    preset_id: str = Field(default="custom", max_length=48)
    name: str = Field(min_length=1, max_length=120)
    protocol: Literal["openai", "anthropic", "gemini"] = "openai"
    base_url: str = Field(default="", max_length=360)
    api_key: str | None = None
    models: list[ProviderModelEntry] = Field(default_factory=list)
    enabled: bool = True
    sort_order: int | None = None


class ProvidersOverviewOut(ApiModel):
    providers: list[ApiProviderConfigOut] = Field(default_factory=list)
    catalog: list[ApiProviderCatalogItem] = Field(default_factory=list)


class ApiProviderTestOut(ApiModel):
    id: str
    name: str
    ok: bool
    model: str
    latency_ms: float = 0.0
    message: str
    tested_at: str | None = None


# ---------------------------------------------------------------------------
# Courses & sessions
# ---------------------------------------------------------------------------
class CourseCreate(ApiModel):
    name: str = Field(min_length=1, max_length=200)
    code: str | None = Field(default=None, max_length=64)
    term: str | None = Field(default=None, max_length=64)
    description: str | None = None
    discipline_category: str | None = Field(default="engineering", max_length=32)
    agent_persona: str | None = None


class CourseUpdate(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    code: str | None = Field(default=None, max_length=64)
    term: str | None = Field(default=None, max_length=64)
    description: str | None = None
    discipline_category: str | None = Field(default=None, max_length=32)
    agent_persona: str | None = None
    is_archived: bool | None = None
    archived_semester: str | None = Field(default=None, max_length=100)


class CourseOut(ApiModel):
    id: str
    name: str
    code: str | None
    term: str | None
    description: str | None
    discipline_category: str | None = "engineering"
    agent_persona: str | None = None
    is_archived: bool = False
    archived_at: datetime | None = None
    archived_semester: str | None = None
    created_at: datetime


class SessionCreate(ApiModel):
    course_id: str | None = None
    course_name: str | None = Field(default=None, max_length=200)
    title: str = Field(min_length=1, max_length=300)
    device_origin: Literal["phone", "tablet", "desktop"] = "phone"
    session_mode: Literal["lecture", "voice_note", "meeting"] = "lecture"
    started_at: datetime | None = None


class SessionOut(ApiModel):
    id: str
    course_id: str
    title: str
    started_at: datetime
    ended_at: datetime | None
    sync_status: SyncStatus
    device_origin: str
    session_mode: str = "lecture"
    created_at: datetime


class SessionSummaryOut(SessionOut):
    course_name: str
    audio_segment_count: int = 0
    visual_snapshot_count: int = 0
    note_block_count: int = 0
    needs_review_count: int = 0
    duration_ms: int = 0
    audio_end_ms: int = 0


class SessionUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    ended_at: datetime | None = None
    sync_status: SyncStatus | None = None


# ---------------------------------------------------------------------------
# Audio / vision / doubt
# ---------------------------------------------------------------------------
class AudioSegmentOut(ApiModel):
    id: str
    session_id: str
    start_ms: int
    end_ms: int
    transcript: str
    confidence: float
    speaker_id: str | None
    speaker_label: str | None = None
    emotion_tag: str | None = None
    asr_engine: str = "dashscope"
    audio_url: str | None
    word_timestamps: list[dict[str, Any]] | None
    created_at: datetime


class AudioChunkOut(ApiModel):
    segment: AudioSegmentOut
    model: str
    latency_ms: float


class SpeakerRenameIn(ApiModel):
    speaker_id: str | None = Field(default=None, max_length=64)
    from_label: str | None = Field(default=None, max_length=64)
    new_label: str = Field(min_length=1, max_length=64)


class MeetingMinutesOut(ApiModel):
    title: str
    transcript: str
    minutes_md: str = ""
    audio_segments: list[AudioSegmentOut]
    transcription_available: bool


class MeetingMinutesSave(ApiModel):
    minutes_md: str = Field(min_length=1, max_length=30000)
    transcript: str | None = Field(default=None, max_length=100000)


class MeetingMinutesGenerate(ApiModel):
    transcript: str | None = Field(default=None, max_length=100000)


class MeetingMinutesDraft(ApiModel):
    minutes_md: str
    model: str


class TranscriptSegmentIn(ApiModel):
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    transcript: str = Field(min_length=1, max_length=20000)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    speaker_id: str | None = Field(default=None, max_length=64)
    speaker_label: str | None = Field(default=None, max_length=64)
    emotion_tag: str | None = Field(default=None, max_length=32)
    audio_url: str | None = Field(default=None, max_length=500)
    word_timestamps: list[dict[str, Any]] | None = None


class TranscriptIngestRequest(ApiModel):
    segments: list[TranscriptSegmentIn] = Field(min_length=1, max_length=200)
    asr_engine: str = Field(default="client_local", max_length=32)
    vad_bytes_total: int = Field(default=0, ge=0)
    vad_bytes_avoided: int = Field(default=0, ge=0)


class TranscriptIngestOut(ApiModel):
    session_id: str
    inserted_count: int
    skipped_duplicates: int = 0
    segments: list[AudioSegmentOut] = Field(default_factory=list)


class AudioSearchHitOut(ApiModel):
    segment_id: str
    session_id: str
    session_title: str
    course_id: str
    course_name: str
    start_ms: int
    end_ms: int
    speaker_label: str | None = None
    emotion_tag: str | None = None
    asr_engine: str = "dashscope"
    audio_url: str | None = None
    snippet: str
    confidence: float


class AudioSearchOut(ApiModel):
    query: str
    total: int
    hits: list[AudioSearchHitOut] = Field(default_factory=list)


class VisualSnapshotOut(ApiModel):
    id: str
    session_id: str
    captured_at_ms: int
    image_url: str
    source_type: SourceType
    parsed_markdown: str
    latex_blocks: list[str]
    bounding_boxes: list[dict[str, Any]] = Field(default_factory=list)
    confidence: float
    ppt_page_num: int | None
    low_confidence_spans: list[str]
    created_at: datetime


class SnapshotOut(ApiModel):
    snapshot: VisualSnapshotOut
    model: str
    latency_ms: float


class PptUploadOut(ApiModel):
    session_id: str
    pages: list[VisualSnapshotOut]
    model: str
    latency_ms: float
    warnings: list[str] = Field(default_factory=list)


class DoubtMarkerCreate(ApiModel):
    at_ms: int = Field(ge=0)
    label: str | None = Field(default=None, max_length=200)
    note: str | None = None


class DoubtMarkerUpdate(ApiModel):
    label: str | None = Field(default=None, max_length=200)
    note: str | None = None
    resolved: bool | None = None


class DoubtMarkerOut(ApiModel):
    id: str
    session_id: str
    at_ms: int
    label: str | None
    note: str | None
    resolved: bool
    created_at: datetime


ClassEventType = Literal["question", "quiz", "homework", "highlight", "discussion"]
ClassEventStatus = Literal["open", "answered", "done"]


class ClassEventCreate(ApiModel):
    event_type: ClassEventType = "question"
    title: str = Field(min_length=1, max_length=240)
    prompt_md: str = Field(default="", max_length=10000)
    user_answer: str | None = Field(default=None, max_length=10000)
    at_ms: int = Field(default=0, ge=0)
    due_at: datetime | None = None
    status: ClassEventStatus = "open"


class ClassEventUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    prompt_md: str | None = Field(default=None, max_length=10000)
    user_answer: str | None = Field(default=None, max_length=10000)
    due_at: datetime | None = None
    status: ClassEventStatus | None = None


class ClassEventAnswerRequest(ApiModel):
    user_answer: str = Field(min_length=1, max_length=10000)
    create_flashcard_if_wrong: bool = True


class ClassEventOut(ApiModel):
    id: str
    session_id: str
    course_id: str
    course_name: str = ""
    session_title: str = ""
    event_type: ClassEventType
    title: str
    prompt_md: str
    user_answer: str | None = None
    ai_feedback_md: str | None = None
    reference_answer_md: str | None = None
    score: float | None = None
    at_ms: int = 0
    due_at: datetime | None = None
    status: ClassEventStatus = "open"
    source: str = "user"
    created_at: datetime
    updated_at: datetime | None = None


class ClassEventAnswerOut(ApiModel):
    event: ClassEventOut
    is_correct: bool = False
    flashcard_id: str | None = None
    model: str = ""
    latency_ms: float = 0.0


class ClassEventDraft(ApiModel):
    event_type: ClassEventType = "homework"
    title: str = Field(min_length=1, max_length=240)
    prompt_md: str = Field(default="", max_length=4000)
    at_ms: int = Field(default=0, ge=0)
    due_hint: str | None = None


class ClassEventExtractBatch(ApiModel):
    events: list[ClassEventDraft] = Field(default_factory=list)


class ClassEventExtractRequest(ApiModel):
    include_types: list[ClassEventType] = Field(
        default_factory=lambda: ["homework", "question", "quiz", "highlight"]
    )
    max_events: int = Field(default=12, ge=1, le=30)


class ClassEventExtractOut(ApiModel):
    session_id: str
    created_count: int
    events: list[ClassEventOut] = Field(default_factory=list)
    model: str = ""
    latency_ms: float = 0.0


class AnswerEvalPayload(ApiModel):
    is_correct: bool = False
    score: float = Field(default=0.0, ge=0.0, le=100.0)
    feedback_md: str = Field(min_length=1)
    reference_answer_md: str = ""



# ---------------------------------------------------------------------------
# Notes, quick notes, global search & evidence
# ---------------------------------------------------------------------------
class EvidenceOut(ApiModel):
    id: str
    note_block_id: str
    audio_segment_id: str | None
    audio_start_ms: int | None
    audio_end_ms: int | None
    visual_snapshot_id: str | None
    bbox: list[dict[str, Any]] | None
    ppt_page_num: int | None


class NoteCreate(ApiModel):
    title: str = Field(default="", max_length=200)
    content_md: str = Field(min_length=1, max_length=20000)
    block_type: BlockType = "concept"
    at_ms: int | None = Field(default=None, ge=0)


class QuickNoteCreate(ApiModel):
    text: str = Field(min_length=1, max_length=20000)
    title: str = Field(default="", max_length=200)
    block_type: BlockType = "concept"
    at_ms: int = Field(default=0, ge=0)


class NoteBlockOut(ApiModel):
    id: str
    session_id: str
    content_md: str
    block_type: BlockType
    confidence_score: float
    needs_review: bool
    user_verified: bool
    order_index: int
    evidence: list[EvidenceOut] = Field(default_factory=list)
    created_at: datetime


class SearchHitOut(ApiModel):
    note_id: str
    session_id: str
    session_title: str
    course_id: str
    course_name: str
    block_type: BlockType
    snippet: str
    confidence_score: float
    needs_review: bool
    created_at: datetime


class SearchOut(ApiModel):
    query: str
    total: int
    hits: list[SearchHitOut] = Field(default_factory=list)


class SessionDetailOut(ApiModel):
    session: SessionSummaryOut
    audio_segments: list[AudioSegmentOut]
    snapshots: list[VisualSnapshotOut]
    note_blocks: list[NoteBlockOut]
    doubt_markers: list[DoubtMarkerOut]


class TermCorrectionIn(ApiModel):
    wrong_text: str = Field(default="", max_length=120)
    canonical_term: str = Field(min_length=1, max_length=120)
    definition_md: str = Field(default="", max_length=1000)


class CourseTermCreate(ApiModel):
    canonical_term: str = Field(min_length=1, max_length=120)
    aliases: list[str] = Field(default_factory=list)
    definition_md: str = Field(default="", max_length=2000)


class CourseTermUpdate(ApiModel):
    canonical_term: str | None = Field(default=None, min_length=1, max_length=120)
    aliases: list[str] | None = None
    definition_md: str | None = Field(default=None, max_length=2000)


class CourseTermOut(ApiModel):
    id: str
    course_id: str
    canonical_term: str
    aliases: list[str] = Field(default_factory=list)
    definition_md: str = ""
    source: str = "correction"
    hit_count: int = 1
    created_at: datetime
    updated_at: datetime | None = None


class CorrectionCreate(ApiModel):
    corrected_text: str = Field(min_length=1)
    error_type: ErrorType = "ocr"
    term_corrections: list[TermCorrectionIn] = Field(default_factory=list)


class CorrectionOut(ApiModel):
    note_block: NoteBlockOut
    correction_id: str
    reembedded: bool
    knowledge_edges_updated: int
    terms_learned: int = 0
    warnings: list[str] = Field(default_factory=list)


class ReviewQueueAudioItem(ApiModel):
    segment_id: str
    start_ms: int
    end_ms: int
    transcript: str
    confidence: float
    audio_url: str | None = None
    asr_engine: str = "dashscope"


class ReviewQueueSnapshotItem(ApiModel):
    snapshot_id: str
    captured_at_ms: int
    source_type: SourceType
    image_url: str
    confidence: float
    ppt_page_num: int | None = None
    low_confidence_spans: list[str] = Field(default_factory=list)
    bounding_boxes: list[dict[str, Any]] = Field(default_factory=list)


class ReviewQueueOut(ApiModel):
    session_id: str
    threshold: float
    total_pending: int
    low_confidence_notes: list[NoteBlockOut] = Field(default_factory=list)
    low_confidence_audio: list[ReviewQueueAudioItem] = Field(default_factory=list)
    low_confidence_snapshots: list[ReviewQueueSnapshotItem] = Field(default_factory=list)
    unresolved_doubts: list[DoubtMarkerOut] = Field(default_factory=list)


class NormalizedBbox(ApiModel):
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    width: float = Field(gt=0.0, le=1.0)
    height: float = Field(gt=0.0, le=1.0)
    label: str | None = Field(default=None, max_length=120)


class RegionAskRequest(ApiModel):
    snapshot_id: str
    bbox: NormalizedBbox
    question: str = Field(min_length=1, max_length=2000)
    handwriting_image_base64: str | None = None
    mime_type: str = "image/png"
    save_as_note: bool = False


class RegionAskOut(ApiModel):
    answer_md: str
    snapshot_id: str
    bbox: NormalizedBbox
    matched_latex: list[str] = Field(default_factory=list)
    handwriting_md: str | None = None
    audio_start_ms: int | None = None
    audio_end_ms: int | None = None
    citations: list["CitationOut"] = Field(default_factory=list)
    saved_note_id: str | None = None
    model: str = ""
    latency_ms: float = 0.0


class DeviceHandoffUpdate(ApiModel):
    user_id: str = Field(default="demo-user", min_length=1, max_length=64)
    session_id: str | None = None
    active_note_id: str | None = None
    active_view: Literal["record", "notes", "review", "homework", "tutor"] = "notes"
    cursor_ms: int = Field(default=0, ge=0)
    device: Literal["phone", "tablet", "desktop"] = "phone"
    client_sent_at_ms: int | None = Field(default=None, ge=0)


class DeviceHandoffOut(ApiModel):
    user_id: str
    session_id: str | None = None
    session_title: str | None = None
    course_id: str | None = None
    course_name: str | None = None
    active_note_id: str | None = None
    active_view: str = "notes"
    cursor_ms: int = 0
    device: str | None = None
    last_sync_seq: int = 0
    pending_review_count: int = 0
    open_homework_count: int = 0
    due_flashcard_count: int = 0
    recent_transcript_snippet: str | None = None
    updated_at: datetime | None = None


class CourseEvaluationOut(ApiModel):
    course_id: str
    course_name: str
    course_code: str | None = None
    session_count: int = 0
    total_audio_minutes: float = 0.0
    asr_engine_breakdown: dict[str, int] = Field(default_factory=dict)
    avg_audio_confidence: float | None = None
    audio_segment_count: int = 0
    audio_confidence_samples: int = 0
    sample_started_at: datetime | None = None
    sample_ended_at: datetime | None = None
    notes_total: int = 0
    evidence_coverage: float = 0.0
    verified_ratio: float = 0.0
    corrections_total: int = 0
    corrections_by_type: dict[str, int] = Field(default_factory=dict)
    low_confidence_recall: float | None = None
    glossary_terms_count: int = 0
    class_events_total: int = 0
    answered_events_count: int = 0
    avg_quiz_score: float | None = None
    homework_total: int = 0
    homework_done: int = 0
    flashcards_total: int = 0
    flashcards_reviewed: int = 0
    avg_ease_factor: float | None = None
    edge_bandwidth_savings_pct: float = 0.0
    generated_at: datetime


class AlignmentReportOut(ApiModel):
    session_id: str
    note_blocks_created: int
    evidence_links_created: int
    dropped_blocks: int
    needs_review_count: int
    model: str
    latency_ms: float
    warnings: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Flashcards & SM-2 spaced repetition
# ---------------------------------------------------------------------------
class FlashcardDraft(ApiModel):
    front_md: str = Field(min_length=1, max_length=2000)
    back_md: str = Field(min_length=1, max_length=4000)
    note_block_id: str | None = None
    tags: list[str] = Field(default_factory=list)


class FlashcardBatch(ApiModel):
    cards: list[FlashcardDraft] = Field(default_factory=list)


class AgentNoteCreate(ApiModel):
    source_id: str = Field(min_length=1, max_length=160)
    course_id: str | None = None
    title: str = Field(default="AI 助教笔记", max_length=200)
    content: str = Field(min_length=1, max_length=100000)


class AgentFlashcardCreate(ApiModel):
    source_id: str = Field(min_length=1, max_length=128)
    course_id: str | None = None
    front_md: str = Field(min_length=1, max_length=10000)
    back_md: str = Field(min_length=1, max_length=30000)


class FlashcardGenerateRequest(ApiModel):
    max_cards: int = Field(default=8, ge=1, le=20)


class FlashcardReviewRequest(ApiModel):
    quality: int = Field(ge=0, le=5)


class FlashcardUpdate(ApiModel):
    front_md: str | None = Field(default=None, min_length=1, max_length=10000)
    back_md: str | None = Field(default=None, min_length=1, max_length=30000)
    tags: list[str] | None = None


class FlashcardOut(ApiModel):
    id: str
    session_id: str
    course_id: str
    note_block_id: str | None = None
    front_md: str
    back_md: str
    tags: list[str] = Field(default_factory=list)
    ease_factor: float
    interval_days: int
    repetitions: int
    next_review_at: datetime
    last_reviewed_at: datetime | None = None
    created_at: datetime


# ---------------------------------------------------------------------------
# Reasoning / RAG / tutor
# ---------------------------------------------------------------------------
class SocraticRequest(ApiModel):
    derivation_text: str | None = None
    image_base64: str | None = None
    mime_type: str = "image/png"
    session_id: str | None = None
    note_block_id: str | None = None
    hint_level: int = Field(default=1, ge=1, le=3)


class SocraticOut(ApiModel):
    first_error_step: str
    error_type: ErrorType
    explanation_md: str
    hint_md: str
    next_hint_available: bool
    citations: list["CitationOut"] = Field(default_factory=list)
    model: str
    latency_ms: float


class RagRequest(ApiModel):
    question: str = Field(min_length=1, max_length=2000)
    course_id: str | None = None
    session_id: str | None = None
    top_k: int = Field(default=8, ge=1, le=30)


class RagStreamRequest(RagRequest):
    use_reasoning: bool = True


class LiveSummaryRequest(ApiModel):
    transcript_tail: str = Field(default="", max_length=20000)
    terms: list[str] = Field(default_factory=list)
    use_reasoning: bool = False


class DoneUsage(ApiModel):
    prompt_tokens: int = Field(default=0, ge=0)
    completion_tokens: int = Field(default=0, ge=0)
    cached_tokens: int = Field(default=0, ge=0)


class ThinkingSseEvent(ApiModel):
    type: Literal["thinking"] = "thinking"
    delta: str


class TokenSseEvent(ApiModel):
    type: Literal["token"] = "token"
    delta: str


class CitationSseEvent(ApiModel):
    type: Literal["citation"] = "citation"
    evidence_id: str
    note_block_id: str | None = None
    audio_segment_id: str | None = None
    audio_start_ms: int | None = None
    audio_end_ms: int | None = None
    ppt_page_num: int | None = None


class WarningSseEvent(ApiModel):
    type: Literal["warning"] = "warning"
    code: str
    message: str


class ProgressSseEvent(ApiModel):
    type: Literal["progress"] = "progress"
    job_id: str
    percent: int = Field(ge=0, le=100)
    status: Literal["queued", "running", "partial", "succeeded", "failed"]


class ErrorSseEvent(ApiModel):
    type: Literal["error"] = "error"
    error_code: ErrorCode
    message: str


class AgentStepSseEvent(ApiModel):
    type: Literal["agent_step"] = "agent_step"
    step: Literal["route", "parse_files", "retrieve", "web_search"]
    label: str
    detail: str | None = None


class DoneSseEvent(ApiModel):
    type: Literal["done"] = "done"
    usage: DoneUsage
    latency_ms: float = Field(ge=0.0)
    ranker_used: str | None = None
    low_relevance_warning: bool | None = None
    citation_grounding_ratio: float | None = Field(default=None, ge=0.0, le=1.0)


SseEvent = (
    AgentStepSseEvent
    | ThinkingSseEvent
    | TokenSseEvent
    | CitationSseEvent
    | WarningSseEvent
    | ProgressSseEvent
    | ErrorSseEvent
    | DoneSseEvent
)


class AttachmentUploadOut(ApiModel):
    attachment_id: str
    filename: str
    media_kind: Literal["image", "pdf", "code", "text", "docx", "other"] = "other"
    char_count: int = 0
    preview_text: str = ""
    page_count: int | None = None


class AgentChatRequest(ApiModel):
    question: str = Field(min_length=1, max_length=10000)
    course_id: str | None = None
    session_id: str | None = None
    discipline_override: Literal[
        "general", "auto", "engineering", "science", "humanities", "business", "language"
    ] | None = "general"
    model_tier: Literal["fast", "reasoning", "local"] | None = "reasoning"
    model_id: str | None = None
    provider_id: str | None = None
    thinking_depth: Literal["off", "standard", "deep"] | None = "deep"
    reasoning_effort: Literal["off", "low", "medium", "high", "max"] | None = None
    verbosity: Literal["concise", "standard", "detailed"] | None = "detailed"
    web_search: bool = True
    memory_enabled: bool = True
    user_memories: list[str] = Field(default_factory=list)
    time_zone: str | None = Field(default=None, max_length=80)
    tutor_mode: Literal["direct", "socratic"] | None = "direct"
    attachment_ids: list[str] = Field(default_factory=list)
    history: list[dict[str, str]] = Field(default_factory=list)

    @field_validator("discipline_override", mode="before")
    @classmethod
    def normalize_legacy_discipline(cls, value: Any) -> Any:
        """规范化旧版兼容discipline。"""
        return "business" if value == "economics" else value


class AgentMemoryItem(ApiModel):
    id: str
    content: str
    category: str = "general"
    source: str = "manual"
    created_at: str


class AgentMemoryCreate(ApiModel):
    content: str = Field(min_length=1, max_length=600)
    category: str = Field(default="general", max_length=32)


class AgentMemoryOverviewOut(ApiModel):
    memories: list[AgentMemoryItem] = Field(default_factory=list)
    library_counts: dict[str, int] = Field(default_factory=dict)

JobStatusLiteral = Literal["queued", "running", "partial", "succeeded", "failed"]


class JobAcceptedOut(ApiModel):
    job_id: str
    status: JobStatusLiteral
    percent: int | None = None
    queued: bool | None = None
    retry_of: str | None = None


class JobRetryRequest(ApiModel):
    page_nums: list[int] | None = None


class FailedItem(ApiModel):
    page_num: int | None = None
    item_index: int | None = None
    reason: str


class JobDetailOut(ApiModel):
    job_id: str
    session_id: str
    type: str
    status: JobStatusLiteral
    percent: int
    done_count: int
    total_count: int
    heartbeat_at: datetime | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: datetime
    updated_at: datetime | None = None


class CompileRequest(ApiModel):
    mode: Literal["sync", "async"] = "sync"


class IdempotencyOutcome(str, Enum):
    HIT = "HIT"
    CONFLICT = "CONFLICT"
    MISS = "MISS"
    EXECUTING = "EXECUTING"


class CitationOut(ApiModel):
    label: str
    session_id: str
    session_title: str
    audio_start_ms: int | None
    audio_end_ms: int | None
    ppt_page_num: int | None
    note_block_id: str
    evidence_link_id: str
    audio_segment_id: str | None = None


class RagOut(ApiModel):
    answer_md: str
    citations: list[CitationOut]
    retrieved_note_ids: list[str]
    model: str
    latency_ms: float
    ranker_used: str = "rrf_fallback"
    low_relevance_warning: bool = False
    citation_grounding_ratio: float = Field(default=0.0, ge=0.0, le=1.0)
    warnings: list[str] = Field(default_factory=list)


class GraphNodeOut(ApiModel):
    id: str
    label: str
    course_id: str | None
    note_id: str | None
    weight: int = 1
    canonical_key: str | None = None


class GraphEdgeOut(ApiModel):
    id: str
    source: str
    target: str
    relation_type: str
    course_id: str | None
    weight: int = 1
    legacy: bool = False


class RelationType(Enum):
    prerequisite_of = "prerequisite_of"
    derives_from = "derives_from"
    contrasts_with = "contrasts_with"
    analogy_to = "analogy_to"
    applies_to = "applies_to"


class KnowledgeTriple(ApiModel):
    source_concept: str = Field(min_length=1, max_length=200)
    target_concept: str = Field(min_length=1, max_length=200)
    relation_type: Literal[
        "prerequisite_of", "derives_from", "contrasts_with", "analogy_to", "applies_to"
    ]
    evidence_note_id: str
    rationale: str = ""


class KnowledgeGraphBatch(ApiModel):
    triples: list[KnowledgeTriple] = Field(default_factory=list)
    rejected: int = 0


class KnowledgeExtractRequest(ApiModel):
    session_id: str | None = None
    course_id: str | None = None
    force: bool = False


class KnowledgeExtractOut(ApiModel):
    nodes_created: int = 0
    nodes_merged: int = 0
    edges_created: int = 0
    edges_merged: int = 0
    rejected: int = 0
    warnings: list[str] = Field(default_factory=list)


class AuditVerdict(ApiModel):
    verdict: Literal["verified", "minor_fix", "contradiction"]
    issues: list[str] = Field(default_factory=list)
    corrected_markdown: str | None = None
    reasoning_summary: str

    @model_validator(mode="after")
    def _consistent(self):
        """内部辅助：处理consistent。"""
        if self.verdict == "verified":
            if self.issues:
                raise ValueError("verified 不允许携带 issues")
            if self.corrected_markdown:
                raise ValueError("verified 不允许携带 corrected_markdown")
        return self


class AuditRequest(ApiModel):
    force: bool = False


class AuditOut(ApiModel):
    record_id: str
    note_block_id: str
    status: str
    verdict: str | None = None
    issues: list[str] = Field(default_factory=list)
    corrected_markdown: str | None = None
    reasoning_summary: str | None = None
    missing_channels: list[str] = Field(default_factory=list)
    model: str | None = None
    error_code: str | None = None
    created_at: datetime


class AuditRecordOut(AuditOut):
    updated_at: datetime | None = None


class AuditSessionOut(ApiModel):
    items: list[AuditOut] = Field(default_factory=list)
    skipped: int = 0


class KnowledgeGraphOut(ApiModel):
    nodes: list[GraphNodeOut]
    edges: list[GraphEdgeOut]


class ConceptNoteOut(ApiModel):
    note_id: str
    session_id: str
    session_title: str
    course_name: str
    content_md: str
    confidence_score: float
    needs_review: bool


class ConceptDetailOut(ApiModel):
    concept: str
    notes: list[ConceptNoteOut]


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------
class BucketMetric(ApiModel):
    key: str
    count: int
    p50_ms: float | None = None
    p95_ms: float | None = None


class TokenMetric(ApiModel):
    key: str
    count: int
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    cached_tokens: int = 0


class FocusSessionCreate(ApiModel):
    course_id: str | None = None
    course_name: str | None = Field(default=None, max_length=200)
    mode: Literal["pomodoro", "deep", "quick", "short_break", "custom"] = "pomodoro"
    label: str = Field(default="复习专注", max_length=200)
    planned_minutes: int = Field(default=25, ge=1, le=240)
    duration_seconds: int = Field(ge=60, le=14400)
    completed: bool = True
    source: Literal["review", "sprint", "flashcards", "standalone"] = "review"
    started_at: datetime | None = None
    ended_at: datetime | None = None


class FocusSessionOut(ApiModel):
    id: str
    course_id: str | None = None
    course_name: str
    mode: str
    label: str
    planned_minutes: int
    duration_seconds: int
    duration_minutes: int
    completed: bool
    source: str
    started_at: datetime
    ended_at: datetime


class FocusDailyItem(ApiModel):
    date: str
    label: str
    minutes: int = 0
    sessions: int = 0
    pomodoros: int = 0


class FocusCourseItem(ApiModel):
    course_id: str | None = None
    course_name: str
    minutes: int = 0
    sessions: int = 0
    share_pct: float = 0.0


class FocusSummaryOut(ApiModel):
    today_minutes: int = 0
    today_pomodoros: int = 0
    week_minutes: int = 0
    week_pomodoros: int = 0
    total_minutes: int = 0
    total_sessions: int = 0
    completed_pomodoros: int = 0
    streak_days: int = 0
    daily_breakdown: list[FocusDailyItem] = Field(default_factory=list)
    course_breakdown: list[FocusCourseItem] = Field(default_factory=list)
    recent_sessions: list[FocusSessionOut] = Field(default_factory=list)


class AnalyticsOut(ApiModel):
    sessions: int
    notes: int
    low_confidence_notes: int
    verified_notes: int
    corrections: int
    evidence_links: int
    evidence_coverage: float
    low_confidence_recall: float | None
    post_correction_accuracy_delta: float | None
    edge_filter: dict[str, Any]
    sync_latency: dict[str, Any]
    model_latency: list[BucketMetric]
    token_breakdown: list[TokenMetric]
    focus_summary: FocusSummaryOut | None = None
    generated_at: datetime
    demo_dataset: bool = False


SocraticOut.model_rebuild()
RegionAskOut.model_rebuild()


# ---------------------------------------------------------------------------
# System health & configuration visibility
# ---------------------------------------------------------------------------
class DatabaseProbe(ApiModel):
    status: Literal["ok", "error"]
    detail: str | None = None
    latency_ms: float | None = None
    journal_mode: str = "unknown"
    wal_enabled: bool = False
    fts_available: bool = False


class ChromaProbe(ApiModel):
    status: Literal["ok", "error"]
    detail: str | None = None
    collections: list[str] | None = None
    latency_ms: float | None = None


class ModelKeyStatus(ApiModel):
    configured: bool
    model: str
    reasoning_model: str | None = None
    fast_model: str | None = None
    vision_model: str | None = None
    asr_realtime_model: str | None = None
    asr_file_model: str | None = None
    embedding_model: str | None = None
    rerank_model: str | None = None


class ModelKeysStatus(ApiModel):
    deepseek: ModelKeyStatus
    dashscope: ModelKeyStatus


class HealthComponents(ApiModel):
    database: DatabaseProbe
    chromadb: ChromaProbe
    model_keys: ModelKeysStatus


class HealthStatus(ApiModel):
    status: Literal["ok", "degraded"]
    app: str
    version: str
    timestamp: datetime
    components: HealthComponents
    warnings: list[str] = Field(default_factory=list)


class ConfigModels(ApiModel):
    reasoning: str
    fast: str
    vision: str
    asr_realtime: str
    asr_file: str
    embedding: str
    rerank: str


class ProofStep(ApiModel):
    step_id: str
    note_id: str | None = None
    step_order: int
    title: str
    theorem_type: Literal["axiom", "derivation", "corollary", "boundary_condition"] = "derivation"
    latex_formula: str
    plain_math: str
    explanation: str
    timestamp_start_ms: int | None = None
    timestamp_end_ms: int | None = None
    grounding_confidence: float = 1.0
    verified: bool = True
    assumptions: list[str] = Field(default_factory=list)


class ProofTreeOut(ApiModel):
    session_id: str
    session_title: str
    course_name: str
    steps: list[ProofStep] = Field(default_factory=list)
    total_theorems: int = 0
    rigor_score: float = 0.95


class ConfigStatus(ApiModel):
    deepseek_configured: bool
    dashscope_configured: bool
    deepseek_tested_ok: bool = False
    dashscope_tested_ok: bool = False
    models: ConfigModels
    low_confidence_threshold: float

# ---------------------------------------------------------------------------
# Ad-free Timetable & Multi-Channel Import
# ---------------------------------------------------------------------------
WeekType = Literal["all", "odd", "even", "custom"]


class PeriodTime(ApiModel):
    period: int = Field(ge=1, le=16)
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(pattern=r"^\d{2}:\d{2}$")


class TimetableConfigOut(ApiModel):
    semester_name: str = "当前学期"
    first_week_monday: str = "2026-09-07"
    total_weeks: int = 20
    show_weekend: bool = True
    periods: list[PeriodTime] = Field(default_factory=list)
    updated_at: datetime | None = None


class TimetableConfigUpdate(ApiModel):
    semester_name: str | None = Field(default=None, min_length=1, max_length=120)
    first_week_monday: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    total_weeks: int | None = Field(default=None, ge=1, le=30)
    show_weekend: bool | None = None
    periods: list[PeriodTime] | None = None


CourseSourceLiteral = Literal["jw_import", "manual", "audit", "qrcode"]
ImportModeLiteral = Literal["replace_jw_only", "overwrite_all", "merge"]
UserAgentModeLiteral = Literal["desktop", "mobile", "custom"]
ParseModeLiteral = Literal["client_js", "server_html", "hybrid"]
ImportIssueTypeLiteral = Literal["wrong_url", "parse_failed", "blank_page"]


class TimetableSlotCreate(ApiModel):
    course_id: str | None = None
    semester_id: str | None = None
    course_name: str = Field(min_length=1, max_length=200)
    class_name: str | None = Field(default=None, max_length=64)
    teacher: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=160)
    day_of_week: int = Field(ge=1, le=7)
    start_period: int = Field(ge=1, le=16)
    end_period: int = Field(ge=1, le=16)
    start_week: int = Field(default=1, ge=1, le=30)
    end_week: int = Field(default=16, ge=1, le=30)
    week_type: WeekType = "all"
    custom_weeks: list[int] = Field(default_factory=list)
    weeks: list[int] = Field(default_factory=list)
    raw_week_text: str | None = Field(default=None, max_length=64)
    credits: float | None = Field(default=None, ge=0, le=30)
    source: CourseSourceLiteral = "manual"
    color: str | None = Field(default=None, max_length=32)
    note: str | None = Field(default=None, max_length=500)


class TimetableSlotUpdate(ApiModel):
    course_name: str | None = Field(default=None, min_length=1, max_length=200)
    class_name: str | None = Field(default=None, max_length=64)
    teacher: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=160)
    day_of_week: int | None = Field(default=None, ge=1, le=7)
    start_period: int | None = Field(default=None, ge=1, le=16)
    end_period: int | None = Field(default=None, ge=1, le=16)
    start_week: int | None = Field(default=None, ge=1, le=30)
    end_week: int | None = Field(default=None, ge=1, le=30)
    week_type: WeekType | None = None
    custom_weeks: list[int] | None = None
    weeks: list[int] | None = None
    raw_week_text: str | None = Field(default=None, max_length=64)
    credits: float | None = Field(default=None, ge=0, le=30)
    source: CourseSourceLiteral | None = None
    color: str | None = Field(default=None, max_length=32)
    note: str | None = Field(default=None, max_length=500)


class TimetableSlotOut(ApiModel):
    id: str
    course_id: str
    semester_id: str | None = None
    course_hash: str = ""
    course_name: str
    class_name: str | None = None
    teacher: str | None = None
    location: str | None = None
    day_of_week: int
    start_period: int
    end_period: int
    start_week: int
    end_week: int
    week_type: WeekType = "all"
    custom_weeks: list[int] = Field(default_factory=list)
    weeks: list[int] = Field(default_factory=list)
    raw_week_text: str | None = None
    credits: float | None = None
    source: CourseSourceLiteral = "jw_import"
    color: str = "#2563EB"
    note: str | None = None
    note_count: int = 0
    open_homework_count: int = 0
    pending_review_count: int = 0
    created_at: datetime | None = None


class TimetableWeekOut(ApiModel):
    semester_name: str
    first_week_monday: str
    total_weeks: int
    current_week: int
    selected_week: int
    show_weekend: bool = True
    periods: list[PeriodTime] = Field(default_factory=list)
    slots: list[TimetableSlotOut] = Field(default_factory=list)


class TimetableCurrentOut(ApiModel):
    current_week: int
    day_of_week: int
    now_time: str
    current_slot: TimetableSlotOut | None = None
    suggested_session_title: str | None = None
    next_slot: TimetableSlotOut | None = None
    minutes_to_next: int | None = None
    today_slots: list[TimetableSlotOut] = Field(default_factory=list)


class TimetableBatchImportRequest(ApiModel):
    slots: list[TimetableSlotCreate] = Field(min_length=1, max_length=300)
    replace_existing: bool = False
    semester_name: str | None = Field(default=None, max_length=120)
    first_week_monday: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class TimetableHtmlImportRequest(ApiModel):
    html_or_text: str = Field(min_length=3, max_length=1_000_000)
    replace_existing: bool = False
    school_name: str | None = None


class RecognizedTimetableSlot(TimetableSlotCreate):
    confidence: float | None = Field(default=None, ge=0, le=1)


class TimetablePreviewConflict(ApiModel):
    label: str
    row_index: int | None = None


class TimetablePreviewRow(ApiModel):
    slot: TimetableSlotCreate
    confidence: float | None = None
    requires_review: bool = False
    duplicate: bool = False
    problems: list[str] = Field(default_factory=list)
    conflicts: list[TimetablePreviewConflict] = Field(default_factory=list)


class TimetableImagePreview(ApiModel):
    rows: list[TimetablePreviewRow]
    warnings: list[str] = Field(default_factory=list)


class TimetableImageConfirm(ApiModel):
    slots: list[TimetableSlotCreate] = Field(min_length=1, max_length=300)
    allow_conflicts: bool = False
    semester_id: str | None = None
    replace_existing: bool = False


class TimetableImportResultOut(ApiModel):
    imported_count: int
    skipped_duplicates: int = 0
    courses_created: int = 0
    slots: list[TimetableSlotOut] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class DemoPurgeOut(ApiModel):
    purged_courses: int = 0
    purged_sessions: int = 0
    purged_notes: int = 0


# ---------------------------------------------------------------------------
# AI 沉浸上课模式（Class Autopilot）
# ---------------------------------------------------------------------------

class AutopilotStartRequest(ApiModel):
    slot_id: str | None = None
    device_origin: str = "phone"


class AutopilotNoteSnippet(ApiModel):
    id: str
    block_type: str
    content_md: str


class AutopilotContextOut(ApiModel):
    session: SessionSummaryOut
    reused_existing_session: bool
    slot: TimetableSlotOut
    previous_session_title: str | None = None
    previous_key_notes: list[AutopilotNoteSnippet] = Field(default_factory=list)
    unresolved_doubts: list[DoubtMarkerOut] = Field(default_factory=list)
    open_homework: list[ClassEventOut] = Field(default_factory=list)
    course_terms: list[CourseTermOut] = Field(default_factory=list)
    due_flashcard_count: int = 0


# ---------------------------------------------------------------------------
# Academic Portal Import & Multi-Semester Canonical Schemas (Upgrade)
# ---------------------------------------------------------------------------
class NormalizedCourse(ApiModel):
    id: str | None = None
    course_id: str | None = None
    course_hash: str = ""
    name: str = Field(min_length=1, max_length=128)
    class_name: str | None = Field(default=None, max_length=64)
    teacher: str | None = Field(default=None, max_length=64)
    location: str | None = Field(default=None, max_length=128)
    day_of_week: int = Field(ge=1, le=7)
    start_section: int = Field(ge=1, le=20)
    end_section: int = Field(ge=1, le=20)
    weeks: list[int] = Field(default_factory=list)
    raw_week_text: str | None = Field(default=None, max_length=64)
    credits: float | None = Field(default=None, ge=0, le=30)
    color: str | None = Field(default=None, max_length=16)
    note: str | None = Field(default=None, max_length=500)
    source: CourseSourceLiteral = "jw_import"


class CourseImportPayload(ApiModel):
    semester_id: str = Field(min_length=1, max_length=36)
    source: CourseSourceLiteral = "jw_import"
    import_mode: ImportModeLiteral = "replace_jw_only"
    courses: list[NormalizedCourse] = Field(default_factory=list, max_length=500)


class CourseImportResultOut(ApiModel):
    semester_id: str
    imported_count: int
    replaced_count: int = 0
    skipped_duplicates: int = 0
    courses_created: int = 0
    is_start_date_confirmed: bool = False
    courses: list[NormalizedCourse] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class SchoolCreate(ApiModel):
    id: str | None = Field(default=None, max_length=32)
    name: str = Field(min_length=1, max_length=100)
    pinyin: str | None = Field(default=None, max_length=100)
    province: str | None = Field(default=None, max_length=50)


class SchoolOut(ApiModel):
    id: str
    name: str
    pinyin: str | None = None
    province: str | None = None
    is_active: bool = True
    created_at: datetime | None = None


class SchoolSystemCreate(ApiModel):
    id: str | None = Field(default=None, max_length=32)
    name: str = Field(min_length=1, max_length=64)
    audience_tag: str = Field(min_length=1, max_length=32)
    icon_type: str = Field(default="default", max_length=32)
    login_url: str = Field(min_length=1, max_length=512)
    timetable_url_hint: str | None = Field(default=None, max_length=512)
    system_type: str = Field(min_length=1, max_length=32)
    user_agent_mode: UserAgentModeLiteral = "desktop"
    adapter_id: str | None = Field(default=None, max_length=32)
    sort_order: int = 0


class SchoolSystemUpdate(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    audience_tag: str | None = Field(default=None, min_length=1, max_length=32)
    icon_type: str | None = Field(default=None, max_length=32)
    login_url: str | None = Field(default=None, min_length=1, max_length=512)
    timetable_url_hint: str | None = Field(default=None, max_length=512)
    system_type: str | None = Field(default=None, min_length=1, max_length=32)
    user_agent_mode: UserAgentModeLiteral | None = None
    adapter_id: str | None = Field(default=None, max_length=32)
    sort_order: int | None = None
    is_active: bool | None = None


class SchoolSystemOut(ApiModel):
    id: str
    school_id: str
    name: str
    audience_tag: str
    icon_type: str = "default"
    login_url: str
    timetable_url_hint: str | None = None
    system_type: str
    user_agent_mode: UserAgentModeLiteral = "desktop"
    adapter_id: str | None = None
    sort_order: int = 0
    is_active: bool = True


class ParserAdapterUpsert(ApiModel):
    id: str | None = Field(default=None, max_length=32)
    system_type: str = Field(min_length=1, max_length=32)
    version: int = Field(default=1, ge=1)
    parse_mode: ParseModeLiteral = "hybrid"
    client_inject_js: str | None = None
    server_rule_json: dict[str, Any] | None = None
    help_guide_md: str | None = None


class ParserAdapterOut(ApiModel):
    id: str
    system_type: str
    version: int = 1
    parse_mode: ParseModeLiteral = "hybrid"
    client_inject_js: str | None = None
    server_rule_json: dict[str, Any] | None = None
    help_guide_md: str | None = None
    updated_at: datetime | None = None


class SemesterCreate(ApiModel):
    name: str = Field(min_length=1, max_length=64)
    start_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    is_start_date_confirmed: bool = False
    total_weeks: int = Field(default=20, ge=1, le=30)
    section_times: list[PeriodTime] = Field(default_factory=list)
    is_current: bool = True


class SemesterConfigPatch(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    start_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    is_start_date_confirmed: bool | None = None
    total_weeks: int | None = Field(default=None, ge=1, le=30)
    section_times: list[PeriodTime] | None = None
    is_current: bool | None = None


class SemesterOut(ApiModel):
    id: str
    user_id: str
    name: str
    start_date: str | None = None
    is_start_date_confirmed: bool = False
    total_weeks: int = 20
    section_times: list[PeriodTime] = Field(default_factory=list)
    is_current: bool = False
    is_archived: bool = False
    archived_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class SemesterCoursesOut(ApiModel):
    semester: SemesterOut
    courses: list[NormalizedCourse] = Field(default_factory=list)


class DomSnapshotIn(ApiModel):
    frame_url: str = Field(default="", max_length=2048)
    frame_id: str = Field(default="main", max_length=128)
    html: str = Field(default="", max_length=1_500_000)


class InterceptedApiPayloadIn(ApiModel):
    endpoint: str = Field(default="", max_length=1024)
    response_json: str = Field(default="", max_length=1_500_000)


class WebViewCapturePayload(ApiModel):
    url: str = Field(default="", max_length=2048)
    title: str = Field(default="", max_length=512)
    system_type: str = Field(default="generic", max_length=64)
    adapter_id: str | None = Field(default=None, max_length=32)
    client_parsed_courses: list[NormalizedCourse] = Field(default_factory=list)
    dom_snapshots: list[DomSnapshotIn] = Field(default_factory=list)
    intercepted_api_payloads: list[InterceptedApiPayloadIn] = Field(default_factory=list)


class ImportParseResultOut(ApiModel):
    status: Literal["ok", "empty", "error"]
    courses: list[NormalizedCourse] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    parse_stage: str | None = None


class ImportFeedbackCreate(ApiModel):
    school_system_id: str | None = Field(default=None, max_length=32)
    current_url: str | None = Field(default=None, max_length=512)
    issue_type: ImportIssueTypeLiteral
    suggested_url: str | None = Field(default=None, max_length=512)
    description: str | None = Field(default=None, max_length=2000)
    sanitized_html: str | None = Field(default=None, max_length=500_000)


class ImportFeedbackOut(ApiModel):
    id: str
    user_id: str
    school_system_id: str | None = None
    current_url: str | None = None
    issue_type: str
    suggested_url: str | None = None
    description: str | None = None
    status: str = "open"
    created_at: datetime | None = None


class TranscriptDecomposeRequest(ApiModel):
    transcript: str | None = Field(default=None, max_length=120_000)


class DecomposedSectionOut(ApiModel):
    title: str
    block_type: str = "concept"
    content_md: str
    needs_review: bool = False


class TranscriptDecomposeOut(ApiModel):
    session_id: str
    created_count: int
    used_llm: bool
    model: str
    summary_md: str
    sections: list[DecomposedSectionOut] = Field(default_factory=list)


class CoursewareSlideOut(ApiModel):
    page: int
    title: str = ""
    text: str = ""


class CoursewareKeyPointOut(ApiModel):
    title: str
    summary: str
    importance: Literal["core", "formula", "exam"] = "core"
    slide_range: str = ""
    formulas: list[str] = Field(default_factory=list)


class CoursewareVersionSummary(ApiModel):
    id: str
    version_number: int = 1
    title: str
    file_name: str
    page_count: int = 0
    file_size: int = 0
    created_at: datetime


class CoursewareOut(ApiModel):
    id: str
    course_id: str | None = None
    course_name: str
    folder_name: str
    title: str
    file_name: str
    file_type: str
    file_size: int
    page_count: int
    storage_url: str
    ai_summary_md: str = ""
    key_points: list[CoursewareKeyPointOut] = Field(default_factory=list)
    linked_session_id: str | None = None
    version_group_id: str | None = None
    version_number: int = 1
    parent_version_id: str | None = None
    created_at: datetime
    updated_at: datetime


class CoursewareDetailOut(CoursewareOut):
    slides: list[CoursewareSlideOut] = Field(default_factory=list)
    extracted_text: str = ""
    versions: list[CoursewareVersionSummary] = Field(default_factory=list)


class CoursewareUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    course_id: str | None = Field(default=None, max_length=32)
    course_name: str | None = Field(default=None, max_length=200)
    folder_name: str | None = Field(default=None, min_length=1, max_length=160)


class CoursewareAnalyzeRequest(ApiModel):
    save_to_notes: bool = True
    extra_prompt: str | None = Field(default=None, max_length=1000)


class CoursewareAnalyzeOut(ApiModel):
    courseware: CoursewareDetailOut
    created_notes: int = 0
    session_id: str | None = None
    model: str = ""
    used_llm: bool = False


class StylusAnnotationUpsert(ApiModel):
    snapshot_id: str | None = Field(default=None, max_length=64)
    strokes: list[dict[str, Any]] = Field(default_factory=list)
    canvas_width: int = Field(default=0, ge=0, le=8000)
    canvas_height: int = Field(default=0, ge=0, le=8000)


class StylusAnnotationOut(ApiModel):
    id: str
    session_id: str
    target_id: str
    snapshot_id: str | None = None
    strokes: list[dict[str, Any]] = Field(default_factory=list)
    canvas_width: int = 0
    canvas_height: int = 0
    updated_at: datetime | None = None


# ---------------------------------------------------------------------------
# Active Learning: Mastery Verification ("学会了吗") & Personal Weakness Profile
# ---------------------------------------------------------------------------
class MasteryVariantRequest(ApiModel):
    source_problem_md: str = Field(min_length=2, max_length=8000)
    first_error_step: str | None = Field(default=None, max_length=1000)
    concept_label: str | None = Field(default=None, max_length=160)
    course_id: str | None = Field(default=None, max_length=32)
    session_id: str | None = Field(default=None, max_length=32)
    note_block_id: str | None = Field(default=None, max_length=32)


class MasterySubmitRequest(ApiModel):
    student_answer_md: str = Field(min_length=1, max_length=8000)
    create_flashcard_on_fail: bool = False


class MasteryCheckOut(ApiModel):
    id: str
    course_id: str | None = None
    session_id: str | None = None
    note_block_id: str | None = None
    concept_label: str
    source_problem_md: str
    variant_question_md: str
    expected_key_steps_md: str = ""
    reference_answer_md: str = ""
    student_answer_md: str = ""
    status: Literal["pending", "mastered", "needs_work"] = "pending"
    score: float = 0.0
    feedback_md: str = ""
    error_tags: list[str] = Field(default_factory=list)
    created_flashcard_id: str | None = None
    created_at: datetime
    completed_at: datetime | None = None


class WeaknessEvidenceOut(ApiModel):
    kind: Literal["doubt", "correction", "mastery_fail", "hard_flashcard", "quiz_miss"]
    label: str
    excerpt: str
    session_id: str | None = None
    created_at: datetime | None = None


class WeaknessItemOut(ApiModel):
    concept_label: str
    course_id: str | None = None
    course_name: str = "通用学科"
    weakness_score: int = Field(ge=0, le=100)
    severity: Literal["high", "medium", "low"] = "medium"
    doubt_count: int = 0
    correction_count: int = 0
    failed_checks_count: int = 0
    passed_checks_count: int = 0
    hard_flashcard_count: int = 0
    quiz_miss_count: int = 0
    sample_prompt: str = ""
    suggested_action: str = ""
    evidences: list[WeaknessEvidenceOut] = Field(default_factory=list)


class WeaknessProfileOut(ApiModel):
    total_weak_points: int = 0
    high_priority_count: int = 0
    total_mastery_checks: int = 0
    mastered_checks: int = 0
    mastery_rate: float = 0.0
    total_doubts: int = 0
    total_corrections: int = 0
    items: list[WeaknessItemOut] = Field(default_factory=list)
    generated_at: datetime


# ---------------------------------------------------------------------------
# Courseware <-> Classroom Alignment & Version Diff (v1 -> v2)
# ---------------------------------------------------------------------------
class CoursewareAlignRequest(ApiModel):
    session_id: str | None = Field(default=None, max_length=32)


class CoursewareAlignItemOut(ApiModel):
    category: Literal["oral_supplement", "derivation_gap", "symbol_diff"]
    slide_page: int | None = None
    title: str
    slide_excerpt: str = ""
    lecture_excerpt: str = ""
    detail_md: str
    audio_start_ms: int | None = None
    note_block_id: str | None = None
    slide_symbol: str | None = None
    lecture_symbol: str | None = None


class CoursewareAlignOut(ApiModel):
    courseware_id: str
    courseware_title: str
    session_id: str
    session_title: str
    coverage_pct: float = 0.0
    oral_supplement_count: int = 0
    derivation_gap_count: int = 0
    symbol_diff_count: int = 0
    summary_md: str
    items: list[CoursewareAlignItemOut] = Field(default_factory=list)
    used_llm: bool = False
    model: str = "local-aligner"


class CoursewarePageDiffOut(ApiModel):
    change_type: Literal["added", "removed", "modified", "unchanged"]
    old_page: int | None = None
    new_page: int | None = None
    title: str
    summary: str
    added_lines: list[str] = Field(default_factory=list)
    removed_lines: list[str] = Field(default_factory=list)
    formula_changes: list[str] = Field(default_factory=list)


class CoursewareDiffOut(ApiModel):
    base_id: str
    base_title: str
    base_version: int = 1
    target_id: str
    target_title: str
    target_version: int = 2
    added_pages: int = 0
    removed_pages: int = 0
    modified_pages: int = 0
    unchanged_pages: int = 0
    summary_md: str
    page_diffs: list[CoursewarePageDiffOut] = Field(default_factory=list)


class CoursewareVersionUploadOut(ApiModel):
    courseware: CoursewareDetailOut
    diff: CoursewareDiffOut | None = None


# ---------------------------------------------------------------------------
# Cross-Course Study Topics & Experiment Projects ("专题/项目")
# ---------------------------------------------------------------------------
TopicKindLiteral = Literal["review", "project"]
TopicItemTypeLiteral = Literal["session", "meeting", "note", "courseware"]


class StudyTopicCreate(ApiModel):
    title: str = Field(min_length=1, max_length=200)
    kind: TopicKindLiteral = "review"
    description: str = Field(default="", max_length=2000)
    color: str = Field(default="#2563EB", max_length=24)


class StudyTopicUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    kind: TopicKindLiteral | None = None
    description: str | None = Field(default=None, max_length=2000)
    color: str | None = Field(default=None, max_length=24)


class StudyTopicItemAdd(ApiModel):
    item_type: TopicItemTypeLiteral
    item_id: str = Field(min_length=1, max_length=64)
    title: str | None = Field(default=None, max_length=300)
    snippet: str | None = Field(default=None, max_length=1000)
    pinned: bool = False


class StudyTopicItemOut(ApiModel):
    id: str
    topic_id: str
    item_type: TopicItemTypeLiteral
    item_id: str
    course_id: str | None = None
    course_name: str = ""
    title: str
    snippet: str = ""
    href: str = "/"
    pinned: bool = False
    created_at: datetime


class StudyTopicOut(ApiModel):
    id: str
    title: str
    kind: TopicKindLiteral = "review"
    description: str = ""
    color: str = "#2563EB"
    item_count: int = 0
    course_names: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class StudyTopicDetailOut(StudyTopicOut):
    items: list[StudyTopicItemOut] = Field(default_factory=list)


class TopicCandidateOut(ApiModel):
    item_type: TopicItemTypeLiteral
    item_id: str
    course_id: str | None = None
    course_name: str = ""
    title: str
    snippet: str = ""


class StudyTopicCandidatesOut(ApiModel):
    sessions: list[TopicCandidateOut] = Field(default_factory=list)
    meetings: list[TopicCandidateOut] = Field(default_factory=list)
    courseware: list[TopicCandidateOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Formula-Safe Bilingual Academic Reader & Instant Glossary Definition
# ---------------------------------------------------------------------------
class BilingualTranslateRequest(ApiModel):
    markdown: str | None = Field(default=None, max_length=60_000)
    blocks: list[str] = Field(default_factory=list, max_length=80)
    course_name: str | None = Field(default=None, max_length=200)
    target_lang: Literal["zh", "en", "auto"] = "auto"


class BilingualParagraphOut(ApiModel):
    index: int
    source_md: str
    translated_md: str
    preserved_formulas: list[str] = Field(default_factory=list)


class BilingualTranslateOut(ApiModel):
    target_lang: Literal["zh", "en"] = "zh"
    pairs: list[BilingualParagraphOut] = Field(default_factory=list)
    formula_count: int = 0
    used_llm: bool = False
    model: str = "formula-safe-local"


class TermDefineRequest(ApiModel):
    term: str = Field(min_length=1, max_length=160)
    context_sentence: str | None = Field(default=None, max_length=1200)
    course_id: str | None = Field(default=None, max_length=32)
    course_name: str | None = Field(default=None, max_length=200)


class TermDefineOut(ApiModel):
    term: str
    canonical_term: str
    english_term: str = ""
    aliases: list[str] = Field(default_factory=list)
    phonetic: str = ""
    concise_zh: str
    definition_md: str
    domain_tag: str = ""
    already_in_glossary: bool = False
    used_llm: bool = False
    model: str = "local-lexicon"


# ---------------------------------------------------------------------------
# Group Meeting Minutes Lightweight Share & Collaboration
# ---------------------------------------------------------------------------
class MeetingShareCreate(ApiModel):
    title_override: str | None = Field(default=None, max_length=200)
    allow_action_toggle: bool = True
    allow_comments: bool = True


class MeetingActionCreate(ApiModel):
    content: str = Field(min_length=1, max_length=600)
    assignee: str = Field(default="", max_length=80)
    due_label: str = Field(default="", max_length=80)


class MeetingActionPatch(ApiModel):
    done: bool | None = None
    content: str | None = Field(default=None, min_length=1, max_length=600)
    assignee: str | None = Field(default=None, max_length=80)
    due_label: str | None = Field(default=None, max_length=80)
    actor_name: str | None = Field(default=None, max_length=80)


class MeetingActionItemOut(ApiModel):
    id: str
    session_id: str
    content: str
    assignee: str = ""
    due_label: str = ""
    done: bool = False
    checked_by: str = ""
    checked_at: datetime | None = None
    order_index: int = 0
    created_at: datetime


class MeetingCommentCreate(ApiModel):
    author_name: str = Field(default="主理人", max_length=80)
    section_ref: str = Field(default="", max_length=80)
    content: str = Field(min_length=1, max_length=2000)


class GuestActionToggle(ApiModel):
    done: bool
    actor_name: str = Field(default="组员", min_length=1, max_length=80)


class GuestCommentCreate(ApiModel):
    author_name: str = Field(min_length=1, max_length=80)
    section_ref: str = Field(default="", max_length=80)
    content: str = Field(min_length=1, max_length=2000)


class MeetingCommentOut(ApiModel):
    id: str
    session_id: str
    author_name: str
    section_ref: str = ""
    content: str
    source: Literal["owner", "guest"] = "guest"
    created_at: datetime


class MeetingCollabOut(ApiModel):
    session_id: str
    title: str
    share_token: str | None = None
    share_active: bool = False
    allow_action_toggle: bool = True
    allow_comments: bool = True
    action_items: list[MeetingActionItemOut] = Field(default_factory=list)
    comments: list[MeetingCommentOut] = Field(default_factory=list)
    updated_at: datetime | None = None


class PublicMeetingShareOut(ApiModel):
    share_token: str
    session_id: str
    title: str
    minutes_md: str
    allow_action_toggle: bool = True
    allow_comments: bool = True
    action_items: list[MeetingActionItemOut] = Field(default_factory=list)
    comments: list[MeetingCommentOut] = Field(default_factory=list)
    updated_at: datetime | None = None


# ---------------------------------------------------------------------------
# Multi-Source Evidence Synthesized Report (Lab Report / Review Draft + DOCX/MD)
# ---------------------------------------------------------------------------
ReportTypeLiteral = Literal["lab_report", "literature_review", "exam_summary"]
ReportEvidenceSourceLiteral = Literal["note", "audio", "courseware", "meeting"]


class ReportEvidenceOut(ApiModel):
    label: str
    source_type: ReportEvidenceSourceLiteral
    source_id: str
    course_name: str = "通用学科"
    title: str
    locator: str = ""
    excerpt: str = ""
    href: str = "/"


class MultiReportGenerateRequest(ApiModel):
    title: str | None = Field(default=None, max_length=240)
    report_type: ReportTypeLiteral = "lab_report"
    topic_id: str | None = Field(default=None, max_length=32)
    session_ids: list[str] = Field(default_factory=list, max_length=30)
    courseware_ids: list[str] = Field(default_factory=list, max_length=30)
    meeting_ids: list[str] = Field(default_factory=list, max_length=20)
    custom_instructions: str | None = Field(default=None, max_length=1500)


class MultiReportUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    content_md: str | None = Field(default=None, min_length=1, max_length=120_000)


class MultiReportSummaryOut(ApiModel):
    id: str
    title: str
    report_type: ReportTypeLiteral = "lab_report"
    topic_id: str | None = None
    evidence_count: int = 0
    source_counts: dict[str, int] = Field(default_factory=dict)
    model: str = "local-synthesizer"
    used_llm: bool = False
    created_at: datetime
    updated_at: datetime


class MultiReportOut(MultiReportSummaryOut):
    content_md: str = ""
    evidences: list[ReportEvidenceOut] = Field(default_factory=list)
    session_ids: list[str] = Field(default_factory=list)
    courseware_ids: list[str] = Field(default_factory=list)
    meeting_ids: list[str] = Field(default_factory=list)


class ReportSourceItemOut(ApiModel):
    id: str
    kind: Literal["session", "courseware", "meeting"]
    course_id: str | None = None
    course_name: str = ""
    title: str
    meta: str = ""


class ReportTopicPresetOut(ApiModel):
    id: str
    title: str
    kind: TopicKindLiteral = "review"
    session_ids: list[str] = Field(default_factory=list)
    courseware_ids: list[str] = Field(default_factory=list)
    meeting_ids: list[str] = Field(default_factory=list)


class ReportSourcesOut(ApiModel):
    sessions: list[ReportSourceItemOut] = Field(default_factory=list)
    courseware: list[ReportSourceItemOut] = Field(default_factory=list)
    meetings: list[ReportSourceItemOut] = Field(default_factory=list)
    topics: list[ReportTopicPresetOut] = Field(default_factory=list)
