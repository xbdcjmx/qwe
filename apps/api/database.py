"""Flat database module: ORM models, SQLite pragmas, schema migration, FTS5,
runtime settings persistence, flashcards, health probes and the ChromaDB client.
"""

from __future__ import annotations

import asyncio
import sqlite3
import uuid
from collections.abc import AsyncIterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    event,
    select,
    text,
)
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
from sqlalchemy.pool import NullPool

from config import RUNTIME_SETTING_FIELDS, Settings, account_id_ctx, account_settings_ctx, get_settings, settings

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

metadata = MetaData(naming_convention=NAMING_CONVENTION)


class Base(DeclarativeBase):
    metadata = metadata


def _uuid() -> str:
    """内部辅助：处理uuid。"""
    return uuid.uuid4().hex


def _utcnow() -> datetime:
    """内部辅助：处理utcnow。"""
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Relational models (16 tables)
# ---------------------------------------------------------------------------
class AppSetting(Base):
    """Persisted in-App runtime configuration (e.g. LLM API keys & model IDs)."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class Course(Base):
    __tablename__ = "courses"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str | None] = mapped_column(String(64))
    term: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    discipline_category: Mapped[str | None] = mapped_column(
        String(32), default="engineering"
    )
    agent_persona: Mapped[str | None] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_semester: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    sessions: Mapped[list["LectureSession"]] = relationship(
        back_populates="course", cascade="all, delete-orphan"
    )


class LectureSession(Base):
    __tablename__ = "lecture_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_status: Mapped[str] = mapped_column(String(16), default="local")
    device_origin: Mapped[str] = mapped_column(String(32), default="phone")
    session_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="lecture")
    meeting_transcript: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    course: Mapped[Course] = relationship(back_populates="sessions")
    audio_segments: Mapped[list["AudioSegment"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )
    visual_snapshots: Mapped[list["VisualSnapshot"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )
    note_blocks: Mapped[list["NoteBlock"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )
    doubt_markers: Mapped[list["DoubtMarker"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )
    class_events: Mapped[list["ClassEvent"]] = relationship(
        back_populates="session", cascade="all, delete-orphan"
    )

    __table_args__ = (Index("ix_lecture_sessions_course_started", "course_id", "started_at"),)


class AudioSegment(Base):
    __tablename__ = "audio_segments"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    start_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    end_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    transcript: Mapped[str] = mapped_column(Text, default="")
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    speaker_id: Mapped[str | None] = mapped_column(String(64))
    speaker_label: Mapped[str | None] = mapped_column(String(64))
    emotion_tag: Mapped[str | None] = mapped_column(String(32))
    asr_engine: Mapped[str] = mapped_column(String(32), nullable=False, default="dashscope")
    audio_url: Mapped[str | None] = mapped_column(String(500))
    word_timestamps: Mapped[list | None] = mapped_column(JSON)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped[LectureSession] = relationship(back_populates="audio_segments")

    __table_args__ = (Index("ix_audio_segments_session_start", "session_id", "start_ms"),)


class VisualSnapshot(Base):
    __tablename__ = "visual_snapshots"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    captured_at_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    image_url: Mapped[str] = mapped_column(String(500), nullable=False)
    source_type: Mapped[str] = mapped_column(String(16), default="board")
    parsed_markdown: Mapped[str] = mapped_column(Text, default="")
    latex_blocks: Mapped[list | None] = mapped_column(JSON)
    bounding_boxes: Mapped[list | None] = mapped_column(JSON)
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    ppt_page_num: Mapped[int | None] = mapped_column(Integer)
    low_confidence_spans: Mapped[list | None] = mapped_column(JSON)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped[LectureSession] = relationship(back_populates="visual_snapshots")


class NoteBlock(Base):
    __tablename__ = "note_blocks"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(Text, nullable=False, default="")
    content_md: Mapped[str] = mapped_column(Text, default="")
    block_type: Mapped[str] = mapped_column(String(16), default="concept")
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0)
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    user_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(16), default="ai")
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    session: Mapped[LectureSession] = relationship(back_populates="note_blocks")
    evidence_links: Mapped[list["EvidenceLink"]] = relationship(
        back_populates="note_block", cascade="all, delete-orphan"
    )
    corrections: Mapped[list["CorrectionLog"]] = relationship(
        back_populates="note_block", cascade="all, delete-orphan"
    )

    __table_args__ = (Index("ix_note_blocks_session_order", "session_id", "order_index"),)


class EvidenceLink(Base):
    __tablename__ = "evidence_links"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    note_block_id: Mapped[str] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="CASCADE"), index=True
    )
    audio_segment_id: Mapped[str | None] = mapped_column(
        ForeignKey("audio_segments.id", ondelete="SET NULL")
    )
    audio_start_ms: Mapped[int | None] = mapped_column(Integer)
    audio_end_ms: Mapped[int | None] = mapped_column(Integer)
    visual_snapshot_id: Mapped[str | None] = mapped_column(
        ForeignKey("visual_snapshots.id", ondelete="SET NULL")
    )
    bbox_json: Mapped[str | None] = mapped_column(Text)
    ppt_page_num: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    note_block: Mapped[NoteBlock] = relationship(back_populates="evidence_links")
    audio_segment: Mapped[AudioSegment | None] = relationship()
    visual_snapshot: Mapped[VisualSnapshot | None] = relationship()


class CorrectionLog(Base):
    __tablename__ = "correction_logs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    note_block_id: Mapped[str] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="CASCADE"), index=True
    )
    original_text: Mapped[str] = mapped_column(Text, default="")
    corrected_text: Mapped[str] = mapped_column(Text, default="")
    error_type: Mapped[str] = mapped_column(String(16), default="ocr")
    was_flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    original_confidence: Mapped[float | None] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    note_block: Mapped[NoteBlock] = relationship(back_populates="corrections")


class CourseTerm(Base):
    """Per-course discipline glossary learned from human corrections or manual entry."""

    __tablename__ = "course_terms"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    canonical_term: Mapped[str] = mapped_column(String(120), nullable=False)
    aliases_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    definition_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="correction")
    hit_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        UniqueConstraint("course_id", "canonical_term", name="uq_course_terms_course_term"),
    )


class School(Base):
    """Academic institution entry (initially empty, configured manually or via API)."""

    __tablename__ = "schools"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    pinyin: Mapped[str | None] = mapped_column(String(100))
    province: Mapped[str | None] = mapped_column(String(50))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    systems: Mapped[list["SchoolSystem"]] = relationship(
        back_populates="school", cascade="all, delete-orphan"
    )


class SchoolSystem(Base):
    """Academic portal login & parser entry under a School (initially empty)."""

    __tablename__ = "school_systems"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    school_id: Mapped[str] = mapped_column(
        ForeignKey("schools.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    audience_tag: Mapped[str] = mapped_column(String(32), nullable=False)
    icon_type: Mapped[str] = mapped_column(String(32), nullable=False, default="default")
    login_url: Mapped[str] = mapped_column(String(512), nullable=False)
    timetable_url_hint: Mapped[str | None] = mapped_column(String(512))
    system_type: Mapped[str] = mapped_column(String(32), nullable=False)
    user_agent_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="desktop")
    adapter_id: Mapped[str | None] = mapped_column(String(32))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    school: Mapped[School] = relationship(back_populates="systems")


class ParserAdapter(Base):
    """Hot-updatable academic portal collection/parsing adapter rules (initially empty)."""

    __tablename__ = "parser_adapters"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    system_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    parse_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="hybrid")
    client_inject_js: Mapped[str | None] = mapped_column(Text)
    server_rule_json: Mapped[dict | None] = mapped_column(JSON)
    help_guide_md: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class UserSemester(Base):
    """User-managed academic semester configuration (initially empty)."""

    __tablename__ = "user_semesters"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), nullable=False, default="default", index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    start_date: Mapped[str | None] = mapped_column(String(16))
    is_start_date_confirmed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    total_weeks: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    section_times_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class ImportFeedback(Base):
    """URL error and parse failure feedback report (initially empty)."""

    __tablename__ = "import_feedbacks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), nullable=False, default="default", index=True)
    school_system_id: Mapped[str | None] = mapped_column(String(32))
    current_url: Mapped[str | None] = mapped_column(String(512))
    issue_type: Mapped[str] = mapped_column(String(32), nullable=False)
    suggested_url: Mapped[str | None] = mapped_column(String(512))
    description: Mapped[str | None] = mapped_column(Text)
    sanitized_html: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class TimetableConfig(Base):
    """Semester calendar & bell schedule settings for the ad-free timetable."""

    __tablename__ = "timetable_configs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default="default")
    semester_name: Mapped[str] = mapped_column(String(120), nullable=False, default="当前学期")
    first_week_monday: Mapped[str] = mapped_column(String(16), nullable=False, default="2026-09-07")
    total_weeks: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    show_weekend: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    periods_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class TimetableSlot(Base):
    """A recurring weekly class slot linked directly to a ScholarPulse Course and optional Semester."""

    __tablename__ = "timetable_slots"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    semester_id: Mapped[str | None] = mapped_column(String(36), index=True)
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    course_hash: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    course_name: Mapped[str] = mapped_column(String(200), nullable=False)
    class_name: Mapped[str | None] = mapped_column(String(64))
    teacher: Mapped[str | None] = mapped_column(String(100))
    location: Mapped[str | None] = mapped_column(String(160))
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)
    start_period: Mapped[int] = mapped_column(Integer, nullable=False)
    end_period: Mapped[int] = mapped_column(Integer, nullable=False)
    start_week: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    end_week: Mapped[int] = mapped_column(Integer, nullable=False, default=16)
    week_type: Mapped[str] = mapped_column(String(16), nullable=False, default="all")
    custom_weeks_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    weeks_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    raw_week_text: Mapped[str | None] = mapped_column(String(64))
    credits: Mapped[float | None] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="jw_import")
    color: Mapped[str] = mapped_column(String(32), nullable=False, default="#2563EB")
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        Index("ix_timetable_slots_day_period", "day_of_week", "start_period"),
        Index("ix_timetable_slots_semester_source", "semester_id", "source"),
    )


class Flashcard(Base):
    """Spaced-repetition (SM-2) study card grounded in lecture notes."""

    __tablename__ = "flashcards"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    note_block_id: Mapped[str | None] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="SET NULL"), index=True
    )
    front_md: Mapped[str] = mapped_column(Text, nullable=False)
    back_md: Mapped[str] = mapped_column(Text, nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    ease_factor: Mapped[float] = mapped_column(Float, nullable=False, default=2.5)
    interval_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    repetitions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_review_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, index=True
    )
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    __table_args__ = (
        Index("ix_flashcards_course_next_review", "course_id", "next_review_at"),
    )


class KnowledgeEdge(Base):
    __tablename__ = "knowledge_edges"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    source_concept: Mapped[str] = mapped_column(String(200), index=True)
    target_concept: Mapped[str] = mapped_column(String(200), index=True)
    relation_type: Mapped[str] = mapped_column(String(32), default="related_to")
    course_id: Mapped[str | None] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    evidence_note_id: Mapped[str | None] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="SET NULL")
    )
    source_node_id: Mapped[str | None] = mapped_column(String(32))
    target_node_id: Mapped[str | None] = mapped_column(String(32))
    weight: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class DoubtMarker(Base):
    __tablename__ = "doubt_markers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    at_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str | None] = mapped_column(String(200))
    note: Mapped[str | None] = mapped_column(Text)
    resolved: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped[LectureSession] = relationship(back_populates="doubt_markers")


class ClassEvent(Base):
    """In-class interaction event anchored to the 90-minute lecture timeline.

    Supports teacher questions, in-class quizzes/answers, homework assignments,
    exam highlights, and classroom discussions.
    """

    __tablename__ = "class_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    event_type: Mapped[str] = mapped_column(String(24), nullable=False, default="question", index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    prompt_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    user_answer: Mapped[str | None] = mapped_column(Text)
    ai_feedback_md: Mapped[str | None] = mapped_column(Text)
    reference_answer_md: Mapped[str | None] = mapped_column(Text)
    score: Mapped[float | None] = mapped_column(Float)
    at_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open", index=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="user")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    session: Mapped[LectureSession] = relationship(back_populates="class_events")

    __table_args__ = (
        Index("ix_class_events_session_ms", "session_id", "at_ms"),
        Index("ix_class_events_course_type_status", "course_id", "event_type", "status"),
    )


class ApiTelemetry(Base):
    __tablename__ = "api_telemetry"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    task: Mapped[str] = mapped_column(String(64), index=True)
    provider: Mapped[str] = mapped_column(String(32), default="deepseek")
    model: Mapped[str] = mapped_column(String(64), default="")
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0)
    success: Mapped[bool] = mapped_column(Boolean, default=True)
    error_message: Mapped[str | None] = mapped_column(String(500))
    request_meta: Mapped[dict | None] = mapped_column(JSON)
    request_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    cached_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, index=True
    )


class ApiProviderConfig(Base):
    """Multi-provider LLM/VLM API configuration stored per workspace/user."""

    __tablename__ = "api_provider_configs"

    id: Mapped[str] = mapped_column(String(48), primary_key=True, default=_uuid)
    preset_id: Mapped[str] = mapped_column(String(48), nullable=False, default="custom", index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    protocol: Mapped[str] = mapped_column(String(24), nullable=False, default="openai")
    base_url: Mapped[str] = mapped_column(String(360), nullable=False, default="")
    api_key: Mapped[str | None] = mapped_column(Text)
    models_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    tested_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_latency_ms: Mapped[float | None] = mapped_column(Float)
    tested_at: Mapped[str | None] = mapped_column(String(64))
    last_error: Mapped[str | None] = mapped_column(String(300))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        Index("ix_api_provider_configs_sort_order", "sort_order"),
    )


class DeviceSyncState(Base):
    __tablename__ = "device_sync_states"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    active_session_id: Mapped[str | None] = mapped_column(String(32))
    active_note_id: Mapped[str | None] = mapped_column(String(32))
    active_view: Mapped[str] = mapped_column(String(24), nullable=False, default="notes")
    cursor_ms: Mapped[int] = mapped_column(Integer, default=0)
    device: Mapped[str | None] = mapped_column(String(32))
    last_sync_seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (UniqueConstraint("user_id", name="uq_device_sync_user"),)


class IngestionJob(Base):
    __tablename__ = "ingestion_jobs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(32), default="audio")
    status: Mapped[str] = mapped_column(String(16), default="queued")
    detail: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict | None] = mapped_column(JSON)
    job_type: Mapped[str] = mapped_column(String(32), nullable=False, default="ppt_parse")
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completed_items: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_items: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result_json: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    retry_of: Mapped[str | None] = mapped_column(String(32))
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    endpoint: Mapped[str] = mapped_column(String(128), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    response_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class KnowledgeNode(Base):
    __tablename__ = "knowledge_nodes"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    canonical_key: Mapped[str] = mapped_column(String(200), nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    weight: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    note_id: Mapped[str | None] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        UniqueConstraint("course_id", "canonical_key", name="ux_knowledge_nodes_course_key"),
        Index("ix_knowledge_nodes_note", "note_id"),
    )


class AuditRecord(Base):
    __tablename__ = "audit_records"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    note_block_id: Mapped[str] = mapped_column(
        ForeignKey("note_blocks.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    verdict: Mapped[str | None] = mapped_column(String(16))
    issues_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    corrected_markdown: Mapped[str | None] = mapped_column(Text)
    reasoning_summary: Mapped[str | None] = mapped_column(Text)
    model: Mapped[str | None] = mapped_column(String(64))
    error_code: Mapped[str | None] = mapped_column(String(48))
    missing_channels: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        Index("ix_audit_records_note_created", "note_block_id", "created_at"),
        Index("ix_audit_records_status", "status"),
    )


class EdgeEvent(Base):
    __tablename__ = "edge_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str | None] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="SET NULL"), index=True
    )
    event_type: Mapped[str] = mapped_column(String(32), default="vad_skip")
    bytes_avoided: Mapped[int] = mapped_column(Integer, default=0)
    bytes_total: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, index=True
    )


class SyncLatency(Base):
    __tablename__ = "sync_latencies"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(64), index=True, default="demo-user")
    device: Mapped[str | None] = mapped_column(String(32))
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, index=True
    )


class Courseware(Base):
    __tablename__ = "courseware"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str | None] = mapped_column(
        ForeignKey("courses.id", ondelete="SET NULL"), index=True
    )
    course_name: Mapped[str] = mapped_column(String(200), nullable=False, default="通用课件")
    folder_name: Mapped[str] = mapped_column(String(160), nullable=False, default="默认仓库")
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    file_name: Mapped[str] = mapped_column(String(300), nullable=False)
    file_type: Mapped[str] = mapped_column(String(16), nullable=False, default="pdf")
    file_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    storage_url: Mapped[str] = mapped_column(String(500), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    slides_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    extracted_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ai_summary_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    key_points_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    linked_session_id: Mapped[str | None] = mapped_column(String(32))
    version_group_id: Mapped[str | None] = mapped_column(String(32), index=True)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    parent_version_id: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )



class StylusAnnotation(Base):
    """Cross-device cloud-synced vector stylus ink annotations on notes or board/PPT snapshots."""

    __tablename__ = "stylus_annotations"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    target_id: Mapped[str] = mapped_column(String(96), nullable=False, index=True)
    snapshot_id: Mapped[str | None] = mapped_column(String(32), index=True)
    strokes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    canvas_width: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    canvas_height: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )

    __table_args__ = (
        UniqueConstraint("session_id", "target_id", name="uq_stylus_annotations_session_target"),
    )


class MasteryCheck(Base):
    """'学会了吗' independent isomorphic variant check after Socratic hints."""

    __tablename__ = "mastery_checks"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str | None] = mapped_column(
        ForeignKey("courses.id", ondelete="SET NULL"), index=True
    )
    session_id: Mapped[str | None] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="SET NULL"), index=True
    )
    note_block_id: Mapped[str | None] = mapped_column(String(32))
    concept_label: Mapped[str] = mapped_column(String(160), nullable=False, default="核心推导")
    source_problem_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    variant_question_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    expected_key_steps_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    reference_answer_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    student_answer_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending", index=True)
    score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    feedback_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    error_tags_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class StudyTopic(Base):
    """Cross-course review topic or experiment project aggregating multi-course assets."""

    __tablename__ = "study_topics"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), nullable=False, default="review")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    color: Mapped[str] = mapped_column(String(24), nullable=False, default="#2563EB")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


    items: Mapped[list["StudyTopicItem"]] = relationship(
        back_populates="topic", cascade="all, delete-orphan"
    )


class StudyTopicItem(Base):
    """Item linked into a cross-course StudyTopic (session, meeting, note, or courseware)."""

    __tablename__ = "study_topic_items"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    topic_id: Mapped[str] = mapped_column(
        ForeignKey("study_topics.id", ondelete="CASCADE"), index=True
    )
    item_type: Mapped[str] = mapped_column(String(24), nullable=False)
    item_id: Mapped[str] = mapped_column(String(64), nullable=False)
    course_id: Mapped[str | None] = mapped_column(String(32), index=True)
    course_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    title: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    snippet: Mapped[str] = mapped_column(Text, nullable=False, default="")
    pinned: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    topic: Mapped[StudyTopic] = relationship(back_populates="items")

    __table_args__ = (
        UniqueConstraint("topic_id", "item_type", "item_id", name="uq_study_topic_item_ref"),
    )


class MeetingShare(Base):
    """Lightweight share link settings for collaborative group meeting minutes."""

    __tablename__ = "meeting_shares"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), unique=True, index=True
    )
    share_token: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    title_override: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    allow_action_toggle: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    allow_comments: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class MeetingActionItem(Base):
    """Structured checkable action items extracted from or added to group meeting minutes."""

    __tablename__ = "meeting_action_items"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    content: Mapped[str] = mapped_column(Text, nullable=False)
    assignee: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    due_label: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    done: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    checked_by: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    order_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class MeetingComment(Base):
    """Teammate or owner annotations/comments synced back to the host meeting workspace."""

    __tablename__ = "meeting_comments"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("lecture_sessions.id", ondelete="CASCADE"), index=True
    )
    author_name: Mapped[str] = mapped_column(String(80), nullable=False, default="组员")
    section_ref: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    content: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="guest")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)


class SynthesizedReport(Base):
    """Multi-source synthesized lab report / literature review draft with traceable [E#] evidences."""

    __tablename__ = "synthesized_reports"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    report_type: Mapped[str] = mapped_column(String(24), nullable=False, default="lab_report")
    topic_id: Mapped[str | None] = mapped_column(String(32), index=True)
    source_spec_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    content_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    evidences_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    model: Mapped[str] = mapped_column(String(80), nullable=False, default="local-synthesizer")
    used_llm: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )



class ExamSprint(Base):
    """Final-exam sprint plan tying exam countdown, weakness profile, flashcards, and mastery checks."""

    __tablename__ = "exam_sprints"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str | None] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), nullable=True, index=True
    )
    course_name: Mapped[str] = mapped_column(String(200), nullable=False, default="全科期末冲刺")
    title: Mapped[str] = mapped_column(String(220), nullable=False)
    exam_date: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    target_score: Mapped[int] = mapped_column(Integer, nullable=False, default=90)
    daily_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=60)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    plan_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    weakness_snapshot_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class WeeklyDigest(Base):
    """Weekly study report generated each Monday (or on demand) with WoW metrics and Home pin state."""

    __tablename__ = "weekly_digests"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    week_start: Mapped[str] = mapped_column(String(16), nullable=False, unique=True, index=True)
    week_end: Mapped[str] = mapped_column(String(16), nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    pinned_to_home: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    dismissed_on_home: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class FocusSession(Base):
    """Persisted Pomodoro / focus timer session aggregated into Learning Analytics."""

    __tablename__ = "focus_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    course_id: Mapped[str | None] = mapped_column(
        ForeignKey("courses.id", ondelete="SET NULL"), nullable=True, index=True
    )
    course_name: Mapped[str] = mapped_column(String(200), nullable=False, default="自主复习")
    mode: Mapped[str] = mapped_column(String(24), nullable=False, default="pomodoro")
    label: Mapped[str] = mapped_column(String(200), nullable=False, default="复习专注")
    planned_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=25)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="review")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)



# ---------------------------------------------------------------------------
# Engine and SQLite pragmas
# ---------------------------------------------------------------------------
def _engine_kwargs() -> dict[str, Any]:
    """内部辅助：处理数据库引擎kwargs。"""
    kwargs: dict[str, Any] = {"echo": False, "future": True}
    if settings.database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}
        kwargs["pool_size"] = 20
        kwargs["max_overflow"] = 20
        kwargs["pool_timeout"] = 30
    else:
        kwargs["pool_pre_ping"] = True
    return kwargs


engine = create_async_engine(settings.database_url, **_engine_kwargs())
legacy_sessions = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

_fts_available = False


@dataclass
class AccountWorkspace:
    config: Settings
    engine: AsyncEngine
    sessions: async_sessionmaker[AsyncSession]
    fts_available: bool = False


_workspaces: dict[str, AccountWorkspace] = {}
_workspace_lock = asyncio.Lock()


@contextmanager
def account_scope(account_id: str):
    """处理账号作用域。"""
    workspace = _workspaces[account_id]
    account_token = account_id_ctx.set(account_id)
    config_token = account_settings_ctx.set(workspace.config)
    try:
        yield
    finally:
        account_settings_ctx.reset(config_token)
        account_id_ctx.reset(account_token)


def _current_workspace() -> AccountWorkspace | None:
    """内部辅助：处理current工作区。"""
    account_id = account_id_ctx.get()
    return _workspaces[account_id] if account_id is not None else None


def active_engine() -> AsyncEngine:
    """处理active数据库引擎。"""
    workspace = _current_workspace()
    return workspace.engine if workspace else engine


def AsyncSessionLocal() -> AsyncSession:
    """处理（异步执行）课堂实录local。"""
    workspace = _current_workspace()
    return (workspace.sessions if workspace else legacy_sessions)()


def _set_fts_available(value: bool) -> None:
    """内部辅助：设置FTS5全文检索available。"""
    global _fts_available
    workspace = _current_workspace()
    if workspace:
        workspace.fts_available = value
    else:
        _fts_available = value


def _set_sqlite_pragmas(dbapi_connection: Any, connection_record: Any) -> None:
    """内部辅助：设置sqlitepragmas。"""
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=15000")
        cursor.execute("PRAGMA cache_size=-32000")
        cursor.execute("PRAGMA temp_store=MEMORY")
    finally:
        cursor.close()


if settings.database_url.startswith("sqlite"):
    event.listen(engine.sync_engine, "connect", _set_sqlite_pragmas)


async def prepare_account_workspace(account_id: str) -> None:
    """准备账号工作区。"""
    async with _workspace_lock:
        if account_id in _workspaces:
            return
        root = get_settings().accounts_path / uuid.UUID(account_id).hex
        config = Settings(
            database_url=f"sqlite+aiosqlite:///{(root / 'workspace.db').as_posix()}",
            upload_dir=str(root / "storage"),
            chroma_dir=str(root / "chroma"),
            deepseek_api_key=None,
            dashscope_api_key=None,
            deepseek_tested_ok=False,
            dashscope_tested_ok=False,
            deepseek_last_latency=None,
            dashscope_last_latency=None,
        )
        account_engine = create_async_engine(config.database_url, poolclass=NullPool)
        event.listen(account_engine.sync_engine, "connect", _set_sqlite_pragmas)
        _workspaces[account_id] = AccountWorkspace(
            config, account_engine, async_sessionmaker(account_engine, expire_on_commit=False),
        )
        try:
            with account_scope(account_id):
                await ensure_schema()
                await load_runtime_settings()
        except BaseException:
            _workspaces.pop(account_id, None)
            await account_engine.dispose()
            raise


def active_account_ids() -> tuple[str, ...]:
    """处理active账号ids。"""
    return tuple(_workspaces)


async def dispose_account_workspace(account_id: str) -> None:
    """释放账号工作区（Close and detach an account workspace's SQLite engine & Chroma client before purging fi...）。"""
    async with _workspace_lock:
        workspace = _workspaces.pop(account_id, None)
    if workspace is not None:
        _chroma_clients.pop(str(workspace.config.chroma_path), None)
        await workspace.engine.dispose()


async def get_session() -> AsyncIterator[AsyncSession]:
    """获取课堂实录。"""
    async with AsyncSessionLocal() as session:
        yield session


# ---------------------------------------------------------------------------
# Runtime in-App settings persistence
# ---------------------------------------------------------------------------
async def load_runtime_settings() -> dict[str, str]:
    """加载runtime系统设置（Load persisted in-App model overrides from SQLite and apply them to settings.）。"""
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(AppSetting))).scalars().all())
    overrides = {row.key: row.value for row in rows if row.key in RUNTIME_SETTING_FIELDS}
    settings.apply_runtime_overrides(overrides)
    return overrides


async def save_runtime_settings(db: AsyncSession, updates: dict[str, Any]) -> dict[str, Any]:
    """保存runtime系统设置（Persist non-None runtime setting updates to SQLite and hot-apply in memory.）。"""
    applied: dict[str, Any] = {}
    now = _utcnow()
    for key, value in updates.items():
        if key not in RUNTIME_SETTING_FIELDS:
            continue
        if isinstance(value, bool):
            stored = "true" if value else "false"
        elif value is None:
            stored = ""
        else:
            stored = str(value).strip()
        row = await db.get(AppSetting, key)
        if row is None:
            db.add(AppSetting(key=key, value=stored, updated_at=now))
        else:
            row.value = stored
            row.updated_at = now
        applied[key] = value
    await db.commit()
    settings.apply_runtime_overrides(applied)
    return applied


# ---------------------------------------------------------------------------
# FTS5 schema
# ---------------------------------------------------------------------------
FTS_DDL = """
CREATE VIRTUAL TABLE IF NOT EXISTS note_blocks_fts USING fts5(
    block_id UNINDEXED,
    session_id UNINDEXED,
    course_id UNINDEXED,
    title,
    content_markdown,
    tokenize = 'trigram'
)
"""

TRIGGER_AI = """
CREATE TRIGGER IF NOT EXISTS trg_note_blocks_ai
AFTER INSERT ON note_blocks BEGIN
    INSERT INTO note_blocks_fts(block_id, session_id, course_id, title, content_markdown)
    VALUES (
        new.id, new.session_id,
        (SELECT course_id FROM lecture_sessions WHERE id = new.session_id),
        COALESCE(new.title, ''), COALESCE(new.content_md, '')
    );
END
"""

TRIGGER_AU = """
CREATE TRIGGER IF NOT EXISTS trg_note_blocks_au
AFTER UPDATE OF title, content_md, session_id ON note_blocks BEGIN
    DELETE FROM note_blocks_fts WHERE block_id = old.id;
    INSERT INTO note_blocks_fts(block_id, session_id, course_id, title, content_markdown)
    VALUES (
        new.id, new.session_id,
        (SELECT course_id FROM lecture_sessions WHERE id = new.session_id),
        COALESCE(new.title, ''), COALESCE(new.content_md, '')
    );
END
"""

TRIGGER_AD = """
CREATE TRIGGER IF NOT EXISTS trg_note_blocks_ad
AFTER DELETE ON note_blocks BEGIN
    DELETE FROM note_blocks_fts WHERE block_id = old.id;
END
"""

AUDIO_FTS_DDL = """
CREATE VIRTUAL TABLE IF NOT EXISTS audio_segments_fts USING fts5(
    segment_id UNINDEXED,
    session_id UNINDEXED,
    course_id UNINDEXED,
    speaker_label,
    transcript,
    tokenize = 'trigram'
)
"""

TRIGGER_AUDIO_AI = """
CREATE TRIGGER IF NOT EXISTS trg_audio_segments_ai
AFTER INSERT ON audio_segments BEGIN
    INSERT INTO audio_segments_fts(segment_id, session_id, course_id, speaker_label, transcript)
    VALUES (
        new.id, new.session_id,
        (SELECT course_id FROM lecture_sessions WHERE id = new.session_id),
        COALESCE(new.speaker_label, new.speaker_id, ''),
        COALESCE(new.transcript, '')
    );
END
"""

TRIGGER_AUDIO_AU = """
CREATE TRIGGER IF NOT EXISTS trg_audio_segments_au
AFTER UPDATE OF transcript, speaker_label, speaker_id, session_id ON audio_segments BEGIN
    DELETE FROM audio_segments_fts WHERE segment_id = old.id;
    INSERT INTO audio_segments_fts(segment_id, session_id, course_id, speaker_label, transcript)
    VALUES (
        new.id, new.session_id,
        (SELECT course_id FROM lecture_sessions WHERE id = new.session_id),
        COALESCE(new.speaker_label, new.speaker_id, ''),
        COALESCE(new.transcript, '')
    );
END
"""

TRIGGER_AUDIO_AD = """
CREATE TRIGGER IF NOT EXISTS trg_audio_segments_ad
AFTER DELETE ON audio_segments BEGIN
    DELETE FROM audio_segments_fts WHERE segment_id = old.id;
END
"""


async def _column_names(conn: Any, table: str) -> set[str]:
    """内部辅助：处理columnnames。"""
    rows = (await conn.exec_driver_sql(f"PRAGMA table_info({table})")).fetchall()
    return {str(row[1]) for row in rows}


async def rebuild_note_fts(conn: Any) -> None:
    """处理rebuild笔记FTS5全文检索。"""
    await conn.exec_driver_sql("DELETE FROM note_blocks_fts")
    await conn.exec_driver_sql(
        """
        INSERT INTO note_blocks_fts(block_id, session_id, course_id, title, content_markdown)
        SELECT nb.id, nb.session_id, ls.course_id, COALESCE(nb.title, ''), COALESCE(nb.content_md, '')
        FROM note_blocks nb
        JOIN lecture_sessions ls ON ls.id = nb.session_id
        """
    )


async def rebuild_audio_fts(conn: Any) -> None:
    """处理rebuild课堂录音FTS5全文检索。"""
    await conn.exec_driver_sql("DELETE FROM audio_segments_fts")
    await conn.exec_driver_sql(
        """
        INSERT INTO audio_segments_fts(segment_id, session_id, course_id, speaker_label, transcript)
        SELECT a.id, a.session_id, ls.course_id,
               COALESCE(a.speaker_label, a.speaker_id, ''),
               COALESCE(a.transcript, '')
        FROM audio_segments a
        JOIN lecture_sessions ls ON ls.id = a.session_id
        """
    )


async def ensure_schema() -> dict[str, Any]:
    """确保初始化数据库结构（Idempotent schema upgrade: tables, title column, FTS5, indexes, user_version.）。"""
    settings.ensure_directories()

    async with active_engine().begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        columns = await _column_names(conn, "note_blocks")
        if "title" not in columns:
            await conn.exec_driver_sql(
                "ALTER TABLE note_blocks ADD COLUMN title TEXT NOT NULL DEFAULT ''"
            )

        course_columns = await _column_names(conn, "courses")
        if "discipline_category" not in course_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE courses ADD COLUMN discipline_category VARCHAR(32) DEFAULT 'engineering'"
            )
        if "agent_persona" not in course_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE courses ADD COLUMN agent_persona TEXT"
            )

        telemetry_columns = await _column_names(conn, "api_telemetry")
        if "request_id" not in telemetry_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE api_telemetry ADD COLUMN request_id VARCHAR(64) NOT NULL DEFAULT ''"
            )
        if "cached_tokens" not in telemetry_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE api_telemetry ADD COLUMN cached_tokens INTEGER NOT NULL DEFAULT 0"
            )
        if "error_code" not in telemetry_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE api_telemetry ADD COLUMN error_code VARCHAR(48)"
            )

        session_columns = await _column_names(conn, "lecture_sessions")
        if "session_mode" not in session_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE lecture_sessions ADD COLUMN session_mode VARCHAR(24) NOT NULL DEFAULT 'lecture'"
            )
        if "meeting_transcript" not in session_columns:
            await conn.exec_driver_sql("ALTER TABLE lecture_sessions ADD COLUMN meeting_transcript TEXT")

        audio_columns = await _column_names(conn, "audio_segments")
        if "sha256" not in audio_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE audio_segments ADD COLUMN sha256 VARCHAR(64) NOT NULL DEFAULT ''"
            )
        if "speaker_label" not in audio_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE audio_segments ADD COLUMN speaker_label VARCHAR(64)"
            )
        if "emotion_tag" not in audio_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE audio_segments ADD COLUMN emotion_tag VARCHAR(32)"
            )
        if "asr_engine" not in audio_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE audio_segments ADD COLUMN asr_engine VARCHAR(32) NOT NULL DEFAULT 'dashscope'"
            )
        visual_columns = await _column_names(conn, "visual_snapshots")
        if "sha256" not in visual_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE visual_snapshots ADD COLUMN sha256 VARCHAR(64) NOT NULL DEFAULT ''"
            )

        job_columns = await _column_names(conn, "ingestion_jobs")
        job_alters = {
            "job_type": "VARCHAR(32) NOT NULL DEFAULT 'ppt_parse'",
            "progress_pct": "INTEGER NOT NULL DEFAULT 0",
            "completed_items": "INTEGER NOT NULL DEFAULT 0",
            "total_items": "INTEGER NOT NULL DEFAULT 1",
            "heartbeat_at": "DATETIME",
            "result_json": "TEXT",
            "error_message": "TEXT",
            "retry_of": "VARCHAR(32)",
            "updated_at": "DATETIME",
        }
        for column, ddl in job_alters.items():
            if column not in job_columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE ingestion_jobs ADD COLUMN {column} {ddl}"
                )

        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET status = 'queued' WHERE status = 'pending'"
        )
        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET job_type = COALESCE(NULLIF(job_type, ''), kind, 'ppt_parse')"
        )
        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET progress_pct = 100 "
            "WHERE status = 'succeeded' AND progress_pct < 100"
        )
        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET heartbeat_at = "
            "COALESCE(heartbeat_at, updated_at, created_at)"
        )
        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET total_items = 1 WHERE total_items < 1"
        )
        await conn.exec_driver_sql(
            "UPDATE ingestion_jobs SET updated_at = COALESCE(updated_at, created_at)"
        )

        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_note_blocks_session_created "
            "ON note_blocks(session_id, created_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_courses_created_at ON courses(created_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_api_telemetry_task_created "
            "ON api_telemetry(task, created_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_ingestion_jobs_status_heartbeat "
            "ON ingestion_jobs(status, heartbeat_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_ingestion_jobs_session_created "
            "ON ingestion_jobs(session_id, created_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_idempotency_endpoint_created "
            "ON idempotency_keys(endpoint, created_at)"
        )
        await conn.exec_driver_sql("DROP INDEX IF EXISTS ux_audio_segments_session_sha256")
        for statement in (
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_audio_segments_session_offset_sha256 "
            "ON audio_segments(session_id, start_ms, end_ms, sha256) WHERE sha256 <> ''",
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_visual_snapshots_session_sha256 "
            "ON visual_snapshots(session_id, sha256) WHERE sha256 <> ''",
        ):
            try:
                await conn.exec_driver_sql(statement)
            except OperationalError:
                pass

        rebuilt = False
        try:
            existing_fts_sql = (
                await conn.exec_driver_sql(
                    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'note_blocks_fts'"
                )
            ).scalar()
            if existing_fts_sql and "trigram" not in str(existing_fts_sql).lower():
                await conn.exec_driver_sql("DROP TABLE IF EXISTS note_blocks_fts")
                rebuilt = True
            await conn.exec_driver_sql(FTS_DDL)
            await conn.exec_driver_sql(TRIGGER_AI)
            await conn.exec_driver_sql(TRIGGER_AU)
            await conn.exec_driver_sql(TRIGGER_AD)
            await conn.exec_driver_sql(AUDIO_FTS_DDL)
            await conn.exec_driver_sql(TRIGGER_AUDIO_AI)
            await conn.exec_driver_sql(TRIGGER_AUDIO_AU)
            await conn.exec_driver_sql(TRIGGER_AUDIO_AD)
            _set_fts_available(True)
        except OperationalError:
            _set_fts_available(False)

        if fts_available():
            main_count = int(
                (await conn.exec_driver_sql("SELECT COUNT(*) FROM note_blocks")).scalar() or 0
            )
            fts_count = int(
                (await conn.exec_driver_sql("SELECT COUNT(*) FROM note_blocks_fts")).scalar() or 0
            )
            duplicates = int(
                (
                    await conn.exec_driver_sql(
                        "SELECT COUNT(*) FROM ("
                        "SELECT block_id FROM note_blocks_fts GROUP BY block_id HAVING COUNT(*) > 1)"
                    )
                ).scalar()
                or 0
            )
            if main_count != fts_count or duplicates:
                await rebuild_note_fts(conn)
                rebuilt = True
            audio_main_count = int(
                (await conn.exec_driver_sql("SELECT COUNT(*) FROM audio_segments")).scalar() or 0
            )
            audio_fts_count = int(
                (await conn.exec_driver_sql("SELECT COUNT(*) FROM audio_segments_fts")).scalar() or 0
            )
            if audio_main_count != audio_fts_count:
                await rebuild_audio_fts(conn)

        edge_columns = await _column_names(conn, "knowledge_edges")
        edge_alters = {
            "source_node_id": "VARCHAR(32)",
            "target_node_id": "VARCHAR(32)",
            "weight": "INTEGER NOT NULL DEFAULT 1",
            "updated_at": "DATETIME",
        }
        for column, ddl in edge_alters.items():
            if column not in edge_columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE knowledge_edges ADD COLUMN {column} {ddl}"
                )
        await conn.exec_driver_sql(
            "UPDATE knowledge_edges SET weight = 1 WHERE weight < 1"
        )
        await conn.exec_driver_sql(
            "UPDATE knowledge_edges SET updated_at = COALESCE(updated_at, created_at)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_knowledge_edges_course_relation "
            "ON knowledge_edges(course_id, relation_type)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_note_blocks_session_confidence "
            "ON note_blocks(session_id, confidence_score)"
        )
        duplicate_edges = int(
            (
                await conn.exec_driver_sql(
                    "SELECT COUNT(*) FROM ("
                    "SELECT course_id, source_node_id, target_node_id, relation_type "
                    "FROM knowledge_edges WHERE source_node_id <> '' AND target_node_id <> '' "
                    "GROUP BY course_id, source_node_id, target_node_id, relation_type "
                    "HAVING COUNT(*) > 1)"
                )
            ).scalar()
            or 0
        )
        if not duplicate_edges:
            try:
                await conn.exec_driver_sql(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ux_knowledge_edges_quad "
                    "ON knowledge_edges(course_id, source_node_id, target_node_id, relation_type) "
                    "WHERE source_node_id <> '' AND target_node_id <> ''"
                )
            except OperationalError:
                pass

        sync_columns = await _column_names(conn, "device_sync_states")
        if "active_note_id" not in sync_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE device_sync_states ADD COLUMN active_note_id VARCHAR(32)"
            )
        if "active_view" not in sync_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE device_sync_states ADD COLUMN active_view VARCHAR(24) NOT NULL DEFAULT 'notes'"
            )
        if "last_sync_seq" not in sync_columns:
            await conn.exec_driver_sql(
                "ALTER TABLE device_sync_states ADD COLUMN last_sync_seq INTEGER NOT NULL DEFAULT 0"
            )

        slot_columns = await _column_names(conn, "timetable_slots")
        slot_alters = {
            "semester_id": "VARCHAR(36)",
            "course_hash": "VARCHAR(64) NOT NULL DEFAULT ''",
            "class_name": "VARCHAR(64)",
            "weeks_json": "TEXT NOT NULL DEFAULT '[]'",
            "raw_week_text": "VARCHAR(64)",
            "credits": "FLOAT",
            "source": "VARCHAR(16) NOT NULL DEFAULT 'jw_import'",
        }
        for column, ddl in slot_alters.items():
            if column not in slot_columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE timetable_slots ADD COLUMN {column} {ddl}"
                )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_timetable_slots_semester_source "
            "ON timetable_slots(semester_id, source)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_api_provider_configs_sort_order "
            "ON api_provider_configs(sort_order)"
        )

        cw_columns = await _column_names(conn, "courseware")
        cw_alters = {
            "version_group_id": "VARCHAR(32)",
            "version_number": "INTEGER NOT NULL DEFAULT 1",
            "parent_version_id": "VARCHAR(32)",
        }
        for column, ddl in cw_alters.items():
            if column not in cw_columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE courseware ADD COLUMN {column} {ddl}"
                )
        await conn.exec_driver_sql(
            "UPDATE courseware SET version_group_id = id WHERE version_group_id IS NULL OR version_group_id = ''"
        )
        await conn.exec_driver_sql(
            "UPDATE courseware SET version_number = 1 WHERE version_number IS NULL OR version_number < 1"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_courseware_version_group ON courseware(version_group_id)"
        )

        cur_user_version = int(
            (await conn.exec_driver_sql("PRAGMA user_version")).scalar() or 0
        )
        if cur_user_version < 12:
            import json as _json

            legacy_rows = (
                await conn.exec_driver_sql(
                    "SELECT id, section_times_json FROM user_semesters"
                )
            ).fetchall()
            new_afternoon = {
                5: {"period": 5, "startTime": "13:00", "endTime": "13:45"},
                6: {"period": 6, "startTime": "13:55", "endTime": "14:40"},
                7: {"period": 7, "startTime": "14:50", "endTime": "15:35"},
                8: {"period": 8, "startTime": "15:45", "endTime": "16:30"},
            }
            for sem_id, raw_json in legacy_rows:
                try:
                    items = _json.loads(raw_json or "[]")
                except Exception:
                    continue
                if not isinstance(items, list):
                    continue
                by_p = {
                    int(item.get("period", 0)): item
                    for item in items
                    if isinstance(item, dict)
                }
                if (
                    by_p.get(5, {}).get("startTime") == "13:30"
                    and by_p.get(6, {}).get("startTime") == "14:25"
                    and by_p.get(7, {}).get("startTime") == "15:30"
                    and by_p.get(8, {}).get("startTime") == "16:25"
                ):
                    updated_items = [
                        new_afternoon[int(item.get("period", 0))]
                        if isinstance(item, dict)
                        and int(item.get("period", 0)) in new_afternoon
                        else item
                        for item in items
                    ]
                    await conn.exec_driver_sql(
                        "UPDATE user_semesters SET section_times_json = ? WHERE id = ?",
                        (_json.dumps(updated_items, ensure_ascii=False), sem_id),
                    )

        if cur_user_version < 14:
            import re as _re
            import zlib as _zlib

            palette16 = [
                "#DCEEFF",
                "#D8F5E5",
                "#D6F3FA",
                "#E4F6DF",
                "#E3EBFF",
                "#DCF6F2",
                "#E9F7DA",
                "#DFEEFF",
                "#EDE8FF",
                "#DDF7F7",
                "#FDF1D8",
                "#DCF3FF",
                "#E7F2E8",
                "#E8EAFF",
                "#FAF6D9",
                "#FFE0EB",
            ]
            legacy_hexes = {
                "#2563eb",
                "#4b7bff",
                "#0891b2",
                "#059669",
                "#0d9488",
                "#4f46e5",
                "#7c3aed",
                "#d97706",
                "#db2777",
                "#e11d48",
                "#ffebe3",
                "#fbe9f1",
            }
            slot_rows = (
                await conn.exec_driver_sql(
                    "SELECT id, course_name, color FROM timetable_slots"
                )
            ).fetchall()
            for slot_id, cname, raw_color in slot_rows:
                ck = (raw_color or "").strip().lower()
                if not ck or ck in legacy_hexes:
                    norm_key = _re.sub(r"\s+", "", (cname or "").strip()).lower() or "course"
                    new_color = palette16[_zlib.crc32(norm_key.encode("utf-8")) % len(palette16)]
                    await conn.exec_driver_sql(
                        "UPDATE timetable_slots SET color = ? WHERE id = ?",
                        (new_color, slot_id),
                    )

        course_columns = await _column_names(conn, "courses")
        course_alters = {
            "is_archived": "BOOLEAN NOT NULL DEFAULT 0",
            "archived_at": "DATETIME",
            "archived_semester": "VARCHAR(100)",
        }
        for column, ddl in course_alters.items():
            if column not in course_columns:
                await conn.exec_driver_sql(f"ALTER TABLE courses ADD COLUMN {column} {ddl}")
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_courses_is_archived ON courses(is_archived)"
        )

        sem_columns = await _column_names(conn, "user_semesters")
        sem_alters = {
            "is_archived": "BOOLEAN NOT NULL DEFAULT 0",
            "archived_at": "DATETIME",
        }
        for column, ddl in sem_alters.items():
            if column not in sem_columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE user_semesters ADD COLUMN {column} {ddl}"
                )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_user_semesters_is_archived ON user_semesters(is_archived)"
        )

        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_exam_sprints_exam_date ON exam_sprints(exam_date)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_weekly_digests_week_start ON weekly_digests(week_start)"
        )
        await conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_focus_sessions_ended_at ON focus_sessions(ended_at)"
        )

        await conn.exec_driver_sql("PRAGMA user_version = 18")

    return {
        "tables": len(Base.metadata.tables),
        "ftsAvailable": fts_available(),
        "ftsRebuilt": rebuilt,
        "userVersion": 18,
    }


async def init_db() -> None:
    """初始化数据库（Backward-compatible alias used by older entrypoints/tests.）。"""
    await ensure_schema()


async def dispose_db() -> None:
    """释放数据库。"""
    global _workspace_lock
    for workspace in _workspaces.values():
        await workspace.engine.dispose()
    _workspaces.clear()
    _workspace_lock = asyncio.Lock()
    await engine.dispose()


async def check_database() -> dict[str, Any]:
    """检查database（Live probe with latency, WAL evidence and FTS availability.）。"""
    loop = asyncio.get_running_loop()
    started = loop.time()
    journal_mode = "unknown"
    async with active_engine().connect() as conn:
        await conn.execute(text("SELECT 1"))
        try:
            result = await conn.execute(text("PRAGMA journal_mode"))
            journal_mode = str(result.scalar() or "unknown").lower()
        except Exception:  # pragma: no cover - non-SQLite backends
            journal_mode = "unknown"
    latency_ms = round((loop.time() - started) * 1000, 2)
    return {
        "status": "ok",
        "detail": settings.database_url.split("://", 1)[0],
        "latency_ms": latency_ms,
        "journal_mode": journal_mode,
        "wal_enabled": journal_mode == "wal",
        "fts_available": fts_available(),
    }


# ---------------------------------------------------------------------------
# ChromaDB (vector index)
# ---------------------------------------------------------------------------
_chroma_clients: dict[str, Any] = {}


def get_chroma_client() -> Any:
    """获取Chroma向量库HTTP客户端。"""
    path = str(settings.chroma_path)
    if path not in _chroma_clients:
        import chromadb
        from chromadb.config import Settings as ChromaSettings

        settings.ensure_directories()
        _chroma_clients[path] = chromadb.PersistentClient(
            path=path,
            settings=ChromaSettings(anonymized_telemetry=False),
        )
    return _chroma_clients[path]


def reset_chroma_client() -> None:
    """重置Chroma向量库HTTP客户端。"""
    _chroma_clients.pop(str(settings.chroma_path), None)


def _probe_chroma_sync() -> dict[str, Any]:
    """内部辅助：探测Chroma向量库同步。"""
    client = get_chroma_client()
    heartbeat = client.heartbeat()
    collections = [c.name for c in client.list_collections()]
    return {"heartbeat": heartbeat, "collections": collections}


def fts_available() -> bool:
    """处理FTS5全文检索available（Return True when FTS5 was verified at startup (non-blocking).）。"""
    workspace = _current_workspace()
    return workspace.fts_available if workspace else _fts_available


async def lexical_search(
    conn,
    match_expr: str,
    *,
    course_id: str | None = None,
    session_id: str | None = None,
    limit: int = 20,
) -> list[str]:
    """处理词法检索全局检索（bm25 lexical candidates scoped by FTS UNINDEXED columns.）。"""
    if not match_expr or not match_expr.strip():
        return []
    sql = "SELECT block_id FROM note_blocks_fts WHERE note_blocks_fts MATCH ?"
    params: list[Any] = [match_expr]
    if course_id:
        sql += " AND course_id = ?"
        params.append(course_id)
    if session_id:
        sql += " AND session_id = ?"
        params.append(session_id)
    sql += " ORDER BY bm25(note_blocks_fts) ASC LIMIT ?"
    params.append(max(1, int(limit)))
    try:
        rows = (await conn.exec_driver_sql(sql, tuple(params))).fetchall()
        return [str(row[0]) for row in rows]
    except OperationalError:
        _set_fts_available(False)
        return []


async def lexical_search_audio(
    conn,
    match_expr: str,
    *,
    course_id: str | None = None,
    session_id: str | None = None,
    limit: int = 30,
) -> list[str]:
    """处理词法检索全局检索课堂录音（bm25 lexical candidates over local audio_segments_fts (trigram).）。"""
    if not match_expr or not match_expr.strip():
        return []
    sql = "SELECT segment_id FROM audio_segments_fts WHERE audio_segments_fts MATCH ?"
    params: list[Any] = [match_expr]
    if course_id:
        sql += " AND course_id = ?"
        params.append(course_id)
    if session_id:
        sql += " AND session_id = ?"
        params.append(session_id)
    sql += " ORDER BY bm25(audio_segments_fts) ASC LIMIT ?"
    params.append(max(1, int(limit)))
    try:
        rows = (await conn.exec_driver_sql(sql, tuple(params))).fetchall()
        return [str(row[0]) for row in rows]
    except OperationalError:
        return []


async def check_chromadb(timeout_s: float = 20.0) -> dict[str, Any]:
    """检查chromadb。"""
    import time

    started = time.perf_counter()
    try:
        info = await asyncio.wait_for(asyncio.to_thread(_probe_chroma_sync), timeout=timeout_s)
        return {
            "status": "ok",
            "detail": f"persistent client, {len(info['collections'])} collection(s)",
            "collections": info["collections"],
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
        }
    except asyncio.TimeoutError:
        return {
            "status": "error",
            "detail": f"ChromaDB probe timed out after {timeout_s:.0f}s",
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
        }
    except Exception as exc:  # pragma: no cover - environment dependent
        return {
            "status": "error",
            "detail": f"{type(exc).__name__}: {str(exc)[:300]}",
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
        }
