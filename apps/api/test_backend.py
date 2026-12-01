"""ScholarPulse flat backend test suite.

Groups:
- ``harness``: Phase 0 baseline + translated regression semantics.
- ``architecture``: Phase 1 flat-layout, FTS5, query-budget and error gates.
"""

from __future__ import annotations

import ast
import asyncio
import hashlib
import io
import json
import logging
import math
import os
import re
import shutil
import sys
import tempfile
import uuid
import wave
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import event, func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

API_DIR = Path(__file__).resolve().parent
REPO_ROOT = API_DIR.parents[1]
_TMP_ROOT = Path(tempfile.mkdtemp(prefix="scholarpulse-harness-"))
_HARNESS_DB = _TMP_ROOT / "harness.db"

os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_HARNESS_DB.as_posix()}"
os.environ["CHROMA_DIR"] = str(_TMP_ROOT / "chroma")
os.environ["UPLOAD_DIR"] = str(_TMP_ROOT / "storage")
os.environ["CHROMA_PERSIST_DIR"] = ""
os.environ["STORAGE_DIR"] = ""
os.environ["DEEPSEEK_API_KEY"] = ""
os.environ["DASHSCOPE_API_KEY"] = ""
os.environ["ANONYMIZED_TELEMETRY"] = "False"
os.environ["ALLOW_LEGACY_ACCESS"] = "True"

if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

import intelligence as intelligence_module  # noqa: E402
import routes as routes_module  # noqa: E402
from config import (  # noqa: E402
    CircuitOpenError,
    ConfigurationError,
    InvalidMediaError,
    ModelOutputError,
    StreamInterruptedError,
    UpstreamRateLimitError,
    safe_storage_path,
    settings,
)
from database import (  # noqa: E402
    ApiTelemetry,
    AsyncSessionLocal,
    AudioSegment,
    Base,
    CorrectionLog,
    Course,
    DoubtMarker,
    AuditRecord,
    EvidenceLink,
    IdempotencyKey,
    IngestionJob,
    KnowledgeNode,
    KnowledgeEdge,
    LectureSession,
    NoteBlock,
    VisualSnapshot,
    engine,
    ensure_schema,
)
from gateway import (  # noqa: E402
    ChatResult,
    CircuitBreaker,
    LiveAsrSession,
    RerankHit,
    RetryPolicy,
    StreamChunk,
    VisionPayload,
    _normalize_boxes,
    breakers,
    extract_json_object,
    generate_structured,
    model_router,
    record_telemetry,
    stream_events,
    transcribe_local_file,
)
from intelligence import (  # noqa: E402
    AlignmentReport,
    NoteDraft,
    NoteSynthesisResult,
    RagDraft,
    SessionContext,
    compile_session,
    correct_note_block,
    evaluate_derivation,
    reset_collection,
    answer_question,
    build_evidence,
    get_collection,
    upsert_note,
)
from jobs_and_sync import (  # noqa: E402
    job_runner,
    progress_bus,
    sweep_zombies,
    sync_hub,
)
from main import app  # noqa: E402

PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000a49444154789c6360000002000154a24f6d0000000049454e44ae426082"
)


async def _architecture_boom() -> dict:
    """内部辅助：处理architectureboom。"""
    raise RuntimeError("Traceback SELECT /private/absolute/path")


app.add_api_route("/__architecture_boom", _architecture_boom, methods=["GET"])


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module", autouse=True)
def harness_cleanup():
    """测试夹具：处理harness清理。"""
    yield
    shutil.rmtree(_TMP_ROOT, ignore_errors=True)


@pytest_asyncio.fixture
async def app_client():
    """处理FastAPI应用HTTP客户端。"""
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            yield client


@pytest.fixture
def query_counter():
    """测试夹具：查询counter。"""
    statements: list[str] = []

    def before(conn, cursor, statement, parameters, context, executemany):
        """处理before。"""
        statements.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", before)
    try:
        yield statements
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", before)


async def _seed_sessions(count: int, *, code_prefix: str = "ARCH") -> str:
    """内部辅助：处理seed课堂实录列表。"""
    async with AsyncSessionLocal() as db:
        course = Course(name=f"架构课程 {uuid.uuid4().hex[:6]}", code=f"{code_prefix}-{uuid.uuid4().hex[:6]}")
        db.add(course)
        await db.flush()
        for index in range(count):
            lecture = LectureSession(
                course_id=course.id,
                title=f"架构课堂 {index}",
                device_origin="phone",
            )
            db.add(lecture)
            await db.flush()
            db.add_all(
                [
                    AudioSegment(
                        session_id=lecture.id, start_ms=0, end_ms=6000, transcript="甲", confidence=0.9
                    ),
                    AudioSegment(
                        session_id=lecture.id,
                        start_ms=6000,
                        end_ms=12000,
                        transcript="乙",
                        confidence=0.9,
                    ),
                    VisualSnapshot(
                        session_id=lecture.id,
                        captured_at_ms=3000,
                        image_url="/media/arch.png",
                        parsed_markdown="板书",
                        confidence=0.9,
                    ),
                    NoteBlock(
                        session_id=lecture.id,
                        content_md="知识点一",
                        confidence_score=0.9,
                        needs_review=False,
                    ),
                    NoteBlock(
                        session_id=lecture.id,
                        content_md="知识点二",
                        confidence_score=0.8,
                        needs_review=True,
                    ),
                    NoteBlock(
                        session_id=lecture.id,
                        content_md="知识点三",
                        confidence_score=0.7,
                        needs_review=False,
                    ),
                ]
            )
        await db.commit()
        return course.id


@pytest_asyncio.fixture
async def db(tmp_path):
    """处理数据库。"""
    url = f"sqlite+aiosqlite:///{(tmp_path / 'unit.db').as_posix()}"
    unit_engine = create_async_engine(url)
    async with unit_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    Session = async_sessionmaker(unit_engine, expire_on_commit=False)
    async with Session() as session:
        yield session
    await unit_engine.dispose()


@pytest.fixture(autouse=True)
def clean_vector_store():
    """测试夹具：清理向量检索store。"""
    try:
        reset_collection()
    except Exception:
        pass
    yield
    try:
        reset_collection()
    except Exception:
        pass


@pytest.fixture(autouse=True)
def reset_circuit_breakers():
    """测试夹具：重置熔断器breakers。"""
    breakers.reset()
    yield
    breakers.reset()


class FakeClock:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self.value = 1000.0

    def __call__(self) -> float:
        """实现可调用对象入口，拦截并处理调用流程。"""
        return self.value

    def advance(self, seconds: float) -> None:
        """处理advance。"""
        self.value += seconds


class FakeRequest:
    def __init__(self, disconnected: bool = False) -> None:
        """初始化实例状态与内部属性。"""
        self.disconnected = disconnected

    async def is_disconnected(self) -> bool:
        """判断是否disconnected。"""
        return self.disconnected


async def _scripted_stream(*args, **kwargs):
    """内部辅助：处理scripted流式通道。"""
    yield {"type": "thinking", "delta": "先定位证据"}
    yield {"type": "token", "delta": "梯度"}
    yield {"type": "token", "delta": "下降"}
    yield {
        "type": "done",
        "usage": {"promptTokens": 3, "completionTokens": 2, "cachedTokens": 1},
        "latencyMs": 4.0,
    }


def _wav_bytes(seconds: float = 0.25) -> bytes:
    """内部辅助：处理wavbytes。"""
    stream = io.BytesIO()
    with wave.open(stream, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(16000)
        handle.writeframes(b"\x00\x00" * int(16000 * seconds))
    return stream.getvalue()


async def _seed_lecture(db) -> tuple:
    """内部辅助：处理seed课堂。"""
    from datetime import datetime, timezone

    course = Course(name="高等数学", code="MATH-201", term="2026 秋")
    db.add(course)
    await db.flush()

    lecture = LectureSession(
        course_id=course.id,
        title="梯度下降与偏导数",
        started_at=datetime.now(timezone.utc),
        device_origin="phone",
    )
    db.add(lecture)
    await db.flush()

    audio1 = AudioSegment(
        session_id=lecture.id,
        start_ms=0,
        end_ms=6000,
        transcript="梯度下降沿着负梯度方向更新参数",
        confidence=0.94,
        audio_url="/media/demo/a1.wav",
    )
    audio2 = AudioSegment(
        session_id=lecture.id,
        start_ms=6000,
        end_ms=12000,
        transcript="对损失函数求偏导得到梯度",
        confidence=0.91,
        audio_url="/media/demo/a2.wav",
    )
    board = VisualSnapshot(
        session_id=lecture.id,
        captured_at_ms=15000,
        image_url="/media/demo/board.png",
        source_type="board",
        parsed_markdown="**梯度** 的方向与偏导数",
        latex_blocks=["\\nabla L"],
        bounding_boxes=[
            {"index": 0, "label": "formula", "x": 0.1, "y": 0.2, "width": 0.3, "height": 0.1}
        ],
        confidence=0.9,
        low_confidence_spans=[],
    )
    ppt = VisualSnapshot(
        session_id=lecture.id,
        captured_at_ms=20000,
        image_url="/media/demo/slide-3.png",
        source_type="ppt",
        parsed_markdown="梯度更新规则",
        latex_blocks=["w := w - \\eta \\nabla L"],
        bounding_boxes=[
            {"index": 0, "label": "slide-formula", "x": 0.2, "y": 0.3, "width": 0.5, "height": 0.1}
        ],
        confidence=0.9,
        ppt_page_num=3,
        low_confidence_spans=[],
    )
    marker = DoubtMarker(
        session_id=lecture.id, at_ms=3000, label="为什么取负梯度？", note="符号方向"
    )
    db.add_all([audio1, audio2, board, ppt, marker])
    await db.commit()
    return course, lecture, audio1, audio2, board, ppt, marker


async def fake_embed(texts: list[str]) -> list[list[float]]:
    """构造模拟对象向量化嵌入。"""
    vectors: list[list[float]] = []
    for item in texts:
        vector = [0.0] * 64
        chars = re.findall(r"[\u4e00-\u9fff]", item)
        tokens = ["".join(chars[i : i + 2]) for i in range(max(0, len(chars) - 1))]
        tokens += re.findall(r"[A-Za-z][A-Za-z0-9_]{1,20}", item)
        for token in tokens:
            index = int(hashlib.md5(token.encode("utf-8")).hexdigest(), 16) % 64
            vector[index] += 1.0
        norm = math.sqrt(sum(value * value for value in vector)) or 1.0
        vectors.append([value / norm for value in vector])
    return vectors


async def fake_synthesizer(context: SessionContext) -> NoteSynthesisResult:
    """构造模拟对象synthesizer。"""
    audio_ids = [item["id"] for item in context.audio_segments]
    visual_ids = [item["id"] for item in context.snapshots]
    return NoteSynthesisResult(
        blocks=[
            NoteDraft(
                content_md="**梯度**：损失函数上升最快的方向，反方向用于更新。",
                block_type="concept",
                confidence=0.95,
                audio_segment_ids=audio_ids[:1],
                snapshot_ids=visual_ids[:1],
            ),
            NoteDraft(
                content_md="**梯度** 与 **偏导数**：$$\\nabla L = (\\partial L/\\partial w)$$",
                block_type="formula",
                confidence=0.93,
                audio_segment_ids=audio_ids[1:2],
                snapshot_ids=visual_ids[1:2],
            ),
        ],
        model="test-synthesizer",
        latency_ms=1.0,
    )


async def fake_answerer(question: str, evidence, course_name: str = "") -> RagDraft:
    """构造模拟对象answerer。"""
    markers = " ".join(f"[{item.evidence_id}]" for item in evidence)
    return RagDraft(
        answer_md=f"根据课堂证据，梯度下降沿负梯度方向更新参数。{markers}",
        cited_ids=[item.evidence_id for item in evidence],
        model="test-answerer",
        latency_ms=2.0,
    )


# ---------------------------------------------------------------------------
# Harness: Phase 0 baseline
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_harness_health_v1_returns_200(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、健康状态、v1、returns、200 的核心逻辑与接口契约。"""
    response = await app_client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] in {"ok", "degraded"}
    assert settings.database_url.endswith("harness.db")


@pytest.mark.asyncio
async def test_harness_dual_prefix_fields_identical(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、dual、prefix、fields、identical 的核心逻辑与接口契约。"""
    v1 = (await app_client.get("/api/v1/health")).json()
    legacy = (await app_client.get("/api/health")).json()
    assert set(v1) == set(legacy)
    assert set(v1["components"]) == set(legacy["components"])
    assert set(v1["components"]["database"]) == set(legacy["components"]["database"])
    assert set(v1["components"]["chromadb"]) == set(legacy["components"]["chromadb"])
    assert set(v1["components"]["modelKeys"]) == set(legacy["components"]["modelKeys"])


@pytest.mark.asyncio
async def test_harness_database_uses_wal_file(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、database、uses、wal、文件 的核心逻辑与接口契约。"""
    payload = (await app_client.get("/api/v1/health")).json()
    database = payload["components"]["database"]
    assert database["status"] == "ok"
    assert database["journalMode"] == "wal"
    assert database["walEnabled"] is True
    assert _HARNESS_DB.exists()


@pytest.mark.asyncio
async def test_harness_contracts_and_env_baseline(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、contracts、and、env、baseline 的核心逻辑与接口契约。"""
    contracts = (REPO_ROOT / "packages" / "shared" / "contracts.ts").read_text(encoding="utf-8")
    env_text = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")

    entities = [
        "Course",
        "LectureSession",
        "AudioSegment",
        "VisualSnapshot",
        "NoteBlock",
        "EvidenceLink",
        "CorrectionLog",
        "KnowledgeNode",
        "KnowledgeEdge",
        "IngestionJob",
        "ApiTelemetry",
    ]
    for name in entities:
        assert re.search(rf"export interface {name}\b", contracts), name

    for symbol in ("ProblemDetail", "SseEvent", "SyncMessage"):
        assert re.search(rf"export (interface|type) {symbol}\b", contracts), symbol

    for event_type in ("thinking", "token", "citation", "warning", "progress", "error", "done"):
        assert f'type: "{event_type}"' in contracts, event_type

    for name in (
        "AsrStartedMessage",
        "AsrSentenceMessage",
        "AsrCompleteMessage",
        "AsrErrorMessage",
        "SyncHelloMessage",
        "SyncPongMessage",
        "SyncStateMessage",
        "SyncNoteSyncedMessage",
        "SyncNotesUpdatedMessage",
        "SyncJobProgressMessage",
    ):
        assert re.search(rf"export interface {name}\b", contracts), name

    for key in (
        "DEEPSEEK_API_KEY",
        "DASHSCOPE_API_KEY",
        "DATABASE_URL",
        "CHROMA_DIR",
        "UPLOAD_DIR",
        "NEXT_PUBLIC_API_BASE_URL",
    ):
        assert re.search(rf"^{key}=", env_text, re.MULTILINE), key

    for model_id in (
        "deepseek-v4-pro",
        "deepseek-flash",
        "qwen-vl-max-latest",
        "paraformer-realtime-v2",
        "paraformer-v2",
        "text-embedding-v3",
        "gte-rerank-v2",
    ):
        assert model_id in env_text, model_id

    raw = (await app_client.get("/api/v1/health")).text
    assert "sk-" not in raw


# ---------------------------------------------------------------------------
# Harness: translated health/config semantics
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_harness_health_legacy_returns_200(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、健康状态、旧版兼容、returns、200 的核心逻辑与接口契约。"""
    response = await app_client.get("/api/health")
    assert response.status_code == 200


@pytest.mark.asyncio
async def test_harness_health_components_camel_case(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、健康状态、components、camel、case 的核心逻辑与接口契约。"""
    data = (await app_client.get("/api/health")).json()
    assert data["status"] in {"ok", "degraded"}
    assert data["app"] == "ScholarPulse API"
    assert "timestamp" in data
    components = data["components"]
    assert components["database"]["status"] == "ok"
    assert components["database"]["latencyMs"] is not None
    assert components["database"]["journalMode"] == "wal"
    assert components["database"]["walEnabled"] is True
    assert components["chromadb"]["status"] in {"ok", "error"}
    assert "latencyMs" in components["chromadb"]
    keys = components["modelKeys"]
    assert isinstance(keys["deepseek"]["configured"], bool)
    assert isinstance(keys["dashscope"]["configured"], bool)
    assert keys["deepseek"]["reasoningModel"] == "deepseek-v4-pro"
    assert keys["deepseek"]["fastModel"] == "deepseek-flash"
    assert keys["dashscope"]["asrRealtimeModel"] == "paraformer-realtime-v2"


@pytest.mark.asyncio
async def test_harness_health_no_secret_leak(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、健康状态、no、secret、leak 的核心逻辑与接口契约。"""
    raw = (await app_client.get("/api/health")).text
    assert "sk-" not in raw
    assert "DASHSCOPE_API_KEY=" not in raw


@pytest.mark.asyncio
async def test_harness_health_degraded_warnings(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、健康状态、degraded、warnings 的核心逻辑与接口契约。"""
    data = (await app_client.get("/api/health")).json()
    if not data["components"]["modelKeys"]["deepseek"]["configured"]:
        assert any("DEEPSEEK_API_KEY" in warning for warning in data["warnings"])


@pytest.mark.asyncio
async def test_harness_config_status_contract(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、配置、状态、contract 的核心逻辑与接口契约。"""
    response = await app_client.get("/api/config/status")
    assert response.status_code == 200
    data = response.json()
    assert "deepseekConfigured" in data
    assert "dashscopeConfigured" in data
    assert 0 < data["lowConfidenceThreshold"] < 1
    assert data["models"]["rerank"] == "gte-rerank-v2"


@pytest.mark.asyncio
async def test_harness_root_points_to_v1_health(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、root、points、to、v1、健康状态 的核心逻辑与接口契约。"""
    response = await app_client.get("/")
    assert response.status_code == 200
    assert response.json()["health"] == "/api/v1/health"


# ---------------------------------------------------------------------------
# Harness: translated ingestion semantics
# ---------------------------------------------------------------------------
@pytest_asyncio.fixture
async def lecture(app_client: httpx.AsyncClient):
    """处理课堂。"""
    course = (
        await app_client.post("/api/courses", json={"name": "Phase2 契约课程", "code": "PH2-101"})
    ).json()
    assert course["name"] == "Phase2 契约课程"
    created = (
        await app_client.post(
            "/api/sessions",
            json={"courseId": course["id"], "title": "Phase2 契约课堂", "deviceOrigin": "phone"},
        )
    ).json()
    assert created["courseName"] == "Phase2 契约课程"
    return created


@pytest.mark.asyncio
async def test_harness_session_summary_defaults(app_client: httpx.AsyncClient, lecture) -> None:
    """测试用例：验证 harness、课堂实录、汇总概览、defaults 的核心逻辑与接口契约。"""
    data = (await app_client.get(f"/api/sessions/{lecture['id']}")).json()
    assert data["audioSegmentCount"] == 0
    assert data["visualSnapshotCount"] == 0
    assert data["noteBlockCount"] == 0
    assert data["durationMs"] == 0


@pytest.mark.asyncio
async def test_harness_doubt_marker_persists(app_client: httpx.AsyncClient, lecture) -> None:
    """测试用例：验证 harness、课堂疑问点、标记点、persists 的核心逻辑与接口契约。"""
    response = await app_client.post(
        f"/api/sessions/{lecture['id']}/doubt-marker",
        json={"atMs": 42000, "label": "梯度方向没听懂", "note": "第 2 步符号"},
    )
    assert response.status_code == 201
    marker = response.json()
    assert marker["atMs"] == 42000
    assert marker["resolved"] is False

    listed = (await app_client.get(f"/api/sessions/{lecture['id']}/doubt-markers")).json()
    assert len(listed) == 1
    assert listed[0]["id"] == marker["id"]


@pytest.mark.asyncio
async def test_harness_audio_remains_playable_without_transcription_key(app_client: httpx.AsyncClient, lecture) -> None:
    """测试用例：验证 harness、课堂录音、remains、playable、without、transcription、密钥 的核心逻辑与接口契约。"""
    response = await app_client.post(
        f"/api/sessions/{lecture['id']}/audio-chunk",
        files={"audio": ("lecture.wav", _wav_bytes(), "audio/wav")},
        data={"start_ms": "0", "end_ms": "250"},
    )
    assert response.status_code == 200
    clip = response.json()["segment"]
    assert clip["asrEngine"] == "stored_audio"
    response = await app_client.get(clip["audioUrl"], headers={"Range": "bytes=0-11"})
    assert response.status_code == 206 and response.content.startswith(b"RIFF")


@pytest.mark.asyncio
async def test_harness_snapshot_requires_key(app_client: httpx.AsyncClient, lecture) -> None:
    """测试用例：验证 harness、板书抓拍、requires、密钥 的核心逻辑与接口契约。"""
    response = await app_client.post(
        f"/api/sessions/{lecture['id']}/snapshot",
        files={"image": ("board.png", PNG_1PX, "image/png")},
        data={"captured_at_ms": "12000", "source_type": "board"},
    )
    assert response.status_code == 503
    body = response.json()["error"]
    assert "DASHSCOPE_API_KEY" in (body["message"] + (body["hint"] or ""))


@pytest.mark.asyncio
async def test_harness_unknown_session_404(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 harness、unknown、课堂实录、404 的核心逻辑与接口契约。"""
    response = await app_client.get("/api/sessions/does-not-exist")
    assert response.status_code == 404
    payload = response.json()
    assert payload["error"]["code"] == "not_found"
    assert payload["requestId"]


@pytest.mark.asyncio
async def test_harness_invalid_audio_window(app_client: httpx.AsyncClient, lecture) -> None:
    """测试用例：验证 harness、invalid、课堂录音、window 的核心逻辑与接口契约。"""
    response = await app_client.post(
        f"/api/sessions/{lecture['id']}/audio-chunk",
        files={"audio": ("lecture.wav", _wav_bytes(), "audio/wav")},
        data={"start_ms": "5000", "end_ms": "1000"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


# ---------------------------------------------------------------------------
# Harness: gateway pure functions and loud failures
# ---------------------------------------------------------------------------
def test_harness_extract_json_from_markdown_fence() -> None:
    """测试用例：验证 harness、提取、JSON数据、from、Markdown文档、fence 的核心逻辑与接口契约。"""
    raw = '```json\n{"markdown":"$$x^2$$","latex_formulas":["x^2"]}\n```'
    parsed = extract_json_object(raw)
    assert parsed["latex_formulas"] == ["x^2"]


def test_harness_extract_json_with_surrounding_prose() -> None:
    """测试用例：验证 harness、提取、JSON数据、with、surrounding、prose 的核心逻辑与接口契约。"""
    raw = '这是解析结果：\n{"markdown":"梯度","overall_confidence":0.8}\n以上。'
    parsed = extract_json_object(raw)
    assert parsed["overall_confidence"] == 0.8


def test_harness_extract_json_rejects_non_json() -> None:
    """测试用例：验证 harness、提取、JSON数据、rejects、non 的核心逻辑与接口契约。"""
    with pytest.raises(ModelOutputError):
        extract_json_object("抱歉，我无法识别这张图片。")


def test_harness_normalize_boxes_clamps_and_drops_empty() -> None:
    """测试用例：验证 harness、规范化、boxes、clamps、and、drops、empty 的核心逻辑与接口契约。"""
    boxes = _normalize_boxes(
        [
            {"label": "formula", "x": -0.2, "y": 0.3, "width": 0.5, "height": 1.4},
            {"label": "empty", "x": 0.1, "y": 0.1, "width": 0, "height": 0},
        ]
    )
    assert len(boxes) == 1
    assert boxes[0]["x"] == 0.0
    assert boxes[0]["height"] == 1.0


def test_harness_vision_payload_rejects_out_of_range_confidence() -> None:
    """测试用例：验证 harness、vision、请求载荷、rejects、输出模型、of、range 的核心逻辑与接口契约。"""
    with pytest.raises(ValidationError):
        VisionPayload(markdown="x", overall_confidence=1.4)


@pytest.mark.asyncio
async def test_harness_deepseek_missing_key_fails_loudly(monkeypatch) -> None:
    """测试用例：验证 harness、deepseek、missing、密钥、fails、loudly 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "deepseek_api_key", None)
    monkeypatch.setattr(model_router, "_deepseek", None)
    with pytest.raises(ConfigurationError) as excinfo:
        await model_router.chat(
            task="test.missing_key",
            messages=[{"role": "user", "content": "ping"}],
        )
    assert "DEEPSEEK_API_KEY" in str(excinfo.value)


@pytest.mark.asyncio
async def test_harness_dashscope_missing_key_fails_loudly(monkeypatch) -> None:
    """测试用例：验证 harness、dashscope、missing、密钥、fails、loudly 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "dashscope_api_key", None)
    monkeypatch.setattr(model_router, "_dashscope", None)
    with pytest.raises(ConfigurationError) as excinfo:
        await model_router.vision_parse(b"\x89PNG fake", mime_type="image/png")
    assert "DASHSCOPE_API_KEY" in str(excinfo.value)


@pytest.mark.asyncio
async def test_harness_asr_without_key_marks_audio_as_untranscribed(monkeypatch, tmp_path) -> None:
    """测试用例：验证 harness、语音识别、without、密钥、marks、课堂录音、as 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "dashscope_api_key", None)
    sample = tmp_path / "empty.wav"
    sample.write_bytes(b"RIFF0000WAVE")
    result = await transcribe_local_file(sample)
    assert result.engine == "stored_audio" and result.sentences == []


@pytest.mark.skipif(
    os.environ.get("RUN_REAL_MODEL_TESTS") != "1",
    reason="Set RUN_REAL_MODEL_TESTS=1 with valid DEEPSEEK/DASHSCOPE keys to run real-model checks.",
)
@pytest.mark.asyncio
async def test_harness_real_audio_transcription_produces_timestamps() -> None:
    """测试用例：验证 harness、real、课堂录音、transcription、produces、timestamps 的核心逻辑与接口契约。"""
    audio = REPO_ROOT / "docs" / "benchmarks" / "assets" / "lecture_10s.wav"
    if not audio.exists():
        pytest.skip(f"Missing real 10s audio sample at {audio}")
    result = await transcribe_local_file(audio)
    assert result.transcript.strip()
    assert result.words


@pytest.mark.skipif(
    os.environ.get("RUN_REAL_MODEL_TESTS") != "1",
    reason="Set RUN_REAL_MODEL_TESTS=1 with valid DEEPSEEK/DASHSCOPE keys to run real-model checks.",
)
@pytest.mark.asyncio
async def test_harness_real_chalkboard_image_returns_latex() -> None:
    """测试用例：验证 harness、real、chalkboard、图像、returns、LaTeX公式 的核心逻辑与接口契约。"""
    image = REPO_ROOT / "docs" / "benchmarks" / "assets" / "chalkboard_formula.png"
    if not image.exists():
        pytest.skip(f"Missing real chalkboard photo at {image}")
    result = await model_router.vision_parse(image.read_bytes(), mime_type="image/png")
    assert result.payload.markdown.strip()
    assert result.payload.latex_formulas


# ---------------------------------------------------------------------------
# Harness: alignment, correction and RAG
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_harness_alignment_binds_every_note_to_evidence(db) -> None:
    """测试用例：验证 harness、alignment、binds、every、笔记、to、证据链 的核心逻辑与接口契约。"""
    course, lecture_row, audio1, audio2, board, ppt, marker = await _seed_lecture(db)
    report = await compile_session(lecture_row.id, db, synthesizer=fake_synthesizer)
    assert report.note_blocks_created == 3
    assert report.evidence_links_created >= 3

    blocks = list(
        (await db.execute(select(NoteBlock).where(NoteBlock.session_id == lecture_row.id)))
        .scalars()
        .all()
    )
    assert blocks
    for block in blocks:
        link_count = await db.scalar(
            select(func.count())
            .select_from(EvidenceLink)
            .where(EvidenceLink.note_block_id == block.id)
        )
        assert link_count and link_count >= 1

    concept = next(block for block in blocks if block.block_type == "concept")
    links = list(
        (await db.execute(select(EvidenceLink).where(EvidenceLink.note_block_id == concept.id)))
        .scalars()
        .all()
    )
    audio_link = next(link for link in links if link.audio_segment_id == audio1.id)
    assert audio_link.audio_start_ms == 0
    assert audio_link.audio_end_ms == 6000
    visual_link = next(link for link in links if link.visual_snapshot_id == board.id)
    assert visual_link.bbox_json and "formula" in visual_link.bbox_json

    marker_blocks = [block for block in blocks if block.source == "marker"]
    assert len(marker_blocks) == 1
    assert marker_blocks[0].block_type == "doubt"
    assert marker_blocks[0].needs_review is True

    formula = next(block for block in blocks if block.block_type == "formula")
    formula_links = list(
        (await db.execute(select(EvidenceLink).where(EvidenceLink.note_block_id == formula.id)))
        .scalars()
        .all()
    )
    assert any(link.ppt_page_num == 3 for link in formula_links)
    assert any(link.visual_snapshot_id == ppt.id for link in formula_links)


@pytest.mark.asyncio
async def test_harness_correction_logs_reembeds_and_updates_edges(db) -> None:
    """测试用例：验证 harness、纠偏记录、logs、reembeds、and、updates、知识关系边列表 的核心逻辑与接口契约。"""
    course, lecture_row, *_ = await _seed_lecture(db)
    await compile_session(lecture_row.id, db, synthesizer=fake_synthesizer)

    blocks = list(
        (
            await db.execute(
                select(NoteBlock)
                .where(NoteBlock.session_id == lecture_row.id)
                .order_by(NoteBlock.order_index.asc())
            )
        )
        .scalars()
        .all()
    )
    target = blocks[0]
    original = target.content_md

    result = await correct_note_block(
        target.id,
        corrected_text="**梯度**：损失函数上升最快的方向（人工已核对）。",
        error_type="formula",
        db=db,
        embedder=fake_embed,
    )
    assert result.reembedded is True
    assert result.knowledge_edges_updated >= 1

    await db.refresh(target)
    assert target.user_verified is True
    assert target.needs_review is False
    assert target.content_md.startswith("**梯度**")

    log = await db.scalar(select(CorrectionLog).where(CorrectionLog.note_block_id == target.id))
    assert log is not None
    assert log.original_text == original
    assert log.error_type == "formula"

    edge_count = await db.scalar(select(func.count()).select_from(KnowledgeEdge))
    assert edge_count and edge_count >= 1

    collection = get_collection()
    assert collection.count() >= 1


@pytest.mark.asyncio
async def test_harness_rag_returns_citations_resolving_to_real_rows(db) -> None:
    """测试用例：验证 harness、rag、returns、引文列表、resolving、to、real 的核心逻辑与接口契约。"""
    course, lecture_row, *_ = await _seed_lecture(db)
    await compile_session(lecture_row.id, db, synthesizer=fake_synthesizer)

    blocks = list(
        (await db.execute(select(NoteBlock).where(NoteBlock.session_id == lecture_row.id)))
        .scalars()
        .all()
    )
    for block in blocks:
        await upsert_note(block, lecture_row, embedder=fake_embed)

    answer = await answer_question(
        db,
        question="梯度下降的更新方向是什么？",
        course_id=course.id,
        top_k=5,
        embedder=fake_embed,
        answerer=fake_answerer,
    )
    assert answer.answer_md
    assert "[Evidence:" in answer.answer_md
    assert answer.citations
    assert answer.retrieved_note_ids
    assert answer.model == "test-answerer"

    for citation in answer.citations:
        link = await db.get(EvidenceLink, citation.evidence_link_id)
        assert link is not None
        block = await db.get(NoteBlock, citation.note_block_id)
        assert block is not None
        assert citation.session_id == lecture_row.id
        assert citation.label.startswith("Evidence: ")
        if link.audio_segment_id:
            segment = await db.get(AudioSegment, link.audio_segment_id)
            assert segment is not None
            assert citation.audio_start_ms == segment.start_ms
            assert citation.audio_end_ms == segment.end_ms
    assert any(citation.ppt_page_num == 3 for citation in answer.citations)


@pytest.mark.asyncio
async def test_harness_rag_rejects_answers_without_evidence(db) -> None:
    """测试用例：验证 harness、rag、rejects、answers、without、证据链 的核心逻辑与接口契约。"""
    course, lecture_row, *_ = await _seed_lecture(db)
    await compile_session(lecture_row.id, db, synthesizer=fake_synthesizer)

    blocks = list(
        (await db.execute(select(NoteBlock).where(NoteBlock.session_id == lecture_row.id)))
        .scalars()
        .all()
    )
    for block in blocks:
        await upsert_note(block, lecture_row, embedder=fake_embed)

    async def uncited_answerer(question: str, evidence, course_name: str = "") -> RagDraft:
        """处理uncitedanswerer。"""
        return RagDraft(answer_md="没有引用的回答。", cited_ids=[], model="bad", latency_ms=1.0)

    with pytest.raises(Exception) as excinfo:
        await answer_question(
            db,
            question="梯度是什么？",
            course_id=course.id,
            embedder=fake_embed,
            answerer=uncited_answerer,
        )
    assert "证据" in str(excinfo.value) or "evidence" in str(excinfo.value).lower()


# ---------------------------------------------------------------------------
# Architecture: Phase 1 gates (14 cases)
# ---------------------------------------------------------------------------
def test_architecture_flat_file_budget() -> None:
    """测试用例：验证 architecture、flat、文件、月度预算 的核心逻辑与接口契约。"""
    files = sorted(path.name for path in API_DIR.glob("*.py"))
    assert len(files) == 11, files
    assert set(files) == {
        "config.py",
        "auth.py",
        "database.py",
        "schemas.py",
        "gateway.py",
        "jobs_and_sync.py",
        "intelligence.py",
        "routes.py",
        "main.py",
        "math_typeset.py",
        "test_backend.py",
    }
    source = Path(__file__).read_text(encoding="utf-8")
    tree = ast.parse(source)
    architecture_tests = [
        node
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and node.name.startswith("test_architecture_")
    ]
    assert len(architecture_tests) >= 14
    for function in architecture_tests:
        decorators = " ".join(ast.unparse(item) for item in function.decorator_list)
        assert "skip" not in decorators, function.name
        assert "xfail" not in decorators, function.name
        for node in ast.walk(function):
            if (
                isinstance(node, ast.Assert)
                and isinstance(node.test, ast.Constant)
                and node.test.value is True
            ):
                pytest.fail(f"placeholder assertion in {function.name}")


def test_architecture_no_nested_packages() -> None:
    """测试用例：验证 architecture、no、nested、packages 的核心逻辑与接口契约。"""
    assert not list(API_DIR.rglob("__init__.py"))
    assert not (API_DIR / "app").exists()
    assert not (API_DIR / "tests").exists()


def test_architecture_import_dag_acyclic() -> None:
    """测试用例：验证 architecture、导入、dag、acyclic 的核心逻辑与接口契约。"""
    order = {
        "config": 0,
        "database": 1,
        "schemas": 2,
        "gateway": 3,
        "jobs_and_sync": 4,
        "intelligence": 5,
        "routes": 6,
        "main": 7,
    }
    graph: dict[str, set[str]] = {name: set() for name in order}
    for name in order:
        tree = ast.parse((API_DIR / f"{name}.py").read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                root = node.module.split(".")[0]
                if root in order and root != name:
                    graph[name].add(root)
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    root = alias.name.split(".")[0]
                    if root in order and root != name:
                        graph[name].add(root)

    for source, targets in graph.items():
        for target in targets:
            assert order[target] < order[source], f"{source} imports downstream {target}"

    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(node: str) -> None:
        """处理visit。"""
        assert node not in visiting, f"cycle at {node}"
        if node in visited:
            return
        visiting.add(node)
        for target in graph[node]:
            visit(target)
        visiting.remove(node)
        visited.add(node)

    for name in order:
        visit(name)


@pytest.mark.asyncio
async def test_architecture_wal_journal_mode(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、wal、journal、mode 的核心逻辑与接口契约。"""
    payload = (await app_client.get("/api/v1/health")).json()
    database = payload["components"]["database"]
    assert database["journalMode"] == "wal"
    assert database["walEnabled"] is True


@pytest.mark.asyncio
async def test_architecture_session_list_query_budget(
    app_client: httpx.AsyncClient, query_counter
) -> None:
    """测试用例：验证 architecture、课堂实录、列出、查询、月度预算 的核心逻辑与接口契约。"""
    course_id = await _seed_sessions(15)
    query_counter.clear()
    response = await app_client.get(
        "/api/v1/sessions", params={"course_id": course_id, "limit": 50}
    )
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) == 15
    assert len(query_counter) <= 2, query_counter

    first = rows[0]
    assert first["audioSegmentCount"] == 2
    assert first["visualSnapshotCount"] == 1
    assert first["noteBlockCount"] == 3
    assert first["needsReviewCount"] == 1
    assert first["durationMs"] == 12000
    assert first["courseName"].startswith("架构课程")


@pytest.mark.asyncio
async def test_architecture_analytics_query_budget(
    app_client: httpx.AsyncClient, query_counter
) -> None:
    """测试用例：验证 architecture、学习统计分析、查询、月度预算 的核心逻辑与接口契约。"""
    await _seed_sessions(15, code_prefix="ARCHA")
    query_counter.clear()
    first = await app_client.get("/api/v1/analytics")
    assert first.status_code == 200
    first_count = len(query_counter)
    first_keys = set(first.json())

    await _seed_sessions(15, code_prefix="ARCHB")
    query_counter.clear()
    second = await app_client.get("/api/v1/analytics")
    assert second.status_code == 200
    second_count = len(query_counter)

    assert first_count == second_count
    assert second_count <= 2, query_counter
    assert set(second.json()) == first_keys


@pytest.mark.asyncio
async def test_architecture_fts_insert_update_delete_sync(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、FTS5全文检索、insert、更新、删除、同步 的核心逻辑与接口契约。"""
    token_a = f"zzphasea{uuid.uuid4().hex[:8]}"
    token_b = f"zzphaseb{uuid.uuid4().hex[:8]}"
    async with AsyncSessionLocal() as db:
        course = Course(name="FTS 课程", code=f"FTS-{uuid.uuid4().hex[:6]}")
        db.add(course)
        await db.flush()
        lecture = LectureSession(course_id=course.id, title="FTS 课堂")
        db.add(lecture)
        await db.flush()
        block = NoteBlock(session_id=lecture.id, content_md=f"初始 {token_a}", title=token_a)
        db.add(block)
        await db.commit()
        session_id, course_id, block_id = lecture.id, course.id, block.id

    async def match(term: str) -> list[str]:
        """匹配match。"""
        async with engine.connect() as conn:
            rows = (
                await conn.execute(
                    text(
                        "SELECT block_id FROM note_blocks_fts "
                        "WHERE note_blocks_fts MATCH :term AND session_id = :sid AND course_id = :cid"
                    ),
                    {"term": term, "sid": session_id, "cid": course_id},
                )
            ).fetchall()
        return [row[0] for row in rows]

    assert block_id in await match(token_a)

    async with AsyncSessionLocal() as db:
        row = await db.get(NoteBlock, block_id)
        row.content_md = f"更新 {token_b}"
        row.title = token_b
        await db.commit()

    assert block_id not in await match(token_a)
    assert block_id in await match(token_b)

    async with AsyncSessionLocal() as db:
        row = await db.get(NoteBlock, block_id)
        await db.delete(row)
        await db.commit()

    assert block_id not in await match(token_b)


@pytest.mark.asyncio
async def test_architecture_fts_idempotent_reinit(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、FTS5全文检索、idempotent、reinit 的核心逻辑与接口契约。"""
    await ensure_schema()
    await ensure_schema()
    async with engine.connect() as conn:
        main_count = int((await conn.exec_driver_sql("SELECT COUNT(*) FROM note_blocks")).scalar())
        fts_count = int(
            (await conn.exec_driver_sql("SELECT COUNT(*) FROM note_blocks_fts")).scalar()
        )
        duplicates = int(
            (
                await conn.exec_driver_sql(
                    "SELECT COUNT(*) FROM ("
                    "SELECT block_id FROM note_blocks_fts GROUP BY block_id HAVING COUNT(*) > 1)"
                )
            ).scalar()
        )
    assert main_count == fts_count
    assert duplicates == 0


@pytest.mark.asyncio
async def test_architecture_unhandled_error_is_sanitized(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、unhandled、错误响应、判断是否、sanitized 的核心逻辑与接口契约。"""
    response = await app_client.get("/__architecture_boom")
    assert response.status_code == 500
    assert response.headers["content-type"].startswith("application/problem+json")
    raw = response.text
    assert "Traceback" not in raw
    assert "SELECT " not in raw
    assert "private/absolute" not in raw
    assert response.json()["requestId"]


@pytest.mark.asyncio
async def test_architecture_request_id_propagation(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、请求、id、propagation 的核心逻辑与接口契约。"""
    custom = "phase1-request-id"
    response = await app_client.get(
        "/api/v1/sessions/missing-request-id", headers={"X-Request-ID": custom}
    )
    assert response.headers["X-Request-ID"] == custom
    assert response.json()["requestId"] == custom

    generated = await app_client.get("/api/v1/health")
    header = generated.headers["X-Request-ID"]
    assert re.match(r"^[0-9a-f]{32}$", header)


@pytest.mark.asyncio
async def test_architecture_dual_prefix_parity(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、dual、prefix、parity 的核心逻辑与接口契约。"""
    for path in ("/sessions", "/courses", "/analytics", "/health"):
        v1 = await app_client.get(f"/api/v1{path}")
        legacy = await app_client.get(f"/api{path}")
        assert v1.status_code == legacy.status_code, path
        left = v1.json()
        right = legacy.json()
        if isinstance(left, list):
            assert isinstance(right, list)
            if left:
                assert set(left[0]) == set(right[0]), path
        else:
            assert set(left) == set(right), path


@pytest.mark.asyncio
async def test_architecture_problem_detail_contract(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、RFC7807问题详情、detail、contract 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/courses", json={"name": "契约课程"})).json()
    lecture = (
        await app_client.post(
            "/api/sessions", json={"courseId": course["id"], "title": "契约课堂"}
        )
    ).json()

    cases = [
        await app_client.get("/api/sessions/unknown-contract"),
        await app_client.post(
            f"/api/sessions/{lecture['id']}/audio-chunk",
            files={"audio": ("x.wav", _wav_bytes(), "audio/wav")},
            data={"start_ms": "9", "end_ms": "1"},
        ),
        await app_client.get("/__architecture_boom"),
    ]
    for response in cases:
        assert response.headers["content-type"].startswith("application/problem+json")
        body = response.json()
        for field in ("type", "title", "status", "detail", "errorCode", "requestId"):
            assert field in body
        assert body["status"] == response.status_code
        assert body["requestId"] == response.headers["X-Request-ID"]


def test_architecture_access_log_single_line_json(caplog) -> None:
    """测试用例：验证 architecture、access、记录日志、single、line、JSON数据 的核心逻辑与接口契约。"""
    import asyncio

    caplog.set_level(logging.INFO, logger="scholarpulse.access")

    async def run() -> None:
        """执行run。"""
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                await client.get("/api/v1/health")

    asyncio.run(run())
    records = [record for record in caplog.records if record.name == "scholarpulse.access"]
    assert records
    payload = json.loads(records[-1].getMessage())
    assert set(payload) == {
        "ts",
        "level",
        "requestId",
        "method",
        "path",
        "status",
        "durationMs",
    }


@pytest.mark.asyncio
async def test_architecture_health_degraded_stable(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 architecture、健康状态、degraded、stable 的核心逻辑与接口契约。"""
    response = await app_client.get("/api/v1/health")
    payload = response.json()
    assert response.status_code == 200
    assert payload["status"] == "degraded"
    assert len(payload["warnings"]) >= 2
    raw = response.text
    assert "sk-" not in raw
    assert settings.deepseek_api_key in (None, "")
    assert settings.dashscope_api_key in (None, "")

# ---------------------------------------------------------------------------
# SSE: Phase 2 gates (16 cases)
# ---------------------------------------------------------------------------
async def _create_stream_lecture(client: httpx.AsyncClient, title: str = "流式课堂") -> dict:
    """内部辅助：创建流式通道课堂。"""
    course = (await client.post("/api/courses", json={"name": "流式课程"})).json()
    return (
        await client.post(
            "/api/sessions", json={"courseId": course["id"], "title": title}
        )
    ).json()


def _sse_payloads(text: str) -> list[dict]:
    """内部辅助：处理ssepayloads。"""
    payloads: list[dict] = []
    for part in text.split("\n\n"):
        part = part.strip()
        if part.startswith("data: "):
            payloads.append(json.loads(part[len("data: "):]))
    return payloads


@pytest.mark.asyncio
async def test_sse_framing_and_headers(app_client: httpx.AsyncClient, monkeypatch) -> None:
    """测试用例：验证 sse、framing、and、请求头集合 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client)
    monkeypatch.setattr(routes_module, "ensure_deepseek_available", lambda: None)
    monkeypatch.setattr(intelligence_module, "stream_events", _scripted_stream)
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/live-summary/stream",
        json={"transcriptTail": "梯度下降"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"].startswith("no-cache")
    assert response.headers["x-accel-buffering"] == "no"
    assert response.headers["connection"] == "keep-alive"
    assert response.text.endswith("\n\n")
    frames = [part for part in response.text.split("\n\n") if part]
    assert frames
    for frame in frames:
        assert frame.startswith("data: ")


@pytest.mark.asyncio
async def test_sse_event_order_thinking_token_done(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 sse、课堂事件、order、thinking、Token、done 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client)
    monkeypatch.setattr(routes_module, "ensure_deepseek_available", lambda: None)
    monkeypatch.setattr(intelligence_module, "stream_events", _scripted_stream)
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/live-summary/stream",
        json={"transcriptTail": "梯度下降"},
    )
    payloads = _sse_payloads(response.text)
    types = [item["type"] for item in payloads]
    assert types[0] == "thinking"
    assert types.index("thinking") < types.index("token")
    assert types[-1] == "done"
    assert types.count("done") == 1


@pytest.mark.asyncio
async def test_sse_done_carries_usage_and_latency(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 sse、done、carries、AI用量与费用、and、latency 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client)
    monkeypatch.setattr(routes_module, "ensure_deepseek_available", lambda: None)
    monkeypatch.setattr(intelligence_module, "stream_events", _scripted_stream)
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/live-summary/stream",
        json={"transcriptTail": "梯度下降"},
    )
    done = next(item for item in _sse_payloads(response.text) if item["type"] == "done")
    assert all(int(done["usage"][key]) >= 0 for key in ("promptTokens", "completionTokens", "cachedTokens"))
    assert done["latencyMs"] >= 0


def test_sse_circuit_opens_after_five_failures() -> None:
    """测试用例：验证 sse、熔断器、opens、after、five、failures 的核心逻辑与接口契约。"""
    breaker = CircuitBreaker(
        "deepseek", failure_threshold=5, cooldown_seconds=30, clock=FakeClock()
    )
    for _ in range(5):
        breaker.on_failure()
    snapshot = breaker.snapshot()
    assert snapshot["state"] == "OPEN"
    assert snapshot["failures"] == 5
    assert snapshot["retryAfter"] > 0


@pytest.mark.asyncio
async def test_sse_circuit_open_rejects_sixth_without_upstream_call() -> None:
    """测试用例：验证 sse、熔断器、打开、rejects、sixth、without、upstream 的核心逻辑与接口契约。"""
    import time

    clock = FakeClock()
    breaker = CircuitBreaker("deepseek", failure_threshold=5, cooldown_seconds=30, clock=clock)
    for _ in range(5):
        breaker.on_failure()

    calls = 0

    async def call():
        """处理call。"""
        nonlocal calls
        calls += 1
        return "should-not-run"

    starts: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        """构造模拟对象sleep。"""
        starts.append(seconds)

    policy = RetryPolicy(max_attempts=3, sleep=fake_sleep)
    started = time.perf_counter()
    with pytest.raises(CircuitOpenError) as excinfo:
        await policy.run(call, breaker=breaker)
    elapsed_ms = (time.perf_counter() - started) * 1000
    assert calls == 0
    assert excinfo.value.status_code == 503
    assert excinfo.value.error_code == "UPSTREAM_CIRCUIT_OPEN"
    assert excinfo.value.retry_after and excinfo.value.retry_after > 0
    assert elapsed_ms < 50


@pytest.mark.asyncio
async def test_sse_circuit_half_open_recovery() -> None:
    """测试用例：验证 sse、熔断器、half、打开、recovery 的核心逻辑与接口契约。"""
    clock = FakeClock()
    breaker = CircuitBreaker("deepseek", failure_threshold=5, cooldown_seconds=30, clock=clock)
    for _ in range(5):
        breaker.on_failure()
    clock.advance(30)
    await breaker.allow()
    with pytest.raises(CircuitOpenError):
        await breaker.allow()
    breaker.on_success()
    assert breaker.snapshot()["state"] == "CLOSED"
    assert breaker.snapshot()["failures"] == 0

    for _ in range(5):
        breaker.on_failure()
    clock.advance(30)
    await breaker.allow()
    breaker.on_failure()
    snapshot = breaker.snapshot()
    assert snapshot["state"] == "OPEN"
    assert snapshot["retryAfter"] > 0


@pytest.mark.asyncio
async def test_sse_stream_stall_counts_as_failure(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 sse、流式通道、stall、counts、as、failure 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "stream_chunk_timeout_s", 0.1)

    async def stalling():
        """处理stalling。"""
        await asyncio.sleep(0.25)
        yield StreamChunk(content="late")

    events: list[dict] = []
    with pytest.raises(StreamInterruptedError):
        async for event in stream_events(
            task="sse.stall", messages=[], upstream=stalling()
        ):
            events.append(event)
    assert events[-1]["type"] == "error"
    assert events[-1]["errorCode"] == "STREAM_INTERRUPTED"
    assert breakers.get("deepseek").snapshot()["failures"] == 1


@pytest.mark.asyncio
async def test_sse_structured_output_self_correction(monkeypatch) -> None:
    """测试用例：验证 sse、structured、output、self、纠偏记录 的核心逻辑与接口契约。"""
    from pydantic import BaseModel

    class Payload(BaseModel):
        value: int

    responses = [
        ChatResult(text="not-json", model="m", latency_ms=1.0),
        ChatResult(text='{"value": 2}', model="m", latency_ms=1.0),
    ]

    async def fake_chat(**kwargs):
        """构造模拟对象对话。"""
        return responses.pop(0)

    monkeypatch.setattr(model_router, "chat", fake_chat)
    value, _ = await generate_structured(
        Payload, [{"role": "user", "content": "x"}], task="sse.structured", max_retries=2
    )
    assert value.value == 2

    calls = 0

    async def always_bad(**kwargs):
        """处理alwaysbad。"""
        nonlocal calls
        calls += 1
        return ChatResult(text="{bad", model="m", latency_ms=1.0)

    monkeypatch.setattr(model_router, "chat", always_bad)
    with pytest.raises(ModelOutputError):
        await generate_structured(
            Payload, [{"role": "user", "content": "x"}], task="sse.structured", max_retries=2
        )
    assert calls == 3


@pytest.mark.asyncio
async def test_sse_missing_key_fails_fast_503(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 sse、missing、密钥、fails、fast、503 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client)
    calls = 0

    async def counted(*args, **kwargs):
        """处理counted。"""
        nonlocal calls
        calls += 1
        yield {"type": "done", "usage": {}, "latencyMs": 0}

    monkeypatch.setattr(intelligence_module, "stream_events", counted)
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/live-summary/stream",
        json={"transcriptTail": "x"},
    )
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["errorCode"] == "AI_PROVIDER_UNCONFIGURED"
    assert calls == 0


@pytest.mark.asyncio
async def test_sse_rate_limit_retry_after_preserved() -> None:
    """测试用例：验证 sse、rate、limit、重试策略、after、preserved 的核心逻辑与接口契约。"""
    class RateLimited(Exception):
        status_code = 429
        retry_after = 3

    sleeps: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        """构造模拟对象sleep。"""
        sleeps.append(seconds)

    async def call():
        """处理call。"""
        raise RateLimited()

    policy = RetryPolicy(max_attempts=3, sleep=fake_sleep)
    with pytest.raises(UpstreamRateLimitError) as excinfo:
        await policy.run(call)
    assert excinfo.value.status_code == 429
    assert excinfo.value.error_code == "UPSTREAM_RATE_LIMITED"
    assert excinfo.value.retry_after == 3
    assert sleeps == [3.0, 3.0]


@pytest.mark.asyncio
async def test_sse_retry_budget_three_attempts() -> None:
    """测试用例：验证 sse、重试策略、月度预算、three、attempts 的核心逻辑与接口契约。"""
    class ServerError(Exception):
        status_code = 503

    calls = 0

    async def fake_sleep(seconds: float) -> None:
        """构造模拟对象sleep。"""
        return None

    async def call():
        """处理call。"""
        nonlocal calls
        calls += 1
        if calls < 3:
            raise ServerError()
        return "ok"

    result = await RetryPolicy(max_attempts=3, sleep=fake_sleep).run(call)
    assert result == "ok"
    assert calls == 3


@pytest.mark.asyncio
async def test_sse_non_retryable_status_single_attempt() -> None:
    """测试用例：验证 sse、non、retryable、状态、single、attempt 的核心逻辑与接口契约。"""
    class Unauthorized(Exception):
        status_code = 401

    calls = 0

    async def fake_sleep(seconds: float) -> None:
        """构造模拟对象sleep。"""
        return None

    async def call():
        """处理call。"""
        nonlocal calls
        calls += 1
        raise Unauthorized()

    with pytest.raises(Unauthorized):
        await RetryPolicy(max_attempts=3, sleep=fake_sleep).run(call)
    assert calls == 1


@pytest.mark.asyncio
async def test_sse_keepalive_ping_during_silence(monkeypatch) -> None:
    """测试用例：验证 sse、keepalive、ping、during、silence 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "sse_ping_interval_s", 0.05)

    async def slow_producer():
        """处理slowproducer。"""
        await asyncio.sleep(0.2)
        yield {"type": "token", "delta": "x"}
        yield {
            "type": "done",
            "usage": {"promptTokens": 0, "completionTokens": 1, "cachedTokens": 0},
            "latencyMs": 1.0,
        }

    frames = [
        frame
        async for frame in routes_module.sse_stream(lambda: slow_producer(), FakeRequest())
    ]
    assert any(frame == ": ping\n\n" for frame in frames)
    assert any(frame.startswith("data: ") for frame in frames)


@pytest.mark.asyncio
async def test_sse_disconnect_cancels_upstream() -> None:
    """测试用例：验证 sse、disconnect、cancels、upstream 的核心逻辑与接口契约。"""
    cleaned = asyncio.Event()

    async def endless_producer():
        """处理endlessproducer。"""
        try:
            yield {"type": "token", "delta": "x"}
            await asyncio.sleep(5)
            yield {"type": "done", "usage": {}, "latencyMs": 1.0}
        finally:
            cleaned.set()

    stream = routes_module.sse_stream(lambda: endless_producer(), FakeRequest())
    first = await anext(stream)
    assert first.startswith("data: ")
    await stream.aclose()
    await asyncio.wait_for(cleaned.wait(), timeout=0.5)


@pytest.mark.asyncio
async def test_sse_three_stream_endpoints_available(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 sse、three、流式通道、endpoints、available 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client)
    monkeypatch.setattr(routes_module, "ensure_deepseek_available", lambda: None)

    async def trivial(**kwargs):
        """处理trivial。"""
        yield {"type": "token", "delta": "ok"}
        yield {
            "type": "done",
            "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0},
            "latencyMs": 1.0,
        }

    monkeypatch.setattr(routes_module, "stream_live_summary_events", trivial)
    monkeypatch.setattr(routes_module, "stream_rag_events", trivial)
    monkeypatch.setattr(routes_module, "stream_socratic_events", trivial)

    responses = [
        await app_client.post(
            f"/api/v1/sessions/{lecture['id']}/live-summary/stream",
            json={"transcriptTail": "x"},
        ),
        await app_client.post("/api/v1/rag/query/stream", json={"question": "x"}),
        await app_client.post("/api/v1/tutor/socratic/stream", json={"derivationText": "x"}),
    ]
    for response in responses:
        assert response.status_code == 200
        assert "data: " in response.text
        assert any(item["type"] == "done" for item in _sse_payloads(response.text))


@pytest.mark.asyncio
async def test_sse_telemetry_written_on_success_and_failure(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 sse、调用遥测、written、响应事件、success、and、failure 的核心逻辑与接口契约。"""
    task = f"sse.telemetry.{uuid.uuid4().hex}"
    await record_telemetry(
        task=task,
        provider="deepseek",
        model="deepseek-v4-flash",
        latency_ms=10.0,
        success=True,
        prompt_tokens=1,
        completion_tokens=2,
        cached_tokens=7,
    )
    await record_telemetry(
        task=task,
        provider="deepseek",
        model="deepseek-v4-flash",
        latency_ms=11.0,
        success=False,
        error_message="boom",
        error_code="STREAM_INTERRUPTED",
    )
    async with AsyncSessionLocal() as db:
        rows = list(
            (
                await db.execute(
                    select(ApiTelemetry)
                    .where(ApiTelemetry.task == task)
                    .order_by(ApiTelemetry.success.asc())
                )
            )
            .scalars()
            .all()
        )
    assert len(rows) == 2
    failed, succeeded = rows
    assert succeeded.request_id
    assert succeeded.cached_tokens == 7
    assert succeeded.error_code is None
    assert failed.error_code == "STREAM_INTERRUPTED"
    assert failed.request_id
    for row in rows:
        assert row.model and row.latency_ms >= 0

# ---------------------------------------------------------------------------
# Jobs & idempotency: Phase 3 gates (17 cases)
# ---------------------------------------------------------------------------
class FakePageProcessor:
    def __init__(self, delay: float = 0.0, fail_pages: set[int] | None = None) -> None:
        """初始化实例状态与内部属性。"""
        self.delay = delay
        self.fail_pages = fail_pages or set()
        self.calls = 0
        self.active = 0
        self.peak = 0

    async def __call__(self, item, page_num: int):
        """实现可调用对象入口，拦截并处理调用流程。"""
        self.calls += 1
        self.active += 1
        self.peak = max(self.peak, self.active)
        try:
            if self.delay:
                await asyncio.sleep(self.delay)
            if page_num in self.fail_pages:
                raise RuntimeError(f"page {page_num} failed")
            return page_num
        finally:
            self.active -= 1


class FakeSocket:
    def __init__(self) -> None:
        """初始化实例状态与内部属性。"""
        self.messages: list[dict] = []

    async def send_json(self, message: dict) -> None:
        """发送JSON数据。"""
        self.messages.append(message)


@pytest_asyncio.fixture(autouse=True)
async def reset_job_runtime():
    """重置后台任务runtime。"""
    await job_runner.reset()
    job_runner.configure_processor(None)
    progress_bus.reset()
    sync_hub.reset()
    yield
    await job_runner.reset()
    job_runner.configure_processor(None)
    progress_bus.reset()
    sync_hub.reset()


async def _seed_job(
    session_id: str,
    *,
    items: list | None = None,
    status: str = "queued",
    job_type: str = "ppt_parse",
    heartbeat=None,
) -> str:
    """内部辅助：处理seed后台任务。"""
    from datetime import datetime, timezone

    now = datetime.now(timezone.utc)
    payload_items = items if items is not None else [0]
    total = max(1, len(payload_items))
    job = IngestionJob(
        session_id=session_id,
        kind=job_type,
        job_type=job_type,
        status=status,
        payload={"items": payload_items},
        total_items=total,
        completed_items=total if status in {"succeeded", "partial"} else 0,
        progress_pct=100 if status == "succeeded" else 0,
        heartbeat_at=heartbeat or now,
        updated_at=now,
    )
    async with AsyncSessionLocal() as db:
        db.add(job)
        await db.commit()
        await db.refresh(job)
        return job.id


async def _job_count(session_id: str) -> int:
    """内部辅助：处理后台任务统计数量。"""
    async with AsyncSessionLocal() as db:
        return int(
            await db.scalar(
                select(func.count())
                .select_from(IngestionJob)
                .where(IngestionJob.session_id == session_id)
            )
            or 0
        )


def _make_pdf(pages: int = 1) -> bytes:
    """内部辅助：生成PDF文档。"""
    import pymupdf

    document = pymupdf.open()
    for _ in range(pages):
        document.new_page()
    data = document.tobytes()
    document.close()
    return data


@pytest.mark.asyncio
async def test_job_six_pages_under_half_second(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、six、页面列表、under、half、second 的核心逻辑与接口契约。"""
    import time

    lecture = await _create_stream_lecture(app_client, "并发任务课堂")
    processor = FakePageProcessor(delay=0.2)
    job_runner.configure_processor(processor)
    job_id = await _seed_job(lecture["id"], items=list(range(6)))
    started = time.perf_counter()
    assert await job_runner.submit_job(job_id)
    job = await job_runner.wait(job_id, timeout=3)
    elapsed = time.perf_counter() - started
    assert job is not None and job.status == "succeeded", job
    assert elapsed < 0.5, elapsed


@pytest.mark.asyncio
async def test_job_concurrency_peak_capped(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、concurrency、peak、capped 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "并发峰值课堂")
    processor = FakePageProcessor(delay=0.05)
    job_runner.configure_processor(processor)
    job_id = await _seed_job(lecture["id"], items=list(range(6)))
    assert await job_runner.submit_job(job_id)
    await job_runner.wait(job_id, timeout=3)
    assert 0 < processor.peak <= 5
    assert processor.calls >= 6


@pytest.mark.asyncio
async def test_job_progress_monotonic(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、progress、monotonic 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "进度课堂")
    processor = FakePageProcessor(delay=0.01)
    job_runner.configure_processor(processor)
    job_id = await _seed_job(lecture["id"], items=list(range(4)))
    queue = await progress_bus.subscribe(job_id)
    assert await job_runner.submit_job(job_id)
    events: list[dict] = []
    try:
        while True:
            event = await asyncio.wait_for(queue.get(), timeout=3)
            events.append(event)
            if event["status"] in {"succeeded", "partial", "failed"}:
                break
    finally:
        await progress_bus.unsubscribe(job_id, queue)
    percents = [event["percent"] for event in events]
    assert percents == sorted(percents)
    assert events[-1]["status"] == "succeeded"
    assert events[-1]["percent"] == 100


@pytest.mark.asyncio
async def test_job_partial_success_retained(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、partial、success、retained 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "部分成功课堂")
    processor = FakePageProcessor(fail_pages={2, 5})
    job_runner.configure_processor(processor)
    job_id = await _seed_job(lecture["id"], items=list(range(6)))
    assert await job_runner.submit_job(job_id)
    job = await job_runner.wait(job_id, timeout=3)
    assert job is not None
    assert job.status == "partial", job
    assert job.completed_items == 4
    payload = json.loads(job.result_json or "{}")
    pages = {item["pageNum"] for item in payload.get("failedItems", [])}
    assert pages == {2, 5}


async def _mark_job_partial(job_id: str, failed_pages: list[int]) -> None:
    """内部辅助：标记后台任务partial。"""
    from datetime import datetime, timezone

    async with AsyncSessionLocal() as db:
        job = await db.get(IngestionJob, job_id)
        assert job is not None
        job.status = "partial"
        job.completed_items = max(0, int(job.total_items) - len(failed_pages))
        job.progress_pct = 99
        job.result_json = json.dumps(
            {
                "failedItems": [
                    {"itemIndex": page, "pageNum": page, "reason": "synthetic"}
                    for page in failed_pages
                ]
            },
            ensure_ascii=False,
        )
        job.updated_at = datetime.now(timezone.utc)
        await db.commit()


@pytest.mark.asyncio
async def test_job_retry_replays_failed_items_only(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 后台任务、重试策略、replays、failed、条目列表、only 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "重试课堂")
    items = [
        {"kind": "ppt", "sessionId": lecture["id"], "pdfPath": f"slide-{index}.pdf"}
        for index in range(1, 7)
    ]
    job_id = await _seed_job(lecture["id"], items=items, status="partial")
    await _mark_job_partial(job_id, [2, 5])

    response = await app_client.post(
        f"/api/v1/jobs/{job_id}/retry", headers={"Idempotency-Key": "retry-case-1"}
    )
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["retryOf"] == job_id

    async with AsyncSessionLocal() as db:
        retried = await db.get(IngestionJob, body["jobId"])
        original = await db.get(IngestionJob, job_id)
        assert retried is not None and original is not None
        assert retried.total_items == 2
        assert retried.retry_of == job_id
        assert [item["pdfPath"] for item in retried.payload["items"]] == [
            "slide-2.pdf",
            "slide-5.pdf",
        ]
        assert original.status == "partial"
        assert original.result_json is not None

    replay = await app_client.post(
        f"/api/v1/jobs/{job_id}/retry", headers={"Idempotency-Key": "retry-case-1"}
    )
    assert replay.status_code == 202, replay.text
    assert replay.json()["jobId"] == body["jobId"]
    assert replay.headers.get("X-Idempotent-Replay") in {"1", "true"}


@pytest.mark.asyncio
async def test_job_retry_page_selection_and_validation(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 后台任务、重试策略、页面、selection、and、validation 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "重试选择课堂")
    items = [
        {"kind": "ppt", "sessionId": lecture["id"], "pdfPath": f"page-{index}.pdf"}
        for index in range(1, 4)
    ]
    job_id = await _seed_job(lecture["id"], items=items, status="partial")
    await _mark_job_partial(job_id, [1, 3])

    picked = await app_client.post(
        f"/api/v1/jobs/{job_id}/retry",
        json={"pageNums": [3]},
        headers={"Idempotency-Key": "retry-case-2"},
    )
    assert picked.status_code == 202, picked.text
    async with AsyncSessionLocal() as db:
        retried = await db.get(IngestionJob, picked.json()["jobId"])
        assert retried is not None and retried.total_items == 1
        assert retried.payload["items"][0]["pdfPath"] == "page-3.pdf"

    invalid = await app_client.post(
        f"/api/v1/jobs/{job_id}/retry",
        json={"pageNums": [99]},
        headers={"Idempotency-Key": "retry-case-3"},
    )
    assert invalid.status_code == 422

    succeeded_id = await _seed_job(lecture["id"], items=items, status="succeeded")
    not_retryable = await app_client.post(
        f"/api/v1/jobs/{succeeded_id}/retry",
        headers={"Idempotency-Key": "retry-case-4"},
    )
    assert not_retryable.status_code == 409

    compile_id = await _seed_job(
        lecture["id"], items=[{"kind": "compile", "sessionId": lecture["id"]}],
        status="partial", job_type="compile",
    )
    whole_retry = await app_client.post(
        f"/api/v1/jobs/{compile_id}/retry",
        headers={"Idempotency-Key": "retry-case-5"},
    )
    assert whole_retry.status_code == 422


@pytest.mark.asyncio
async def test_job_zombie_swept_on_startup(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、僵尸任务、swept、响应事件、startup 的核心逻辑与接口契约。"""
    from datetime import datetime, timedelta, timezone

    lecture = await _create_stream_lecture(app_client, "僵尸课堂")
    old = datetime.now(timezone.utc) - timedelta(seconds=1800)
    job_id = await _seed_job(lecture["id"], status="running", heartbeat=old)
    swept = await sweep_zombies()
    assert swept >= 1
    job = await job_runner.wait(job_id, timeout=0.2)
    assert job is not None and job.status == "failed"
    assert job.error_message and "工作进程中断或心跳过期" in job.error_message


@pytest.mark.asyncio
async def test_job_late_subscriber_replays_terminal_state(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 后台任务、late、subscriber、replays、terminal、state 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "迟到订阅课堂")
    job_id = await _seed_job(lecture["id"], status="succeeded")
    response = await app_client.get(f"/api/v1/jobs/{job_id}/events")
    assert response.status_code == 200
    payloads = _sse_payloads(response.text)
    assert payloads
    assert payloads[0]["type"] == "progress"
    assert payloads[0]["status"] == "succeeded"
    assert payloads[-1]["type"] == "done"


@pytest.mark.asyncio
async def test_job_compile_auto_async_over_threshold(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 后台任务、编译整理、auto、async、over、threshold 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "异步编译课堂")
    async with AsyncSessionLocal() as db:
        for index in range(13):
            db.add(
                AudioSegment(
                    session_id=lecture["id"],
                    start_ms=index * 1000,
                    end_ms=(index + 1) * 1000,
                    transcript=f"片段{index}",
                    confidence=0.9,
                )
            )
        await db.commit()
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/compile", json={"mode": "sync"}
    )
    assert response.status_code == 202
    body = response.json()
    assert body["jobId"]
    assert body["status"] == "queued"


@pytest.mark.asyncio
async def test_job_compile_sync_under_threshold(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 后台任务、编译整理、同步、under、threshold 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "同步编译课堂")
    async with AsyncSessionLocal() as db:
        for index in range(12):
            db.add(
                AudioSegment(
                    session_id=lecture["id"],
                    start_ms=index * 1000,
                    end_ms=(index + 1) * 1000,
                    transcript=f"片段{index}",
                    confidence=0.9,
                )
            )
        await db.commit()

    async def fake_compile(session_id: str, db):
        """构造模拟对象编译整理。"""
        return AlignmentReport(
            session_id=session_id,
            note_blocks_created=2,
            evidence_links_created=2,
            dropped_blocks=0,
            needs_review_count=0,
            model="fake",
            latency_ms=1.0,
        )

    monkeypatch.setattr(routes_module, "compile_session", fake_compile)
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/compile", json={"mode": "sync"}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["noteBlocksCreated"] == 2
    assert body["evidenceLinksCreated"] == 2


@pytest.mark.asyncio
async def test_job_ppt_upload_returns_202(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、课件PPT、上传、returns、202 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "PPT 异步课堂")
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("deck.pdf", _make_pdf(1), "application/pdf")},
    )
    assert response.status_code == 202
    body = response.json()
    assert body["jobId"] and body["status"] == "queued"
    detail = await app_client.get(f"/api/v1/jobs/{body['jobId']}")
    assert detail.status_code == 200
    assert detail.json()["type"] == "ppt_parse"


@pytest.mark.asyncio
async def test_job_ppt_upload_page_limit_in_task(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、课件PPT、上传、页面、limit、in、task 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "PPT 页数课堂")
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("deck.pdf", _make_pdf(41), "application/pdf")},
    )
    assert response.status_code == 202
    job_id = response.json()["jobId"]
    job = await job_runner.wait(job_id, timeout=3)
    assert job is not None
    assert job.status == "failed"
    assert job.error_message and "超过" in job.error_message


@pytest.mark.asyncio
async def test_job_subscription_cleanup_no_leak(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 后台任务、subscription、清理、no、leak 的核心逻辑与接口契约。"""
    assert progress_bus.subscriber_count() == 0
    assert sync_hub.session_connection_count() == 0
    for _ in range(10):
        queue = await progress_bus.subscribe("ephemeral")
        await progress_bus.unsubscribe("ephemeral", queue)
        socket = FakeSocket()
        await sync_hub.connect_session("ephemeral-session", socket)
        await sync_hub.disconnect_session("ephemeral-session", socket)
    assert progress_bus.subscriber_count() == 0
    assert sync_hub.session_connection_count() == 0
    assert sync_hub.connection_count() == 0


@pytest.mark.asyncio
async def test_job_progress_broadcast_to_session_sync(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 后台任务、progress、broadcast、to、课堂实录、同步 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "同步进度课堂")
    subscribed = FakeSocket()
    unrelated = FakeSocket()
    await sync_hub.connect_session(lecture["id"], subscribed)
    await sync_hub.connect_session("other-session", unrelated)
    processor = FakePageProcessor()
    job_runner.configure_processor(processor)
    job_id = await _seed_job(lecture["id"], items=[0, 1])
    assert await job_runner.submit_job(job_id)
    await job_runner.wait(job_id, timeout=3)
    assert any(
        message.get("type") == "job_progress" and message.get("jobId") == job_id
        for message in subscribed.messages
    )
    assert unrelated.messages == []


@pytest.mark.asyncio
async def test_idempotency_duplicate_key_zero_rows_one_model_call(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 幂等键、duplicate、密钥、zero、数据行列表、one、大模型 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "幂等重复课堂")
    pdf = _make_pdf(1)
    headers = {"Idempotency-Key": "dup-key-1"}
    first = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("deck.pdf", pdf, "application/pdf")},
        headers=headers,
    )
    assert first.status_code == 202
    second = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("deck.pdf", pdf, "application/pdf")},
        headers=headers,
    )
    assert second.status_code == 202
    assert second.headers.get("X-Idempotent-Replay") == "true"
    assert second.json()["jobId"] == first.json()["jobId"]
    assert await _job_count(lecture["id"]) == 1


@pytest.mark.asyncio
async def test_idempotency_concurrent_first_submit_single_row(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 幂等键、concurrent、first、submit、single、数据行 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "幂等首次并发课堂")
    pdf = _make_pdf(1)
    headers = {"Idempotency-Key": "race-first"}

    async def submit():
        """处理submit。"""
        return await app_client.post(
            f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
            files={"file": ("race.pdf", pdf, "application/pdf")},
            headers=headers,
        )

    responses = await asyncio.gather(*(submit() for _ in range(4)))
    statuses = [response.status_code for response in responses]
    assert all(status in {202, 409} for status in statuses), statuses
    assert any(status == 202 for status in statuses), statuses
    assert await _job_count(lecture["id"]) == 1
    accepted = [response for response in responses if response.status_code == 202]
    job_ids = {response.json()["jobId"] for response in accepted}
    assert len(job_ids) == 1


@pytest.mark.asyncio
async def test_idempotency_same_bytes_replay(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 幂等键、same、bytes、replay 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "幂等同字节课堂")
    pdf = _make_pdf(1)
    first = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("a.pdf", pdf, "application/pdf")},
        headers={"Idempotency-Key": "bytes-a"},
    )
    second = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("b.pdf", pdf, "application/pdf")},
        headers={"Idempotency-Key": "bytes-b"},
    )
    assert first.status_code == 202 and second.status_code == 202
    assert second.headers.get("X-Idempotent-Replay") == "true"
    assert second.json()["jobId"] == first.json()["jobId"]
    assert await _job_count(lecture["id"]) == 1


@pytest.mark.asyncio
async def test_idempotency_key_conflict_409(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 幂等键、密钥、conflict、409 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "幂等冲突课堂")
    headers = {"Idempotency-Key": "conflict-key"}
    first = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("a.pdf", _make_pdf(1), "application/pdf")},
        headers=headers,
    )
    assert first.status_code == 202
    second = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("b.pdf", _make_pdf(2), "application/pdf")},
        headers=headers,
    )
    assert second.status_code == 409
    assert second.json()["errorCode"] == "IDEMPOTENCY_KEY_CONFLICT"
    assert await _job_count(lecture["id"]) == 1


@pytest.mark.asyncio
async def test_idempotency_spoofed_pdf_415(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 幂等键、spoofed、PDF文档、415 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "伪装 PDF 课堂")
    before = await _job_count(lecture["id"])
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("fake.pdf", b"this is not a pdf", "application/pdf")},
        headers={"Idempotency-Key": "spoof-key"},
    )
    assert response.status_code == 415
    assert response.json()["errorCode"] == "INVALID_MEDIA_FORMAT"
    assert await _job_count(lecture["id"]) == before


def test_idempotency_path_traversal_rejected(tmp_path) -> None:
    """测试用例：验证 幂等键、路径、traversal、rejected 的核心逻辑与接口契约。"""
    with pytest.raises(InvalidMediaError) as excinfo:
        safe_storage_path(tmp_path, "../escape.pdf")
    assert 400 <= excinfo.value.status_code < 500
    assert not (tmp_path.parent / "escape.pdf").exists()

# ---------------------------------------------------------------------------
# Phase 4 RAG gates (18 new + 2 existing harness = 20)
# ---------------------------------------------------------------------------
async def _seed_rag_corpus(db) -> dict:
    """内部辅助：处理seedragcorpus。"""
    course, lecture, audio, _audio2, _board, ppt, _marker = await _seed_lecture(db)
    n1 = NoteBlock(
        session_id=lecture.id,
        content_md="**梯度** 下降 偏导数",
        block_type="concept",
        confidence_score=0.9,
        order_index=0,
    )
    n2 = NoteBlock(
        session_id=lecture.id,
        content_md="**矩阵** 线性代数",
        block_type="concept",
        confidence_score=0.9,
        order_index=1,
    )
    db.add_all([n1, n2])
    await db.flush()
    db.add_all(
        [
            EvidenceLink(
                note_block_id=n1.id,
                audio_segment_id=audio.id,
                audio_start_ms=0,
                audio_end_ms=6000,
            ),
            EvidenceLink(
                note_block_id=n2.id,
                visual_snapshot_id=ppt.id,
                audio_start_ms=20000,
                audio_end_ms=20000,
                ppt_page_num=3,
            ),
        ]
    )
    await db.commit()
    return {
        "course": course,
        "lecture": lecture,
        "n1": n1.id,
        "n2": n2.id,
        "audio": audio.id,
    }


async def _seed_rag_harness() -> dict:
    """内部辅助：处理seedragharness。"""
    async with AsyncSessionLocal() as db:
        course = Course(name="检索课程", code=f"RAG-{uuid.uuid4().hex[:6]}")
        db.add(course)
        await db.flush()
        lecture = LectureSession(course_id=course.id, title="检索课堂")
        db.add(lecture)
        await db.flush()
        segment = AudioSegment(
            session_id=lecture.id,
            start_ms=0,
            end_ms=5000,
            transcript="梯度下降",
            confidence=0.9,
        )
        db.add(segment)
        await db.flush()
        note = NoteBlock(
            session_id=lecture.id,
            content_md="**梯度** 下降",
            confidence_score=0.9,
        )
        db.add(note)
        await db.flush()
        db.add(
            EvidenceLink(
                note_block_id=note.id,
                audio_segment_id=segment.id,
                audio_start_ms=0,
                audio_end_ms=5000,
            )
        )
        await db.commit()
        return {
            "courseId": course.id,
            "sessionId": lecture.id,
            "noteId": note.id,
            "segmentId": segment.id,
        }


@pytest.mark.asyncio
async def test_rag_three_channel_parallel_recall(app_client, db, monkeypatch) -> None:
    """测试用例：验证 rag、three、channel、parallel、recall 的核心逻辑与接口契约。"""
    import time

    starts: dict[str, float] = {}

    async def lex(db_session, question, scope, *, limit=None):
        """处理lex。"""
        starts["lexical"] = time.perf_counter()
        await asyncio.sleep(0.01)
        return ["a", "b"]

    async def dense(embedder, question, scope, *, limit=None):
        """处理稠密向量检索。"""
        starts["dense"] = time.perf_counter()
        await asyncio.sleep(0.01)
        return ["b", "c"]

    async def graph(db_session, seeds, scope, *, limit=None):
        """处理图谱。"""
        starts["graph"] = time.perf_counter()
        await asyncio.sleep(0.01)
        return ["c", "d"]

    monkeypatch.setattr(intelligence_module, "lexical_candidates", lex)
    monkeypatch.setattr(intelligence_module, "dense_candidates", dense)
    monkeypatch.setattr(intelligence_module, "graph_candidates", graph)
    monkeypatch.setattr(settings, "enable_rerank", False)
    result = await intelligence_module.retrieve(
        db,
        question="q",
        scope=intelligence_module.RetrievalScope(course_id="c1"),
        top_k=8,
    )
    assert max(starts.values()) - min(starts.values()) < 0.05
    assert result.candidates
    assert len({item.note_id for item in result.candidates}) == len(result.candidates)


@pytest.mark.asyncio
async def test_rag_channel_failure_isolated(app_client, db, monkeypatch) -> None:
    """测试用例：验证 rag、channel、failure、isolated 的核心逻辑与接口契约。"""
    async def lex(db_session, question, scope, *, limit=None):
        """处理lex。"""
        return ["a"]

    async def dense(embedder, question, scope, *, limit=None):
        """处理稠密向量检索。"""
        return ["b"]

    async def graph(db_session, seeds, scope, *, limit=None):
        """处理图谱。"""
        raise RuntimeError("graph down")

    monkeypatch.setattr(intelligence_module, "lexical_candidates", lex)
    monkeypatch.setattr(intelligence_module, "dense_candidates", dense)
    monkeypatch.setattr(intelligence_module, "graph_candidates", graph)
    monkeypatch.setattr(settings, "enable_rerank", False)
    result = await intelligence_module.retrieve(
        db,
        question="q",
        scope=intelligence_module.RetrievalScope(course_id="c1"),
        top_k=8,
    )
    assert "CHANNEL_DEGRADED:graph" in result.warnings
    assert {item.note_id for item in result.candidates} >= {"a", "b"}


@pytest.mark.asyncio
async def test_rag_lexical_query_sanitized(db) -> None:
    """测试用例：验证 rag、词法检索、查询、sanitized 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_corpus(db)
    sanitized = intelligence_module.sanitize_fts_query('"a" AND *b* NEAR c -d ^e (f) \\frac{1}{2}')
    assert sanitized
    for operator in ("*", "NEAR", "\\", "(", ")", "^"):
        assert operator not in sanitized
    assert intelligence_module.sanitize_fts_query('"*^^()::') == ""
    ids = await intelligence_module.lexical_candidates(
        db,
        '"" ** NEAR \\frac',
        intelligence_module.RetrievalScope(course_id=corpus["course"].id),
    )
    assert isinstance(ids, list)


@pytest.mark.asyncio
async def test_rag_scope_zero_leakage(db) -> None:
    """测试用例：验证 rag、作用域、zero、leakage 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_corpus(db)
    other = Course(name="其他课程")
    db.add(other)
    await db.flush()
    other_session = LectureSession(course_id=other.id, title="其他课堂")
    db.add(other_session)
    await db.flush()
    other_note = NoteBlock(
        session_id=other_session.id, content_md="**梯度** 其他课程", confidence_score=0.9
    )
    db.add(other_note)
    await db.commit()
    ids = await intelligence_module._keyword_candidates(
        db, "梯度", course_id=corpus["course"].id
    )
    assert other_note.id not in ids
    assert corpus["n1"] in ids


@pytest.mark.asyncio
async def test_rag_scope_requires_explicit_filter(app_client) -> None:
    """测试用例：验证 rag、作用域、requires、explicit、过滤 的核心逻辑与接口契约。"""
    response = await app_client.post("/api/v1/rag/query", json={"question": "梯度是什么"})
    assert response.status_code == 422
    assert response.json()["errorCode"] == "VALIDATION_FAILED"


@pytest.mark.asyncio
async def test_rag_graph_one_hop_recall(db) -> None:
    """测试用例：验证 rag、图谱、one、hop、recall 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_corpus(db)
    db.add(
        KnowledgeEdge(
            source_concept="梯度",
            target_concept="矩阵",
            relation_type="prerequisite_of",
            course_id=corpus["course"].id,
            evidence_note_id=corpus["n2"],
        )
    )
    await db.commit()
    ids = await intelligence_module.graph_candidates(
        db,
        [corpus["n1"]],
        intelligence_module.RetrievalScope(course_id=corpus["course"].id),
    )
    assert corpus["n2"] in ids


def test_rag_rrf_prioritises_multi_channel() -> None:
    """测试用例：验证 rag、rrf、prioritises、multi、channel 的核心逻辑与接口契约。"""
    fused = intelligence_module.fuse_rrf(
        {"dense": ["multi", "single"], "lexical": ["multi"], "graph": ["multi"]}
    )
    assert fused[0].note_id == "multi"
    assert fused[0].score > fused[1].score


def test_rag_rrf_stable_tie_break() -> None:
    """测试用例：验证 rag、rrf、stable、tie、break 的核心逻辑与接口契约。"""
    channels = {"dense": ["b", "a"], "lexical": ["a", "b"]}
    first = [item.note_id for item in intelligence_module.fuse_rrf(channels)]
    second = [item.note_id for item in intelligence_module.fuse_rrf(channels)]
    assert first == second


@pytest.mark.asyncio
async def test_rag_rerank_candidates_capped_at_16(app_client, db, monkeypatch) -> None:
    """测试用例：验证 rag、重排、candidates、capped、at、16 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    ids = [corpus["noteId"]] + [f"missing-{i}" for i in range(21)]
    received: list[int] = []

    async def lex(*args, **kwargs):
        """处理lex。"""
        return ids

    async def dense(*args, **kwargs):
        """处理稠密向量检索。"""
        return []

    async def graph(*args, **kwargs):
        """处理图谱。"""
        return []

    async def reranker(query, documents, *, top_n=16):
        """处理reranker。"""
        received.append(len(documents))
        return [RerankHit(index=0, relevance_score=0.9)]

    monkeypatch.setattr(intelligence_module, "lexical_candidates", lex)
    monkeypatch.setattr(intelligence_module, "dense_candidates", dense)
    monkeypatch.setattr(intelligence_module, "graph_candidates", graph)
    monkeypatch.setattr(settings, "enable_rerank", True)
    await intelligence_module.retrieve(
        db,
        question="q",
        scope=intelligence_module.RetrievalScope(course_id=corpus["courseId"]),
        top_k=8,
        reranker=reranker,
    )
    assert received == [16]


@pytest.mark.asyncio
async def test_rag_rerank_timeout_falls_back(app_client, db, monkeypatch) -> None:
    """测试用例：验证 rag、重排、timeout、falls、back 的核心逻辑与接口契约。"""
    import time

    corpus = await _seed_rag_harness()

    async def lex(*args, **kwargs):
        """处理lex。"""
        return [corpus["noteId"]]

    async def dense(*args, **kwargs):
        """处理稠密向量检索。"""
        return [corpus["noteId"]]

    async def graph(*args, **kwargs):
        """处理图谱。"""
        return []

    async def slow_reranker(query, documents, *, top_n=16):
        """处理slowreranker。"""
        raise TimeoutError("boom")

    monkeypatch.setattr(intelligence_module, "lexical_candidates", lex)
    monkeypatch.setattr(intelligence_module, "dense_candidates", dense)
    monkeypatch.setattr(intelligence_module, "graph_candidates", graph)
    monkeypatch.setattr(settings, "enable_rerank", True)
    started = time.perf_counter()
    result = await intelligence_module.retrieve(
        db,
        question="q",
        scope=intelligence_module.RetrievalScope(course_id=corpus["courseId"]),
        top_k=8,
        reranker=slow_reranker,
    )
    assert time.perf_counter() - started < 0.5
    assert result.ranker_used == "rrf_fallback"
    assert "RERANK_FALLBACK" in result.warnings


@pytest.mark.asyncio
async def test_rag_rerank_disabled_falls_back(app_client, db, monkeypatch) -> None:
    """测试用例：验证 rag、重排、disabled、falls、back 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    calls = 0

    async def lex(*args, **kwargs):
        """处理lex。"""
        return [corpus["noteId"]]

    async def dense(*args, **kwargs):
        """处理稠密向量检索。"""
        return []

    async def graph(*args, **kwargs):
        """处理图谱。"""
        return []

    async def reranker(*args, **kwargs):
        """处理reranker。"""
        nonlocal calls
        calls += 1
        return []

    monkeypatch.setattr(intelligence_module, "lexical_candidates", lex)
    monkeypatch.setattr(intelligence_module, "dense_candidates", dense)
    monkeypatch.setattr(intelligence_module, "graph_candidates", graph)
    monkeypatch.setattr(settings, "enable_rerank", False)
    result = await intelligence_module.retrieve(
        db,
        question="q",
        scope=intelligence_module.RetrievalScope(course_id=corpus["courseId"]),
        top_k=8,
        reranker=reranker,
    )
    assert calls == 0
    assert result.ranker_used == "rrf_fallback"


@pytest.mark.asyncio
async def test_rag_rerank_circuit_open_skips_upstream(app_client, monkeypatch) -> None:
    """测试用例：验证 rag、重排、熔断器、打开、skips、upstream 的核心逻辑与接口契约。"""
    import gateway as gateway_module

    breaker = breakers.get("dashscope_rerank")
    for _ in range(5):
        breaker.on_failure()
    monkeypatch.setattr(settings, "dashscope_api_key", "test-key")
    calls = 0

    def _sync(*args, **kwargs):
        """内部辅助：同步_sync。"""
        nonlocal calls
        calls += 1
        return []

    monkeypatch.setattr(gateway_module, "_rerank_sync", _sync)
    with pytest.raises(CircuitOpenError):
        await gateway_module.rerank_documents("q", ["a"], top_n=1)
    assert calls == 0


def test_rag_low_relevance_warning() -> None:
    """测试用例：验证 rag、low、relevance、warning 的核心逻辑与接口契约。"""
    weak = intelligence_module.FusedCandidate("n", 0.01, {"dense": 1}, 1)
    strong = intelligence_module.FusedCandidate("n", 20.0, {"dense": 1}, 1)
    assert (
        intelligence_module.normalize_relevance([weak], [], "rrf_fallback")
        < settings.low_relevance_threshold
    )
    assert (
        intelligence_module.normalize_relevance([strong], [], "rrf_fallback")
        > settings.low_relevance_threshold
    )


def _bundle_fixture():
    """内部辅助：处理bundle测试夹具。"""
    from schemas import CitationOut

    bundles = []
    for index in range(1, 4):
        citation = CitationOut(
            label=f"Evidence: {index}",
            session_id="s",
            session_title="t",
            audio_start_ms=0,
            audio_end_ms=1000,
            ppt_page_num=None,
            note_block_id=f"n{index}",
            evidence_link_id=f"e{index}",
        )
        bundles.append(
            intelligence_module.EvidenceBundle(
                note=type("N", (), {"id": f"n{index}"})(),
                item=intelligence_module.EvidenceItem(
                    evidence_id=f"E{index}", label=citation.label, text="x"
                ),
                citation=citation,
            )
        )
    return bundles


def test_rag_citation_grounding_ratio() -> None:
    """测试用例：验证 rag、引文溯源、grounding、ratio 的核心逻辑与接口契约。"""
    bundles = _bundle_fixture()
    check = intelligence_module.verify_citations("结论 [E1] 和错误 [E99]", bundles)
    assert check.valid_ids == ["E1"]
    assert check.invalid_ids == ["E99"]
    assert abs(check.ratio - 0.5) < 0.001
    assert "[E99]" not in check.cleaned_markdown
    again = intelligence_module.verify_citations("结论 [E1] 和错误 [E99]", bundles)
    assert (again.valid_ids, again.invalid_ids, again.ratio) == (
        check.valid_ids,
        check.invalid_ids,
        check.ratio,
    )


@pytest.mark.asyncio
async def test_rag_zero_citation_repair_once(app_client) -> None:
    """测试用例：验证 rag、zero、引文溯源、修复、once 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    calls = 0

    async def answerer(question, evidence, course_name=""):
        """处理answerer。"""
        nonlocal calls
        calls += 1
        if calls == 1:
            return RagDraft(answer_md="没有引用", cited_ids=[], model="fake", latency_ms=1.0)
        return RagDraft(answer_md="有引用 [E1]", cited_ids=["E1"], model="fake", latency_ms=1.0)

    retrieval = intelligence_module.RetrievalResult(
        candidates=[intelligence_module.FusedCandidate(corpus["noteId"], 1.0, {}, 1)],
        channels={"lexical": [corpus["noteId"]]},
    )
    async with AsyncSessionLocal() as db:
        answer = await intelligence_module.answer_question(
            db,
            question="梯度",
            course_id=corpus["courseId"],
            retrieval=retrieval,
            answerer=answerer,
        )
    assert calls == 2
    assert answer.citation_grounding_ratio > 0
    assert answer.answer_md


@pytest.mark.asyncio
async def test_rag_zero_citation_hard_reject_422(app_client, monkeypatch) -> None:
    """测试用例：验证 rag、zero、引文溯源、hard、reject、422 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    retrieval = intelligence_module.RetrievalResult(
        candidates=[intelligence_module.FusedCandidate(corpus["noteId"], 1.0, {}, 1)],
        channels={"lexical": [corpus["noteId"]]},
    )

    async def uncited(question, evidence, course_name=""):
        """处理uncited。"""
        return RagDraft(answer_md="没有引用", cited_ids=[], model="fake", latency_ms=1.0)

    async def wrapper(db, **kwargs):
        """处理wrapper。"""
        return await intelligence_module.answer_question(
            db, retrieval=retrieval, answerer=uncited, **kwargs
        )

    monkeypatch.setattr(routes_module, "answer_question", wrapper)
    response = await app_client.post(
        "/api/v1/rag/query",
        json={"question": "梯度", "courseId": corpus["courseId"]},
    )
    assert response.status_code == 422
    body = response.json()
    assert body["errorCode"] == "CITATION_GROUNDING_FAILED"
    assert "answerMd" not in body
    assert "Traceback" not in response.text


@pytest.mark.asyncio
async def test_rag_stream_citations_only_valid(app_client, monkeypatch) -> None:
    """测试用例：验证 rag、流式通道、引文列表、only、valid 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()

    async def fake_stream(**kwargs):
        """构造模拟对象流式通道。"""
        yield {"type": "token", "delta": "结论 [E1] 与 [E99]"}
        yield {
            "type": "done",
            "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0},
            "latencyMs": 1.0,
        }

    async def fake_embed(texts):
        """构造模拟对象向量化嵌入。"""
        return [[0.1] * 8 for _ in texts]

    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream)
    monkeypatch.setattr(intelligence_module, "_query_sync", lambda *args: [corpus["noteId"]])
    monkeypatch.setattr(intelligence_module.model_router, "embed_texts", fake_embed)
    events = [
        event
        async for event in intelligence_module.stream_rag_events(
            question="梯度", course_id=corpus["courseId"]
        )
    ]
    citations = [event for event in events if event["type"] == "citation"]
    done = next(event for event in events if event["type"] == "done")
    assert citations
    assert all(event["evidenceId"] == "E1" for event in citations)
    assert done["citationGroundingRatio"] == 0.5


@pytest.mark.asyncio
async def test_rag_stream_zero_citation_error_event(app_client, monkeypatch) -> None:
    """测试用例：验证 rag、流式通道、zero、引文溯源、错误响应、课堂事件 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()

    async def fake_stream(**kwargs):
        """构造模拟对象流式通道。"""
        yield {"type": "token", "delta": "没有引用"}
        yield {
            "type": "done",
            "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0},
            "latencyMs": 1.0,
        }

    async def fake_embed(texts):
        """构造模拟对象向量化嵌入。"""
        return [[0.1] * 8 for _ in texts]

    async def fake_repair(*args, **kwargs):
        """构造模拟对象修复。"""
        return "仍然没有引用"

    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream)
    monkeypatch.setattr(intelligence_module, "_query_sync", lambda *args: [corpus["noteId"]])
    monkeypatch.setattr(intelligence_module.model_router, "embed_texts", fake_embed)
    monkeypatch.setattr(intelligence_module, "repair_citations", fake_repair)
    events = [
        event
        async for event in intelligence_module.stream_rag_events(
            question="梯度", course_id=corpus["courseId"]
        )
    ]
    assert events[-1]["type"] == "error"
    assert events[-1]["errorCode"] == "CITATION_GROUNDING_FAILED"
    assert not any(event["type"] == "done" for event in events)

# ---------------------------------------------------------------------------
# Phase 5 knowledge / audit gates (18) + benchmark gates (3)
# ---------------------------------------------------------------------------
RELATIONS = {
    "prerequisite_of",
    "derives_from",
    "contrasts_with",
    "analogy_to",
    "applies_to",
}


async def _seed_audit_block(db, *, confidence=0.6, block_type="concept", content="**梯度** $x$"):
    """内部辅助：处理seed严谨度审核要点块。"""
    course, lecture, audio, _audio2, board, _ppt, _marker = await _seed_lecture(db)
    block = NoteBlock(
        session_id=lecture.id,
        content_md=content,
        block_type=block_type,
        confidence_score=confidence,
        needs_review=confidence < 0.75,
    )
    db.add(block)
    await db.flush()
    db.add_all(
        [
            EvidenceLink(
                note_block_id=block.id,
                audio_segment_id=audio.id,
                audio_start_ms=0,
                audio_end_ms=6000,
            ),
            EvidenceLink(
                note_block_id=block.id,
                visual_snapshot_id=board.id,
                audio_start_ms=15000,
                audio_end_ms=15000,
            ),
        ]
    )
    await db.commit()
    return {
        "course": course,
        "lecture": lecture,
        "block": block,
        "audio": audio,
        "board": board,
    }


async def _four_table_hashes(db) -> str:
    """内部辅助：处理four数据表hashes。"""
    blocks = list((await db.execute(select(NoteBlock))).scalars().all())
    audio = list((await db.execute(select(AudioSegment))).scalars().all())
    visuals = list((await db.execute(select(VisualSnapshot))).scalars().all())
    payload = json.dumps(
        {
            "notes": [(b.id, b.content_md, b.updated_at) for b in blocks],
            "audio": [(a.id, a.transcript) for a in audio],
            "visual": [(v.id, v.parsed_markdown, v.latex_blocks) for v in visuals],
        },
        default=str,
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@pytest.mark.asyncio
async def test_knowledge_extract_structured_triples(db) -> None:
    """测试用例：验证 知识图谱、提取、structured、triples 的核心逻辑与接口契约。"""
    from schemas import KnowledgeGraphBatch, KnowledgeTriple

    corpus = await _seed_rag_corpus(db)
    block = await db.get(NoteBlock, corpus["n1"])

    async def extractor(blocks):
        """处理extractor。"""
        return KnowledgeGraphBatch(
            triples=[
                KnowledgeTriple(
                    source_concept="梯度",
                    target_concept="偏导数",
                    relation_type="derives_from",
                    evidence_note_id=block.id,
                    rationale="test",
                )
            ]
        )

    batch = await intelligence_module.extract_knowledge_triples([block], extractor=extractor)
    report = await intelligence_module.upsert_knowledge(
        db, batch.triples, course_id=corpus["course"].id
    )
    assert len(batch.triples) == 1
    assert report.edges_created == 1
    edge = await db.scalar(select(KnowledgeEdge).limit(1))
    assert edge is not None and edge.relation_type in RELATIONS


@pytest.mark.asyncio
async def test_knowledge_relation_enum_enforced(db) -> None:
    """测试用例：验证 知识图谱、relation、enum、enforced 的核心逻辑与接口契约。"""
    from schemas import KnowledgeGraphBatch, KnowledgeTriple

    corpus = await _seed_rag_corpus(db)
    block = await db.get(NoteBlock, corpus["n1"])

    async def extractor(blocks):
        """处理extractor。"""
        invalid = KnowledgeTriple.model_construct(
            source_concept="梯度",
            target_concept="偏导数",
            relation_type="related_to",
            evidence_note_id=block.id,
            rationale="legacy",
        )
        return KnowledgeGraphBatch.model_construct(triples=[invalid], rejected=0)

    batch = await intelligence_module.extract_knowledge_triples([block], extractor=extractor)
    assert batch.triples == []
    assert batch.rejected >= 1


def test_knowledge_canonical_key_normalization() -> None:
    """测试用例：验证 知识图谱、canonical、密钥、normalization 的核心逻辑与接口契约。"""
    a = intelligence_module.canonicalize_concept("Linear  Algebra")
    b = intelligence_module.canonicalize_concept("linear algebra")
    c = intelligence_module.canonicalize_concept("Ｌｉｎｅａｒ Ａｌｇｅｂｒａ")
    assert a[0] == b[0] == c[0] == "linear algebra"


@pytest.mark.asyncio
async def test_knowledge_same_course_unique_cross_course_isolated(db) -> None:
    """测试用例：验证 知识图谱、same、课程、unique、cross、isolated 的核心逻辑与接口契约。"""
    from schemas import KnowledgeTriple

    corpus = await _seed_rag_corpus(db)
    block = await db.get(NoteBlock, corpus["n1"])
    other = Course(name="另一课程")
    db.add(other)
    await db.flush()
    other_lecture = LectureSession(course_id=other.id, title="另一课堂")
    db.add(other_lecture)
    await db.flush()
    other_note = NoteBlock(session_id=other_lecture.id, content_md="线性代数", confidence_score=0.9)
    db.add(other_note)
    await db.commit()
    triple = KnowledgeTriple(
        source_concept="Linear Algebra",
        target_concept="Matrix",
        relation_type="prerequisite_of",
        evidence_note_id=block.id,
        rationale="",
    )
    await intelligence_module.upsert_knowledge(db, [triple], course_id=corpus["course"].id)
    other_triple = triple.model_copy(update={"evidence_note_id": other_note.id})
    await intelligence_module.upsert_knowledge(db, [other_triple], course_id=other.id)
    nodes = list((await db.execute(select(KnowledgeNode))).scalars().all())
    matches = [n for n in nodes if n.canonical_key == "linear algebra"]
    assert len(matches) == 2
    assert {n.course_id for n in matches} == {corpus["course"].id, other.id}


@pytest.mark.asyncio
async def test_knowledge_incremental_idempotent_merge(db) -> None:
    """测试用例：验证 知识图谱、incremental、idempotent、合并 的核心逻辑与接口契约。"""
    from schemas import KnowledgeTriple

    corpus = await _seed_rag_corpus(db)
    block = await db.get(NoteBlock, corpus["n1"])
    triple = KnowledgeTriple(
        source_concept="梯度",
        target_concept="偏导数",
        relation_type="derives_from",
        evidence_note_id=block.id,
        rationale="",
    )
    await intelligence_module.upsert_knowledge(db, [triple], course_id=corpus["course"].id)
    first_nodes = int(await db.scalar(select(func.count()).select_from(KnowledgeNode)) or 0)
    first_edges = int(await db.scalar(select(func.count()).select_from(KnowledgeEdge)) or 0)
    await intelligence_module.upsert_knowledge(db, [triple], course_id=corpus["course"].id)
    second_nodes = int(await db.scalar(select(func.count()).select_from(KnowledgeNode)) or 0)
    second_edges = int(await db.scalar(select(func.count()).select_from(KnowledgeEdge)) or 0)
    assert (first_nodes, first_edges) == (second_nodes, second_edges)
    edge = await db.scalar(select(KnowledgeEdge).where(KnowledgeEdge.source_node_id.is_not(None)))
    assert edge is not None and edge.weight >= 2


@pytest.mark.asyncio
async def test_knowledge_edge_requires_existing_evidence(db) -> None:
    """测试用例：验证 知识图谱、知识关系边、requires、existing、证据链 的核心逻辑与接口契约。"""
    from schemas import KnowledgeTriple

    corpus = await _seed_rag_corpus(db)
    triple = KnowledgeTriple(
        source_concept="A",
        target_concept="B",
        relation_type="derives_from",
        evidence_note_id="missing-note",
        rationale="",
    )
    report = await intelligence_module.upsert_knowledge(
        db, [triple], course_id=corpus["course"].id
    )
    assert report.rejected >= 1
    assert int(await db.scalar(select(func.count()).select_from(KnowledgeEdge)) or 0) == 0


@pytest.mark.asyncio
async def test_knowledge_legacy_related_to_read_only(app_client) -> None:
    """测试用例：验证 知识图谱、旧版兼容、related、to、读取、only 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    async with AsyncSessionLocal() as db:
        db.add(
            KnowledgeEdge(
                source_concept="旧概念A",
                target_concept="旧概念B",
                relation_type="related_to",
                course_id=corpus["courseId"],
                evidence_note_id=corpus["noteId"],
            )
        )
        await db.commit()
    response = await app_client.get(f"/api/v1/graph?courseId={corpus['courseId']}")
    assert response.status_code == 200
    data = response.json()
    legacy = [edge for edge in data["edges"] if edge["relationType"] == "related_to"]
    assert legacy and legacy[0]["legacy"] is True


@pytest.mark.asyncio
async def test_knowledge_graph_endpoint_scoped(app_client) -> None:
    """测试用例：验证 知识图谱、图谱、endpoint、scoped 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    async with AsyncSessionLocal() as db:
        node = KnowledgeNode(
            course_id=corpus["courseId"],
            canonical_key="梯度",
            label="梯度",
            note_id=corpus["noteId"],
        )
        db.add(node)
        await db.flush()
        db.add(
            KnowledgeEdge(
                source_concept="梯度",
                target_concept="下降",
                relation_type="derives_from",
                course_id=corpus["courseId"],
                evidence_note_id=corpus["noteId"],
                source_node_id=node.id,
                target_node_id=node.id,
            )
        )
        await db.commit()
    data = (await app_client.get(f"/api/v1/graph?courseId={corpus['courseId']}")).json()
    assert data["nodes"]
    assert all(node["courseId"] == corpus["courseId"] for node in data["nodes"])


@pytest.mark.asyncio
async def test_knowledge_concept_detail_returns_notes(app_client) -> None:
    """测试用例：验证 知识图谱、concept、detail、returns、笔记列表 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    async with AsyncSessionLocal() as db:
        node = KnowledgeNode(
            course_id=corpus["courseId"], canonical_key="梯度", label="梯度", note_id=corpus["noteId"]
        )
        db.add(node)
        await db.flush()
        db.add(
            KnowledgeEdge(
                source_concept="梯度",
                target_concept="下降",
                relation_type="derives_from",
                course_id=corpus["courseId"],
                evidence_note_id=corpus["noteId"],
                source_node_id=node.id,
                target_node_id=node.id,
            )
        )
        await db.commit()
    response = await app_client.get("/api/v1/graph/concepts/梯度")
    assert response.status_code == 200
    assert response.json()["notes"]


@pytest.mark.asyncio
async def test_knowledge_missing_key_503(app_client, monkeypatch) -> None:
    """测试用例：验证 知识图谱、missing、密钥、503 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    monkeypatch.setattr(settings, "deepseek_api_key", "")
    response = await app_client.post(
        "/api/v1/graph/extract", json={"sessionId": corpus["sessionId"]}
    )
    assert response.status_code == 503
    assert response.json()["errorCode"] == "AI_PROVIDER_UNCONFIGURED"


@pytest.mark.asyncio
async def test_audit_trigger_selection(db) -> None:
    """测试用例：验证 严谨度审核、trigger、selection 的核心逻辑与接口契约。"""
    low = await _seed_audit_block(db, confidence=0.6)
    high = NoteBlock(
        session_id=low["lecture"].id,
        content_md="普通笔记",
        confidence_score=0.9,
        needs_review=False,
    )
    formula = NoteBlock(
        session_id=low["lecture"].id,
        content_md="$$x$$",
        block_type="formula",
        confidence_score=0.9,
        needs_review=False,
    )
    db.add_all([high, formula])
    await db.commit()
    candidates = await intelligence_module.select_audit_candidates(db, session_id=low["lecture"].id)
    ids = {block.id for block in candidates}
    assert low["block"].id in ids
    assert high.id not in ids
    assert formula.id in ids


@pytest.mark.asyncio
async def test_audit_dual_pass_contradiction(db) -> None:
    """测试用例：验证 严谨度审核、dual、pass、contradiction 的核心逻辑与接口契约。"""
    from schemas import AuditVerdict

    seeded = await _seed_audit_block(db)

    async def auditor(block, audio_text, visual_text):
        """处理auditor。"""
        return AuditVerdict(
            verdict="contradiction",
            issues=["音频与板书冲突"],
            corrected_markdown=None,
            reasoning_summary="冲突",
        )

    outcome = await intelligence_module.run_audit(
        db, block_id=seeded["block"].id, auditor=auditor
    )
    assert outcome.status == "succeeded"
    assert outcome.verdict in {"contradiction", "minor_fix"}
    assert any("冲突" in issue for issue in outcome.issues)


@pytest.mark.asyncio
async def test_audit_verdict_schema_retry(monkeypatch) -> None:
    """测试用例：验证 严谨度审核、verdict、数据库结构、重试策略 的核心逻辑与接口契约。"""
    calls = 0
    responses = [
        ChatResult(text="{bad", model="m", latency_ms=1.0),
        ChatResult(
            text='{"verdict":"verified","issues":[],"corrected_markdown":null,"reasoning_summary":"ok"}',
            model="m",
            latency_ms=1.0,
        ),
    ]

    async def fake_chat(**kwargs):
        """构造模拟对象对话。"""
        nonlocal calls
        calls += 1
        return responses.pop(0)

    monkeypatch.setattr(model_router, "chat", fake_chat)
    from schemas import AuditVerdict

    verdict, _ = await generate_structured(
        AuditVerdict, [{"role": "user", "content": "x"}], task="audit.note", tier="reasoning"
    )
    assert verdict.verdict == "verified"
    assert calls == 2


@pytest.mark.asyncio
async def test_audit_read_only_original_bytes(db) -> None:
    """测试用例：验证 严谨度审核、读取、only、original、bytes 的核心逻辑与接口契约。"""
    from schemas import AuditVerdict

    seeded = await _seed_audit_block(db)
    before = await _four_table_hashes(db)

    async def auditor(block, audio_text, visual_text):
        """处理auditor。"""
        return AuditVerdict(
            verdict="minor_fix", issues=["x"], corrected_markdown="修正", reasoning_summary="s"
        )

    await intelligence_module.run_audit(db, block_id=seeded["block"].id, auditor=auditor)
    after = await _four_table_hashes(db)
    assert before == after


@pytest.mark.asyncio
async def test_audit_record_persisted_status(db) -> None:
    """测试用例：验证 严谨度审核、记录、persisted、状态 的核心逻辑与接口契约。"""
    from schemas import AuditVerdict

    seeded = await _seed_audit_block(db)

    async def auditor(block, audio_text, visual_text):
        """处理auditor。"""
        return AuditVerdict(verdict="verified", issues=[], reasoning_summary="ok")

    await intelligence_module.run_audit(db, block_id=seeded["block"].id, auditor=auditor)
    await intelligence_module.run_audit(db, block_id=seeded["block"].id, auditor=auditor)
    records = list((await db.execute(select(AuditRecord))).scalars().all())
    assert len(records) >= 2
    assert all(record.status == "succeeded" for record in records)
    assert all(record.verdict == "verified" for record in records)


@pytest.mark.asyncio
async def test_audit_single_channel_degraded(db) -> None:
    """测试用例：验证 严谨度审核、single、channel、degraded 的核心逻辑与接口契约。"""
    from schemas import AuditVerdict

    seeded = await _seed_audit_block(db)
    async with AsyncSessionLocal() as _:
        pass
    # Remove visual evidence from the unit session.
    visual_links = list(
        (
            await db.execute(
                select(EvidenceLink).where(
                    EvidenceLink.note_block_id == seeded["block"].id,
                    EvidenceLink.visual_snapshot_id.is_not(None),
                )
            )
        )
        .scalars()
        .all()
    )
    for link in visual_links:
        await db.delete(link)
    await db.commit()

    async def auditor(block, audio_text, visual_text):
        """处理auditor。"""
        return AuditVerdict(verdict="verified", issues=[], reasoning_summary="ok")

    outcome = await intelligence_module.run_audit(
        db, block_id=seeded["block"].id, auditor=auditor
    )
    assert outcome.status == "succeeded"
    assert "MISSING_CHANNEL:visual" in outcome.issues


@pytest.mark.asyncio
async def test_audit_failure_no_pollution(db) -> None:
    """测试用例：验证 严谨度审核、failure、no、pollution 的核心逻辑与接口契约。"""
    seeded = await _seed_audit_block(db)
    before = await _four_table_hashes(db)

    async def auditor(block, audio_text, visual_text):
        """处理auditor。"""
        raise ModelCallError("upstream down")

    outcome = await intelligence_module.run_audit(
        db, block_id=seeded["block"].id, auditor=auditor
    )
    after = await _four_table_hashes(db)
    assert outcome.status == "failed"
    assert outcome.verdict is None
    assert outcome.verdict != "verified"
    assert before == after


@pytest.mark.asyncio
async def test_audit_no_evidence_block_rejected(db) -> None:
    """测试用例：验证 严谨度审核、no、证据链、要点块、rejected 的核心逻辑与接口契约。"""
    course = Course(name="无证据课程")
    db.add(course)
    await db.flush()
    lecture = LectureSession(course_id=course.id, title="无证据课堂")
    db.add(lecture)
    await db.flush()
    block = NoteBlock(session_id=lecture.id, content_md="孤立笔记", confidence_score=0.5)
    db.add(block)
    await db.commit()
    with pytest.raises(intelligence_module.ValidationError):
        await intelligence_module.run_audit(db, block_id=block.id, force=True)


@pytest.mark.asyncio
async def test_benchmark_twenty_way_mixed_concurrency(app_client) -> None:
    """测试用例：验证 benchmark、twenty、way、mixed、concurrency 的核心逻辑与接口契约。"""
    import time

    async def warm_batch() -> None:
        """处理warm批量处理。"""
        await asyncio.gather(
            *(app_client.get("/api/v1/courses") for _ in range(settings.concurrency_benchmark_width))
        )

    for _ in range(max(1, settings.benchmark_warmup_rounds)):
        await warm_batch()

    async def one() -> tuple[float, int, str]:
        """处理one。"""
        started = time.perf_counter()
        response = await app_client.get("/api/v1/courses")
        return time.perf_counter() - started, response.status_code, response.text

    results = await asyncio.gather(
        *(one() for _ in range(settings.concurrency_benchmark_width))
    )
    durations = sorted(result[0] * 1000 for result in results)
    p95 = durations[math.ceil(0.95 * len(durations)) - 1]
    assert all(code < 500 for _, code, _ in results)
    assert not any("database is locked" in text for _, _, text in results)
    assert p95 < settings.benchmark_p95_budget_ms


@pytest.mark.asyncio
async def test_benchmark_idempotent_race_single_row(app_client) -> None:
    """测试用例：验证 benchmark、idempotent、race、single、数据行 的核心逻辑与接口契约。"""
    lecture = await _create_stream_lecture(app_client, "基准幂等课堂")
    pdf = _make_pdf(1)
    headers = {"Idempotency-Key": "bench-race"}
    first = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
        files={"file": ("a.pdf", pdf, "application/pdf")},
        headers=headers,
    )
    assert first.status_code == 202

    async def repeat():
        """处理repeat。"""
        return await app_client.post(
            f"/api/v1/sessions/{lecture['id']}/ppt-upload/async",
            files={"file": ("a.pdf", pdf, "application/pdf")},
            headers=headers,
        )

    responses = await asyncio.gather(*(repeat() for _ in range(6)))
    assert all(response.status_code == 202 for response in responses)
    assert await _job_count(lecture["id"]) == 1
    assert any(response.headers.get("X-Idempotent-Replay") == "true" for response in responses)


@pytest.mark.asyncio
async def test_benchmark_data_consistency_counts(app_client) -> None:
    """测试用例：验证 benchmark、数据、consistency、counts 的核心逻辑与接口契约。"""
    async with AsyncSessionLocal() as db:
        before = int(await db.scalar(select(func.count()).select_from(Course)) or 0)
    for index in range(5):
        response = await app_client.post("/api/v1/courses", json={"name": f"一致性课程{index}"})
        assert response.status_code == 201
    async with AsyncSessionLocal() as db:
        after = int(await db.scalar(select(func.count()).select_from(Course)) or 0)
        duplicates = int(
            await db.scalar(
                text(
                    "SELECT COUNT(*) FROM ("
                    "SELECT session_id, sha256 FROM audio_segments "
                    "WHERE sha256 <> '' GROUP BY session_id, sha256 HAVING COUNT(*) > 1)"
                )
            )
            or 0
        )
    assert after - before == 5
    assert duplicates == 0

# ---------------------------------------------------------------------------
# App convenience features: in-App LLM settings, CRUD, Search, Quick-Note & SM-2
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_app_features_model_settings_hot_reload_and_masking(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 FastAPI应用、features、大模型、系统设置、hot、reload、and 的核心逻辑与接口契约。"""
    initial = await app_client.get("/api/v1/settings/models")
    assert initial.status_code == 200
    data = initial.json()
    assert data["presets"]
    assert data["deepseekConfigured"] is False

    updated = await app_client.put(
        "/api/v1/settings/models",
        json={
            "deepseekApiKey": "sk-test-hotreload-9988",
            "deepseekBaseUrl": "https://api.deepseek.com",
            "enableRerank": False,
        },
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["deepseekConfigured"] is True
    assert body["deepseekKeyMasked"] == "sk-t****9988"
    assert "sk-test-hotreload-9988" not in updated.text
    assert body["enableRerank"] is False

    disabled = await app_client.put("/api/v1/settings/models", json={"disabledModels": ["deepseek-v4-flash"]})
    assert disabled.json()["disabledModels"] == ["deepseek-flash"]
    enabled = await app_client.put("/api/v1/settings/models", json={"disabledModels": []})
    assert enabled.json()["disabledModels"] == []
    assert (await app_client.get("/api/v1/settings/models")).json()["disabledModels"] == []

    # Restore clean state for subsequent tests
    await app_client.put(
        "/api/v1/settings/models",
        json={"deepseekApiKey": "", "enableRerank": True},
    )


@pytest.mark.asyncio
async def test_quick_note_and_doubt_idempotency(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 随手速记、笔记、and、课堂疑问点、幂等键 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "幂等速记课程"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "幂等速记课堂"},
        )
    ).json()
    note_body = {"text": "同一个速记动作重复提交只入库一次。", "atMs": 3000}
    note_headers = {"Idempotency-Key": "quick-note-action-1"}
    first = await app_client.post(
        f"/api/v1/sessions/{session['id']}/quick-note",
        json=note_body,
        headers=note_headers,
    )
    second = await app_client.post(
        f"/api/v1/sessions/{session['id']}/quick-note",
        json=note_body,
        headers=note_headers,
    )
    assert first.status_code == 201 and second.status_code == 201, second.text
    assert second.headers.get("X-Idempotent-Replay") == "true"
    assert second.json()["id"] == first.json()["id"]

    other = await app_client.post(
        f"/api/v1/sessions/{session['id']}/quick-note",
        json=note_body,
        headers={"Idempotency-Key": "quick-note-action-2"},
    )
    assert other.status_code == 201
    assert other.json()["id"] != first.json()["id"]

    marker_body = {"atMs": 4000, "label": "同一疑问动作"}
    marker_headers = {"Idempotency-Key": "doubt-action-1"}
    marker_first = await app_client.post(
        f"/api/v1/sessions/{session['id']}/doubt-marker",
        json=marker_body,
        headers=marker_headers,
    )
    marker_second = await app_client.post(
        f"/api/v1/sessions/{session['id']}/doubt-marker",
        json=marker_body,
        headers=marker_headers,
    )
    assert marker_first.status_code == 201 and marker_second.status_code == 201
    assert marker_second.headers.get("X-Idempotent-Replay") == "true"
    assert marker_second.json()["id"] == marker_first.json()["id"]

    marker_other = await app_client.post(
        f"/api/v1/sessions/{session['id']}/doubt-marker",
        json=marker_body,
        headers={"Idempotency-Key": "doubt-action-2"},
    )
    assert marker_other.status_code == 201
    assert marker_other.json()["id"] != marker_first.json()["id"]

    for resolved in (True, False, True):
        patched = await app_client.patch(
            f"/api/v1/doubt-markers/{marker_first.json()['id']}",
            json={"resolved": resolved},
        )
        assert patched.status_code == 200
        assert patched.json()["resolved"] is resolved


@pytest.mark.asyncio
async def test_app_features_full_crud_quick_note_and_search(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 FastAPI应用、features、full、crud、随手速记、笔记、and 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "自动控制原理"})).json()
    patched_course = (
        await app_client.patch(
            f"/api/v1/courses/{course['id']}", json={"name": "现代控制理论"}
        )
    ).json()
    assert patched_course["name"] == "现代控制理论"

    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "状态空间与能控性"},
        )
    ).json()

    quick = await app_client.post(
        f"/api/v1/sessions/{session['id']}/quick-note",
        json={"text": "卡尔曼能控性判据要求能控性矩阵满秩。", "atMs": 12000},
    )
    assert quick.status_code == 201
    note = quick.json()
    assert note["evidence"]

    search = await app_client.get(
        "/api/v1/search", params={"q": "能控性", "courseId": course["id"]}
    )
    assert search.status_code == 200
    assert search.json()["total"] >= 1

    marker = (
        await app_client.post(
            f"/api/v1/sessions/{session['id']}/doubt-marker",
            json={"atMs": 5000, "label": "矩阵秩怎么算"},
        )
    ).json()
    resolved = (
        await app_client.patch(
            f"/api/v1/doubt-markers/{marker['id']}", json={"resolved": True}
        )
    ).json()
    assert resolved["resolved"] is True

    del_note = await app_client.delete(f"/api/v1/notes/{note['id']}")
    assert del_note.status_code == 200 and del_note.json()["deleted"] is True

    del_session = await app_client.delete(f"/api/v1/sessions/{session['id']}")
    assert del_session.status_code == 200 and del_session.json()["deleted"] is True

    del_course = await app_client.delete(f"/api/v1/courses/{course['id']}")
    assert del_course.status_code == 200 and del_course.json()["deleted"] is True


@pytest.mark.asyncio
async def test_app_features_flashcards_and_sm2_review(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 FastAPI应用、features、闪卡列表、and、sm2、复习评分 的核心逻辑与接口契约。"""
    from schemas import FlashcardBatch, FlashcardDraft

    course = (await app_client.post("/api/v1/courses", json={"name": "概率论"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions", json={"courseId": course["id"], "title": "贝叶斯公式"}
        )
    ).json()
    note = (
        await app_client.post(
            f"/api/v1/sessions/{session['id']}/quick-note",
            json={"text": "贝叶斯公式通过先验概率与似然更新后验概率。"},
        )
    ).json()

    async def fake_generate(session_id: str, db, *, max_cards: int = 8):
        """构造模拟对象生成。"""
        async def gen(blocks, limit):
            """处理gen。"""
            return FlashcardBatch(
                cards=[
                    FlashcardDraft(
                        front_md="贝叶斯公式的核心作用是什么？",
                        back_md="结合先验概率与似然函数更新后验概率。",
                        note_block_id=note["id"],
                        tags=["贝叶斯"],
                    )
                ]
            )

        return await intelligence_module.generate_flashcards_for_session(
            session_id, db, max_cards=max_cards, generator=gen
        )

    monkeypatch.setattr(routes_module, "generate_flashcards_for_session", fake_generate)
    created = await app_client.post(
        f"/api/v1/sessions/{session['id']}/flashcards/generate",
        json={"maxCards": 5},
    )
    assert created.status_code == 201
    cards = created.json()
    assert len(cards) == 1
    card_id = cards[0]["id"]

    due = await app_client.get(
        "/api/v1/flashcards", params={"courseId": course["id"], "dueOnly": "true"}
    )
    assert due.status_code == 200
    assert any(c["id"] == card_id for c in due.json())

    reviewed = await app_client.post(
        f"/api/v1/flashcards/{card_id}/review", json={"quality": 5}
    )
    assert reviewed.status_code == 200
    rbody = reviewed.json()
    assert rbody["repetitions"] == 1
    assert rbody["intervalDays"] == 1
    assert rbody["easeFactor"] >= 2.5

    deleted = await app_client.delete(f"/api/v1/flashcards/{card_id}")
    assert deleted.status_code == 200


# ---------------------------------------------------------------------------
# Math typesetting and export (Phase: formula typography)
# ---------------------------------------------------------------------------
async def _seed_export_session(blocks: list[tuple[str, str, str]]) -> str:
    """内部辅助：处理seed导出课堂实录。"""
    async with AsyncSessionLocal() as db:
        course = Course(name="公式导出课程", code=f"FORMULA-{uuid.uuid4().hex[:6]}")
        db.add(course)
        await db.flush()
        session = LectureSession(course_id=course.id, title="公式导出课堂")
        db.add(session)
        await db.flush()
        for index, (content, block_type, _label) in enumerate(blocks):
            db.add(
                NoteBlock(
                    session_id=session.id,
                    content_md=content,
                    block_type=block_type,
                    confidence_score=0.9,
                    order_index=index,
                    title=f"公式笔记 {index}",
                )
            )
        await db.commit()
        return session.id


def _local(tag: str) -> str:
    """内部辅助：处理local。"""
    return tag.rsplit("}", 1)[-1]


def _document_xml(payload: bytes) -> str:
    """内部辅助：处理documentxml。"""
    import zipfile
    from io import BytesIO

    with zipfile.ZipFile(BytesIO(payload)) as archive:
        return archive.read("word/document.xml").decode("utf-8")


@pytest.mark.asyncio
async def test_export_markdown_normalizes_same_line_block_formula(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 导出、Markdown文档、normalizes、same、line、要点块、公式 的核心逻辑与接口契约。"""
    from math_typeset import normalize_block_math

    session_id = await _seed_export_session(
        [(r"**电场** 强度：$$\vec{E} = \frac{\vec{F}}{q_0}$$", "formula", "电场")]
    )
    response = await app_client.get(f"/api/v1/export/{session_id}.md")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/markdown")
    text = response.text
    assert "：$$" not in text
    assert "\n$$\n" + r"\vec{E} = \frac{\vec{F}}{q_0}" + "\n$$" in text
    assert normalize_block_math("$$a+b$$ 且 $$c+d$$") == "$$\na+b\n$$\n且\n$$\nc+d\n$$"


@pytest.mark.asyncio
async def test_export_docx_uses_omml_block_and_inline_formulas(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 导出、Word(.docx)文档、uses、omml、要点块、and、inline 的核心逻辑与接口契约。"""
    session_id = await _seed_export_session(
        [
            (r"**电场** 强度：$$\vec{E} = \frac{\vec{F}}{q_0}$$", "formula", "电场"),
            ("电势 $V$ 沿电场线降低。", "concept", "电势"),
            ("$$x^2$$", "formula", "平方"),
        ]
    )
    response = await app_client.get(f"/api/v1/export/{session_id}.docx")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    xml = _document_xml(response.content)
    assert "<m:oMath>" in xml
    assert "<m:oMathPara>" in xml
    assert "$$" not in xml
    assert 'w:ascii="Times New Roman"' in xml
    assert 'w:eastAsia="Microsoft YaHei"' in xml
    assert 'w:ascii="Cambria Math"' in xml

    from xml.etree import ElementTree as ET
    from io import BytesIO
    from docx.oxml.ns import qn

    root = ET.fromstring(xml)
    paragraphs = [element for element in root.iter() if _local(element.tag) == "p"]
    inline_paragraphs = []
    block_paragraphs = []
    for paragraph in paragraphs:
        texts = "".join(
            element.text or ""
            for element in paragraph.iter()
            if _local(element.tag) == "t"
        )
        has_inline = any(_local(element.tag) == "oMath" for element in paragraph.iter())
        has_block = any(_local(element.tag) == "oMathPara" for element in paragraph.iter())
        if "电势" in texts and has_inline:
            inline_paragraphs.append(paragraph)
        if has_block:
            block_paragraphs.append(paragraph)
    assert inline_paragraphs
    assert block_paragraphs
    assert any(
        element.get(qn("w:val")) == "center"
        for paragraph in block_paragraphs
        for element in paragraph.iter()
        if _local(element.tag) == "jc"
    )

    from docx import Document

    reopened = Document(BytesIO(response.content))
    assert reopened.paragraphs


@pytest.mark.asyncio
async def test_export_preserves_code_currency_and_degrades_unsupported(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 导出、preserves、验证码、currency、and、degrades、unsupported 的核心逻辑与接口契约。"""
    session_id = await _seed_export_session(
        [
            (
                '代码：\n\n```\nconst price = "$$100$$"\n```\n\n预算 $100，公式 $$b^2$$',
                "formula",
                "混排",
            ),
            (r"$$\begin{align}a&=b\\c&=d\end{align}$$", "formula", "降级"),
        ]
    )
    markdown = await app_client.get(f"/api/v1/export/{session_id}.md")
    assert markdown.status_code == 200
    assert 'const price = "$$100$$"' in markdown.text
    assert "预算 $100" in markdown.text
    assert "\n$$\nb^2\n$$" in markdown.text

    docx = await app_client.get(f"/api/v1/export/{session_id}.docx")
    assert docx.status_code == 200
    xml = _document_xml(docx.content)
    assert 'const price = "$$100$$"' in xml
    assert "预算 $100" in xml
    assert "$$b^2$$" not in xml
    assert r"\begin{align}" in xml
    assert "<m:oMath>" in xml


@pytest.mark.asyncio
async def test_export_contract_and_missing_session(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 导出、contract、and、missing、课堂实录 的核心逻辑与接口契约。"""
    session_id = await _seed_export_session([("$$a+b$$", "formula", "合同")])
    md = await app_client.get(f"/api/v1/export/{session_id}.md")
    docx = await app_client.get(f"/api/v1/export/{session_id}.docx")
    assert md.status_code == docx.status_code == 200
    assert md.headers["content-disposition"] == f'attachment; filename="scholarpulse-{session_id}.md"'
    assert docx.headers["content-disposition"] == f'attachment; filename="scholarpulse-{session_id}.docx"'
    missing = await app_client.get("/api/v1/export/does-not-exist.md")
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_math_normalize_shared_vectors() -> None:
    """测试用例：验证 数学公式、规范化、shared、vectors 的核心逻辑与接口契约。"""
    from math_typeset import normalize_block_math

    payload = json.loads(
        (Path(__file__).resolve().parents[2] / "data" / "math-normalize-cases.json").read_text(
            encoding="utf-8"
        )
    )
    failures = [
        case["id"]
        for case in payload["cases"]
        if normalize_block_math(case["input"]) != case["expectNormalized"]
    ]
    assert failures == []
    assert normalize_block_math("$$a$$ 且 $$b$$") == "$$\na\n$$\n且\n$$\nb\n$$"
    assert normalize_block_math(normalize_block_math("$$a$$ 且 $$b$$")) == normalize_block_math(
        "$$a$$ 且 $$b$$"
    )
# ---------------------------------------------------------------------------
# Phase 1 P0 hardening & 90-minute audio readiness regression tests
# ---------------------------------------------------------------------------
def test_phase1_opus_and_aac_magic_bytes() -> None:
    """测试用例：阶段 1 验证 opus、and、aac、magic、bytes 的核心逻辑与接口契约。"""
    from config import validate_magic_bytes

    opus_header = b"OggS" + b"\x00" * 24 + b"OpusHead" + b"\x00" * 16
    assert validate_magic_bytes(opus_header, {"opus", "ogg"}) == "opus"
    assert validate_magic_bytes(opus_header, {"ogg"}) == "ogg"
    aac_header = b"\xff\xf1\x50\x80\x00\x1f\xfc" + b"\x00" * 8
    assert validate_magic_bytes(aac_header, {"aac"}) == "aac"
    assert settings.audio_target_max_minutes == 90


@pytest.mark.asyncio
async def test_phase1_stream_rag_degrades_offline_without_dashscope(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：阶段 1 验证 流式通道、rag、degrades、offline、without、dashscope 的核心逻辑与接口契约。"""
    corpus = await _seed_rag_harness()
    monkeypatch.setattr(settings, "dashscope_api_key", None)
    monkeypatch.setattr(settings, "enable_rerank", False)

    async def fake_stream(**kwargs):
        """构造模拟对象流式通道。"""
        yield {"type": "token", "delta": "离线检索结论 [E1]"}
        yield {
            "type": "done",
            "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0},
            "latencyMs": 1.0,
        }

    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream)
    events = [
        event
        async for event in intelligence_module.stream_rag_events(
            question="梯度", course_id=corpus["courseId"]
        )
    ]
    assert any(event["type"] == "citation" and event["evidenceId"] == "E1" for event in events)
    done = next(event for event in events if event["type"] == "done")
    assert done["rankerUsed"] == "rrf_fallback"
    assert done["citationGroundingRatio"] == 1.0


@pytest.mark.asyncio
@pytest.mark.parametrize("web_search,provider", [(True, "deepseek"), (True, "dashscope"), (False, None)])
async def test_agent_web_sources_and_model_connection(app_client, monkeypatch, web_search, provider):
    """测试用例：验证 AI助教、web、sources、and、大模型、connection 的核心逻辑与接口契约。"""
    query = "large language models"
    url = "https://doi.org/10.1234/example"
    monkeypatch.setattr(settings, "deepseek_api_key", "test" if provider == "deepseek" else None)
    monkeypatch.setattr(settings, "dashscope_api_key", "test" if provider == "dashscope" else None)

    async def search(question):
        """检索search。"""
        assert web_search and question == query
        return [{"provider": "Crossref", "title": "Search result", "url": url, "summary": "Abstract"}], ["arXiv"]

    async def model_stream(**kwargs):
        """处理大模型流式通道。"""
        assert kwargs["provider"] == provider
        assert f"[W1] Search result (Crossref)\n{url}\nAbstract" in kwargs["messages"][-1]["content"]
        yield {"type": "token", "delta": "文献解读 [W1]"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}}

    monkeypatch.setattr(intelligence_module, "_search_public_web", search)
    monkeypatch.setattr(intelligence_module, "stream_events", model_stream)
    response = await app_client.post("/api/v1/agent/chat/stream", json={
        "question": query, "web_search": web_search, "discipline_override": "general",
    })
    assert response.status_code == 200
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    if web_search:
        assert any(event.get("evidenceId") == "W1" and event.get("url") == url for event in events)
        assert any("arXiv" in (event.get("detail") or "") for event in events)
        assert events[-1]["type"] == "done"
    else:
        assert not any(event.get("step") == "web_search" for event in events)
        assert events[-1]["errorCode"] == "AI_PROVIDER_UNCONFIGURED"


@pytest.mark.asyncio
async def test_agent_keeps_selected_model_and_rejects_disabled_model(app_client, monkeypatch):
    """测试用例：验证 AI助教、keeps、selected、大模型、and、rejects、disabled 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "deepseek_api_key", "test")
    monkeypatch.setattr(settings, "deepseek_reasoning_model", "custom/reasoning")
    monkeypatch.setattr(settings, "deepseek_fast_model", "custom/fast")
    monkeypatch.setattr(settings, "disabled_models", " CUSTOM/FAST ")

    async def model_stream(**kwargs):
        """处理大模型流式通道。"""
        assert kwargs["model"] == "custom/reasoning"
        assert kwargs["thinking_depth"] == "off"
        assert "通用 AI" in kwargs["messages"][0]["content"]
        assert "助教" in kwargs["messages"][0]["content"]
        yield {"type": "token", "delta": "通用问答"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}}

    monkeypatch.setattr(intelligence_module, "stream_events", model_stream)
    payload = {"question": "解释机会成本", "discipline_override": "economics", "thinking_depth": "off"}
    for model, expected in [("custom/reasoning", "done"), (None, "done"), ("custom/fast", "error")]:
        response = await app_client.post("/api/v1/agent/chat/stream", json={**payload, "model_id": model})
        assert response.status_code == 200, response.text
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        assert events[-1]["type"] == expected
        if expected == "error":
            assert events[-1]["errorCode"] == "VALIDATION_FAILED"


@pytest.mark.asyncio
async def test_agent_autonomous_memory_and_library_indexing(app_client, monkeypatch):
    """测试用例：验证 AI助教、autonomous、助教记忆、and、library、indexing 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "deepseek_api_key", "test")
    monkeypatch.setattr(settings, "deepseek_reasoning_model", "deepseek-v4-pro")

    # 1. Create a long-term memory entry via REST API
    create_res = await app_client.post(
        "/api/v1/agent/memories",
        json={"content": "我是机器人工程大三学生，偏好用 PyTorch 做实验", "category": "preference"},
    )
    assert create_res.status_code == 201, create_res.text
    mem_id = create_res.json()["id"]

    overview = (await app_client.get("/api/v1/agent/memories")).json()
    assert any(m["id"] == mem_id for m in overview["memories"])
    assert "notes" in overview["libraryCounts"]
    assert "courseware" in overview["libraryCounts"]

    # 2. Ask Agent to remember a new fact & check memory context is injected
    captured_messages: list[dict[str, Any]] = []

    async def fake_stream(**kwargs):
        """构造模拟对象流式通道。"""
        captured_messages.extend(kwargs["messages"])
        yield {"type": "token", "delta": "好的，已经记住你的偏好并结合你的资料库作答。"}
        yield {"type": "done", "usage": {"promptTokens": 10, "completionTokens": 10, "cachedTokens": 0}}

    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream)
    stream_res = await app_client.post(
        "/api/v1/agent/chat/stream",
        json={
            "question": "记住：我下周三有控制理论期中考试",
            "web_search": False,
            "memory_enabled": True,
            "thinking_depth": "off",
        },
    )
    assert stream_res.status_code == 200, stream_res.text
    events = [json.loads(line[6:]) for line in stream_res.text.splitlines() if line.startswith("data: ")]
    assert any(e.get("type") == "agent_step" and e.get("step") == "memory" for e in events)
    assert any("PyTorch" in str(m.get("content", "")) for m in captured_messages)

    after_overview = (await app_client.get("/api/v1/agent/memories")).json()
    assert any("控制理论期中考试" in m["content"] for m in after_overview["memories"])

    # 3. Clean up created memory
    del_res = await app_client.delete(f"/api/v1/agent/memories/{mem_id}")
    assert del_res.status_code == 200 and del_res.json()["deleted"] is True


@pytest.mark.asyncio
async def test_agent_academic_search_falls_back_to_public_web(monkeypatch):
    """测试用例：验证 AI助教、academic、全局检索、falls、back、to、public 的核心逻辑与接口契约。"""
    def handler(request):
        """处理handler。"""
        if request.url.host == "api.crossref.org":
            assert request.headers["accept"] == "application/json"
            assert request.url.params["query.title"] == "Transformer"
            return httpx.Response(200, json={"message": {"items": []}})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(503)
        assert request.url.host == "www.bing.com"
        return httpx.Response(200, text=(
            "<rss><channel>"
            "<item><title>Invalid URI</title><link>https://[broken</link></item>"
            "<item><title>Attention Is All You Need</title>"
            "<link>https://arxiv.org/abs/1706.03762</link><description>Transformer</description></item>"
            "</channel></rss>"
        ))

    client_class = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client_class(
        transport=httpx.MockTransport(handler), **kwargs,
    ))
    sources, unavailable = await intelligence_module._search_public_web("查找关于 Transformer 的论文")
    assert unavailable == ["arXiv"]
    assert [source["url"] for source in sources] == ["https://arxiv.org/abs/1706.03762"]


@pytest.mark.asyncio
async def test_agent_clock_uses_device_timezone_without_model_key(app_client, monkeypatch):
    """测试用例：验证 AI助教、clock、uses、device、timezone、without、大模型 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "deepseek_api_key", None)
    monkeypatch.setattr(settings, "dashscope_api_key", None)
    response = await app_client.post("/api/v1/agent/chat/stream", json={
        "question": "现在几点了？", "time_zone": "America/New_York", "web_search": False,
    })
    assert response.status_code == 200
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    assert not any(event.get("type") == "error" for event in events)
    text = next(event["delta"] for event in events if event.get("type") == "token")
    assert "America/New_York" in text and re.search(r"\*\*\d{2}:\d{2}\*\*", text)
    assert events[-1]["type"] == "done"


@pytest.mark.asyncio
async def test_portal_html_import_previews_grid_and_waits_for_confirmation(app_client):
    """测试用例：验证 教务门户、HTML页面、导入、previews、grid、and、waits 的核心逻辑与接口契约。"""
    html = (
        "<table><tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th></tr>"
        "<tr><td>第1节</td><td rowspan=2>高等数学<br>1-16周<br>教师：王老师<br>教室：A101</td><td></td><td></td></tr>"
        "<tr><td>第2节</td><td>程序设计<br>2-12周（双）</td><td></td></tr></table>"
    )
    result = await app_client.post("/api/v1/timetable/import/html/preview", json={"html_or_text": html})
    assert result.status_code == 200, result.text
    rows = result.json()["rows"]
    assert rows[0]["slot"]["endPeriod"] == 2 and rows[0]["slot"]["location"] == "A101"
    assert rows[1]["slot"]["dayOfWeek"] == 2 and rows[1]["slot"]["weekType"] == "even"
    assert all(row["requiresReview"] for row in rows)
    preview_again = await app_client.post("/api/v1/timetable/import/html/preview", json={"html_or_text": html})
    assert not any(row["duplicate"] for row in preview_again.json()["rows"])
    confirmed = await app_client.post("/api/v1/timetable/import/image/confirm", json={"slots": [row["slot"] for row in rows]})
    assert confirmed.status_code == 201 and confirmed.json()["importedCount"] == 2
    for slot in confirmed.json()["slots"]:
        removed = await app_client.delete(f"/api/v1/timetable/slots/{slot['id']}")
        assert removed.status_code == 200


@pytest.mark.asyncio
async def test_account_isolation_flashcards_media_and_revocation(app_client, monkeypatch):
    """测试用例：验证 账号、isolation、闪卡列表、媒体文件、and、revocation 的核心逻辑与接口契约。"""
    from config import save_bytes
    from database import account_scope

    monkeypatch.setattr(settings, "allow_legacy_access", False)
    assert (await app_client.get("/api/v1/courses")).status_code == 401
    password = "contract-test-password"
    names = [f"student-{uuid.uuid4().hex}" for _ in range(2)]
    signed_in = []
    for username in names:
        response = await app_client.post("/api/v1/auth/register", json={"username": username, "password": password})
        assert response.status_code == 201, response.text
        signed_in.append(response.json())
    alice, bob = signed_in
    alice_id = alice["account"]["id"]
    alice_headers, bob_headers = ({"Authorization": f"Bearer {item['token']}"} for item in signed_in)

    failed = await app_client.post("/api/v1/auth/login", json={"username": names[0], "password": "invalid-password"})
    assert failed.status_code == 401
    assert (await app_client.get("/api/v1/auth/me", headers=alice_headers)).json()["id"] == alice_id
    course = (await app_client.post("/api/v1/courses", headers=alice_headers, json={"name": "private class"})).json()
    session = (await app_client.post(
        "/api/v1/sessions", headers=alice_headers, json={"courseId": course["id"], "title": "private lesson"},
    )).json()
    note = await app_client.post(
        f"/api/v1/sessions/{session['id']}/quick-note", headers=alice_headers, json={"text": "private note"},
    )
    assert note.status_code == 201
    assert (await app_client.get("/api/v1/courses", headers=alice_headers)).json()
    assert (await app_client.get("/api/v1/courses", headers=bob_headers)).json() == []
    assert (await app_client.get(f"/api/v1/sessions/{session['id']}", headers=bob_headers)).status_code == 404
    assert (await app_client.get(f"/api/v1/notes/{note.json()['id']}", headers=bob_headers)).status_code == 404
    assert (await app_client.put(
        "/api/v1/settings/models", headers=alice_headers, json={"deepseekApiKey": "integration-test-key"},
    )).status_code == 200
    assert (await app_client.get("/api/v1/settings/models", headers=alice_headers)).json()["deepseekConfigured"]
    assert not (await app_client.get("/api/v1/settings/models", headers=bob_headers)).json()["deepseekConfigured"]

    draft = {"sourceId": "response-1", "courseId": course["id"], "frontMd": "Question", "backMd": "Answer"}
    first, retry = await asyncio.gather(*(
        app_client.post("/api/v1/flashcards/from-agent", headers=alice_headers, json=draft)
        for _ in range(2)
    ))
    assert first.status_code == retry.status_code == 201
    card_id = first.json()["id"]
    assert retry.json()["id"] == card_id
    assert (await app_client.get("/api/v1/flashcards?dueOnly=true", headers=alice_headers)).json()[0]["id"] == card_id
    assert (await app_client.get(f"/api/v1/flashcards/{card_id}", headers=bob_headers)).status_code == 404
    assert (await app_client.get(f"/api/v1/flashcards/{card_id}", headers=alice_headers)).json()["backMd"] == "Answer"

    with account_scope(alice_id):
        _, path = save_bytes(session["id"], "audio", _wav_bytes(), ".wav")
    media = await app_client.get(path, params={"mediaToken": alice["mediaToken"]}, headers={"Range": "bytes=0-3"})
    assert media.status_code == 206 and media.content == b"RIFF"
    assert (await app_client.get(path, params={"mediaToken": bob["mediaToken"]})).status_code == 404
    assert (await app_client.get(path)).status_code == 401
    assert (await app_client.get("/api/v1/courses", headers={"Authorization": f"Bearer {alice['mediaToken']}"})).status_code == 401

    handoff = await app_client.put(
        "/api/v1/sync/handoff", headers=alice_headers,
        json={"sessionId": session["id"], "activeNoteId": note.json()["id"], "cursorMs": 1200},
    )
    assert handoff.status_code == 200 and handoff.json()["userId"] == alice_id
    assert (await app_client.get("/api/v1/sync/handoff", headers=bob_headers, params={"userId": alice_id})).status_code == 404
    assert (await app_client.put(
        "/api/v1/sync/handoff", headers=bob_headers, json={"sessionId": session["id"]},
    )).status_code == 404

    assert (await app_client.post("/api/v1/auth/logout", headers=alice_headers)).status_code == 204
    assert (await app_client.get("/api/v1/auth/me", headers=alice_headers)).status_code == 401
    assert (await app_client.get(path, params={"mediaToken": alice["mediaToken"]})).status_code == 401
    relogin = (await app_client.post("/api/v1/auth/login", json={"username": names[0], "password": password})).json()
    assert relogin["account"]["id"] == alice_id
    assert relogin["token"] != alice["token"]
    assert (await app_client.get("/api/v1/sync/handoff", headers={
        "Authorization": f"Bearer {relogin['token']}",
    })).json()["sessionId"] == session["id"]


def test_websocket_sync_delivers_only_to_the_same_account(monkeypatch):
    """测试用例：验证 WebSocket连接、同步、delivers、only、to、the、same 的核心逻辑与接口契约。"""
    from fastapi import WebSocketDisconnect
    from fastapi.testclient import TestClient

    monkeypatch.setattr(settings, "allow_legacy_access", False)
    password = "socket-contract-password"
    with TestClient(app) as client:
        def sign_up():
            """签名up。"""
            username = f"socket-{uuid.uuid4().hex}"
            body = {"username": username, "password": password}
            return client.post("/api/v1/auth/register", json=body).json(), body

        first, credentials = sign_up()
        second = client.post("/api/v1/auth/login", json=credentials).json()
        other, _ = sign_up()

        def socket_path(login):
            """处理socket路径。"""
            return f"/ws/sync/{login['account']['id']}"

        def protocols(login):
            """处理protocols。"""
            return ["scholarpulse", login["token"]]

        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(socket_path(other), subprotocols=protocols(first)):
                pass
        with (
            client.websocket_connect(socket_path(first), subprotocols=protocols(first)) as phone,
            client.websocket_connect(socket_path(second), subprotocols=protocols(second)) as tablet,
            client.websocket_connect(socket_path(other), subprotocols=protocols(other)) as stranger,
        ):
            for socket in (phone, tablet, stranger):
                assert socket.accepted_subprotocol == "scholarpulse"
                assert socket.receive_json()["type"] == "hello"
            phone.send_json({"type": "state", "cursorMs": 640, "device": "phone"})
            assert tablet.receive_json()["cursorMs"] == 640
            assert phone.receive_json()["ack"] is True
            stranger.send_json({"type": "ping"})
            assert stranger.receive_json()["type"] == "pong"
            assert client.post("/api/v1/auth/logout", headers={
                "Authorization": f"Bearer {first['token']}",
            }).status_code == 204
            with pytest.raises(WebSocketDisconnect):
                phone.receive_json()


@pytest.mark.asyncio
async def test_timetable_image_preview_conflicts_before_write(app_client, monkeypatch):
    """测试用例：验证 课表、图像、预览数据、conflicts、before、写入 的核心逻辑与接口契约。"""
    from schemas import RecognizedTimetableSlot

    original = {"courseName": "Existing", "dayOfWeek": 2, "startPeriod": 2, "endPeriod": 3,
                "startWeek": 1, "endWeek": 8, "weekType": "odd"}
    assert (await app_client.post("/api/v1/timetable/slots", json=original)).status_code == 201
    low = {**original, "courseName": "Overlapping", "confidence": 0.5}
    safe = {**original, "courseName": "Different weeks", "weekType": "even", "confidence": 0.98}

    async def fake_ocr(payload, *, mime_type):
        """构造模拟对象图像文字识别。"""
        assert payload.startswith(b"\x89PNG")
        assert mime_type == "image/png"
        return [RecognizedTimetableSlot.model_validate(value) for value in (original, low, safe)], "test", 0

    monkeypatch.setattr(routes_module, "parse_timetable_image", fake_ocr)
    preview = await app_client.post(
        "/api/v1/timetable/import/image/preview", files={"image": ("sample.png", PNG_1PX, "image/png")},
    )
    assert preview.status_code == 200, preview.text
    first, second, third = preview.json()["rows"]
    assert first["duplicate"] and second["requiresReview"] and second["conflicts"]
    assert not third["conflicts"] and not third["requiresReview"]
    after_preview = await app_client.get("/api/v1/timetable/week?week=1")
    assert [slot["courseName"] for slot in after_preview.json()["slots"]] == ["Existing"]

    response = await app_client.post("/api/v1/timetable/import/image/confirm", json={"slots": [second["slot"]]})
    assert response.status_code == 409
    saved = await app_client.post("/api/v1/timetable/import/image/confirm", json={"slots": [third["slot"]]})
    assert saved.status_code == 201 and saved.json()["importedCount"] == 1
    retry = await app_client.post("/api/v1/timetable/import/image/confirm", json={"slots": [third["slot"]]})
    assert retry.status_code == 201 and retry.json()["skippedDuplicates"] == 1


@pytest.mark.asyncio
async def test_course_report_counts_only_measured_confidence(app_client, lecture):
    """测试用例：验证 课程、学习报告、counts、only、measured、confidence 的核心逻辑与接口契约。"""
    url = f"/api/v1/analytics/course/{lecture['courseId']}/evaluation"
    before = (await app_client.get(url)).json()
    assert before["avgAudioConfidence"] is None and before["audioConfidenceSamples"] == 0
    assert before["sampleStartedAt"] and before["sampleEndedAt"]
    response = await app_client.post(
        f"/api/v1/sessions/{lecture['id']}/transcript-ingest",
        json={
            "segments": [
                {"startMs": 0, "endMs": 1000, "transcript": "Measured", "confidence": 0.72},
                {"startMs": 1000, "endMs": 2000, "transcript": "Unscored"},
            ],
        },
    )
    assert response.status_code == 201, response.text
    after = (await app_client.get(url)).json()
    assert after["audioSegmentCount"] == 2
    assert after["audioConfidenceSamples"] == 1 and after["avgAudioConfidence"] == 0.72


@pytest.mark.asyncio
async def test_meeting_recording_and_minutes_without_course(app_client, monkeypatch, lecture):
    """测试用例：验证 小组会议、recording、and、minutes、without、课程 的核心逻辑与接口契约。"""
    from datetime import datetime, timezone

    response = await app_client.post("/api/v1/sessions", json={"title": "项目进度会", "sessionMode": "meeting"})
    assert response.status_code == 201, response.text
    meeting = response.json()
    session_id = meeting["id"]
    assert meeting["courseName"] == "会议记录" and meeting["sessionMode"] == "meeting"
    listing = (await app_client.get("/api/v1/sessions?sessionMode=meeting")).json()
    assert [session["id"] for session in listing] == [session_id]
    assert (await app_client.get(f"/api/v1/meetings/{lecture['id']}/minutes")).status_code == 404
    audio_url = f"/api/v1/sessions/{session_id}/audio-chunk"
    waveform = _wav_bytes()
    clips = []
    for offset in (0, 1000):
        saved = await app_client.post(
            audio_url, files={"audio": ("sample.wav", waveform, "audio/wav")},
            data={"start_ms": str(offset), "end_ms": str(offset + 1000)},
            headers={"Idempotency-Key": f"meeting-clip-{offset}"},
        )
        assert saved.status_code == 200, saved.text
        clips.append(saved.json()["segment"])
    assert clips[0]["id"] != clips[1]["id"]
    replay = await app_client.post(
        audio_url, files={"audio": ("sample.wav", waveform, "audio/wav")},
        data={"start_ms": "1000", "end_ms": "2000"},
        headers={"Idempotency-Key": "meeting-clip-1000"},
    )
    assert replay.json()["segment"]["id"] == clips[1]["id"]
    assert (await app_client.get(clips[1]["audioUrl"])).content == waveform
    assert (await app_client.get(f"/api/v1/sessions/{session_id}")).json()["audioEndMs"] == 2000

    minutes = f"/api/v1/meetings/{session_id}/minutes"
    assert (await app_client.post(minutes + "/generate", json={})).status_code == 422
    text = "周五前完成联调，负责人小陈。"

    async def fake_chat(**kwargs):
        """构造模拟对象对话。"""
        assert kwargs["task"] == "meeting.minutes" and text in kwargs["messages"][-1]["content"]
        return ChatResult(text="## 行动项\n- 小陈：周五前完成联调。", model="deepseek-flash", latency_ms=1)

    monkeypatch.setattr(model_router, "chat", fake_chat)
    generated = await app_client.post(minutes + "/generate", json={"transcript": text})
    assert generated.status_code == 200, generated.text
    draft = generated.json()["minutesMd"]
    assert (await app_client.get(minutes)).json()["minutesMd"] == ""
    saved = await app_client.put(minutes, json={"minutesMd": draft, "transcript": text})
    assert saved.status_code == 200
    assert saved.json()["minutesMd"] == draft and saved.json()["transcript"] == text
    assert len(saved.json()["audioSegments"]) == 2
    assert (await app_client.patch(f"/api/v1/sessions/{session_id}", json={
        "endedAt": datetime.now(timezone.utc).isoformat(),
    })).status_code == 200
    assert (await app_client.get(f"/api/v1/sessions/{session_id}")).json()["noteBlockCount"] == 1


@pytest.mark.asyncio
async def test_phase1_delete_session_cleans_local_media_dir(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：阶段 1 验证 删除、课堂实录、cleans、local、媒体文件、目录 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "清理测试课程"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions", json={"courseId": course["id"], "title": "90分钟录制清理测试"}
        )
    ).json()
    media_dir = settings.storage_path / session["id"] / "audio"
    media_dir.mkdir(parents=True, exist_ok=True)
    dummy = media_dir / "chunk-001.opus"
    dummy.write_bytes(b"OggS" + b"\x00" * 24 + b"OpusHead")
    assert dummy.exists()

    deleted = await app_client.delete(f"/api/v1/sessions/{session['id']}")
    assert deleted.status_code == 200
    assert not (settings.storage_path / session["id"]).exists()
# ---------------------------------------------------------------------------
# Phase 2 local-first 90-minute AI audio notes regression tests
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_phase2_local_asr_settings_and_ollama_preset(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：阶段 2 验证 local、语音识别、系统设置、and、ollama、preset 的核心逻辑与接口契约。"""
    initial = (await app_client.get("/api/v1/settings/models")).json()
    preset_ids = {p["id"] for p in initial["presets"]}
    assert "ollama-local" in preset_ids
    assert initial["asrMode"] == "auto"
    assert "localSherpaReady" in initial["localAsrCapabilities"]

    updated = await app_client.put(
        "/api/v1/settings/models",
        json={"asrMode": "client_only", "vadEnabled": False},
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["asrMode"] == "client_only"
    assert body["vadEnabled"] is False

    # Restore defaults
    await app_client.put(
        "/api/v1/settings/models",
        json={"asrMode": "auto", "vadEnabled": True},
    )


@pytest.mark.asyncio
async def test_phase2_transcript_ingest_idempotent_and_local_audio_search(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：阶段 2 验证 逐字稿、ingest、idempotent、and、local、课堂录音、全局检索 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "数字信号处理"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={
                "courseId": course["id"],
                "title": "第3讲：快速傅里叶变换（90分钟连堂）",
                "sessionMode": "voice_note",
            },
        )
    ).json()
    assert session["sessionMode"] == "voice_note"

    payload = {
        "asrEngine": "client_local",
        "vadBytesTotal": 409600,
        "vadBytesAvoided": 245760,
        "segments": [
            {
                "startMs": 0,
                "endMs": 45000,
                "transcript": "蝶形运算是基2时间抽取快速傅里叶变换的核心步骤。",
                "confidence": 0.96,
                "speakerLabel": "讲师",
                "emotionTag": "neutral",
            },
            {
                "startMs": 2700000,
                "endMs": 2760000,
                "transcript": "下半节课我们推导圆周卷积与线性卷积的等价条件。",
                "confidence": 0.94,
                "speakerLabel": "讲师",
                "emotionTag": "emphasis",
            },
        ],
    }
    headers = {"Idempotency-Key": "phase2-ingest-1"}
    first = await app_client.post(
        f"/api/v1/sessions/{session['id']}/transcript-ingest",
        json=payload,
        headers=headers,
    )
    assert first.status_code == 201, first.text
    assert first.json()["insertedCount"] == 2

    replay = await app_client.post(
        f"/api/v1/sessions/{session['id']}/transcript-ingest",
        json=payload,
        headers=headers,
    )
    assert replay.status_code == 201
    assert replay.headers.get("X-Idempotent-Replay") == "true"

    # Zero-API-key local FTS5 trigram search over 90-minute raw transcript
    found = await app_client.get(
        "/api/v1/search/audio",
        params={"q": "圆周卷积", "courseId": course["id"]},
    )
    assert found.status_code == 200
    data = found.json()
    assert data["total"] == 1
    assert data["hits"][0]["startMs"] == 2700000
    assert data["hits"][0]["speakerLabel"] == "讲师"
    assert data["hits"][0]["asrEngine"] == "client_local"


@pytest.mark.asyncio
async def test_phase2_audio_chunk_async_returns_202(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：阶段 2 验证 课堂录音、音频切片、async、returns、202 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "异步录音课程"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "90分钟异步分片测试"},
        )
    ).json()
    opus_bytes = b"OggS" + b"\x00" * 24 + b"OpusHead" + b"\x00" * 32
    resp = await app_client.post(
        f"/api/v1/sessions/{session['id']}/audio-chunk/async",
        files={"audio": ("chunk-01.opus", opus_bytes, "audio/ogg")},
        data={"start_ms": "0", "end_ms": "300000", "speaker_id": "讲师"},
        headers={"Idempotency-Key": "phase2-async-opus-1"},
    )
    assert resp.status_code == 202, resp.text
    body = resp.json()
    assert body["jobId"] and body["status"] == "queued"

    detail = await app_client.get(f"/api/v1/jobs/{body['jobId']}")
    assert detail.status_code == 200
    assert detail.json()["type"] == "audio_transcribe"
# ---------------------------------------------------------------------------
# Phase 3 classroom interactions (Q&A, quizzes, homework extraction & grading)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_phase3_classroom_homework_extract_and_answer_to_flashcard(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：阶段 3 验证 classroom、随堂作业、提取、and、生成解答、to、闪卡 的核心逻辑与接口契约。"""
    from schemas import AnswerEvalPayload, ClassEventDraft, ClassEventExtractBatch

    course = (await app_client.post("/api/v1/courses", json={"name": "自动控制原理"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "劳斯稳定判据（90分钟）"},
        )
    ).json()

    await app_client.post(
        f"/api/v1/sessions/{session['id']}/transcript-ingest",
        json={
            "asrEngine": "client_local",
            "segments": [
                {
                    "startMs": 1200000,
                    "endMs": 1260000,
                    "transcript": "随堂提问：特征方程首列出现零元素时劳斯表如何处理？",
                    "speakerLabel": "讲师",
                },
                {
                    "startMs": 5100000,
                    "endMs": 5160000,
                    "transcript": "本周作业：完成教材第3章习题3-5和3-8，下周二上课前提交。",
                    "speakerLabel": "讲师",
                },
            ],
        },
    )

    async def fake_extract(session_id: str, db, *, include_types=None, max_events=12):
        """构造模拟对象提取。"""
        async def ex(audio_lines, visual_lines, limit):
            """处理ex。"""
            return ClassEventExtractBatch(
                events=[
                    ClassEventDraft(
                        event_type="homework",
                        title="第3章课后习题 3-5、3-8",
                        prompt_md="完成教材第3章习题 3-5 与 3-8。",
                        at_ms=5100000,
                        due_hint="下周二上课前",
                    ),
                    ClassEventDraft(
                        event_type="question",
                        title="劳斯表首列出现零元素怎么处理？",
                        prompt_md="简述劳斯稳定判据第一列出现零元素时的处理方法。",
                        at_ms=1200000,
                    ),
                ]
            )

        return await intelligence_module.extract_classroom_events_for_session(
            session_id, db, include_types=include_types, max_events=max_events, extractor=ex
        )

    monkeypatch.setattr(routes_module, "extract_classroom_events_for_session", fake_extract)
    extracted = await app_client.post(
        f"/api/v1/sessions/{session['id']}/classroom-extract", json={}
    )
    assert extracted.status_code == 201, extracted.text
    assert extracted.json()["createdCount"] == 2

    hw = await app_client.get("/api/v1/homework", params={"courseId": course["id"]})
    assert hw.status_code == 200
    assert len(hw.json()) == 1
    hw_id = hw.json()[0]["id"]
    done_hw = await app_client.patch(f"/api/v1/events/{hw_id}", json={"status": "done"})
    assert done_hw.status_code == 200 and done_hw.json()["status"] == "done"

    question_event = next(
        ev for ev in extracted.json()["events"] if ev["eventType"] == "question"
    )

    async def fake_eval(event, user_answer, db, *, create_flashcard_if_wrong=True):
        """构造模拟对象eval。"""
        async def ev_fn(title, prompt_md, ans, ctx):
            """处理evfn。"""
            return AnswerEvalPayload(
                is_correct=False,
                score=55.0,
                feedback_md="仅说明了直接判定不稳定，遗漏了用无穷小正数 ε 代替零元素继续构造劳斯表的方法。",
                reference_answer_md="当仅首列某项为零而该行其余项不全为零时，用正无穷小 ε 替代 0 继续计算，再令 ε→0+ 判断符号变化次数。",
            )

        return await intelligence_module.evaluate_class_event_answer(
            event,
            user_answer,
            db,
            create_flashcard_if_wrong=create_flashcard_if_wrong,
            evaluator=ev_fn,
        )

    monkeypatch.setattr(routes_module, "evaluate_class_event_answer", fake_eval)
    graded = await app_client.post(
        f"/api/v1/events/{question_event['id']}/answer",
        json={"userAnswer": "直接判定系统不稳定", "createFlashcardIfWrong": True},
    )
    assert graded.status_code == 200, graded.text
    gbody = graded.json()
    assert gbody["isCorrect"] is False
    assert gbody["flashcardId"] is not None
    assert gbody["event"]["status"] == "answered"
    assert gbody["event"]["score"] == 55.0


# ---------------------------------------------------------------------------
# Phase 4 competition upgrades: glossary feedback, review queue, tablet
# region-ask, multi-device handoff & per-course empirical evaluation
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_competition_glossary_correction_feedback_loop(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 competition、专业术语表、纠偏记录、反馈记录、loop 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "自动控制原理"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "劳斯稳定判据与根轨迹"},
        )
    ).json()
    note = (
        await app_client.post(
            f"/api/v1/sessions/{session['id']}/quick-note",
            json={"text": "老四判据用于判断特征方程根的分布。", "atMs": 60000},
        )
    ).json()

    corrected = await app_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={
            "correctedText": "**劳斯判据**用于判断特征方程根的分布。",
            "errorType": "asr",
            "termCorrections": [
                {
                    "wrongText": "老四判据",
                    "canonicalTerm": "劳斯判据",
                    "definitionMd": "通过劳斯表首列符号变化次数判断闭环极点是否位于左半平面。",
                }
            ],
        },
    )
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["termsLearned"] == 1

    terms = (await app_client.get(f"/api/v1/courses/{course['id']}/terms")).json()
    assert len(terms) == 1
    assert terms[0]["canonicalTerm"] == "劳斯判据"
    assert "老四判据" in terms[0]["aliases"]

    manual = await app_client.post(
        f"/api/v1/courses/{course['id']}/terms",
        json={"canonicalTerm": "奈奎斯特判据", "aliases": ["耐奎斯特"]},
    )
    assert manual.status_code == 201
    deleted = await app_client.delete(
        f"/api/v1/courses/{course['id']}/terms/{manual.json()['id']}"
    )
    assert deleted.status_code == 200 and deleted.json()["deleted"] is True


@pytest.mark.asyncio
async def test_competition_review_queue_aggregates_low_confidence_items(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 competition、复习评分、队列、aggregates、low、confidence、条目列表 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "信号与系统"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions", json={"courseId": course["id"], "title": "拉普拉斯变换"}
        )
    ).json()
    async with AsyncSessionLocal() as db:
        db.add(
            AudioSegment(
                session_id=session["id"],
                start_ms=10000,
                end_ms=20000,
                transcript="收敛域可能听不清",
                confidence=0.61,
            )
        )
        db.add(
            VisualSnapshot(
                session_id=session["id"],
                captured_at_ms=15000,
                image_url="/media/demo/board.png",
                source_type="board",
                parsed_markdown=r"$$F(s)=\int f(t)e^{-st}dt$$",
                confidence=0.72,
                low_confidence_spans=["e^{-st}"],
            )
        )
        db.add(
            NoteBlock(
                session_id=session["id"],
                content_md="待复核公式",
                confidence_score=0.65,
                needs_review=True,
                user_verified=False,
            )
        )
        db.add(DoubtMarker(session_id=session["id"], at_ms=16000, label="收敛域边界"))
        await db.commit()

    resp = await app_client.get(f"/api/v1/sessions/{session['id']}/review-queue")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["totalPending"] == 4
    assert len(body["lowConfidenceNotes"]) == 1
    assert len(body["lowConfidenceAudio"]) == 1
    assert len(body["lowConfidenceSnapshots"]) == 1
    assert len(body["unresolvedDoubts"]) == 1


@pytest.mark.asyncio
async def test_competition_tablet_region_ask_grounded_and_saves_note(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 competition、tablet、框选区域、提问回答、grounded、and、saves 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "机械控制工程"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "传递函数与框图化简", "deviceOrigin": "tablet"},
        )
    ).json()
    async with AsyncSessionLocal() as db:
        seg = AudioSegment(
            session_id=session["id"],
            start_ms=12000,
            end_ms=20000,
            transcript="零初始条件下输出与输入拉氏变换之比即为传递函数。",
            confidence=0.95,
        )
        snap = VisualSnapshot(
            session_id=session["id"],
            captured_at_ms=15000,
            image_url="/media/demo/board.png",
            source_type="board",
            parsed_markdown="$$G(s)=\frac{Y(s)}{U(s)}$$",
            latex_blocks=["G(s)=\frac{Y(s)}{U(s)}"],
            bounding_boxes=[
                {"label": "传递函数定义", "x": 0.1, "y": 0.2, "width": 0.4, "height": 0.15}
            ],
            confidence=0.93,
        )
        db.add_all([seg, snap])
        await db.commit()
        snap_id = snap.id

    async def fake_region_answerer(question: str, evidence, course_name: str = "") -> RagDraft:
        """构造模拟对象框选区域answerer。"""
        return RagDraft(
            answer_md="该圈选公式表示零初始条件下的传递函数 [E1] [E2]。",
            cited_ids=["E1", "E2"],
            model="test-region-model",
            latency_ms=12.0,
        )

    monkeypatch.setattr(intelligence_module, "_default_answerer", fake_region_answerer)
    resp = await app_client.post(
        f"/api/v1/sessions/{session['id']}/region-ask",
        json={
            "snapshotId": snap_id,
            "bbox": {"x": 0.1, "y": 0.2, "width": 0.35, "height": 0.15, "label": "核心公式"},
            "question": "这个分式成立的前提条件是什么？",
            "saveAsNote": True,
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["savedNoteId"] is not None
    assert body["audioStartMs"] == 12000
    assert body["citations"]


@pytest.mark.asyncio
async def test_competition_multi_device_handoff_and_course_evaluation(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 competition、multi、device、跨端接力状态、and、课程、evaluation 的核心逻辑与接口契约。"""
    course = (await app_client.post("/api/v1/courses", json={"name": "数字信号处理实证"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "FFT 90分钟实证课", "deviceOrigin": "phone"},
        )
    ).json()
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/transcript-ingest",
        json={
            "asrEngine": "local_sherpa",
            "vadBytesTotal": 100000,
            "vadBytesAvoided": 60000,
            "segments": [
                {
                    "startMs": 0,
                    "endMs": 60000,
                    "transcript": "基2时间抽取 FFT 将复杂度从 N^2 降到 N log N。",
                    "confidence": 0.94,
                }
            ],
        },
    )
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/events",
        json={"eventType": "homework", "title": "习题4-2", "atMs": 55000},
    )

    now_ms = int(asyncio.get_running_loop().time())
    saved = await app_client.put(
        "/api/v1/sync/handoff",
        json={
            "userId": "student-a",
            "sessionId": session["id"],
            "activeView": "review",
            "cursorMs": 45000,
            "device": "tablet",
            "clientSentAtMs": max(0, now_ms),
        },
    )
    assert saved.status_code == 200, saved.text
    hbody = saved.json()
    assert hbody["device"] == "tablet"
    assert hbody["lastSyncSeq"] >= 1
    assert hbody["openHomeworkCount"] == 1
    assert "FFT" in (hbody["recentTranscriptSnippet"] or "")

    eval_resp = await app_client.get(f"/api/v1/analytics/course/{course['id']}/evaluation")
    assert eval_resp.status_code == 200, eval_resp.text
    ebody = eval_resp.json()
    assert ebody["sessionCount"] == 1
    assert ebody["asrEngineBreakdown"]["local_sherpa"] == 1
    assert ebody["homeworkTotal"] == 1
    assert ebody["edgeBandwidthSavingsPct"] == 0.6


# ---------------------------------------------------------------------------
# Phase 5: Demo purge + Ad-free Timetable & Multi-Channel Import gates
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_phase5_deprecated_demo_and_test_routes_removed_and_security_headers(
    app_client: httpx.AsyncClient,
) -> None:
    """废弃演示/测试接口已下线，清空用量接口需显式 confirm=true，且响应携带安全头。"""
    # 1. 废弃 DELETE /courses/demo 与 POST /settings/clear-test-data 不再暴露
    legacy_demo = await app_client.delete("/api/v1/courses/demo")
    assert legacy_demo.status_code in {404, 405}, legacy_demo.text
    legacy_clear = await app_client.post("/api/v1/settings/clear-test-data")
    assert legacy_clear.status_code in {404, 405}, legacy_clear.text

    # 2. DELETE /settings/usage 缺少 confirm=true 时被拒绝
    no_confirm = await app_client.delete("/api/v1/settings/usage")
    assert no_confirm.status_code == 422, no_confirm.text

    # 3. 安全响应头生效
    health = await app_client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.headers.get("x-content-type-options") == "nosniff"
    assert health.headers.get("x-frame-options") == "DENY"
    assert health.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    # 4. 非本机公网来源在未配置 SMTP 时禁止回显调试验证码（返回 503）
    remote_code = await app_client.post(
        "/api/v1/auth/send-code",
        json={"email": "external_sec_check@example.com", "purpose": "register"},
        headers={"X-Forwarded-For": "203.0.113.88"},
    )
    assert remote_code.status_code == 503, remote_code.text
    assert "debugCode" not in remote_code.text


@pytest.mark.asyncio
async def test_phase5_timetable_wakeup_csv_import_week_filter_and_current(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：阶段 5 验证 课表、wakeup、CSV表格、导入、周次、过滤、and 的核心逻辑与接口契约。"""
    csv_body = (
        "课程名称,星期,开始节数,结束节数,老师,地点,周数\n"
        "自动控制原理,1,1,2,王教授,机械楼302,1-16\n"
        "数字信号处理,1,3,4,李教授,信息楼201,1-15单\n"
        "机械设计实验,1,5,6,张老师,工程中心B102,2-16双\n"
    ).encode("utf-8")
    imported = await app_client.post(
        "/api/v1/timetable/import/csv",
        files={"file": ("wakeup.csv", csv_body, "text/csv")},
        data={"replace_existing": "true"},
    )
    assert imported.status_code == 201, imported.text
    body = imported.json()
    assert body["importedCount"] == 3
    assert body["coursesCreated"] >= 1

    # Odd week 3: should include 自动控制原理 + 数字信号处理 (not 机械设计实验)
    odd_week = (await app_client.get("/api/v1/timetable/week", params={"week": 3})).json()
    odd_names = {s["courseName"] for s in odd_week["slots"]}
    assert "自动控制原理" in odd_names
    assert "数字信号处理" in odd_names
    assert "机械设计实验" not in odd_names

    # Even week 4: should include 自动控制原理 + 机械设计实验 (not 数字信号处理)
    even_week = (await app_client.get("/api/v1/timetable/week", params={"week": 4})).json()
    even_names = {s["courseName"] for s in even_week["slots"]}
    assert "机械设计实验" in even_names
    assert "数字信号处理" not in even_names

    # Live current class match at Monday 08:15 in week 3
    cur = (
        await app_client.get(
            "/api/v1/timetable/current",
            params={"week": 3, "dayOfWeek": 1, "nowTime": "08:15"},
        )
    ).json()
    assert cur["currentSlot"] is not None
    assert cur["currentSlot"]["courseName"] == "自动控制原理"
    assert cur["suggestedSessionTitle"] and "自动控制原理" in cur["suggestedSessionTitle"]

    # Export .ics and re-import roundtrip check
    ics_resp = await app_client.get("/api/v1/timetable/export/ics")
    assert ics_resp.status_code == 200
    assert "BEGIN:VCALENDAR" in ics_resp.text
    reimport = await app_client.post(
        "/api/v1/timetable/import/ics",
        files={"file": ("export.ics", ics_resp.content, "text/calendar")},
        data={"replace_existing": "false"},
    )
    assert reimport.status_code == 201, reimport.text


@pytest.mark.asyncio
async def test_agent_notes_persist_with_course_context_and_idempotency(app_client, monkeypatch):
    """测试用例：验证 AI助教、笔记列表、持久化、with、课程、上下文、and 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "allow_legacy_access", False)
    login = await app_client.post("/api/v1/auth/register", json={
        "username": f"notes-{uuid.uuid4().hex}", "password": "notes-regression-password",
    })
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    course = (await app_client.post("/api/v1/courses", headers=headers, json={"name": "线性代数"})).json()
    payload = {"sourceId": "answer-1", "courseId": course["id"], "title": "特征向量", "content": "满足 $Av=\\lambda v$。"}
    first, retry = await asyncio.gather(*(
        app_client.post("/api/v1/notes/from-agent", headers=headers, json=payload) for _ in range(2)
    ))
    assert first.status_code == retry.status_code == 201, first.text
    note = first.json()
    assert note["id"] == retry.json()["id"]
    assert note["contentMd"] == payload["content"]
    assert note["needsReview"] is True
    detail = (await app_client.get(f"/api/v1/sessions/{note['sessionId']}/detail", headers=headers)).json()
    assert detail["session"]["courseId"] == course["id"]
    assert len(detail["noteBlocks"]) == 1
    generic = await app_client.post("/api/v1/notes/from-agent", headers=headers, json={
        "sourceId": "answer-2", "title": "学习计划", "content": "复习今天的知识点。",
    })
    assert generic.status_code == 201, generic.text
    assert generic.json()["sessionId"] != note["sessionId"]
    missing = await app_client.post("/api/v1/notes/from-agent", headers=headers, json={
        **payload, "sourceId": "answer-3", "courseId": "missing-course",
    })
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_autopilot_uses_real_timetable_without_seeding_demo_content(app_client, monkeypatch):
    """测试用例：验证 一键沉浸上课、uses、real、课表、without、seeding、演示数据 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "allow_legacy_access", False)
    login = await app_client.post("/api/v1/auth/register", json={
        "username": f"class-{uuid.uuid4().hex}", "password": "class-regression-password",
    })
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    empty = await app_client.post("/api/v1/timetable/autopilot/start", headers=headers, json={})
    assert empty.status_code == 422, empty.text
    assert (await app_client.get("/api/v1/courses", headers=headers)).json() == []
    assert (await app_client.get("/api/v1/sessions", headers=headers)).json() == []
    slot_response = await app_client.post("/api/v1/timetable/slots", headers=headers, json={
        "courseName": "大学英语", "dayOfWeek": 3, "startPeriod": 3, "endPeriod": 4,
    })
    assert slot_response.status_code == 201, slot_response.text
    slot = slot_response.json()
    first = await app_client.post("/api/v1/timetable/autopilot/start", headers=headers, json={"slotId": slot["id"]})
    assert first.status_code == 200, first.text
    context = first.json()
    assert context["session"]["courseId"] == slot["courseId"]
    assert context["previousKeyNotes"] == []
    assert context["courseTerms"] == []
    assert context["openHomework"] == []
    retry = await app_client.post("/api/v1/timetable/autopilot/start", headers=headers, json={"slotId": slot["id"]})
    assert retry.status_code == 200, retry.text
    assert retry.json()["session"]["id"] == context["session"]["id"]
    assert retry.json()["reusedExistingSession"] is True
    assert (await app_client.get(f"/api/v1/courses/{slot['courseId']}/terms", headers=headers)).json() == []


# ---------------------------------------------------------------------------
# Phase 1, 2, 5: Pure Timetable Domain, Three-Tier Parser, & Multi-Semester API
# ---------------------------------------------------------------------------
def test_upgrade_domain_pure_functions_python() -> None:
    """测试用例：验证 升级、domain、pure、functions、python 的核心逻辑与接口契约。"""
    from datetime import date

    weeks_all, w1 = intelligence_module.parse_weeks("1-16周")
    assert weeks_all == list(range(1, 17)) and not w1

    weeks_odd, _ = intelligence_module.parse_weeks("1-8周(单)")
    assert weeks_odd == [1, 3, 5, 7]

    weeks_even, _ = intelligence_module.parse_weeks("1-8周(双)")
    assert weeks_even == [2, 4, 6, 8]

    weeks_mix, _ = intelligence_module.parse_weeks("1, 3, 5-7, 10周")
    assert weeks_mix == [1, 3, 5, 6, 7, 10]

    bad_weeks, warns = intelligence_module.parse_weeks("10-4周")
    assert bad_weeks == [] and warns

    cell = (
        "Alpha Control Theory [Class 01]\n"
        "Prof. Zhang\n"
        "@Building-A 302\n"
        "1-16周(单) 第3-4节\n"
        "---\n"
        "Beta Optics Lab (实验组)\n"
        "教师：Dr. Lin\n"
        "教室：Lab-501\n"
        "2,4,6-8周"
    )
    parsed = intelligence_module.parse_course_cell(cell)
    assert len(parsed) == 2
    assert parsed[0]["name"] == "Alpha Control Theory"
    assert parsed[0]["class_name"] == "Class 01"
    assert parsed[0]["teacher"] == "Prof. Zhang"
    assert parsed[0]["location"] == "Building-A 302"
    assert parsed[0]["start_section"] == 3
    assert parsed[0]["end_section"] == 4
    assert parsed[0]["weeks"] == [1, 3, 5, 7, 9, 11, 13, 15]
    assert parsed[1]["class_name"] == "实验组"
    assert parsed[1]["teacher"] == "Dr. Lin"
    assert parsed[1]["location"] == "Lab-501"
    assert parsed[1]["weeks"] == [2, 4, 6, 7, 8]

    h1 = intelligence_module.compute_course_hash(
        name="Alpha Control",
        class_name="01",
        teacher="Prof. Z",
        location="A-101",
        day_of_week=2,
        start_section=3,
        end_section=4,
        weeks=[1, 3, 5],
    )
    h2 = intelligence_module.compute_course_hash(
        name="Alpha Control",
        class_name="01",
        teacher="Prof. Z",
        location="A-101",
        day_of_week=2,
        start_section=3,
        end_section=4,
        weeks=[5, 3, 1, 1],
    )
    h3 = intelligence_module.compute_course_hash(
        name="Alpha Control",
        class_name="01",
        teacher="Prof. Z",
        location="B-202",
        day_of_week=2,
        start_section=3,
        end_section=4,
        weeks=[1, 3, 5],
    )
    assert len(h1) == 64 and h1 == h2 and h1 != h3

    st_unset = intelligence_module.calculate_week_status(None, date(2026, 9, 9), 20)
    assert st_unset["state"] == "unconfigured" and st_unset["label"] == "未设置开学日"

    st_pre = intelligence_module.calculate_week_status("2026-09-07", date(2026, 9, 1), 20)
    assert st_pre["state"] == "not_started" and st_pre["label"] == "未开学"

    # Mid-week start_date Wednesday 2026-09-09 aligns to ISO Monday 2026-09-07
    st_w1 = intelligence_module.calculate_week_status("2026-09-09", date(2026, 9, 13), 20)
    assert st_w1["state"] == "in_progress" and st_w1["currentWeek"] == 1 and st_w1["label"] == "第 1 周"

    st_w2 = intelligence_module.calculate_week_status("2026-09-09", date(2026, 9, 14), 20)
    assert st_w2["state"] == "in_progress" and st_w2["currentWeek"] == 2 and st_w2["label"] == "第 2 周"

    st_hol = intelligence_module.calculate_week_status("2026-09-07", date(2027, 3, 1), 20)
    assert st_hol["state"] == "holiday" and st_hol["label"] == "假期中"


@pytest.mark.asyncio
async def test_upgrade_seeded_universities_and_empty_user_courses(app_client: httpx.AsyncClient, db) -> None:
    """测试用例：验证 升级、seeded、universities、and、empty、user、课程列表 的核心逻辑与接口契约。"""
    from database import ImportFeedback, TimetableSlot, UserSemester

    # Zero demo user semesters / fake courses pre-populated
    assert (await db.scalar(select(func.count()).select_from(UserSemester))) == 0
    assert (await db.scalar(select(func.count()).select_from(ImportFeedback))) == 0
    assert (await db.scalar(select(func.count()).select_from(TimetableSlot))) == 0

    # Nationwide preset universities + geolocation positioning are preserved & queryable
    schools = await app_client.get("/api/v1/schools?q=沈阳理工")
    assert schools.status_code == 200
    items = schools.json()
    assert any(s["name"] == "沈阳理工大学" for s in items)

    located = await app_client.get("/api/v1/schools?lat=41.8057&lon=123.4315")
    assert located.status_code == 200
    loc_items = located.json()
    assert any(s["province"] == "辽宁" for s in loc_items)

    sylu_sys = await app_client.get("/api/v1/schools/sylu/systems")
    assert sylu_sys.status_code == 200
    sylu_list = sylu_sys.json()
    tags = {s["audienceTag"] for s in sylu_list}
    assert "本科/专科" in tags and "研究生" in tags
    by_id = {s["id"]: s for s in sylu_list}
    assert by_id["sylu-ug"]["loginUrl"] == "https://jxw.sylu.edu.cn/xtgl/login_slogin.html"
    assert by_id["sylu-pg"]["loginUrl"] == "https://yjsgl.sylu.edu.cn/home/login"

    # Simulate legacy stale row in already-seeded DB and ensure seed_university_catalog migrates it
    from database import SchoolSystem
    from intelligence import seed_university_catalog
    async with AsyncSessionLocal() as s2:
        pg_row = await s2.get(SchoolSystem, "sylu-pg")
        assert pg_row is not None
        pg_row.login_url = "https://yjs.sylu.edu.cn/"
        await s2.commit()
        await seed_university_catalog(s2)
        refreshed_pg = await s2.get(SchoolSystem, "sylu-pg")
        assert refreshed_pg is not None
        assert refreshed_pg.login_url == "https://yjsgl.sylu.edu.cn/home/login"


@pytest.mark.asyncio
async def test_upgrade_three_tier_parsing_engine(app_client: httpx.AsyncClient, monkeypatch) -> None:
    """测试用例：验证 升级、three、tier、parsing、数据库引擎 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "allow_legacy_access", False)
    login = await app_client.post("/api/v1/auth/register", json={
        "username": f"parse-{uuid.uuid4().hex}", "password": "parse-regression-password",
    })
    headers = {"Authorization": f"Bearer {login.json()['token']}"}

    # Security guardrail: reject credentials embedded inside URL
    bad_cred = await app_client.post("/api/v1/import/parse", headers=headers, json={
        "url": "https://user:secret@portal.example.edu/schedule",
        "systemType": "generic",
    })
    assert bad_cred.status_code == 422

    # Empty capture returns status=empty cleanly
    empty_res = await app_client.post("/api/v1/import/parse", headers=headers, json={
        "url": "https://portal.example.edu/empty",
        "systemType": "generic",
    })
    assert empty_res.status_code == 200
    assert empty_res.json()["status"] == "empty"
    assert empty_res.json()["courses"] == []

    # Tier 1b: Custom adapter JSON rule matching intercepted API payload
    adp = await app_client.post("/api/v1/adapters", headers=headers, json={
        "id": f"adp-{uuid.uuid4().hex[:8]}",
        "systemType": "synthetic_json_sys",
        "version": 1,
        "parseMode": "server_html",
        "serverRuleJson": {
            "mode": "json",
            "coursesPath": "data.items",
            "fieldMap": {
                "name": "kcmc",
                "teacher": "jsxm",
                "location": "cdmc",
                "dayOfWeek": "xqj",
                "sectionText": "jcs",
                "weeksText": "zcd",
            },
        },
    })
    assert adp.status_code == 201, adp.text
    adapter_id = adp.json()["id"]

    t1_parse = await app_client.post("/api/v1/import/parse", headers=headers, json={
        "url": "https://portal.example.edu/kb",
        "systemType": "synthetic_json_sys",
        "adapterId": adapter_id,
        "interceptedApiPayloads": [{
            "endpoint": "/api/kb/list",
            "responseJson": json.dumps({
                "data": {
                    "items": [{
                        "kcmc": "Synthetic Matrix Analysis",
                        "jsxm": "Prof. Euler",
                        "cdmc": "East-401",
                        "xqj": 2,
                        "jcs": "1-3节",
                        "zcd": "1-12周(双)",
                    }]
                }
            }),
        }],
    })
    assert t1_parse.status_code == 200, t1_parse.text
    t1_body = t1_parse.json()
    assert t1_body["status"] == "ok" and t1_body["parseStage"] == "tier1_adapter"
    assert len(t1_body["courses"]) == 1
    assert t1_body["courses"][0]["name"] == "Synthetic Matrix Analysis"
    assert t1_body["courses"][0]["startSection"] == 1
    assert t1_body["courses"][0]["endSection"] == 3
    assert t1_body["courses"][0]["weeks"] == [2, 4, 6, 8, 10, 12]

    # Tier 2a: HTML Table with rowspan/colspan occupancy matrix
    html_table = """
    <table>
      <thead>
        <tr><th>节次</th><th>周一</th><th>周二</th><th>周三</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>第1节</td>
          <td rowspan="3">Quantum Optics<br/>Prof. Bohr<br/>Lab-201<br/>1-16周</td>
          <td>Linear Signals<br/>Prof. Shannon<br/>Room-105<br/>1-8周(单)</td>
          <td></td>
        </tr>
        <tr>
          <td>第2节</td>
          <td></td>
          <td></td>
        </tr>
        <tr>
          <td>第3节</td>
          <td></td>
          <td>Discrete Logic<br/>Prof. Church<br/>Room-309<br/>3-12周</td>
        </tr>
      </tbody>
    </table>
    """
    t2_parse = await app_client.post("/api/v1/import/parse", headers=headers, json={
        "url": "https://portal.example.edu/table",
        "systemType": "generic",
        "domSnapshots": [{"frameUrl": "https://portal.example.edu/table", "frameId": "main", "html": html_table}],
    })
    assert t2_parse.status_code == 200, t2_parse.text
    t2_body = t2_parse.json()
    assert t2_body["status"] == "ok" and t2_body["parseStage"] == "tier2_table"
    by_name = {c["name"]: c for c in t2_body["courses"]}
    assert by_name["Quantum Optics"]["dayOfWeek"] == 1
    assert by_name["Quantum Optics"]["startSection"] == 1
    assert by_name["Quantum Optics"]["endSection"] == 3
    # Row 3 col 3 must align cleanly to Wednesday (day 3) because周一 spanned rows 1-3!
    assert by_name["Discrete Logic"]["dayOfWeek"] == 3
    assert by_name["Discrete Logic"]["startSection"] == 3

    # Tier 2b: Absolute Grid Divs (top/height/data-day)
    html_grid = """
    <div class="schedule-grid" data-row-height="60" data-offset-top="0">
      <div class="course-card" data-day="4" style="position:absolute; top: 120px; height: 180px;">
        Stochastic Control<br/>Prof. Ito<br/>Bldg-C 502<br/>1-10周
      </div>
    </div>
    """
    t2_grid = await app_client.post("/api/v1/import/parse", headers=headers, json={
        "url": "https://portal.example.edu/grid",
        "systemType": "generic",
        "domSnapshots": [{"frameUrl": "https://portal.example.edu/grid", "frameId": "main", "html": html_grid}],
    })
    assert t2_grid.status_code == 200, t2_grid.text
    g_body = t2_grid.json()
    assert g_body["status"] == "ok" and g_body["parseStage"] == "tier2_absolute_grid"
    assert g_body["courses"][0]["name"] == "Stochastic Control"
    assert g_body["courses"][0]["dayOfWeek"] == 4
    assert g_body["courses"][0]["startSection"] == 3
    assert g_body["courses"][0]["endSection"] == 5


@pytest.mark.asyncio
async def test_upgrade_school_system_semester_import_lifecycle(app_client: httpx.AsyncClient, monkeypatch) -> None:
    """测试用例：验证 升级、高校教务、系统、学期、导入、lifecycle 的核心逻辑与接口契约。"""
    monkeypatch.setattr(settings, "allow_legacy_access", False)
    login = await app_client.post("/api/v1/auth/register", json={
        "username": f"sem-{uuid.uuid4().hex}", "password": "sem-regression-password",
    })
    headers = {"Authorization": f"Bearer {login.json()['token']}"}

    # 1. Create school & validate system URL security
    sch = await app_client.post("/api/v1/schools", headers=headers, json={
        "name": f"Synthetic Institute {uuid.uuid4().hex[:6]}",
        "pinyin": "synthetic",
        "province": "TestProvince",
    })
    assert sch.status_code == 201, sch.text
    school_id = sch.json()["id"]

    bad_sys = await app_client.post(f"/api/v1/schools/{school_id}/systems", headers=headers, json={
        "name": "Bad Portal",
        "audienceTag": "undergraduate",
        "loginUrl": "javascript:alert(1)",
        "systemType": "zf",
    })
    assert bad_sys.status_code == 422

    sys_res = await app_client.post(f"/api/v1/schools/{school_id}/systems", headers=headers, json={
        "name": "Undergraduate Portal",
        "audienceTag": "本科生",
        "iconType": "undergrad",
        "loginUrl": "https://jw.synthetic.edu.example/login",
        "systemType": "zf_new",
        "userAgentMode": "desktop",
    })
    assert sys_res.status_code == 201, sys_res.text
    system_id = sys_res.json()["id"]

    listed_sys = await app_client.get(f"/api/v1/schools/{school_id}/systems", headers=headers)
    assert listed_sys.status_code == 200 and len(listed_sys.json()) == 1

    # 2. Create semesters & verify active switch
    sem1 = await app_client.post("/api/v1/semesters", headers=headers, json={
        "name": "2026-2027-1",
        "totalWeeks": 18,
        "isCurrent": True,
    })
    assert sem1.status_code == 201, sem1.text
    sem1_id = sem1.json()["id"]
    assert sem1.json()["isStartDateConfirmed"] is False

    # Add a manual course and an audit course
    manual_res = await app_client.post(f"/api/v1/semesters/{sem1_id}/courses", headers=headers, json={
        "name": "Manual Seminar",
        "teacher": "Dr. A",
        "location": "Hall-1",
        "dayOfWeek": 1,
        "startSection": 1,
        "endSection": 2,
        "weeks": [1, 2, 3],
        "source": "manual",
    })
    assert manual_res.status_code == 201, manual_res.text

    audit_res = await app_client.post(f"/api/v1/semesters/{sem1_id}/courses", headers=headers, json={
        "name": "Audit Philosophy",
        "location": "Hall-2",
        "dayOfWeek": 5,
        "startSection": 5,
        "endSection": 6,
        "weeks": [1, 3, 5],
        "source": "audit",
    })
    assert audit_res.status_code == 201, audit_res.text

    # 3. Import initial jw_import batch
    jw_imp1 = await app_client.post(f"/api/v1/semesters/{sem1_id}/courses/import", headers=headers, json={
        "semesterId": sem1_id,
        "source": "jw_import",
        "importMode": "replace_jw_only",
        "courses": [
            {
                "name": "JW Course Old",
                "dayOfWeek": 2,
                "startSection": 1,
                "endSection": 2,
                "weeks": [1, 2, 3, 4],
            }
        ],
    })
    assert jw_imp1.status_code == 200, jw_imp1.text
    assert jw_imp1.json()["importedCount"] == 1

    # 4. Empty-import guardrail MUST refuse empty courses list WITHOUT deleting existing courses!
    empty_guard = await app_client.post(f"/api/v1/semesters/{sem1_id}/courses/import", headers=headers, json={
        "semesterId": sem1_id,
        "source": "jw_import",
        "importMode": "overwrite_all",
        "courses": [],
    })
    assert empty_guard.status_code == 422

    before_reimport = (await app_client.get(f"/api/v1/semesters/{sem1_id}/courses", headers=headers)).json()
    assert len(before_reimport["courses"]) == 3

    # 5. Re-import with replace_jw_only preserves manual & audit courses, replaces old jw_import
    jw_imp2 = await app_client.post(f"/api/v1/semesters/{sem1_id}/courses/import", headers=headers, json={
        "semesterId": sem1_id,
        "source": "jw_import",
        "importMode": "replace_jw_only",
        "courses": [
            {
                "name": "JW Course New",
                "dayOfWeek": 3,
                "startSection": 3,
                "endSection": 4,
                "weeks": [1, 2, 3, 4, 5],
            }
        ],
    })
    assert jw_imp2.status_code == 200, jw_imp2.text
    assert jw_imp2.json()["replacedCount"] == 1
    assert jw_imp2.json()["importedCount"] == 1

    after_reimport = (await app_client.get(f"/api/v1/semesters/{sem1_id}/courses", headers=headers)).json()
    names = {c["name"] for c in after_reimport["courses"]}
    assert names == {"Manual Seminar", "Audit Philosophy", "JW Course New"}

    # 6. Confirm start_date & section_times config patch
    cfg_patch = await app_client.patch(f"/api/v1/semesters/{sem1_id}/config", headers=headers, json={
        "startDate": "2026-09-07",
        "totalWeeks": 20,
    })
    assert cfg_patch.status_code == 200, cfg_patch.text
    assert cfg_patch.json()["isStartDateConfirmed"] is True
    assert cfg_patch.json()["startDate"] == "2026-09-07"

    # 7. Submit URL feedback cleanly
    fb = await app_client.post("/api/v1/feedback/url-error", headers=headers, json={
        "schoolSystemId": system_id,
        "currentUrl": "https://jw.synthetic.edu.example/login",
        "issueType": "wrong_url",
        "suggestedUrl": "https://jw2.synthetic.edu.example/login",
        "description": "Portal migrated to new host",
    })
    assert fb.status_code == 201, fb.text
    assert fb.json()["status"] == "open"


@pytest.mark.asyncio
async def test_multi_provider_crud_routing_and_default_web_search(
    app_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """测试用例：验证 multi、模型服务商、crud、routing、and、default、web 的核心逻辑与接口契约。"""
    overview = (await app_client.get("/api/v1/settings/providers")).json()
    catalog_ids = {c["id"] for c in overview["catalog"]}
    assert {
        "deepseek", "zhipu", "kimi", "dashscope", "xiaomi", "minimax",
        "volcengine", "claude", "gemini", "grok", "openrouter", "siliconflow",
        "opencode", "ollama", "custom",
    }.issubset(catalog_ids)

    zhipu_res = await app_client.post("/api/v1/settings/providers", json={
        "presetId": "zhipu",
        "name": "智谱 / Z.ai",
        "protocol": "openai",
        "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
        "apiKey": "sk-zhipu-multi-9988",
        "models": [{"id": "glm-4.6", "label": "GLM-4.6", "kind": "reasoning", "enabled": True}],
        "enabled": True,
    })
    assert zhipu_res.status_code == 201, zhipu_res.text
    zhipu_id = zhipu_res.json()["id"]
    assert zhipu_res.json()["keyConfigured"] is True
    assert "sk-zhipu-multi-9988" not in zhipu_res.text

    claude_res = await app_client.post("/api/v1/settings/providers", json={
        "presetId": "claude",
        "name": "Claude",
        "protocol": "anthropic",
        "baseUrl": "https://api.anthropic.com/v1",
        "apiKey": "sk-ant-multi-7766",
        "models": [{"id": "claude-sonnet-4-5", "label": "Claude Sonnet 4.5", "kind": "reasoning", "enabled": True}],
        "enabled": True,
    })
    assert claude_res.status_code == 201, claude_res.text
    claude_id = claude_res.json()["id"]

    listed = (await app_client.get("/api/v1/settings/providers")).json()["providers"]
    assert any(p["id"] == zhipu_id for p in listed)
    assert any(p["id"] == claude_id for p in listed)

    # Verify AgentChatRequest defaults web_search=True AND routes to custom provider_id
    from schemas import AgentChatRequest
    req_default = AgentChatRequest(question="量子隧穿效应的物理本质是什么？")
    assert req_default.web_search is True

    async def fake_search(q: str):
        """构造模拟对象全局检索。"""
        return [{"provider": "Bing", "title": "Quantum Tunneling", "url": "https://example.org/qt", "summary": "Barrier penetration"}], []

    captured: dict[str, Any] = {}

    async def fake_stream(**kwargs):
        """构造模拟对象流式通道。"""
        captured.update(kwargs)
        yield {"type": "token", "delta": "Claude 回答 [W1]"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}}

    monkeypatch.setattr(intelligence_module, "_search_public_web", fake_search)
    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream)

    resp = await app_client.post("/api/v1/agent/chat/stream", json={
        "question": "Explain quantum tunneling",
        "provider_id": claude_id,
        "model_id": "claude-sonnet-4-5",
        "discipline_override": "science",
    })
    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    assert any(ev.get("step") == "web_search" for ev in events)
    assert captured.get("model") == "claude-sonnet-4-5"
    assert (captured.get("provider_config") or {}).get("protocol") == "anthropic"
    assert events[-1]["type"] == "done"

    # Verify web_search=False works cleanly even with consecutive same-role history entries
    captured_no_search: dict[str, Any] = {}

    async def fake_stream_no_search(**kwargs):
        """构造模拟对象流式通道no全局检索。"""
        captured_no_search.update(kwargs)
        yield {"type": "token", "delta": "无需联网直答"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}}

    monkeypatch.setattr(intelligence_module, "stream_events", fake_stream_no_search)
    resp_off = await app_client.post("/api/v1/agent/chat/stream", json={
        "question": "继续展开推导",
        "web_search": False,
        "thinking_depth": "off",
        "provider_id": zhipu_id,
        "model_id": "glm-4.6",
        "history": [
            {"role": "user", "content": "第一问"},
            {"role": "user", "content": "补充条件"},
        ],
    })
    assert resp_off.status_code == 200
    ev_off = [json.loads(line[6:]) for line in resp_off.text.splitlines() if line.startswith("data: ")]
    assert not any(ev.get("step") == "web_search" for ev in ev_off)
    assert ev_off[-1]["type"] == "done"
    roles = [m["role"] for m in captured_no_search["messages"]]
    assert roles == ["system", "user"], roles

    assert (await app_client.delete(f"/api/v1/settings/providers/{zhipu_id}")).status_code == 200
    assert (await app_client.delete(f"/api/v1/settings/providers/{claude_id}")).status_code == 200


@pytest.mark.asyncio
async def test_portal_proxy_ssrf_guard_and_frame_header_stripping(
    app_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """测试用例：验证 教务门户、代理转发、ssrf、guard、and、frame、请求头 的核心逻辑与接口契约。"""
    blocked_local = await app_client.get("/api/v1/import/portal-proxy", params={"url": "http://127.0.0.1:8000/secret"})
    assert blocked_local.status_code == 422

    blocked_meta = await app_client.get("/api/v1/import/portal-proxy", params={"url": "http://169.254.169.254/latest/meta-data/"})
    assert blocked_meta.status_code == 422

    class _FakeUpstreamClient:
        def __init__(self, *args, **kwargs):
            """初始化实例状态与内部属性。"""
            pass

        async def __aenter__(self):
            """进入异步上下文管理器。"""
            return self

        async def __aexit__(self, *args):
            """退出异步上下文管理器并清理资源。"""
            return False

        async def request(self, method: str, target_url: str, **kwargs):
            """处理请求。"""
            return httpx.Response(
                200,
                headers={
                    "content-type": "text/html; charset=utf-8",
                    "x-frame-options": "DENY",
                    "content-security-policy": "frame-ancestors 'none'",
                },
                content=b"<html><head><title>\xe6\x95\x99\xe5\x8a\xa1\xe7\xb3\xbb\xe7\xbb\x9f</title></head><body><a href='/kbcx'>\xe8\xaf\xbe\xe8\xa1\xa8</a></body></html>",
                request=httpx.Request(method, target_url),
            )

    import routes as routes_module
    monkeypatch.setattr(routes_module.httpx, "AsyncClient", _FakeUpstreamClient)

    # Test authenticated portal proxy via mediaToken query param (used by in-app iframe)
    reg = await app_client.post("/api/v1/auth/register", json={"username": "proxy-iframe-tester", "password": "password1234"})
    media_tok = reg.json()["mediaToken"]
    anon_blocked = await app_client.get(
        "/api/v1/import/portal-proxy",
        params={"url": "https://jwxt.example.edu.cn/xtgl/login", "session": "t0"},
    )
    # Note: app_client bypasses allow_legacy_access only in legacy mode; when testing with explicit account headers:
    assert anon_blocked.status_code in {200, 401}

    proxied = await app_client.get(
        "/api/v1/import/portal-proxy",
        params={"url": "https://jwxt.example.edu.cn/xtgl/login", "session": "t1", "mediaToken": media_tok},
    )
    assert proxied.status_code == 200
    assert "x-frame-options" not in {k.lower() for k in proxied.headers}
    assert "content-security-policy" not in {k.lower() for k in proxied.headers}
    assert "/api/v1/import/portal-proxy" in proxied.text
    assert "mediaToken=" in proxied.text
    assert "SCHOLARPULSE_EXTRACT_DOM" in proxied.text

    # Ensure _portal_ssl_context keeps verification enabled by default and neutralizes JS/meta escape patterns
    import ssl as _ssl
    ctx_default = routes_module._portal_ssl_context(False)
    assert ctx_default.verify_mode == _ssl.CERT_REQUIRED
    assert ctx_default.check_hostname is True
    ctx_insecure = routes_module._portal_ssl_context(True)
    assert ctx_insecure.verify_mode == _ssl.CERT_NONE

    evil_html = (
        "<html><head>"
        "<meta http-equiv='Content-Security-Policy' content=\"script-src 'self'\">"
        "<meta http-equiv='refresh' content='5;url=/home/next'>"
        "<script>var p = window; if (p != p.parent) { p = p.parent; p.location.href = document.URL; }</script>"
        "</head><body>"
        "<script>window.setTimeout(\"window.location.href='/'\", 5000); document.location = '/home/index';</script>"
        "</body></html>"
    )
    rewritten_evil = routes_module._rewrite_portal_html(
        evil_html,
        final_url="https://yjsgl.sylu.edu.cn/home/login",
        session="s1",
        ua="desktop",
        insecure=0,
        media_token=media_tok,
    )
    assert "Content-Security-Policy" not in rewritten_evil
    assert "if (p != p.parent)" not in rewritten_evil
    assert "if (false)" in rewritten_evil
    assert "window.location.href='/'" not in rewritten_evil
    assert "document.location = '/home/index'" not in rewritten_evil
    assert "url=https%3A%2F%2Fyjsgl.sylu.edu.cn%2Fhome%2Fnext" in rewritten_evil
    assert "url=https%3A%2F%2Fyjsgl.sylu.edu.cn%2Fhome%2Findex" in rewritten_evil
    assert "resolveFromLocalEscape" in rewritten_evil


@pytest.mark.asyncio
async def test_stream_events_truncation_metadata_and_agent_max_tokens(app_client: httpx.AsyncClient, monkeypatch) -> None:
    """测试用例：验证 流式通道、事件流、truncation、metadata、and、AI助教、max 的核心逻辑与接口契约。"""
    import gateway as gateway_module
    from schemas import AgentChatRequest

    async def _fake_len_stream():
        """内部辅助：构造模拟对象len流式通道。"""
        yield gateway_module.StreamChunk(reasoning="推导中")
        yield gateway_module.StreamChunk(content="半截公式", finish_reason="length")

    events = []
    async for ev in gateway_module.stream_events(
        task="agent.chat",
        messages=[{"role": "user", "content": "hi"}],
        upstream=_fake_len_stream(),
        provider="deepseek",
    ):
        events.append(ev)

    done_ev = [e for e in events if e["type"] == "done"][-1]
    assert done_ev["finishReason"] == "length"
    assert done_ev["truncated"] is True

    captured_kwargs: dict = {}

    async def _fake_stream_events(**kwargs):
        """内部辅助：构造模拟对象流式通道事件流。"""
        captured_kwargs.update(kwargs)
        yield {"type": "token", "delta": "完整输出"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}, "latencyMs": 1.0}

    monkeypatch.setattr(intelligence_module, "stream_events", _fake_stream_events)
    monkeypatch.setattr(settings, "deepseek_api_key", "sk-test-agent")

    out = []
    async for ev in intelligence_module.stream_agent_chat_events(
        AgentChatRequest(question="推导公式", model_tier="reasoning", web_search=False),
    ):
        out.append(ev)

    assert captured_kwargs.get("max_tokens", 0) >= 8192
    assert any(e.get("type") == "done" for e in out)


@pytest.mark.asyncio
async def test_bing_html_search_ck_decode_and_auto_trigger(monkeypatch) -> None:
    """测试用例：验证 bing、HTML页面、全局检索、ck、解码、and、auto 的核心逻辑与接口契约。"""
    import base64
    from schemas import AgentChatRequest

    # Default web_search must remain permanently True at schema level
    assert AgentChatRequest(question="test").web_search is True

    # Smart auto-search trigger: skip pure continuations & local text polishing; enable for current/lookup/tech queries
    assert intelligence_module._should_auto_web_search("请从上次中断处无缝衔接继续输出剩余未完成内容") is False
    assert intelligence_module._should_auto_web_search("帮我润色这段学术摘要") is False
    assert intelligence_module._should_auto_web_search("今天杭州西湖景区公告") is True
    assert intelligence_module._should_auto_web_search("large language models") is True

    encoded = "a1" + base64.urlsafe_b64encode(b"https://www.python.org/downloads/").decode("ascii").rstrip("=")
    fake_bing_html = (
        "<html><body><ol id='b_results'>"
        "<li class='b_algo'><h2><a href='https://www.bing.com/ck/a?!&&u=" + encoded + "'>Python <b>Downloads</b></a></h2>"
        "<div class='b_caption'><p>Official Python releases page &amp; docs.</p></div></li>"
        "</ol></body></html>"
    )

    def handler(request):
        """处理handler。"""
        assert request.url.host in {"www.bing.com", "cn.bing.com"}
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, text=fake_bing_html)

    client_class = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client_class(
        transport=httpx.MockTransport(handler), **kwargs,
    ))

    results, unavailable = await intelligence_module._search_public_web("今天 Python 官方发布版本")
    assert unavailable == []
    assert len(results) == 1
    assert results[0]["url"] == "https://www.python.org/downloads/"
    assert "Python Downloads" in results[0]["title"]


@pytest.mark.asyncio
async def test_portal_proxy_rewrites_ajax_html_fragments_and_injects_runtime_dom_hooks(
    app_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """测试用例：验证 教务门户、代理转发、rewrites、ajax、HTML页面、fragments、and 的核心逻辑与接口契约。"""
    seen_headers: list[dict[str, str]] = []

    class _FakeZfClient:
        def __init__(self, *args, **kwargs):
            """初始化实例状态与内部属性。"""
            pass

        async def __aenter__(self):
            """进入异步上下文管理器。"""
            return self

        async def __aexit__(self, *args):
            """退出异步上下文管理器并清理资源。"""
            return False

        async def request(self, method: str, target_url: str, **kwargs):
            """处理请求。"""
            seen_headers.append(dict(kwargs.get("headers") or {}))
            if "index_initMenu" in target_url:
                return httpx.Response(
                    200,
                    headers={"content-type": "text/html; charset=utf-8"},
                    content=b"<html><head></head><body><div id='yhgnPage'></div></body></html>",
                    request=httpx.Request(method, target_url),
                )
            return httpx.Response(
                200,
                headers={"content-type": "text/html; charset=utf-8"},
                content=b"<div class='kbcx'><img src='/zftal-ui/ico.png'/><script src='/js/kbcx.js'></script></div>",
                request=httpx.Request(method, target_url),
            )

    import routes as routes_module
    monkeypatch.setattr(routes_module.httpx, "AsyncClient", _FakeZfClient)

    reg = await app_client.post("/api/v1/auth/register", json={"username": "zf-proxy-tester", "password": "password1234"})
    media_tok = reg.json()["mediaToken"]

    full_page = await app_client.get(
        "/api/v1/import/portal-proxy",
        params={"url": "https://jxw.sylu.edu.cn/xtgl/index_initMenu.html", "session": "zf1", "mediaToken": media_tok},
    )
    assert full_page.status_code == 200
    assert "MutationObserver" in full_page.text
    assert "HTMLImageElement" in full_page.text
    assert "HTMLFormElement.prototype.submit" in full_page.text
    assert "prepareFormForProxy" in full_page.text
    assert "resolveLocalPathToTarget" in full_page.text

    # Rewriting top.window.open in HTML pages keeps popups inside proxy iframe
    popup_html = routes_module._rewrite_portal_html(
        "<script>function clickMenu(){ top.window.open('../kbcx/xskbcx_cxXskbcxIndex.html'); }</script>",
        final_url="https://jxw.sylu.edu.cn/xtgl/index_initMenu.html",
        session="zf1",
        ua="desktop",
        insecure=0,
        media_token=media_tok,
    )
    assert "top.window.open" not in popup_html
    assert "window.open('../kbcx/xskbcx_cxXskbcxIndex.html')" in popup_html

    # Simulate AJAX fragment (asset=1 + X-Requested-With: XMLHttpRequest) triggered by zftal onClickMenu()
    frag = await app_client.post(
        "/api/v1/import/portal-proxy",
        params={"url": "https://jxw.sylu.edu.cn/kbcx/xskbcx_cxXskbcxIndex.html", "session": "zf1", "asset": 1, "mediaToken": media_tok},
        headers={"X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded"},
        content=b"gnmkdm=N2151&czdmKey=00",
    )
    assert frag.status_code == 200
    assert seen_headers[-1].get("X-Requested-With") == "XMLHttpRequest"
    # Fragment HTML assets must be rewritten even when asset=1, without duplicate bridge injection
    assert "url=https%3A%2F%2Fjxw.sylu.edu.cn%2Fzftal-ui%2Fico.png" in frag.text
    assert "url=https%3A%2F%2Fjxw.sylu.edu.cn%2Fjs%2Fkbcx.js" in frag.text
    assert "__SCHOLARPULSE_XHR_HOOKED__" not in frag.text


@pytest.mark.asyncio
async def test_audio_chunk_client_transcript_and_decompose_endpoint(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 课堂录音、音频切片、HTTP客户端、逐字稿、and、decompose、endpoint 的核心逻辑与接口契约。"""
    reg = await app_client.post("/api/v1/auth/register", json={"username": f"capture-tester-{uuid.uuid4().hex[:6]}", "password": "password1234"})
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    course = (await app_client.post("/api/v1/courses", json={"name": "数值分析"}, headers=headers)).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "梯度下降专题"},
            headers=headers,
        )
    ).json()
    session_id = session["id"]

    chunk_resp = await app_client.post(
        f"/api/v1/sessions/{session_id}/audio-chunk",
        files={"audio": ("chunk.wav", _wav_bytes(), "audio/wav")},
        data={
            "start_ms": "0",
            "end_ms": "8000",
            "transcript": "定义：梯度的方向是函数值上升最快的方向。公式：x_{k+1} = x_k - alpha * grad f(x_k)。疑问：为什么学习率过大会导致不收敛？",
        },
        headers=headers,
    )
    assert chunk_resp.status_code == 200
    chunk_data = chunk_resp.json()
    assert "梯度的方向" in chunk_data["segment"]["transcript"]

    dec_resp = await app_client.post(
        f"/api/v1/sessions/{session_id}/decompose",
        json={},
        headers=headers,
    )
    assert dec_resp.status_code == 200
    dec = dec_resp.json()
    assert dec["sessionId"] == session_id
    assert dec["createdCount"] >= 2
    assert dec["usedLlm"] is False
    assert dec["summaryMd"]
    for section in dec["sections"]:
        assert section["blockType"] in {"concept", "formula", "example", "doubt"}

    detail_resp = await app_client.get(f"/api/v1/sessions/{session_id}/detail", headers=headers)
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert len(detail["noteBlocks"]) == dec["createdCount"]
    assert any("x_{k+1}" in b["contentMd"] for b in detail["noteBlocks"])


@pytest.mark.asyncio
async def test_global_single_api_unifies_meeting_and_chat_without_env_key(
    app_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """测试用例：验证 global、single、api、unifies、小组会议、and、对话 的核心逻辑与接口契约。"""
    import gateway as gateway_module

    monkeypatch.setattr(gateway_module.settings, "deepseek_api_key", None)

    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"unified-api-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    prov = await app_client.post(
        "/api/v1/settings/providers",
        json={
            "presetId": "deepseek",
            "name": "DeepSeek",
            "protocol": "openai",
            "baseUrl": "https://api.deepseek.com",
            "apiKey": "sk-unified-single-api",
            "enabled": True,
            "models": [{"id": "deepseek-flash", "name": "deepseek-flash", "enabled": True}],
        },
        headers=headers,
    )
    assert prov.status_code == 201, prov.text

    seen_models: list[str] = []

    class _FakeMsg:
        content = "### 讨论要点\n- 全局已统一接入单一 API\n### 已定事项\n- 启用 deepseek-flash\n### 行动项\n- 未明确\n### 待确认\n- 未明确"
        reasoning_content = None

    class _FakeChoice:
        message = _FakeMsg()
        finish_reason = "stop"

    class _FakeUsage:
        prompt_tokens = 12
        completion_tokens = 24
        total_tokens = 36
        prompt_tokens_details = None

    class _FakeResp:
        choices = [_FakeChoice()]
        usage = _FakeUsage()

    class _FakeCompletions:
        async def create(self, **kwargs):
            """创建create。"""
            seen_models.append(str(kwargs.get("model")))
            return _FakeResp()

    class _FakeClient:
        class chat:
            completions = _FakeCompletions()

    monkeypatch.setattr(gateway_module.model_router, "custom_openai_client", lambda _u, _k: _FakeClient())

    meeting_resp = await app_client.post(
        "/api/v1/sessions",
        json={"title": "单接口联调会议", "sessionMode": "meeting"},
        headers=headers,
    )
    assert meeting_resp.status_code in {200, 201}
    mid = meeting_resp.json()["id"]

    gen_resp = await app_client.post(
        f"/api/v1/meetings/{mid}/minutes/generate",
        json={"transcript": "今天讨论决定：全部 AI 分析与会议纪要统一复用 DeepSeek-Flash 单一接口。"},
        headers=headers,
    )
    assert gen_resp.status_code == 200, gen_resp.text
    body = gen_resp.json()
    assert body["model"] == "deepseek-flash"
    assert "讨论要点" in body["minutesMd"]
    assert seen_models == ["deepseek-flash"]


def test_windows_sapi_guard_rejects_dummy_and_silence(tmp_path: Path) -> None:
    """测试用例：验证 windows、sapi、guard、rejects、dummy、and、silence 的核心逻辑与接口契约。"""
    import gateway as gateway_module

    dummy = tmp_path / "dummy.wav"
    dummy.write_bytes(b"RIFF0000WAVE")
    assert gateway_module._transcribe_windows_sapi_sync(dummy) is None

    silent_wav = tmp_path / "silence.wav"
    with wave.open(str(silent_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x00\x00" * 32000)
    assert gateway_module._transcribe_windows_sapi_sync(silent_wav) is None
    caps = gateway_module.local_asr_capabilities()
    assert caps["windowsSapiReady"] == (os.name == "nt")


@pytest.mark.asyncio
async def test_delete_audio_segment_removes_db_and_orphaned_media(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 删除、课堂录音、语音分段、removes、数据库、and、orphaned 的核心逻辑与接口契约。"""
    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"del-seg-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    sess = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "高等工程数学", "title": "片段删除测试"},
            headers=headers,
        )
    ).json()
    sid = sess["id"]

    up = await app_client.post(
        f"/api/v1/sessions/{sid}/audio-chunk",
        files={"audio": ("seg.wav", _wav_bytes(), "audio/wav")},
        data={"start_ms": "0", "end_ms": "5000", "transcript": "需要被删除的试录片段"},
        headers=headers,
    )
    assert up.status_code == 200, up.text
    seg_id = up.json()["segment"]["id"]

    del_resp = await app_client.delete(
        f"/api/v1/sessions/{sid}/audio-segments/{seg_id}",
        headers=headers,
    )
    assert del_resp.status_code == 200, del_resp.text
    assert del_resp.json() == {"deleted": True, "id": seg_id}

    detail = (await app_client.get(f"/api/v1/sessions/{sid}/detail", headers=headers)).json()
    assert detail["audioSegments"] == []


def _make_sample_pptx() -> bytes:
    """内部辅助：生成样本pptx。"""
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
        )
        zf.writestr(
            "ppt/slides/slide1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
            'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
            "<p:cSld><p:spTree><p:sp><p:txBody>"
            "<a:p><a:r><a:t>傅里叶变换基础</a:t></a:r></a:p>"
            "<a:p><a:r><a:t>连续时间信号频谱分析</a:t></a:r></a:p>"
            "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>",
        )
        zf.writestr(
            "ppt/slides/slide2.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
            'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
            "<p:cSld><p:spTree><p:sp><p:txBody>"
            "<a:p><a:r><a:t>采样定理与奈奎斯特频率</a:t></a:r></a:p>"
            "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>",
        )
    return buf.getvalue()


def _make_sample_ole2_ppt(slide_text: str) -> bytes:
    """内部辅助：生成样本ole2课件PPT。"""
    import struct

    encoded = slide_text.encode("utf-16-le")
    text_atom = struct.pack("<HHI", 0x0000, 0x0FA0, len(encoded)) + encoded
    slide_rec = struct.pack("<HHI", 0x000F, 0x03EE, len(text_atom)) + text_atom
    stream_data = slide_rec.ljust(512 * 8, b"\x00")

    # Build minimal 512-byte sector OLE2 file:
    # Sector 0: FAT, Sector 1: Directory, Sectors 2..9: PowerPoint Document (4096B >= cutoff)
    header = bytearray(512)
    header[0:8] = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    struct.pack_into("<H", header, 0x18, 0x003E)
    struct.pack_into("<H", header, 0x1A, 0x0003)
    struct.pack_into("<H", header, 0x1C, 0xFFFE)
    struct.pack_into("<H", header, 0x1E, 9)   # 512B sector
    struct.pack_into("<H", header, 0x20, 6)   # 64B mini-sector
    struct.pack_into("<I", header, 0x2C, 1)   # 1 FAT sector
    struct.pack_into("<I", header, 0x30, 1)   # first dir sector
    struct.pack_into("<I", header, 0x38, 4096)
    struct.pack_into("<I", header, 0x3C, 0xFFFFFFFE)
    struct.pack_into("<I", header, 0x44, 0xFFFFFFFE)
    difat = [0xFFFFFFFF] * 109
    difat[0] = 0
    struct.pack_into("<109I", header, 0x4C, *difat)

    fat = [0xFFFFFFFF] * 128
    fat[0] = 0xFFFFFFFD  # FATSEC
    fat[1] = 0xFFFFFFFE  # Directory end
    for idx in range(2, 9):
        fat[idx] = idx + 1
    fat[9] = 0xFFFFFFFE
    fat_sec = struct.pack("<128I", *fat)

    dir_sec = bytearray(512)
    root_name = "Root Entry".encode("utf-16-le") + b"\x00\x00"
    dir_sec[0 : len(root_name)] = root_name
    struct.pack_into("<H", dir_sec, 0x40, len(root_name))
    dir_sec[0x42] = 5  # root storage
    struct.pack_into("<I", dir_sec, 0x74, 0xFFFFFFFE)

    ppt_name = "PowerPoint Document".encode("utf-16-le") + b"\x00\x00"
    dir_sec[128 : 128 + len(ppt_name)] = ppt_name
    struct.pack_into("<H", dir_sec, 128 + 0x40, len(ppt_name))
    dir_sec[128 + 0x42] = 2  # stream
    struct.pack_into("<I", dir_sec, 128 + 0x74, 2)  # start sector 2
    struct.pack_into("<I", dir_sec, 128 + 0x78, len(slide_rec))

    return bytes(header) + fat_sec + bytes(dir_sec) + stream_data


@pytest.mark.asyncio
async def test_courseware_repository_supports_pptx_ppt_pdf_analysis_and_delete(
    app_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """测试用例：验证 课件、repository、supports、pptx、课件PPT、PDF文档、analysis 的核心逻辑与接口契约。"""
    import gateway as gateway_module

    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"cw-tester-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    # 1. Spoofed PPTX rejected cleanly (415)
    bad = await app_client.post(
        "/api/v1/courseware",
        files={"file": ("spoof.pptx", b"not a pptx zip", "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
        headers=headers,
    )
    assert bad.status_code == 415

    # 2. Valid PPTX stored locally + slides parsed
    up_pptx = await app_client.post(
        "/api/v1/courseware",
        files={"file": ("signals.pptx", _make_sample_pptx(), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
        data={"course_name": "信号分析与处理", "folder_name": "期末冲刺", "title": "傅里叶专题"},
        headers=headers,
    )
    assert up_pptx.status_code == 201, up_pptx.text
    cw = up_pptx.json()
    assert cw["fileType"] == "pptx"
    assert cw["pageCount"] == 2
    assert cw["folderName"] == "期末冲刺"
    assert "傅里叶变换基础" in cw["extractedText"]
    assert "奈奎斯特" in cw["extractedText"]

    dl = await app_client.get(cw["storageUrl"], headers=headers)
    assert dl.status_code == 200 and len(dl.content) > 20

    # 3. Valid legacy binary OLE2 .ppt extracted cleanly
    up_ppt = await app_client.post(
        "/api/v1/courseware",
        files={"file": ("legacy.ppt", _make_sample_ole2_ppt("经典控制理论根轨迹法"), "application/vnd.ms-powerpoint")},
        data={"course_name": "自动控制原理"},
        headers=headers,
    )
    assert up_ppt.status_code == 201, up_ppt.text
    assert up_ppt.json()["fileType"] == "ppt"
    assert "根轨迹法" in up_ppt.json()["extractedText"]

    # 4. Valid PDF stored & extracted cleanly
    up_pdf = await app_client.post(
        "/api/v1/courseware",
        files={"file": ("slides.pdf", _make_pdf(2), "application/pdf")},
        data={"course_name": "信号分析与处理"},
        headers=headers,
    )
    assert up_pdf.status_code == 201, up_pdf.text
    assert up_pdf.json()["fileType"] == "pdf" and up_pdf.json()["pageCount"] == 2

    # 5. Unified AI courseware analysis extracts knowledge points + writes NoteBlocks
    async def _fake_chat(**kwargs):
        """内部辅助：构造模拟对象对话。"""
        assert kwargs["task"] == "courseware.analyze"
        return gateway_module.ChatResult(
            text=json.dumps({
                "summaryMd": "### 核心知识脉络\n- 掌握傅里叶频谱与采样定理",
                "keyPoints": [
                    {
                        "title": "奈奎斯特采样定理",
                        "summary": "采样频率需大于信号最高频率的两倍以防止混叠。",
                        "importance": "formula",
                        "slideRange": "P2",
                        "formulas": ["f_s \\ge 2 f_{max}"],
                    }
                ],
            }, ensure_ascii=False),
            model="deepseek-flash",
            latency_ms=42.0,
        )

    monkeypatch.setattr(gateway_module.model_router, "chat", _fake_chat)
    an = await app_client.post(
        f"/api/v1/courseware/{cw['id']}/analyze",
        json={"saveToNotes": True},
        headers=headers,
    )
    assert an.status_code == 200, an.text
    an_body = an.json()
    assert an_body["usedLlm"] is True and an_body["model"] == "deepseek-flash"
    assert an_body["createdNotes"] == 1
    assert an_body["courseware"]["keyPoints"][0]["title"] == "奈奎斯特采样定理"

    # 6. Delete courseware deletes DB + unlinks local stored file
    del_resp = await app_client.delete(f"/api/v1/courseware/{cw['id']}", headers=headers)
    assert del_resp.status_code == 200 and del_resp.json()["deleted"] is True
    assert (await app_client.get(cw["storageUrl"], headers=headers)).status_code == 404


@pytest.mark.asyncio
async def test_email_verification_code_login_reset_and_profile_persistence(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证 邮箱、verification、验证码、登录、重置、and、个人资料 的核心逻辑与接口契约。"""
    import smtplib
    import auth as auth_module

    monkeypatch.setattr(settings, "allow_legacy_access", False)
    auth_module._login_attempts.clear()

    user_email = f"Student.{uuid.uuid4().hex[:8]}@Campus.Edu.Cn"
    norm_email = user_email.casefold()
    password = "email-password-123"

    # 1. Send registration verification code (dev_preview when SMTP not configured)
    sent = await app_client.post(
        "/api/v1/auth/send-code",
        json={"email": user_email, "purpose": "register"},
    )
    assert sent.status_code == 200, sent.text
    sent_body = sent.json()
    assert sent_body["delivery"] == "dev_preview"
    assert len(sent_body["debugCode"]) == 6
    code = sent_body["debugCode"]

    # Immediate resend hits 60s per-email cooldown (429)
    cooldown = await app_client.post(
        "/api/v1/auth/send-code",
        json={"email": user_email, "purpose": "register"},
    )
    assert cooldown.status_code == 429

    # 2. Register with email + verification code + initial personal profile
    reg = await app_client.post(
        "/api/v1/auth/register",
        json={
            "email": user_email,
            "code": code,
            "password": password,
            "nickname": "林同学",
            "school": "沈阳理工大学",
            "major": "机械工程",
            "grade": "大三",
        },
    )
    assert reg.status_code == 201, reg.text
    reg_body = reg.json()
    assert reg_body["account"]["email"] == norm_email
    assert reg_body["account"]["emailVerified"] is True
    assert reg_body["account"]["nickname"] == "林同学"
    assert reg_body["account"]["school"] == "沈阳理工大学"
    headers = {"Authorization": f"Bearer {reg_body['token']}"}

    # 3. Password login with email
    bad_login = await app_client.post(
        "/api/v1/auth/login", json={"email": user_email, "password": "wrong-password"}
    )
    assert bad_login.status_code == 401
    ok_login = await app_client.post(
        "/api/v1/auth/login", json={"email": user_email, "password": password}
    )
    assert ok_login.status_code == 200 and ok_login.json()["account"]["email"] == norm_email

    # 4. Update & persist personal profile fields in backend
    prof = await app_client.put(
        "/api/v1/auth/profile",
        headers=headers,
        json={
            "nickname": "林工同学",
            "school": "沈阳理工大学",
            "major": "智能制造工程",
            "grade": "2023级",
            "studentNo": "23010108",
            "bio": "每天复盘工程数学与专业课",
        },
    )
    assert prof.status_code == 200, prof.text
    me_res = await app_client.get("/api/v1/auth/me", headers=headers)
    assert me_res.status_code == 200
    me_body = me_res.json()
    assert me_body["nickname"] == "林工同学"
    assert me_body["major"] == "智能制造工程"
    assert me_body["studentNo"] == "23010108"
    assert me_body["bio"] == "每天复盘工程数学与专业课"

    # 5. Email verification code login & reset-password flow
    auth_module._login_attempts.clear()
    login_code_resp = await app_client.post(
        "/api/v1/auth/send-code",
        json={"email": norm_email, "purpose": "login"},
    )
    assert login_code_resp.status_code == 200
    login_code = login_code_resp.json()["debugCode"]

    wrong_code_login = await app_client.post(
        "/api/v1/auth/login-code",
        json={"email": norm_email, "code": "000000" if login_code != "000000" else "111111"},
    )
    assert wrong_code_login.status_code == 422

    code_login = await app_client.post(
        "/api/v1/auth/login-code",
        json={"email": norm_email, "code": login_code},
    )
    assert code_login.status_code == 200 and code_login.json()["account"]["id"] == reg_body["account"]["id"]

    # 6. SMTP configured on cloud server sends real email and omits debugCode
    sent_messages: list[str] = []

    class _FakeSmtpSsl:
        def __init__(self, host: str, port: int, timeout: int = 15):
            """初始化实例状态与内部属性。"""
            assert host == "smtp.example.com" and port == 465

        def __enter__(self):
            """进入上下文管理器。"""
            return self

        def __exit__(self, *args):
            """退出上下文管理器并恢复现场。"""
            return False

        def login(self, user: str, pwd: str):
            """登录login。"""
            assert user == "noreply@example.com" and pwd == "smtp-secret"

        def send_message(self, msg):
            """发送消息。"""
            sent_messages.append(msg.get_content())

    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_port", 465)
    monkeypatch.setattr(settings, "smtp_user", "noreply@example.com")
    monkeypatch.setattr(settings, "smtp_password", "smtp-secret")
    monkeypatch.setattr(settings, "smtp_from_email", "noreply@example.com")
    monkeypatch.setattr(settings, "smtp_use_ssl", True)
    monkeypatch.setattr(smtplib, "SMTP_SSL", _FakeSmtpSsl)

    smtp_code_resp = await app_client.post(
        "/api/v1/auth/send-code",
        json={"email": norm_email, "purpose": "reset_password"},
    )
    assert smtp_code_resp.status_code == 200, smtp_code_resp.text
    smtp_json = smtp_code_resp.json()
    assert smtp_json["delivery"] == "smtp"
    assert smtp_json["debugCode"] is None
    assert len(sent_messages) == 1
    match = re.search(r"\b(\d{6})\b", sent_messages[0])
    assert match is not None
    reset_code = match.group(1)

    new_pwd = "reset-new-password-456"
    reset_resp = await app_client.post(
        "/api/v1/auth/reset-password",
        json={"email": norm_email, "code": reset_code, "newPassword": new_pwd},
    )
    assert reset_resp.status_code == 200 and reset_resp.json()["reset"] is True
    # Old sessions are revoked after password reset
    assert (await app_client.get("/api/v1/auth/me", headers=headers)).status_code == 401
    # New password logs in cleanly
    relogin = await app_client.post(
        "/api/v1/auth/login", json={"email": norm_email, "password": new_pwd}
    )
    assert relogin.status_code == 200 and relogin.json()["account"]["id"] == reg_body["account"]["id"]


@pytest.mark.asyncio
async def test_deepseek_multi_round_search_filters_filler_and_noise(app_client, monkeypatch):
    """测试用例：验证 deepseek、multi、round、全局检索、filters、filler、and 的核心逻辑与接口契约。"""
    raw_q = "嗯搜索一下黎曼猜想。我听说被证明了。"
    cleaned = intelligence_module._clean_search_topic(raw_q)
    assert not cleaned.startswith("嗯")
    assert "黎曼猜想" in cleaned
    assert "搜索" not in cleaned

    dict_noise = {"provider": "Bing", "title": "嗯（汉语汉字）_百度百科", "url": "https://baike.baidu.com/en", "summary": "语气词怎么读"}
    valid_hit = {"provider": "Bing", "title": "黎曼猜想最新进展：仍未获得公认完整证明", "url": "https://example.edu/riemann", "summary": "黎曼猜想目前依然悬而未决"}
    assert intelligence_module._is_search_result_relevant(cleaned, raw_q, dict_noise) is False
    assert intelligence_module._is_search_result_relevant(cleaned, raw_q, valid_hit) is True


@pytest.mark.asyncio
async def test_session_continuous_audio_merge_retranscribe_and_delete(app_client):
    """测试用例：验证 课堂实录、continuous、课堂录音、合并、retranscribe、and、删除 的核心逻辑与接口契约。"""
    import io
    import wave

    sess_resp = await app_client.post("/api/v1/sessions", json={"courseName": "高等数学", "title": "连续录音测试"})
    assert sess_resp.status_code == 201
    sid = sess_resp.json()["id"]

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\x00\x00" * 8000)
    wav_bytes = buf.getvalue()

    up1 = await app_client.post(
        f"/api/v1/sessions/{sid}/audio-chunk",
        files={"audio": ("p1.wav", wav_bytes, "audio/wav")},
        data={"start_ms": "0", "end_ms": "500", "transcript": "第一句话"},
    )
    assert up1.status_code == 200
    up2 = await app_client.post(
        f"/api/v1/sessions/{sid}/audio-chunk",
        files={"audio": ("p2.wav", wav_bytes, "audio/wav")},
        data={"start_ms": "500", "end_ms": "1000"},
    )
    assert up2.status_code == 200

    merged = await app_client.post(f"/api/v1/sessions/{sid}/audio/merge")
    assert merged.status_code == 200
    merged_data = merged.json()
    assert merged_data["segmentCount"] == 2
    assert merged_data["totalDurationMs"] == 1000
    assert merged_data["mergedAudioUrl"].startswith(f"/media/{sid}/audio/")

    retrans = await app_client.post(f"/api/v1/sessions/{sid}/audio/retranscribe")
    assert retrans.status_code == 200 and retrans.json()["segmentCount"] == 2

    cleared = await app_client.delete(f"/api/v1/sessions/{sid}/audio-segments")
    assert cleared.status_code == 200 and cleared.json()["deleted"] is True
    detail = await app_client.get(f"/api/v1/sessions/{sid}/detail")
    assert detail.status_code == 200 and detail.json()["audioSegments"] == []


@pytest.mark.asyncio
async def test_speaker_rename_on_stored_segments(app_client):
    """测试用例：验证 说话人、rename、响应事件、stored、语音分段列表 的核心逻辑与接口契约。"""
    sess_resp = await app_client.post(
        "/api/v1/sessions",
        json={"courseName": "工程数学", "title": "说话人重命名测试"},
    )
    assert sess_resp.status_code == 201
    sid = sess_resp.json()["id"]

    async with AsyncSessionLocal() as db:
        seg = AudioSegment(
            session_id=sid,
            start_ms=0,
            end_ms=6000,
            transcript="说话人 1：今天讲解梯度下降。\n说话人 2：老师，步长怎么选？",
            confidence=0.94,
            speaker_id="multi",
            speaker_label="多人对话（2人）",
            asr_engine="local_sherpa",
            word_timestamps=[
                {
                    "kind": "turn",
                    "speakerId": "spk_1",
                    "speakerLabel": "说话人 1",
                    "startMs": 0,
                    "endMs": 2800,
                    "text": "今天讲解梯度下降。",
                    "confidence": 0.94,
                },
                {
                    "kind": "turn",
                    "speakerId": "spk_2",
                    "speakerLabel": "说话人 2",
                    "startMs": 3200,
                    "endMs": 5800,
                    "text": "老师，步长怎么选？",
                    "confidence": 0.94,
                },
            ],
            sha256=hashlib.sha256(b"speaker-rename-test").hexdigest(),
        )
        db.add(seg)
        await db.commit()

    bad = await app_client.patch(
        f"/api/v1/sessions/{sid}/speakers/rename",
        json={"speakerId": "spk_1", "newLabel": "   "},
    )
    assert bad.status_code == 422

    r1 = await app_client.patch(
        f"/api/v1/sessions/{sid}/speakers/rename",
        json={"speakerId": "spk_1", "fromLabel": "说话人 1", "newLabel": "王老师"},
    )
    assert r1.status_code == 200
    assert r1.json()["updatedSegments"] == 1
    assert r1.json()["updatedTurns"] == 1

    r2 = await app_client.patch(
        f"/api/v1/sessions/{sid}/speakers/rename",
        json={"speakerId": "spk_2", "fromLabel": "说话人 2", "newLabel": "张同学"},
    )
    assert r2.status_code == 200 and r2.json()["updatedTurns"] == 1

    detail = await app_client.get(f"/api/v1/sessions/{sid}/detail")
    assert detail.status_code == 200
    segs = detail.json()["audioSegments"]
    assert len(segs) == 1
    assert "王老师：今天讲解梯度下降。" in segs[0]["transcript"]
    assert "张同学：老师，步长怎么选？" in segs[0]["transcript"]
    labels = [t["speakerLabel"] for t in segs[0]["wordTimestamps"]]
    assert labels == ["王老师", "张同学"]


@pytest.mark.asyncio
async def test_local_sensevoice_multispeaker_diarization_and_rename(app_client, tmp_path):
    """测试用例：验证 local、sensevoice、multispeaker、diarization、and、rename 的核心逻辑与接口契约。"""
    import subprocess
    from gateway import local_asr_capabilities

    caps = local_asr_capabilities()
    if not (caps.get("localSherpaReady") and caps.get("speakerDiarizationReady")):
        pytest.skip("Local SenseVoice or 3D-Speaker ONNX models not installed")
    if os.name != "nt":
        pytest.skip("Windows SAPI TTS voice synthesizer required to build 2-speaker fixture")

    wav1 = tmp_path / "spk1.wav"
    wav2 = tmp_path / "spk2.wav"
    ps_script = (
        "Add-Type -AssemblyName System.Speech;"
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;"
        "$all = @($s.GetInstalledVoices());"
        "$zh = @($all | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' });"
        "$other = @($all | Where-Object { $_.VoiceInfo.Name -ne $zh[0].VoiceInfo.Name });"
        "if ($zh.Count -lt 1 -or $other.Count -lt 1) { exit 2 }"
        f"$s.SelectVoice($zh[0].VoiceInfo.Name); $s.SetOutputToWaveFile('{wav1}'); "
        "$s.Speak('今天我们学习高等数学中的梯度下降与偏导数。');"
        f"$s.SelectVoice($other[0].VoiceInfo.Name); $s.SetOutputToWaveFile('{wav2}'); "
        "if ($other[0].VoiceInfo.Culture.Name -like 'zh*') { "
        "$s.Speak('老师，请问学习率太大会不会导致梯度爆炸或者不收敛。'); "
        "} else { "
        "$s.Speak('Professor, will a large learning rate cause gradient explosion during training?'); "
        "}"
        "$s.Dispose();"
    )
    proc = subprocess.run(["powershell", "-NoProfile", "-Command", ps_script], capture_output=True)
    if proc.returncode != 0 or not wav1.exists() or not wav2.exists():
        pytest.skip("Two distinct SAPI voices unavailable on host")

    # Concatenate speaker 1 + 0.9s silence + speaker 2 into one continuous 16kHz mono WAV
    import numpy as np
    from gateway import _load_audio_16k_mono_float32

    a1, sr = _load_audio_16k_mono_float32(wav1)
    a2, _ = _load_audio_16k_mono_float32(wav2)
    combined = np.concatenate([a1, np.zeros(int(sr * 0.9), dtype=np.float32), a2])
    pcm16 = (np.clip(combined, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    out_buf = io.BytesIO()
    with wave.open(out_buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm16)
    dialog_wav = out_buf.getvalue()
    duration_ms = int(len(combined) * 1000 / sr)

    sess_resp = await app_client.post(
        "/api/v1/sessions",
        json={"courseName": "高等数学", "title": "双人声纹分离实测"},
    )
    assert sess_resp.status_code == 201
    sid = sess_resp.json()["id"]

    # Send degraded browser text too — verify server neural ASR overrides it!
    up = await app_client.post(
        f"/api/v1/sessions/{sid}/audio-chunk",
        files={"audio": ("dialog.wav", dialog_wav, "audio/wav")},
        data={"start_ms": "0", "end_ms": str(duration_ms), "transcript": "浏览器错误占位"},
    )
    assert up.status_code == 200
    seg = up.json()["segment"]
    assert seg["asrEngine"] == "local_sherpa"
    assert "梯度下降" in seg["transcript"]
    assert "偏导数" in seg["transcript"]
    turns = [t for t in (seg.get("wordTimestamps") or []) if t.get("kind") == "turn"]
    assert len(turns) >= 2
    distinct_spks = {t["speakerId"] for t in turns}
    assert len(distinct_spks) >= 2

    retrans = await app_client.post(f"/api/v1/sessions/{sid}/audio/retranscribe?force=true")
    assert retrans.status_code == 200
    assert retrans.json()["updated"] >= 1
    assert retrans.json()["speakerCount"] >= 2


def test_vendor_official_reasoning_params_mapping():
    """测试用例：验证 vendor、official、reasoning、params、mapping 的核心逻辑与接口契约。"""
    from gateway import build_vendor_reasoning_options

    # DeepSeek official: thinking switch + reasoning_effort
    rk, eb, strip_t = build_vendor_reasoning_options("deepseek", "deepseek-v4-pro", "max")
    assert eb == {"thinking": {"type": "enabled"}}
    assert rk == {"reasoning_effort": "max"}
    assert strip_t is True

    rk_off, eb_off, strip_off = build_vendor_reasoning_options("deepseek", "deepseek-flash", "off")
    assert eb_off == {"thinking": {"type": "disabled"}}
    assert rk_off == {}
    assert strip_off is False

    # OpenAI official: GPT-6.2 Astra supports xhigh/none; non-thinking gpt-6-luna sends nothing
    rk_oa, eb_oa, _ = build_vendor_reasoning_options("openai", "gpt-6.2-astra", "max")
    assert rk_oa == {"reasoning_effort": "xhigh"} and eb_oa == {}
    rk_oa_off, _, _ = build_vendor_reasoning_options("openai", "gpt-6.2-sol", "off")
    assert rk_oa_off == {"reasoning_effort": "none"}
    rk_luna, eb_luna, _ = build_vendor_reasoning_options("openai", "gpt-6-luna", "high")
    assert rk_luna == {} and eb_luna == {}

    # DashScope Qwen4 official: enable_thinking + thinking_budget
    rk_qw, eb_qw, _ = build_vendor_reasoning_options("dashscope", "qwen4-max", "high")
    assert rk_qw == {} and eb_qw == {"enable_thinking": True, "thinking_budget": 12288}
    _, eb_qw_off, _ = build_vendor_reasoning_options("dashscope", "qwen4-max", "off")
    assert eb_qw_off == {"enable_thinking": False}

    # Zhipu GLM official: binary thinking switch
    rk_zp, eb_zp, _ = build_vendor_reasoning_options("zhipu", "glm-5.4", "max")
    assert rk_zp == {} and eb_zp == {"thinking": {"type": "enabled"}}
    _, eb_zp_off, _ = build_vendor_reasoning_options("zhipu", "glm-5.4", "off")
    assert eb_zp_off == {"thinking": {"type": "disabled"}}

    # Google Gemini official OpenAI-compat reasoning_effort
    rk_gm, eb_gm, _ = build_vendor_reasoning_options("gemini", "gemini-4-carbon", "medium")
    assert rk_gm == {"reasoning_effort": "medium"} and eb_gm == {}
    rk_gm_off, _, _ = build_vendor_reasoning_options("gemini", "gemini-3.8-flash", "off")
    assert rk_gm_off == {"reasoning_effort": "none"}

    # Grok, OpenRouter, Ollama
    rk_gk, _, _ = build_vendor_reasoning_options("grok", "grok-4.7", "high")
    assert rk_gk == {"reasoning_effort": "high"}
    _, eb_or, _ = build_vendor_reasoning_options("openrouter", "anthropic/claude-sonnet-5-5", "medium")
    assert eb_or == {"reasoning": {"effort": "medium"}}
    _, eb_ol, _ = build_vendor_reasoning_options("ollama", "qwen3:14b", "high")
    assert eb_ol == {"think": True}


@pytest.mark.asyncio
async def test_agent_injects_real_current_date_and_passes_reasoning_effort(monkeypatch):
    """测试用例：验证 AI助教、injects、real、current、日期、and、passes 的核心逻辑与接口契约。"""
    from datetime import datetime
    from zoneinfo import ZoneInfo
    import intelligence
    from schemas import AgentChatRequest

    captured: dict = {}

    async def fake_stream_events(**kwargs):
        """构造模拟对象流式通道事件流。"""
        captured.update(kwargs)
        yield {"type": "token", "delta": "ok"}
        yield {"type": "done", "usage": {"promptTokens": 1, "completionTokens": 1, "cachedTokens": 0}, "latencyMs": 1.0}

    monkeypatch.setattr(intelligence, "stream_events", fake_stream_events)
    monkeypatch.setattr(intelligence.settings, "deepseek_api_key", "sk-test-real-key")

    req = AgentChatRequest(
        question="黎曼猜想目前被证明了吗？",
        model_tier="reasoning",
        model_id="deepseek-flash",
        thinking_depth="standard",
        reasoning_effort="low",
        web_search=False,
        memory_enabled=False,
        time_zone="Asia/Shanghai",
    )
    events = [ev async for ev in intelligence.stream_agent_chat_events(req)]
    assert any(ev.get("type") == "done" for ev in events)
    assert captured.get("reasoning_effort") == "low"
    today_label = datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y年%m月%d日")
    sys_prompt = captured["messages"][0]["content"]
    assert today_label in sys_prompt
    assert "严禁将“截至现在”写成 2024 年或 2025 年" in sys_prompt


@pytest.mark.asyncio
async def test_agent_multimodal_image_attachment_passes_vision_payload(app_client, monkeypatch):
    """测试用例：验证 AI助教、multimodal、图像、附件、passes、vision、请求载荷 的核心逻辑与接口契约。"""
    import intelligence
    from gateway import _split_anthropic_messages

    # Create a tiny valid 1x1 PNG without requiring Pillow
    import base64 as _b64

    png_bytes = _b64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )

    up_res = await app_client.post(
        "/api/v1/agent/attachments",
        files={"file": ("award_p6_0.png", png_bytes, "image/png")},
    )
    assert up_res.status_code == 200, up_res.text
    att = up_res.json()
    assert att["mediaKind"] == "image"

    captured_messages: list = []

    async def fake_stream_events(**kwargs):
        """构造模拟对象流式通道事件流。"""
        captured_messages.extend(kwargs["messages"])
        yield {"type": "token", "delta": "识别成功"}
        yield {"type": "done", "usage": {"promptTokens": 10, "completionTokens": 4, "cachedTokens": 0}, "latencyMs": 1.0}

    monkeypatch.setattr(intelligence, "stream_events", fake_stream_events)
    monkeypatch.setattr(intelligence.settings, "deepseek_api_key", "sk-test-real-key")

    res = await app_client.post(
        "/api/v1/agent/chat/stream",
        json={
            "question": "请帮我识别这张图里的内容",
            "attachmentIds": [att["attachmentId"]],
            "modelTier": "reasoning",
            "modelId": "deepseek-flash",
            "webSearch": False,
            "memoryEnabled": False,
        },
    )
    assert res.status_code == 200, res.text
    assert res.headers.get("cache-control") == "no-cache, no-transform"

    user_msg = captured_messages[-1]
    assert user_msg["role"] == "user"
    assert isinstance(user_msg["content"], list)
    img_parts = [p for p in user_msg["content"] if p.get("type") == "image_url"]
    assert len(img_parts) == 1
    assert img_parts[0]["image_url"]["url"].startswith("data:image/png;base64,")

    # Also verify Anthropic converter converts OpenAI image_url -> native Anthropic base64 image block
    _sys, claude_msgs = _split_anthropic_messages(captured_messages)
    claude_parts = claude_msgs[-1]["content"]
    assert isinstance(claude_parts, list)
    assert claude_parts[0]["type"] == "image"
    assert claude_parts[0]["source"]["type"] == "base64"
    assert claude_parts[0]["source"]["media_type"] == "image/png"
    assert len(claude_parts[0]["source"]["data"]) > 20


@pytest.mark.asyncio
async def test_stylus_annotations_cloud_sync_crud(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 手写批注、批注列表、cloud、同步、crud 的核心逻辑与接口契约。"""
    created = await app_client.post(
        "/api/v1/sessions",
        json={"courseName": "高等数学", "title": "手写跨端同步测试"},
    )
    assert created.status_code == 201, created.text
    sid = created.json()["id"]

    # Empty initial fetch returns 200 with empty strokes list
    initial = await app_client.get(f"/api/v1/sessions/{sid}/annotations/snapshot:snap-1")
    assert initial.status_code == 200, initial.text
    assert initial.json()["strokes"] == []

    # Upsert vector strokes (pen + highlighter)
    strokes = [
        {
            "color": "#DC2626",
            "width": 2.4,
            "tool": "pen",
            "opacity": 1.0,
            "points": [{"x": 12, "y": 24, "pressure": 0.6}, {"x": 88, "y": 40, "pressure": 0.7}],
        },
        {
            "color": "#FACC15",
            "width": 14,
            "tool": "highlighter",
            "opacity": 0.34,
            "points": [{"x": 20, "y": 60, "pressure": 0.5}, {"x": 160, "y": 60, "pressure": 0.5}],
        },
    ]
    saved = await app_client.put(
        f"/api/v1/sessions/{sid}/annotations/snapshot:snap-1",
        json={
            "snapshotId": "snap-1",
            "strokes": strokes,
            "canvasWidth": 640,
            "canvasHeight": 360,
        },
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["snapshotId"] == "snap-1"
    assert len(body["strokes"]) == 2
    assert body["canvasWidth"] == 640

    # Cross-device fetch returns persisted strokes
    fetched = await app_client.get(f"/api/v1/sessions/{sid}/annotations/snapshot:snap-1")
    assert fetched.status_code == 200
    assert fetched.json()["strokes"][1]["tool"] == "highlighter"

    listed = await app_client.get(f"/api/v1/sessions/{sid}/annotations")
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    # Delete clears cloud copy
    deleted = await app_client.delete(f"/api/v1/sessions/{sid}/annotations/snapshot:snap-1")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
    after_del = await app_client.get(f"/api/v1/sessions/{sid}/annotations/snapshot:snap-1")
    assert after_del.json()["strokes"] == []


def _make_mini_pptx(slides_content: list[tuple[str, str]]) -> bytes:
    """内部辅助：生成minipptx（Build a valid minimal PPTX zip with slide XML paragraphs for deterministic testing.）。"""
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>')
        for idx, (title, body) in enumerate(slides_content, start=1):
            lines = [title] + [ln for ln in body.splitlines() if ln.strip()]
            paras = "".join(
                f'<a:p><a:r><a:t>{ln}</a:t></a:r></a:p>'
                for ln in lines
            )
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
                'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
                f'<p:cSld><p:spTree><p:sp><p:txBody>{paras}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
            )
            zf.writestr(f"ppt/slides/slide{idx}.xml", xml)
    return buf.getvalue()


@pytest.mark.asyncio
async def test_mastery_variant_check_and_weakness_profile(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 掌握度检验、variant、检查、and、薄弱知识点、个人资料 的核心逻辑与接口契约。"""
    sess = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "高等数学", "title": "链式求导与隐函数"},
        )
    ).json()
    sid = sess["id"]
    cid = sess["courseId"]

    # Seed a classroom doubt + a note with manual correction
    d_res = await app_client.post(
        f"/api/v1/sessions/{sid}/doubt-marker",
        json={"atMs": 45000, "label": "链式求导符号", "note": "复合函数外层求导后总忘乘内层导数"},
    )
    assert d_res.status_code == 201, d_res.text

    n_res = await app_client.post(
        f"/api/v1/sessions/{sid}/quick-note",
        json={"title": "链式法则", "text": "d/dx f(g(x)) = f'(g(x))", "atMs": 46000},
    )
    assert n_res.status_code == 201, n_res.text
    note_id = n_res.json()["id"]

    c_res = await app_client.patch(
        f"/api/v1/notes/{note_id}",
        json={"correctedText": "d/dx f(g(x)) = f'(g(x)) * g'(x)", "errorType": "formula"},
    )
    assert c_res.status_code == 200, c_res.text

    # 1) Generate isomorphic variant: reference answer MUST stay hidden before submission
    gen = await app_client.post(
        "/api/v1/tutor/mastery/generate",
        json={
            "sourceProblemMd": "求 $f(x) = (3x^2 + 2)^4$ 的导数 $f'(x)$",
            "firstErrorStep": "漏乘内层导数 6x",
            "conceptLabel": "链式求导符号",
            "courseId": cid,
            "sessionId": sid,
        },
    )
    assert gen.status_code == 201, gen.text
    check = gen.json()
    assert check["status"] == "pending"
    assert check["referenceAnswerMd"] == ""
    assert check["variantQuestionMd"]

    # 2) Submit incomplete answer -> needs_work + auto-creates flashcard + reveals reference answer
    fail_sub = await app_client.post(
        f"/api/v1/tutor/mastery/{check['id']}/submit",
        json={"studentAnswerMd": "不会，忘了怎么展开", "createFlashcardOnFail": True},
    )
    assert fail_sub.status_code == 200, fail_sub.text
    fail_body = fail_sub.json()
    assert fail_body["status"] == "needs_work"
    assert fail_body["score"] < 75
    assert fail_body["referenceAnswerMd"] != ""
    assert fail_body["createdFlashcardId"]

    # 3) Second check with strong derivation -> mastered
    gen2 = (
        await app_client.post(
            "/api/v1/tutor/mastery/generate",
            json={
                "sourceProblemMd": "计算定积分 $\\int_0^2 3x^2 dx$",
                "conceptLabel": "定积分牛顿莱布尼茨公式",
                "courseId": cid,
                "sessionId": sid,
            },
        )
    ).json()
    pass_sub = await app_client.post(
        f"/api/v1/tutor/mastery/{gen2['id']}/submit",
        json={
            "studentAnswerMd": "1. 原函数 $F(x) = x^3$，满足 $F'(x) = 3x^2$；\n2. 由牛顿-莱布尼茨公式代入上下限化简并检验边界得 $F(b) - F(a)$。",
        },
    )
    assert pass_sub.status_code == 200, pass_sub.text
    assert pass_sub.json()["status"] == "mastered"

    # 4) Weakness profile aggregates doubts + corrections + failed mastery checks
    prof = await app_client.get(f"/api/v1/analytics/weakness-profile?courseId={cid}")
    assert prof.status_code == 200, prof.text
    pbody = prof.json()
    assert pbody["totalWeakPoints"] >= 1
    assert pbody["totalMasteryChecks"] == 2
    assert pbody["masteredChecks"] == 1
    assert pbody["totalDoubts"] >= 1
    assert pbody["totalCorrections"] >= 1
    top = pbody["items"][0]
    assert top["conceptLabel"] == "链式求导符号"
    assert top["failedChecksCount"] >= 1
    assert top["doubtCount"] >= 1


@pytest.mark.asyncio
async def test_courseware_session_alignment_and_v1_v2_diff(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 课件、课堂实录、alignment、and、v1、v2、差异对比 的核心逻辑与接口契约。"""
    sess = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "信号与系统", "title": "傅里叶变换性质"},
        )
    ).json()
    sid = sess["id"]
    cid = sess["courseId"]

    # Upload PPTX v1 using f(t) and omega
    pptx_v1 = _make_mini_pptx([
        ("傅里叶变换定义", "连续信号 f(t) 的变换为 F(ω) = ∫ f(t) e^{-jωt} dt\n由定义可得时移性质"),
        ("尺度变换", "a > 0 时 f(at) 对应 (1/a) F(ω/a)"),
    ])
    up1 = await app_client.post(
        "/api/v1/courseware",
        data={"course_id": cid, "title": "第3章 傅里叶变换", "session_id": sid},
        files={"file": ("ch3_v1.pptx", pptx_v1, "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
    )
    assert up1.status_code == 201, up1.text
    cw1 = up1.json()
    assert cw1["versionNumber"] == 1

    # Add classroom transcript (oral supplement) and note (symbol diff x(t) & 2πf + derivation steps)
    ing = await app_client.post(
        f"/api/v1/sessions/{sid}/transcript-ingest",
        json={
            "segments": [
                {
                    "startMs": 12000,
                    "endMs": 28000,
                    "transcript": "注意这里老师口头补充一个期末必考反例：非绝对可积信号如阶跃函数 u(t) 需要借助冲激函数 δ(ω) 来写频谱，课件没写但作业一定会考。",
                    "confidence": 0.95,
                }
            ]
        },
    )
    assert ing.status_code in (200, 201), ing.text
    note_res = await app_client.post(
        f"/api/v1/sessions/{sid}/quick-note",
        json={
            "title": "傅里叶推导补全",
            "text": "板书使用信号 x(t) 与频率 2πf：先令 u = t - t_0，代入积分换元可得 X(2πf) = e^{-j2πft_0} X_0(2πf)。",
            "atMs": 20000,
        },
    )
    assert note_res.status_code == 201, note_res.text

    # 1) Courseware <-> Session alignment
    align_res = await app_client.post(
        f"/api/v1/courseware/{cw1['id']}/align-session",
        json={"sessionId": sid},
    )
    assert align_res.status_code == 200, align_res.text
    aligned = align_res.json()
    cats = {item["category"] for item in aligned["items"]}
    assert "oral_supplement" in cats
    assert "symbol_diff" in cats
    assert "derivation_gap" in cats

    # 2) Upload PPTX v2 (modifies page 1 + adds page 3) -> instant v1 -> v2 diff
    pptx_v2 = _make_mini_pptx([
        ("傅里叶变换定义", "连续信号 f(t) 的变换为 F(ω) = ∫ f(t) e^{-jωt} dt\n补充狄利克雷充分条件\nF(0) = ∫ f(t) dt"),
        ("尺度变换", "a > 0 时 f(at) 对应 (1/a) F(ω/a)"),
        ("帕塞瓦尔能量定理", "时域总能量等于频域能量密度积分 E = (1/2π) ∫ |F(ω)|^2 dω"),
    ])
    up2 = await app_client.post(
        f"/api/v1/courseware/{cw1['id']}/versions",
        files={"file": ("ch3_v2.pptx", pptx_v2, "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
    )
    assert up2.status_code == 201, up2.text
    v2_body = up2.json()
    assert v2_body["courseware"]["versionNumber"] == 2
    assert len(v2_body["courseware"]["versions"]) == 2
    assert v2_body["diff"]["addedPages"] == 1
    assert v2_body["diff"]["modifiedPages"] == 1
    assert v2_body["diff"]["unchangedPages"] == 1

    # Direct GET diff endpoint matches
    diff_get = await app_client.get(f"/api/v1/courseware/{v2_body['courseware']['id']}/diff")
    assert diff_get.status_code == 200, diff_get.text
    assert diff_get.json()["baseVersion"] == 1
    assert diff_get.json()["targetVersion"] == 2


@pytest.mark.asyncio
async def test_cross_course_study_topics_crud(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 cross、课程、study、复习专题列表、crud 的核心逻辑与接口契约。"""
    s1 = (await app_client.post("/api/v1/sessions", json={"courseName": "高等数学", "title": "多元微分与梯度"})).json()
    s2 = (await app_client.post("/api/v1/sessions", json={"courseName": "机器学习", "title": "梯度下降优化实验"})).json()
    m1 = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "机器学习", "title": "大作业组会研讨", "sessionMode": "meeting"},
        )
    ).json()
    pptx = _make_mini_pptx([("Gradient Descent", "w_{t+1} = w_t - η ∇L(w_t)")])
    cw = (
        await app_client.post(
            "/api/v1/courseware",
            data={"course_id": s2["courseId"], "title": "优化算法讲义"},
            files={"file": ("opt.pptx", pptx, "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
        )
    ).json()

    topic = (
        await app_client.post(
            "/api/v1/topics",
            json={
                "title": "期中跨课复习 · 最优化专题",
                "kind": "review",
                "description": "打通高数梯度理论与机器学习优化实验",
                "color": "#7C3AED",
            },
        )
    ).json()
    tid = topic["id"]

    # Link items from 2 different courses + meeting + courseware
    for item_type, item_id in [
        ("session", s1["id"]),
        ("session", s2["id"]),
        ("meeting", m1["id"]),
        ("courseware", cw["id"]),
    ]:
        add_res = await app_client.post(
            f"/api/v1/topics/{tid}/items",
            json={"itemType": item_type, "itemId": item_id},
        )
        assert add_res.status_code == 201, add_res.text

    detail = (await app_client.get(f"/api/v1/topics/{tid}")).json()
    assert detail["itemCount"] == 4
    assert "高等数学" in detail["courseNames"]
    assert "机器学习" in detail["courseNames"]
    assert any(it["href"].startswith("/courseware?id=") for it in detail["items"])
    assert any(it["href"].startswith("/meetings?sessionId=") for it in detail["items"])

    cands = (await app_client.get("/api/v1/topics/candidates")).json()
    assert len(cands["sessions"]) >= 2
    assert len(cands["meetings"]) >= 1
    assert len(cands["courseware"]) >= 1

    # Remove 1 item and delete topic
    first_item_id = detail["items"][0]["id"]
    rm = await app_client.delete(f"/api/v1/topics/{tid}/items/{first_item_id}")
    assert rm.status_code == 200 and rm.json()["deleted"] is True
    dl = await app_client.delete(f"/api/v1/topics/{tid}")
    assert dl.status_code == 200 and dl.json()["deleted"] is True


@pytest.mark.asyncio
async def test_bilingual_formula_safe_translate_and_term_glossary(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 双语阅读、公式、safe、双语翻译、and、专业术语、专业术语表 的核心逻辑与接口契约。"""
    c_res = await app_client.post("/api/v1/courses", json={"name": "Linear Algebra"})
    assert c_res.status_code == 201, c_res.text
    cid = c_res.json()["id"]

    src_md = (
        "Theorem: An eigenvalue $\\lambda$ satisfies $A\\mathbf{v} = \\lambda\\mathbf{v}$ for a nonzero eigenvector.\n\n"
        "The Fourier transform is given by:\n$$X(\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$$"
    )
    tr = await app_client.post(
        "/api/v1/bilingual/translate",
        json={"markdown": src_md, "courseName": "Linear Algebra", "targetLang": "auto"},
    )
    assert tr.status_code == 200, tr.text
    tbody = tr.json()
    assert tbody["targetLang"] == "zh"
    assert tbody["formulaCount"] == 3
    assert len(tbody["pairs"]) == 2
    # Formulas must be preserved 100% verbatim in the translated paragraphs
    assert "$A\\mathbf{v} = \\lambda\\mathbf{v}$" in tbody["pairs"][0]["translatedMd"]
    assert "$$X(\\omega) = \\int_{-\\infty}^{\\infty} x(t)e^{-j\\omega t}\\,dt$$" in tbody["pairs"][1]["translatedMd"]

    # Look up selected term "Eigenvalue" and save to course glossary
    def1 = await app_client.post(
        "/api/v1/bilingual/define-term",
        json={"term": "Eigenvalue", "contextSentence": src_md, "courseId": cid},
    )
    assert def1.status_code == 200, def1.text
    dbody = def1.json()
    assert dbody["canonicalTerm"] == "特征值"
    assert dbody["alreadyInGlossary"] is False

    save_term = await app_client.post(
        f"/api/v1/courses/{cid}/terms",
        json={
            "canonicalTerm": dbody["canonicalTerm"],
            "aliases": dbody["aliases"],
            "definitionMd": dbody["definitionMd"],
        },
    )
    assert save_term.status_code == 201, save_term.text

    def2 = await app_client.post(
        "/api/v1/bilingual/define-term",
        json={"term": "Eigenvalue", "courseId": cid},
    )
    assert def2.status_code == 200
    assert def2.json()["alreadyInGlossary"] is True


@pytest.mark.asyncio
async def test_group_meeting_share_collaboration_and_sync(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 group、小组会议、分享协作、collaboration、and、同步 的核心逻辑与接口契约。"""
    created = await app_client.post(
        "/api/v1/sessions",
        json={"courseName": "机器学习", "title": "大作业第一次小组研讨", "sessionMode": "meeting"},
    )
    assert created.status_code == 201, created.text
    mid = created.json()["id"]

    minutes_md = (
        "## 讨论要点\n- 确定使用 ResNet-18 与轻量 Transformer 对比基线\n\n"
        "## 行动项\n"
        "- [ ] 小王：周三前完成数据预处理与归一化脚本\n"
        "- [ ] 小李：周五前整理消融实验表格\n"
    )
    save_res = await app_client.put(
        f"/api/v1/meetings/{mid}/minutes",
        json={"minutesMd": minutes_md, "transcript": "大家分工完成实验"},
    )
    assert save_res.status_code == 200, save_res.text

    # Owner generates share link -> auto-extracts action items
    sh_res = await app_client.post(f"/api/v1/meetings/{mid}/share", json={})
    assert sh_res.status_code == 200, sh_res.text
    collab = sh_res.json()
    token = collab["shareToken"]
    assert token and collab["shareActive"] is True
    assert len(collab["actionItems"]) == 2
    first_action_id = collab["actionItems"][0]["id"]

    # Unauthenticated teammate accesses public share link (no Authorization header)
    guest_headers = {"Authorization": ""}
    pub_res = await app_client.get(f"/api/v1/share/meetings/{token}", headers=guest_headers)
    assert pub_res.status_code == 200, pub_res.text
    pub_body = pub_res.json()
    assert pub_body["title"] == "大作业第一次小组研讨"
    assert "ResNet-18" in pub_body["minutesMd"]

    # Teammate checks off action item
    chk_res = await app_client.patch(
        f"/api/v1/share/meetings/{token}/actions/{first_action_id}",
        headers=guest_headers,
        json={"done": True, "actorName": "小王"},
    )
    assert chk_res.status_code == 200, chk_res.text
    assert chk_res.json()["done"] is True
    assert chk_res.json()["checkedBy"] == "小王"

    # Teammate adds annotation comment
    cm_res = await app_client.post(
        f"/api/v1/share/meetings/{token}/comments",
        headers=guest_headers,
        json={"authorName": "小李", "sectionRef": "行动项", "content": "数据清洗脚本已提交到 Git 仓库"},
    )
    assert cm_res.status_code == 201, cm_res.text
    assert cm_res.json()["source"] == "guest"

    # Host syncs back both teammate action check & comment
    host_collab = (await app_client.get(f"/api/v1/meetings/{mid}/collab")).json()
    assert any(a["id"] == first_action_id and a["done"] and a["checkedBy"] == "小王" for a in host_collab["actionItems"])
    assert any(c["authorName"] == "小李" and "Git" in c["content"] for c in host_collab["comments"])

    # Owner revokes share link -> guest access immediately returns 404
    rev = await app_client.delete(f"/api/v1/meetings/{mid}/share")
    assert rev.status_code == 200 and rev.json()["deleted"] is True
    after_rev = await app_client.get(f"/api/v1/share/meetings/{token}", headers=guest_headers)
    assert after_rev.status_code == 404


@pytest.mark.asyncio
async def test_multisource_evidence_report_synthesis_and_exports(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 multisource、证据链、学习报告、synthesis、and、exports 的核心逻辑与接口契约。"""
    s1 = (await app_client.post("/api/v1/sessions", json={"courseName": "高等数学", "title": "梯度与极值理论"})).json()
    await app_client.post(
        f"/api/v1/sessions/{s1['id']}/quick-note",
        json={"title": "梯度方向定理", "text": "多元函数沿梯度 $\\nabla f(x)$ 方向增长最快，驻点满足 $\\nabla f(x^*)=0$。", "atMs": 10000},
    )
    pptx = _make_mini_pptx([
        ("Optimization Slides", "Gradient descent update rule: $w_{t+1} = w_t - \\eta \\nabla L(w_t)$"),
    ])
    cw = (
        await app_client.post(
            "/api/v1/courseware",
            data={"course_id": s1["courseId"], "title": "最优化方法讲义"},
            files={"file": ("opt_report.pptx", pptx, "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
        )
    ).json()
    mt = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "机器学习", "title": "优化器对比研讨", "sessionMode": "meeting"},
        )
    ).json()
    await app_client.put(
        f"/api/v1/meetings/{mt['id']}/minutes",
        json={"minutesMd": "## 已定事项\n- 采用 AdamW ($\\eta=10^{-3}$) 作为实验主基线\n## 行动项\n- [ ] 完成收敛曲线绘制"},
    )

    sources = (await app_client.get("/api/v1/reports/sources")).json()
    assert any(x["id"] == s1["id"] for x in sources["sessions"])
    assert any(x["id"] == cw["id"] for x in sources["courseware"])
    assert any(x["id"] == mt["id"] for x in sources["meetings"])

    gen = await app_client.post(
        "/api/v1/reports/generate",
        json={
            "title": "跨课程最优化算法实验报告",
            "reportType": "lab_report",
            "sessionIds": [s1["id"]],
            "coursewareIds": [cw["id"]],
            "meetingIds": [mt["id"]],
        },
    )
    assert gen.status_code == 201, gen.text
    report = gen.json()
    rid = report["id"]
    assert "[E1]" in report["contentMd"]
    ev_types = {e["sourceType"] for e in report["evidences"]}
    assert {"note", "courseware", "meeting"}.issubset(ev_types)

    # Export Markdown with clickable/standard footnotes
    md_res = await app_client.get(f"/api/v1/reports/{rid}.md")
    assert md_res.status_code == 200
    assert "text/markdown" in md_res.headers.get("content-type", "")
    assert "[^E1]:" in md_res.text

    # Export DOCX with valid OOXML zip header
    docx_res = await app_client.get(f"/api/v1/reports/{rid}.docx")
    assert docx_res.status_code == 200
    assert "wordprocessingml" in docx_res.headers.get("content-type", "")
    assert docx_res.content[:2] == b"PK"
    assert len(docx_res.content) > 2000


@pytest.mark.asyncio
async def test_proof_tree_dynamic_assumptions_and_rigor_score(app_client: AsyncClient) -> None:
    """测试用例：验证 推导证明、证明树、dynamic、assumptions、and、rigor、评分计算 的核心逻辑与接口契约。"""
    s_empty = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "高等数学", "title": "空白证明课"},
        )
    ).json()
    pt_empty = (await app_client.get(f"/api/v1/sessions/{s_empty['id']}/proof-tree")).json()
    assert pt_empty["steps"] == []
    assert pt_empty["rigorScore"] == 0.0

    s = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "实分析", "title": "压缩映射定理"},
        )
    ).json()
    async with AsyncSessionLocal() as db:
        b1 = NoteBlock(
            session_id=s["id"],
            title="完备度量空间定义",
            content_md="假设 $(X, d)$ 是完备度量空间，且映射 $T$ 满足压缩条件 $d(Tx, Ty) \\le q d(x, y)$。",
            block_type="theorem",
            confidence_score=0.72,
            needs_review=True,
            user_verified=False,
            order_index=0,
        )
        b2 = NoteBlock(
            session_id=s["id"],
            title="不动点存在唯一性推导",
            content_md="若 $x_{n+1} = T(x_n)$，由此可得柯西序列收敛到唯一不动点 $$x^* = T(x^*)$$。",
            block_type="derivation",
            confidence_score=0.76,
            needs_review=True,
            user_verified=False,
            order_index=1,
        )
        db.add_all([b1, b2])
        await db.commit()
        await db.refresh(b1)
        await db.refresh(b2)

    pt1 = (await app_client.get(f"/api/v1/sessions/{s['id']}/proof-tree")).json()
    assert len(pt1["steps"]) == 2
    assert pt1["steps"][0]["assumptions"], "should extract real assumptions from note text"
    assert "局部凸性保持" not in pt1["steps"][0]["assumptions"]
    assert "一阶可微" not in pt1["steps"][0]["assumptions"]
    assert pt1["steps"][0]["theoremType"] == "axiom"
    assert pt1["steps"][1]["theoremType"] == "derivation"
    score_unverified = pt1["rigorScore"]
    assert 0.0 < score_unverified < 0.65

    # Mark blocks verified -> rigorScore should strictly increase
    async with AsyncSessionLocal() as db:
        for bid in (b1.id, b2.id):
            row = await db.get(NoteBlock, bid)
            assert row is not None
            row.user_verified = True
            row.needs_review = False
        await db.commit()

    pt2 = (await app_client.get(f"/api/v1/sessions/{s['id']}/proof-tree")).json()
    assert pt2["rigorScore"] > score_unverified


@pytest.mark.asyncio
async def test_privacy_controls_export_and_account_deletion(app_client: AsyncClient) -> None:
    """测试用例：验证 隐私与数据、controls、导出、and、账号、deletion 的核心逻辑与接口契约。"""
    import io
    import uuid
    import zipfile
    from config import get_settings, save_bytes

    p0 = (await app_client.get("/api/v1/settings/privacy")).json()
    assert p0["autoCleanAudioAfterCompile"] is False

    p1 = (
        await app_client.put(
            "/api/v1/settings/privacy",
            json={"autoCleanAudioAfterCompile": True},
        )
    ).json()
    assert p1["autoCleanAudioAfterCompile"] is True

    # Seed a compiled session with a real stored audio file + transcript + NoteBlock
    sess = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseName": "数值分析", "title": "高斯消元隐私测试"},
        )
    ).json()
    sid = sess["id"]
    audio_path, audio_url = save_bytes(sid, "audio", b"RIFF" + b"\x00" * 1024, ".wav")
    assert audio_path.exists()

    async with AsyncSessionLocal() as db:
        db.add(
            AudioSegment(
                session_id=sid,
                start_ms=0,
                end_ms=10000,
                transcript="主元选择可以避免数值不稳定。",
                confidence=0.95,
                audio_url=audio_url,
                sha256="privacy-test-sha",
            )
        )
        db.add(
            NoteBlock(
                session_id=sid,
                title="列主元高斯消元",
                content_md="每次选取当前列绝对值最大的元素作为主元。",
                block_type="concept",
                confidence_score=0.95,
                order_index=0,
            )
        )
        await db.commit()

    p_before = (await app_client.get("/api/v1/settings/privacy")).json()
    assert p_before["audioFilesCount"] >= 1
    assert p_before["cleanableAudioFiles"] >= 1

    cleaned = (await app_client.post("/api/v1/settings/privacy/clean-audio")).json()
    assert cleaned["cleanedFiles"] >= 1
    assert cleaned["bytesFreed"] >= 1024
    assert not audio_path.exists(), "raw audio file must be unlinked from disk"

    # Transcript must still be preserved after raw audio cleanup
    detail = (await app_client.get(f"/api/v1/sessions/{sid}/detail")).json()
    assert detail["audioSegments"][0]["transcript"] == "主元选择可以避免数值不稳定。"
    assert detail["audioSegments"][0]["audioUrl"] is None

    # Full personal data ZIP export
    exp = await app_client.get("/api/v1/settings/privacy/export-all")
    assert exp.status_code == 200
    assert "application/zip" in exp.headers.get("content-type", "")
    with zipfile.ZipFile(io.BytesIO(exp.content)) as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "data/courses.json" in names
        assert "data/note_blocks.json" in names
        notes_exported = json.loads(zf.read("data/note_blocks.json").decode("utf-8"))
        assert any(n.get("title") == "列主元高斯消元" for n in notes_exported)

    # Register an isolated account, create data so its workspace dir exists, then delete account
    email = f"purge_{uuid.uuid4().hex[:8]}@example.com"
    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "nickname": "待注销测试"},
    )
    assert reg.status_code == 201, reg.text
    token = reg.json()["token"]
    acc_id = reg.json()["account"]["id"]
    headers = {"Authorization": f"Bearer {token}"}

    c_res = await app_client.post(
        "/api/v1/courses",
        json={"name": "临时隐私测试课程"},
        headers=headers,
    )
    assert c_res.status_code == 201
    acc_dir = get_settings().accounts_path / uuid.UUID(acc_id).hex
    assert acc_dir.exists()

    del_res = await app_client.delete("/api/v1/auth/account", headers=headers)
    assert del_res.status_code == 200, del_res.text
    assert del_res.json()["deleted"] is True
    assert not acc_dir.exists(), "account workspace directory must be purged on deletion"

    # Token must now be rejected
    me_after = await app_client.get("/api/v1/auth/me", headers=headers)
    assert me_after.status_code == 401


@pytest.mark.asyncio
async def test_agent_verbosity_and_tutor_mode_real_effect(
    app_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """测试用例：验证 AI助教、verbosity、and、tutor、mode、real、effect 的核心逻辑与接口契约。"""
    import intelligence as intel_mod

    captured: list[dict] = []

    async def fake_stream_events(**kwargs):
        """构造模拟对象流式通道事件流。"""
        captured.append(kwargs)
        yield {"type": "token", "delta": "ok"}
        yield {"type": "done", "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}

    monkeypatch.setattr(intel_mod, "stream_events", fake_stream_events)
    monkeypatch.setattr(
        intel_mod,
        "_resolve_agent_model",
        lambda req, db_providers=None: ("deepseek", "deepseek-chat", None),
    )

    combos = [
        ("concise", "direct", 1536, "精简要点", "直接答疑"),
        ("standard", "direct", 4096, "标准解析", "直接答疑"),
        ("detailed", "direct", 8192, "详细解答", "直接答疑"),
        ("concise", "socratic", 1536, "精简要点", "苏格拉底点拨"),
        ("standard", "socratic", 4096, "标准解析", "苏格拉底点拨"),
        ("detailed", "socratic", 8192, "详细解答", "苏格拉底点拨"),
    ]
    seen_prompts: set[str] = set()

    for verbosity, tutor_mode, expected_max_tokens, expected_v_tag, expected_t_tag in combos:
        captured.clear()
        res = await app_client.post(
            "/api/v1/agent/chat/stream",
            json={
                "question": "解释拉格朗日中值定理的几何意义",
                "verbosity": verbosity,
                "tutor_mode": tutor_mode,
                "web_search": False,
                "memory_enabled": False,
            },
        )
        assert res.status_code == 200, res.text
        assert len(captured) == 1
        call = captured[0]
        assert call["max_tokens"] == expected_max_tokens
        sys_msg = call["messages"][0]["content"]
        assert expected_v_tag in sys_msg
        assert expected_t_tag in sys_msg
        if tutor_mode == "socratic":
            assert "严禁" in sys_msg
        seen_prompts.add(sys_msg)

    assert len(seen_prompts) == 6, "all 6 verbosity x tutor_mode combinations must yield distinct prompts"


@pytest.mark.asyncio
async def test_archive_vault_semester_and_course_lifecycle(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 学期归档、vault、学期、and、课程、lifecycle 的核心逻辑与接口契约。"""
    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"archive-tester-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    # 1. Create two semesters: old Spring + current Fall
    sem_spring = (
        await app_client.post(
            "/api/v1/semesters",
            headers=headers,
            json={"name": "2025-2026 春", "totalWeeks": 18, "isCurrent": False},
        )
    ).json()
    sem_fall = (
        await app_client.post(
            "/api/v1/semesters",
            headers=headers,
            json={"name": "2026-2027 秋", "totalWeeks": 20, "isCurrent": True},
        )
    ).json()

    # 2. Create three courses: Spring-only, shared across Spring & Fall, Fall-only
    c_old = (
        await app_client.post(
            "/api/v1/courses",
            headers=headers,
            json={"name": "旧课-大学物理", "term": "2025-2026 春"},
        )
    ).json()
    c_shared = (
        await app_client.post(
            "/api/v1/courses",
            headers=headers,
            json={"name": "共享课-高等数学", "term": "2025-2026 春"},
        )
    ).json()
    c_new = (
        await app_client.post(
            "/api/v1/courses",
            headers=headers,
            json={"name": "新课-机器学习", "term": "2026-2027 秋"},
        )
    ).json()

    # Attach timetable slots linking courses to semesters
    for sem_id, course_obj, day in [
        (sem_spring["id"], c_old, 1),
        (sem_spring["id"], c_shared, 2),
        (sem_fall["id"], c_shared, 2),
        (sem_fall["id"], c_new, 3),
    ]:
        slot_res = await app_client.post(
            f"/api/v1/semesters/{sem_id}/courses",
            headers=headers,
            json={
                "courseId": course_obj["id"],
                "courseHash": f"{sem_id}-{course_obj['id']}",
                "name": course_obj["name"],
                "dayOfWeek": day,
                "startSection": 1,
                "endSection": 2,
                "weeks": [1, 2, 3, 4],
                "source": "manual",
            },
        )
        assert slot_res.status_code in {200, 201}, slot_res.text

    # Populate rich study artifacts for old course + new course
    s_old = (
        await app_client.post(
            "/api/v1/sessions",
            headers=headers,
            json={"courseId": c_old["id"], "title": "波动光学与麦克斯韦方程"},
        )
    ).json()
    s_new = (
        await app_client.post(
            "/api/v1/sessions",
            headers=headers,
            json={"courseId": c_new["id"], "title": "支持向量机与核方法"},
        )
    ).json()

    # Create note blocks via API (also updates FTS5 index!)
    nb_old = await app_client.post(
        f"/api/v1/sessions/{s_old['id']}/notes",
        headers=headers,
        json={
            "contentMd": "拉格朗日乘数归档检索：受约束极值满足 $\\nabla f = \\lambda \\nabla g$。",
            "blockType": "formula",
        },
    )
    assert nb_old.status_code in {200, 201}, nb_old.text
    nb_new = await app_client.post(
        f"/api/v1/sessions/{s_new['id']}/notes",
        headers=headers,
        json={"contentMd": "最大间隔超平面由支持向量决定。", "blockType": "concept"},
    )
    assert nb_new.status_code in {200, 201}, nb_new.text

    # Create due flashcards, open homework, courseware, and terms for old & new courses
    for cid, sid, title_prefix in [
        (c_old["id"], s_old["id"], "物理旧课"),
        (c_new["id"], s_new["id"], "机器学习新课"),
    ]:
        fc = await app_client.post(
            "/api/v1/flashcards/from-agent",
            headers=headers,
            json={
                "sourceId": f"archive-test-fc-{cid}",
                "courseId": cid,
                "frontMd": f"{title_prefix}闪卡题面",
                "backMd": f"{title_prefix}闪卡答案",
            },
        )
        assert fc.status_code in {200, 201}, fc.text

        hw = await app_client.post(
            f"/api/v1/sessions/{sid}/events",
            headers=headers,
            json={
                "eventType": "homework",
                "title": f"{title_prefix}随堂作业",
                "status": "open",
            },
        )
        assert hw.status_code in {200, 201}, hw.text

        cw = await app_client.post(
            "/api/v1/courseware",
            headers=headers,
            files={"file": (f"{title_prefix}.pdf", _make_pdf(2), "application/pdf")},
            data={"course_id": cid, "title": f"{title_prefix}课件"},
        )
        assert cw.status_code == 201, cw.text

    term_res = await app_client.post(
        f"/api/v1/courses/{c_old['id']}/terms",
        headers=headers,
        json={"canonicalTerm": "位移电流", "definitionMd": "变化电场产生的等效电流项"},
    )
    assert term_res.status_code in {200, 201}, term_res.text

    # Point device handoff to s_old before archiving so we verify handoff suppresses archived counts
    handoff_put = await app_client.put(
        "/api/v1/sync/handoff",
        headers=headers,
        json={"sessionId": s_old["id"], "activeView": "notes", "device": "phone"},
    )
    assert handoff_put.status_code == 200, handoff_put.text
    assert handoff_put.json()["dueFlashcardCount"] == 1
    assert handoff_put.json()["openHomeworkCount"] == 1

    # 3. Archive Spring semester: archives c_old, smartly skips c_shared (active in Fall!)
    arch_sem = await app_client.post(
        f"/api/v1/semesters/{sem_spring['id']}/archive",
        headers=headers,
        json={"force": False},
    )
    assert arch_sem.status_code == 200, arch_sem.text
    arch_body = arch_sem.json()
    assert arch_body["isArchived"] is True
    assert c_old["id"] in arch_body["archivedCourseIds"]
    assert c_shared["id"] in arch_body["skippedSharedCourseIds"]
    assert c_shared["id"] not in arch_body["archivedCourseIds"]

    # 4. Verify active workspace endpoints exclude archived course by default
    active_course_ids = {c["id"] for c in (await app_client.get("/api/v1/courses", headers=headers)).json()}
    assert c_old["id"] not in active_course_ids
    assert c_shared["id"] in active_course_ids
    assert c_new["id"] in active_course_ids

    all_courses = (await app_client.get("/api/v1/courses?includeArchived=true", headers=headers)).json()
    old_row = next(c for c in all_courses if c["id"] == c_old["id"])
    assert old_row["isArchived"] is True
    assert old_row["archivedSemester"] == "2025-2026 春"

    active_session_ids = {s["id"] for s in (await app_client.get("/api/v1/sessions", headers=headers)).json()}
    assert s_old["id"] not in active_session_ids
    assert s_new["id"] in active_session_ids
    all_session_ids = {
        s["id"] for s in (await app_client.get("/api/v1/sessions?includeArchived=true", headers=headers)).json()
    }
    assert s_old["id"] in all_session_ids
    explicit_course_sessions = {
        s["id"] for s in (await app_client.get(f"/api/v1/sessions?courseId={c_old['id']}", headers=headers)).json()
    }
    assert s_old["id"] in explicit_course_sessions

    active_fc_courses = {
        f["courseId"] for f in (await app_client.get("/api/v1/flashcards?dueOnly=true", headers=headers)).json()
    }
    assert c_old["id"] not in active_fc_courses
    assert c_new["id"] in active_fc_courses
    all_fc_courses = {
        f["courseId"]
        for f in (await app_client.get("/api/v1/flashcards?dueOnly=true&includeArchived=true", headers=headers)).json()
    }
    assert c_old["id"] in all_fc_courses

    active_hw_courses = {h["courseId"] for h in (await app_client.get("/api/v1/homework", headers=headers)).json()}
    assert c_old["id"] not in active_hw_courses
    assert c_new["id"] in active_hw_courses

    active_cw_courses = {cw["courseId"] for cw in (await app_client.get("/api/v1/courseware", headers=headers)).json()}
    assert c_old["id"] not in active_cw_courses
    assert c_new["id"] in active_cw_courses

    handoff = (await app_client.get("/api/v1/sync/handoff", headers=headers)).json()
    assert handoff["dueFlashcardCount"] == 0
    assert handoff["openHomeworkCount"] == 0

    # 5. Long-term knowledge preservation: direct detail + full-text search STILL access archived notes!
    old_detail = await app_client.get(f"/api/v1/sessions/{s_old['id']}/detail", headers=headers)
    assert old_detail.status_code == 200
    assert len(old_detail.json()["noteBlocks"]) == 1

    search_res = (await app_client.get("/api/v1/search?q=拉格朗日乘数归档检索", headers=headers)).json()
    assert any(h.get("sessionId") == s_old["id"] for h in search_res.get("hits", []))

    # 6. Archive Vault overview & deep course inspection
    vault = (await app_client.get("/api/v1/archive/vault", headers=headers)).json()
    assert vault["summary"]["archivedCoursesCount"] == 1
    assert vault["summary"]["totalSessions"] == 1
    assert vault["summary"]["totalNotes"] == 1
    assert vault["summary"]["totalFlashcards"] == 1
    assert vault["summary"]["totalHomework"] == 1
    assert vault["summary"]["totalCourseware"] == 1
    assert vault["summary"]["totalTerms"] == 1
    assert any(g["semesterId"] == sem_spring["id"] for g in vault["semesters"])
    assert any(s["id"] == sem_fall["id"] for s in vault["activeSemesters"])

    vault_filtered = (await app_client.get("/api/v1/archive/vault?q=大学物理", headers=headers)).json()
    assert len(vault_filtered["semesters"]) == 1
    assert vault_filtered["semesters"][0]["courses"][0]["id"] == c_old["id"]

    arch_course_detail = (
        await app_client.get(f"/api/v1/archive/courses/{c_old['id']}", headers=headers)
    ).json()
    assert arch_course_detail["course"]["id"] == c_old["id"]
    assert len(arch_course_detail["sessions"]) == 1
    assert len(arch_course_detail["flashcards"]) == 1
    assert len(arch_course_detail["homework"]) == 1
    assert len(arch_course_detail["courseware"]) == 1
    assert len(arch_course_detail["terms"]) == 1

    # 7. Single-course archive + restore
    arch_single = await app_client.post(
        f"/api/v1/courses/{c_new['id']}/archive",
        headers=headers,
        json={"semester": "2026-2027 秋"},
    )
    assert arch_single.status_code == 200 and arch_single.json()["isArchived"] is True
    assert c_new["id"] not in {c["id"] for c in (await app_client.get("/api/v1/courses", headers=headers)).json()}

    rest_single = await app_client.post(f"/api/v1/courses/{c_new['id']}/restore", headers=headers)
    assert rest_single.status_code == 200 and rest_single.json()["isArchived"] is False
    assert c_new["id"] in {c["id"] for c in (await app_client.get("/api/v1/courses", headers=headers)).json()}

    # 8. Full semester restore brings old course + assets cleanly back to active workspace
    rest_sem = await app_client.post(f"/api/v1/semesters/{sem_spring['id']}/restore", headers=headers)
    assert rest_sem.status_code == 200, rest_sem.text
    assert rest_sem.json()["isArchived"] is False
    assert c_old["id"] in rest_sem.json()["restoredCourseIds"]
    assert c_old["id"] in {c["id"] for c in (await app_client.get("/api/v1/courses", headers=headers)).json()}
    assert s_old["id"] in {s["id"] for s in (await app_client.get("/api/v1/sessions", headers=headers)).json()}
    handoff_restored = (await app_client.get("/api/v1/sync/handoff", headers=headers)).json()
    assert handoff_restored["dueFlashcardCount"] == 1
    assert handoff_restored["openHomeworkCount"] == 1


@pytest.mark.asyncio
async def test_study_reminders_preferences_and_widget_feed(app_client: httpx.AsyncClient) -> None:
    """测试用例：验证 study、提醒列表、偏好设置、and、桌面小组件、feed 的核心逻辑与接口契约。"""
    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"rem-tester-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    # 1. Default preferences
    p0 = (await app_client.get("/api/v1/settings/reminders", headers=headers)).json()
    assert p0["enabled"] is True
    assert p0["classLeadMinutes"] == 15
    assert p0["homeworkLeadHours"] == 12
    assert p0["reviewDailyTime"] == "20:30"

    # 2. Update preferences with clamping & validation
    p1 = (
        await app_client.put(
            "/api/v1/settings/reminders",
            headers=headers,
            json={
                "classLeadMinutes": 20,
                "homeworkLeadHours": 6,
                "reviewDailyTime": "21:15",
                "quietHoursEnabled": True,
                "quietStart": "23:00",
                "quietEnd": "07:00",
            },
        )
    ).json()
    assert p1["classLeadMinutes"] == 20
    assert p1["homeworkLeadHours"] == 6
    assert p1["reviewDailyTime"] == "21:15"
    assert p1["quietHoursEnabled"] is True

    # 3. Seed current semester with an upcoming class today (Wednesday 10:00) + an archived course
    sem = (
        await app_client.post(
            "/api/v1/semesters",
            headers=headers,
            json={"name": "2026-2027 秋", "startDate": "2026-09-07", "totalWeeks": 20, "isCurrent": True},
        )
    ).json()

    c_active = (
        await app_client.post("/api/v1/courses", headers=headers, json={"name": "算法设计与分析"})
    ).json()
    c_arch = (
        await app_client.post("/api/v1/courses", headers=headers, json={"name": "已归档旧课"})
    ).json()

    # Period 3 starts at 10:00 on Wednesday (dayOfWeek=3)
    slot_res = await app_client.post(
        f"/api/v1/semesters/{sem['id']}/courses",
        headers=headers,
        json={
            "courseId": c_active["id"],
            "courseHash": "alg-wed-3-4",
            "name": "算法设计与分析",
            "location": "主楼 B-302",
            "dayOfWeek": 3,
            "startSection": 3,
            "endSection": 4,
            "weeks": list(range(1, 21)),
            "source": "manual",
        },
    )
    assert slot_res.status_code in {200, 201}, slot_res.text

    # Add session + homework due 18 hours from reference time (a Wednesday AFTER today so created flashcards are due!)
    ref_now = "2026-12-02T09:00:00+08:00"  # Wednesday in week 13, 60 min before 10:00 class!
    hw_due = "2026-12-03T03:00:00+08:00"  # 18h later -> 6h lead fires at 21:00 (not in quiet hours)
    for c_obj in (c_active, c_arch):
        s_obj = (
            await app_client.post(
                "/api/v1/sessions",
                headers=headers,
                json={"courseId": c_obj["id"], "title": f"{c_obj['name']} 第一讲"},
            )
        ).json()
        await app_client.post(
            f"/api/v1/sessions/{s_obj['id']}/events",
            headers=headers,
            json={
                "eventType": "homework",
                "title": f"{c_obj['name']} 习题 1",
                "status": "open",
                "dueAt": hw_due,
            },
        )
        await app_client.post(
            "/api/v1/flashcards/from-agent",
            headers=headers,
            json={
                "sourceId": f"rem-fc-{c_obj['id']}",
                "courseId": c_obj["id"],
                "frontMd": "动态规划最优子结构定义",
                "backMd": "原问题的最优解包含子问题的最优解",
            },
        )

    # Archive c_arch so it MUST be excluded from widget counts & reminders
    await app_client.post(f"/api/v1/courses/{c_arch['id']}/archive", headers=headers, json={})

    # 4. Fetch reminders & widget feed at deterministic ref_now
    feed_res = await app_client.get(
        "/api/v1/reminders/feed",
        headers=headers,
        params={"days": 3, "nowIso": ref_now},
    )
    assert feed_res.status_code == 200, feed_res.text
    feed = feed_res.json()

    snap = feed["widgetSnapshot"]
    assert snap["status"] == "upcoming"
    assert "算法设计与分析" in snap["headline"]
    assert "主楼 B-302" in snap["subline"]
    assert snap["dueFlashcardCount"] == 1
    assert snap["openHomeworkCount"] == 1

    reminders = feed["reminders"]
    kinds = {r["kind"] for r in reminders}
    assert {"class", "homework", "review"}.issubset(kinds)
    assert all("已归档旧课" not in r["title"] for r in reminders)

    # First class reminder triggers at 09:40 (20 min before 10:00)
    class_rem = next(r for r in reminders if r["kind"] == "class")
    assert "算法设计与分析" in class_rem["title"]
    assert "09:40" in class_rem["triggerAtIso"]

    # Homework 6h-lead reminder triggers at 21:00; 2h-lead at 01:00 is suppressed by quiet hours (23:00-07:00)!
    hw_rems = [r for r in reminders if r["kind"] == "homework"]
    assert len(hw_rems) == 1
    assert "21:00" in hw_rems[0]["triggerAtIso"]

    # Disabling master toggle returns empty reminder schedule while keeping widgetSnapshot live
    await app_client.put("/api/v1/settings/reminders", headers=headers, json={"enabled": False})
    feed_off = (
        await app_client.get("/api/v1/reminders/feed", headers=headers, params={"days": 3, "nowIso": ref_now})
    ).json()
    assert feed_off["reminders"] == []
    assert feed_off["widgetSnapshot"]["dueFlashcardCount"] == 1


@pytest.mark.asyncio
async def test_exam_sprint_mode_plan_generation_checkoff_and_regenerate(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 考试、期末冲刺计划、mode、plan、generation、checkoff、and 的核心逻辑与接口契约。"""
    from datetime import date, timedelta

    reg = await app_client.post(
        "/api/v1/auth/register",
        json={"username": f"sprint-tester-{uuid.uuid4().hex[:6]}", "password": "password1234"},
    )
    assert reg.status_code in {200, 201}, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    course = (
        await app_client.post("/api/v1/courses", headers=headers, json={"name": "高等数学（上）"})
    ).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            headers=headers,
            json={"courseId": course["id"], "title": "泰勒展开与拉格朗日余项"},
        )
    ).json()

    # Seed real study signals: low-confidence note, doubt marker, open homework, due flashcard
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/notes",
        headers=headers,
        json={
            "title": "拉格朗日余项推导",
            "contentMd": "泰勒公式余项 $R_n(x) = \\frac{f^{(n+1)}(\\xi)}{(n+1)!}(x-x_0)^{n+1}$。",
            "blockType": "formula",
        },
    )
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/doubt-marker",
        headers=headers,
        json={"atMs": 12000, "label": "拉格朗日余项中值点范围不明"},
    )
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/events",
        headers=headers,
        json={"eventType": "homework", "title": "第3章泰勒公式习题", "status": "open"},
    )
    await app_client.post(
        "/api/v1/flashcards/from-agent",
        headers=headers,
        json={
            "sourceId": f"sprint-fc-{course['id']}",
            "courseId": course["id"],
            "frontMd": "写出麦克劳林展开的拉格朗日余项",
            "backMd": "$R_n(x) = \\frac{f^{(n+1)}(\\theta x)}{(n+1)!} x^{n+1}$",
        },
    )

    exam_date_str = (date.today() + timedelta(days=7)).isoformat()
    created_res = await app_client.post(
        "/api/v1/sprints",
        headers=headers,
        json={
            "courseId": course["id"],
            "examDate": exam_date_str,
            "dailyMinutes": 60,
            "targetScore": 92,
        },
    )
    assert created_res.status_code == 201, created_res.text
    sprint = created_res.json()
    assert sprint["daysLeft"] == 7
    assert sprint["courseName"] == "高等数学（上）"
    assert len(sprint["days"]) == 7
    assert sprint["days"][0]["phase"] == "薄弱点攻坚"
    assert sprint["days"][-1]["phase"] == "考前保温"
    assert sprint["totalTasks"] >= 14
    assert sprint["completedTasks"] == 0
    assert any(t["kind"] == "mastery" and t["sourceProblemMd"] for t in sprint["days"][0]["tasks"])
    assert any(t["kind"] == "flashcard" for t in sprint["days"][0]["tasks"])

    # Check off first task -> progress & readiness score both rise
    first_task = sprint["days"][0]["tasks"][0]
    toggled = (
        await app_client.patch(
            f"/api/v1/sprints/{sprint['id']}/tasks/{first_task['id']}",
            headers=headers,
            json={"done": True},
        )
    ).json()
    assert toggled["completedTasks"] == 1
    assert toggled["readinessScore"] >= sprint["readinessScore"]

    # Regenerate plan with 90 min/day -> preserves already-checked task!
    regen = (
        await app_client.post(
            f"/api/v1/sprints/{sprint['id']}/regenerate",
            headers=headers,
            json={"dailyMinutes": 90},
        )
    ).json()
    assert regen["dailyMinutes"] == 90
    assert regen["completedTasks"] >= 1

    # Reminders feed automatically includes active Exam Sprint countdown
    feed = (await app_client.get("/api/v1/reminders/feed", headers=headers)).json()
    assert any("期末冲刺" in r["title"] for r in feed["reminders"])

    # List & Delete
    listed = (await app_client.get("/api/v1/sprints", headers=headers)).json()
    assert any(s["id"] == sprint["id"] for s in listed)

    del_res = await app_client.delete(f"/api/v1/sprints/{sprint['id']}", headers=headers)
    assert del_res.status_code == 200 and del_res.json()["deleted"] is True


@pytest.mark.asyncio
async def test_unified_global_search_across_five_types(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 多类型统一、global、全局检索、across、five、types 的核心逻辑与接口契约。"""
    from database import AudioSegment, Courseware

    course = (await app_client.post("/api/v1/courses", json={"name": "高等数学（上）"})).json()
    other_course = (await app_client.post("/api/v1/courses", json={"name": "大学物理"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "泰勒展开与拉格朗日余项"},
        )
    ).json()

    # 1. NoteBlock
    await app_client.post(
        f"/api/v1/sessions/{session['id']}/notes",
        json={
            "title": "拉格朗日余项公式",
            "contentMd": "带拉格朗日余项的泰勒公式用于估计截断误差上界。",
            "blockType": "formula",
        },
    )

    # 2. Courseware (full-text + multi-slide JSON matching page 2) + 3. AudioSegment
    async with AsyncSessionLocal() as db:
        db.add(
            Courseware(
                course_id=course["id"],
                course_name=course["name"],
                title="第3章 微分中值定理课件",
                file_name="ch3_taylor.pdf",
                file_type="pdf",
                file_size=4096,
                page_count=3,
                storage_url="/media/ch3_taylor.pdf",
                slides_json=json.dumps(
                    [
                        {"page": 1, "title": "罗尔定理", "text": "函数在闭区间连续且端点值相等"},
                        {
                            "page": 2,
                            "title": "拉格朗日余项推导",
                            "text": "通过柯西中值定理反复求导可以得到拉格朗日余项的精确形式。",
                        },
                        {"page": 3, "title": "习题总结", "text": "常见麦克劳林展开表"},
                    ],
                    ensure_ascii=False,
                ),
                extracted_text="第1页 罗尔定理。第2页 通过柯西中值定理反复求导可以得到拉格朗日余项的精确形式。",
                ai_summary_md="系统梳理中值定理与泰勒展开。",
            )
        )
        db.add(
            AudioSegment(
                session_id=session["id"],
                start_ms=255000,
                end_ms=271000,
                transcript="大家注意，考试最常考的就是拉格朗日余项里中值点的取值范围。",
                confidence=0.94,
                speaker_label="主讲教师",
                sha256="unified-audio-sha-1",
            )
        )
        await db.commit()

    # 4. Flashcard
    await app_client.post(
        "/api/v1/flashcards/from-agent",
        json={
            "sourceId": f"uni-fc-{course['id']}",
            "courseId": course["id"],
            "frontMd": "拉格朗日余项中的中值点 $\\xi$ 满足什么条件？",
            "backMd": "$\\xi$ 严格介于展开点 $x_0$ 与 $x$ 之间。",
        },
    )

    # 5. CourseTerm
    await app_client.post(
        f"/api/v1/courses/{course['id']}/terms",
        json={
            "canonicalTerm": "拉格朗日余项",
            "aliases": ["Lagrange Remainder"],
            "definitionMd": "泰勒展开中用高阶导数在中间点取值表示的截断误差项。",
        },
    )

    # Query all 5 types in a single call
    res = await app_client.get("/api/v1/search/unified", params={"q": "拉格朗日"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["query"] == "拉格朗日"
    assert body["counts"]["notes"] >= 1
    assert body["counts"]["courseware"] >= 1
    assert body["counts"]["audio"] >= 1
    assert body["counts"]["flashcards"] >= 1
    assert body["counts"]["terms"] >= 1
    assert body["total"] == sum(body["counts"].values())

    # Courseware hit accurately detects page 2 match and contextual snippet
    cw_hit = body["groups"]["courseware"][0]
    assert cw_hit["matchedPage"] == 2
    assert "拉格朗日余项" in cw_hit["snippet"]

    # Audio hit preserves timestamp & speaker
    audio_hit = body["groups"]["audio"][0]
    assert audio_hit["startMs"] == 255000
    assert audio_hit["speakerLabel"] == "主讲教师"

    # Case-insensitive English alias search on terms
    en_res = (await app_client.get("/api/v1/search/unified", params={"q": "lagrange"})).json()
    assert en_res["counts"]["terms"] >= 1

    # types filter restricts returned groups
    filtered = (
        await app_client.get(
            "/api/v1/search/unified",
            params={"q": "拉格朗日", "types": "courseware,terms"},
        )
    ).json()
    assert filtered["counts"]["courseware"] >= 1
    assert filtered["counts"]["terms"] >= 1
    assert filtered["counts"]["notes"] == 0
    assert filtered["counts"]["audio"] == 0
    assert filtered["counts"]["flashcards"] == 0

    # courseId scope isolation
    empty_other = (
        await app_client.get(
            "/api/v1/search/unified",
            params={"q": "拉格朗日", "courseId": other_course["id"]},
        )
    ).json()
    assert empty_other["total"] == 0

    # Archive course -> still searchable by default, excluded when includeArchived=false
    await app_client.post(f"/api/v1/courses/{course['id']}/archive", json={"semester": "2025秋"})
    with_arch = (await app_client.get("/api/v1/search/unified", params={"q": "拉格朗日"})).json()
    assert with_arch["total"] >= 5
    assert with_arch["groups"]["notes"][0]["isArchived"] is True

    without_arch = (
        await app_client.get(
            "/api/v1/search/unified",
            params={"q": "拉格朗日", "includeArchived": "false"},
        )
    ).json()
    assert without_arch["total"] == 0


@pytest.mark.asyncio
async def test_weekly_study_digest_generation_deltas_home_pin_and_monday_reminder(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 每周学习周报、study、学习周报摘要、generation、deltas、home、置顶 的核心逻辑与接口契约。"""
    from datetime import date, datetime, timedelta, timezone
    from database import (
        AudioSegment,
        ClassEvent,
        DoubtMarker,
        Flashcard,
        LectureSession,
        MasteryCheck,
        NoteBlock,
    )

    # Use an isolated historical Monday refDate: 2026-03-16 (Monday) -> last week = 2026-03-09..2026-03-15, prev week = 2026-03-02..2026-03-08
    ref_monday = "2026-03-16"
    local_tz = datetime.now().astimezone().tzinfo or timezone.utc
    prev_week_dt = datetime(2026, 3, 4, 10, 0, tzinfo=local_tz).astimezone(timezone.utc)
    last_week_dt = datetime(2026, 3, 11, 10, 0, tzinfo=local_tz).astimezone(timezone.utc)

    course = (await app_client.post("/api/v1/courses", json={"name": "高等数学（上）"})).json()

    async with AsyncSessionLocal() as db:
        # Prior week: 20 min session + unresolved doubt on "拉格朗日余项"
        s_prev = LectureSession(
            course_id=course["id"],
            title="中值定理入门",
            started_at=prev_week_dt,
            ended_at=prev_week_dt + timedelta(minutes=20),
            created_at=prev_week_dt,
        )
        # Last week: 45 min recorded lecture + verified note + reviewed flashcard + mastered check + new doubt + done homework
        s_last = LectureSession(
            course_id=course["id"],
            title="泰勒展开与多元微积分",
            started_at=last_week_dt,
            ended_at=last_week_dt + timedelta(minutes=45),
            created_at=last_week_dt,
        )
        db.add_all([s_prev, s_last])
        await db.flush()

        db.add(
            AudioSegment(
                session_id=s_prev.id,
                start_ms=0,
                end_ms=20 * 60 * 1000,
                transcript="前周讲解中值定理。",
                confidence=0.92,
                sha256="wk-prev-sha",
                created_at=prev_week_dt,
            )
        )
        db.add(
            AudioSegment(
                session_id=s_last.id,
                start_ms=0,
                end_ms=45 * 60 * 1000,
                transcript="上周深入推导泰勒余项与曲面积分。",
                confidence=0.95,
                sha256="wk-last-sha",
                created_at=last_week_dt,
            )
        )
        db.add(
            NoteBlock(
                session_id=s_last.id,
                title="拉格朗日余项定理",
                content_md="余项估计核心步骤。",
                block_type="formula",
                confidence_score=0.95,
                user_verified=True,
                created_at=last_week_dt,
            )
        )
        db.add(
            DoubtMarker(
                session_id=s_prev.id,
                at_ms=60000,
                label="拉格朗日余项",
                resolved=False,
                created_at=prev_week_dt,
            )
        )
        db.add(
            DoubtMarker(
                session_id=s_last.id,
                at_ms=120000,
                label="曲面积分定向",
                resolved=False,
                created_at=last_week_dt,
            )
        )
        db.add(
            Flashcard(
                session_id=s_last.id,
                course_id=course["id"],
                front_md="拉格朗日余项公式？",
                back_md="$R_n(x)$",
                repetitions=2,
                last_reviewed_at=last_week_dt + timedelta(hours=2),
                next_review_at=last_week_dt + timedelta(days=5),
                created_at=last_week_dt,
            )
        )
        db.add(
            MasteryCheck(
                course_id=course["id"],
                session_id=s_last.id,
                concept_label="拉格朗日余项",
                status="mastered",
                score=94.0,
                created_at=last_week_dt,
                completed_at=last_week_dt + timedelta(hours=3),
            )
        )
        db.add(
            ClassEvent(
                session_id=s_last.id,
                course_id=course["id"],
                event_type="homework",
                title="第3章泰勒公式作业",
                status="done",
                due_at=last_week_dt + timedelta(days=2),
                created_at=last_week_dt,
            )
        )
        await db.commit()

    # Auto-generate last week's digest on Monday
    res = await app_client.get(
        "/api/v1/weekly-reports/current",
        params={"week": "last", "refDate": ref_monday},
    )
    assert res.status_code == 200, res.text
    digest = res.json()
    assert digest["weekStart"] == "2026-03-09"
    assert digest["weekEnd"] == "2026-03-15"
    assert digest["isMonday"] is True
    assert digest["showOnHome"] is True
    assert digest["recordingMinutes"] == 45
    assert digest["prevRecordingMinutes"] == 20
    assert digest["recordingDeltaMinutes"] == 25
    assert digest["reviewCompletionRate"] == 100
    assert digest["reviewedFlashcards"] == 1
    assert digest["masteryChecksPassed"] == 1
    assert digest["homeworkCompleted"] == 1
    assert len(digest["dailyBreakdown"]) == 7

    wc = digest["weaknessChanges"]
    assert wc["masteredCount"] >= 1
    assert wc["emergingCount"] >= 1
    by_concept = {item["concept"]: item for item in wc["items"]}
    assert by_concept["拉格朗日余项"]["status"] == "mastered"
    assert by_concept["曲面积分定向"]["status"] == "emerging"

    # Toggle dismiss / re-pin on Home
    dismissed = (
        await app_client.patch(
            f"/api/v1/weekly-reports/{digest['id']}/home",
            json={"dismissedOnHome": True},
        )
    ).json()
    assert dismissed["showOnHome"] is False

    repinned = (
        await app_client.patch(
            f"/api/v1/weekly-reports/{digest['id']}/home",
            json={"pinnedToHome": True},
        )
    ).json()
    assert repinned["showOnHome"] is True

    # Reminders feed includes Monday morning weekly digest notification
    feed = (await app_client.get("/api/v1/reminders/feed", params={"days": 7})).json()
    assert any(r["route"] == "/weekly" for r in feed["reminders"])


@pytest.mark.asyncio
async def test_export_anki_apkg_and_obsidian_markdown_vault(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 导出、Anki牌组、Anki(.apkg)包、and、Obsidian知识库、Markdown文档、vault 的核心逻辑与接口契约。"""
    import io
    import sqlite3
    import tempfile
    import zipfile
    from pathlib import Path

    course = (await app_client.post("/api/v1/courses", json={"name": "高等数学（上）"})).json()
    session = (
        await app_client.post(
            "/api/v1/sessions",
            json={"courseId": course["id"], "title": "泰勒展开与拉格朗日余项"},
        )
    ).json()

    await app_client.post(
        f"/api/v1/sessions/{session['id']}/notes",
        json={
            "title": "拉格朗日余项推导",
            "contentMd": "利用柯西中值定理可得拉格朗日余项 $R_n(x) = \\frac{f^{(n+1)}(\\xi)}{(n+1)!}(x-x_0)^{n+1}$。",
            "blockType": "formula",
        },
    )
    await app_client.post(
        f"/api/v1/courses/{course['id']}/terms",
        json={
            "canonicalTerm": "拉格朗日余项",
            "aliases": ["Lagrange Remainder"],
            "definitionMd": "泰勒公式中的定量误差余项。",
        },
    )
    await app_client.post(
        "/api/v1/flashcards/from-agent",
        json={
            "sourceId": f"anki-fc-{course['id']}",
            "courseId": course["id"],
            "frontMd": "写出 $e^x$ 的拉格朗日余项",
            "backMd": "$$R_n(x) = \\frac{e^{\\xi}}{(n+1)!}x^{n+1}$$",
        },
    )

    # 1. Export Anki .apkg and verify valid Anki SQLite schema v11 + sub-deck + MathJax conversion
    apkg_res = await app_client.get("/api/v1/export/anki.apkg", params={"courseId": course["id"]})
    assert apkg_res.status_code == 200, apkg_res.text
    assert apkg_res.headers.get("x-scholarpulse-card-count") == "1"

    with zipfile.ZipFile(io.BytesIO(apkg_res.content), "r") as zf:
        names = set(zf.namelist())
        assert "collection.anki2" in names and "media" in names
        assert json.loads(zf.read("media").decode("utf-8")) == {}
        anki2_bytes = zf.read("collection.anki2")

    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "collection.anki2"
        db_file.write_bytes(anki2_bytes)
        conn = sqlite3.connect(str(db_file))
        try:
            col_row = conn.execute("SELECT ver, decks, models FROM col").fetchone()
            assert col_row is not None and col_row[0] == 11
            decks = json.loads(col_row[1])
            assert any("ScholarPulse::高等数学（上）" in d["name"] for d in decks.values())

            note_rows = conn.execute("SELECT flds, tags FROM notes").fetchall()
            assert len(note_rows) == 1
            flds, tags = note_rows[0]
            assert "\\(e^x\\)" in flds  # inline $...$ converted to Anki MathJax
            assert "\\[" in flds and "\\]" in flds  # display $$...$$ converted to Anki MathJax
            assert "ScholarPulse" in tags

            card_rows = conn.execute("SELECT id, nid, did FROM cards").fetchall()
            assert len(card_rows) == 1
        finally:
            conn.close()

    # 2. Export Obsidian Vault ZIP and verify MOC, YAML frontmatter, Wikilinks, and #flashcards
    obs_res = await app_client.get(
        "/api/v1/export/obsidian.zip",
        params={"courseId": course["id"], "includeFlashcards": "true", "includeTerms": "true"},
    )
    assert obs_res.status_code == 200, obs_res.text
    with zipfile.ZipFile(io.BytesIO(obs_res.content), "r") as zf:
        vnames = zf.namelist()
        assert "README.md" in vnames
        assert any(p.startswith("课程/") for p in vnames)
        assert any(p.startswith("笔记/") for p in vnames)
        assert any(p.startswith("闪卡/") for p in vnames)
        assert any(p.startswith("术语/") for p in vnames)

        note_path = next(p for p in vnames if p.startswith("笔记/"))
        note_md = zf.read(note_path).decode("utf-8")
        assert note_md.startswith("---\n")
        assert "[[课程/高等数学（上）|高等数学（上）]]" in note_md
        assert "[[术语/拉格朗日余项|拉格朗日余项]]" in note_md
        assert "$R_n(x)" in note_md  # math block preserved intact

        fc_path = next(p for p in vnames if p.startswith("闪卡/"))
        fc_md = zf.read(fc_path).decode("utf-8")
        assert "#flashcards/" in fc_md
        assert "\n?\n" in fc_md

    # 3. Single-session Obsidian Markdown export
    single_res = await app_client.get(f"/api/v1/export/{session['id']}/obsidian.md")
    assert single_res.status_code == 200, single_res.text
    single_md = single_res.text
    assert "type: lecture-note" in single_md
    assert "[[术语/拉格朗日余项|拉格朗日余项]]" in single_md


@pytest.mark.asyncio
async def test_ai_usage_dashboard_monthly_pricing_cache_savings_and_custom_overrides(
    app_client: AsyncClient,
) -> None:
    """测试用例：验证 ai、AI用量与费用、数据看板、monthly、模型定价、缓存、savings 的核心逻辑与接口契约。"""
    from datetime import datetime, timedelta, timezone
    from database import ApiTelemetry

    # Start from a clean telemetry table so earlier tests in the shared session do not skew totals
    await app_client.delete("/api/v1/settings/usage", params={"confirm": "true"})

    now = datetime.now(timezone.utc)
    cur_month = now.strftime("%Y-%m")
    prev_dt = (now.replace(day=1) - timedelta(days=2)).replace(hour=12, minute=0, second=0, microsecond=0)
    prev_month = prev_dt.strftime("%Y-%m")

    async with AsyncSessionLocal() as db:
        db.add_all(
            [
                # DeepSeek Flash (CNY): 1M prompt (500k cached -> ¥0.5/M, 500k uncached -> ¥2/M) + 250k output (¥8/M)
                # Cost = 0.5*2 + 0.5*0.5 + 0.25*8 = 1.0 + 0.25 + 2.0 = ¥3.25; Cache saved = 0.5*(2-0.5) = ¥0.75
                ApiTelemetry(
                    task="agent.chat.stream",
                    provider="deepseek",
                    model="deepseek-flash",
                    latency_ms=820.0,
                    prompt_tokens=1_000_000,
                    completion_tokens=250_000,
                    total_tokens=1_250_000,
                    cached_tokens=500_000,
                    success=True,
                    created_at=now,
                ),
                # OpenAI GPT-4o (USD): 100k prompt ($2.5/M = $0.25) + 50k output ($10/M = $0.50) = $0.75 * 7.25 = ¥5.4375
                ApiTelemetry(
                    task="session.compile",
                    provider="openai",
                    model="gpt-4o",
                    latency_ms=1450.0,
                    prompt_tokens=100_000,
                    completion_tokens=50_000,
                    total_tokens=150_000,
                    cached_tokens=0,
                    success=True,
                    created_at=now,
                ),
                # Ollama local: free (¥0)
                ApiTelemetry(
                    task="vision.board_parse",
                    provider="ollama",
                    model="qwen3:8b",
                    latency_ms=420.0,
                    prompt_tokens=200_000,
                    completion_tokens=80_000,
                    total_tokens=280_000,
                    cached_tokens=0,
                    success=True,
                    created_at=now,
                ),
                # Previous month record (should NOT be counted in current month)
                ApiTelemetry(
                    task="flashcard.generate",
                    provider="dashscope",
                    model="qwen4-max",
                    latency_ms=960.0,
                    prompt_tokens=500_000,
                    completion_tokens=100_000,
                    total_tokens=600_000,
                    cached_tokens=0,
                    success=True,
                    created_at=prev_dt,
                ),
            ]
        )
        await db.commit()

    # 1. Default monthly query returns current month only with exact vendor cost & cache savings
    res = await app_client.get("/api/v1/settings/usage", params={"period": "month"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["month"] == cur_month
    assert cur_month in body["availableMonths"]
    assert prev_month in body["availableMonths"]
    assert body["requestCount"] == 3
    assert body["totalTokens"] == 1_680_000
    assert body["cachedTokens"] == 500_000
    # ¥3.25 (DeepSeek) + ¥5.4375 (OpenAI $0.75 * 7.25) + ¥0 (Ollama) = ¥8.6875
    assert abs(body["estimatedCostCny"] - 8.6875) < 0.01
    assert abs(body["cacheSavedCny"] - 0.75) < 0.01
    assert len(body["pricingCatalog"]) >= 20

    by_model = {m["model"]: m for m in body["models"]}
    assert by_model["deepseek-flash"]["pricingSource"] == "official"
    assert abs(by_model["deepseek-flash"]["estimatedCostCny"] - 3.25) < 0.01
    assert by_model["gpt-4o"]["currency"] == "USD"
    assert abs(by_model["gpt-4o"]["estimatedCostUsd"] - 0.75) < 0.005
    assert by_model["qwen3:8b"]["pricingSource"] == "local_free"
    assert by_model["qwen3:8b"]["estimatedCostCny"] == 0.0

    task_groups = {t["taskGroup"] for t in body["taskBreakdown"]}
    assert {"assistant", "notes", "vision"}.issubset(task_groups)

    # 2. Query previous month explicitly
    prev_res = await app_client.get("/api/v1/settings/usage", params={"period": "month", "month": prev_month})
    assert prev_res.status_code == 200
    prev_body = prev_res.json()
    assert prev_body["requestCount"] == 1
    assert prev_body["models"][0]["model"] == "qwen4-max"
    # qwen4-max: 0.5M * 2.4 + 0.1M * 9.6 = 1.2 + 0.96 = ¥2.16
    assert abs(prev_body["estimatedCostCny"] - 2.16) < 0.01

    # 3. Set monthly budget (¥20) + custom price override for deepseek-flash (¥1 / ¥0.2 / ¥4)
    pref_res = await app_client.put(
        "/api/v1/settings/usage/preferences",
        json={
            "monthlyBudgetCny": 20.0,
            "usdToCny": 7.0,
            "customPrices": {
                "deepseek:deepseek-flash": {
                    "currency": "CNY",
                    "inputPer1M": 1.0,
                    "cachedInputPer1M": 0.2,
                    "outputPer1M": 4.0,
                }
            },
        },
    )
    assert pref_res.status_code == 200, pref_res.text
    assert pref_res.json()["monthlyBudgetCny"] == 20.0

    # Recalculated: DeepSeek = 0.5*1 + 0.5*0.2 + 0.25*4 = ¥1.60; OpenAI = $0.75 * 7.0 = ¥5.25 -> total ¥6.85
    updated = (await app_client.get("/api/v1/settings/usage", params={"period": "month"})).json()
    assert abs(updated["estimatedCostCny"] - 6.85) < 0.01
    assert updated["monthlyBudgetCny"] == 20.0
    assert abs(updated["budgetUsedPct"] - 34.25) < 0.2
    ds_item = next(m for m in updated["models"] if m["model"] == "deepseek-flash")
    assert ds_item["pricingSource"] == "custom_override"

    # 4. Month-scoped clear removes only prev_month while keeping current month intact
    clr = await app_client.delete("/api/v1/settings/usage", params={"confirm": "true", "month": prev_month})
    assert clr.status_code == 200
    after_prev = (await app_client.get("/api/v1/settings/usage", params={"period": "month", "month": prev_month})).json()
    assert after_prev["requestCount"] == 0
    after_cur = (await app_client.get("/api/v1/settings/usage", params={"period": "month"})).json()
    assert after_cur["requestCount"] == 3


@pytest.mark.asyncio
async def test_focus_timer_sessions_summary_and_analytics_integration(
    app_client: AsyncClient,
) -> None:
    """测试用例：验证 专注番茄钟、timer、课堂实录列表、汇总概览、and、学习统计分析、integration 的核心逻辑与接口契约。"""
    from datetime import datetime, timedelta, timezone

    course = (await app_client.post("/api/v1/courses", json={"name": "线性代数"})).json()
    now = datetime.now(timezone.utc)
    yesterday = now - timedelta(days=1)

    # 1. Record a 25m completed Pomodoro today linked to course
    r1 = await app_client.post(
        "/api/v1/focus/sessions",
        json={
            "courseId": course["id"],
            "mode": "pomodoro",
            "label": "标准番茄 · 线性代数",
            "plannedMinutes": 25,
            "durationSeconds": 25 * 60,
            "completed": True,
            "source": "review",
            "endedAt": now.isoformat(),
        },
    )
    assert r1.status_code == 201, r1.text
    s1 = r1.json()
    assert s1["courseName"] == "线性代数"
    assert s1["durationMinutes"] == 25

    # 2. Record a 45m deep session yesterday so streak >= 2
    r2 = await app_client.post(
        "/api/v1/focus/sessions",
        json={
            "courseName": "自主复习",
            "mode": "deep",
            "label": "深度刷题 · 自主复习",
            "plannedMinutes": 45,
            "durationSeconds": 45 * 60,
            "completed": True,
            "source": "review",
            "endedAt": yesterday.isoformat(),
        },
    )
    assert r2.status_code == 201, r2.text

    # 3. Focus summary reflects today/week/total/streak & course breakdown
    summ = (await app_client.get("/api/v1/focus/summary", params={"days": 7})).json()
    assert summ["todayMinutes"] >= 25
    assert summ["todayPomodoros"] >= 1
    assert summ["weekMinutes"] >= 70
    assert summ["completedPomodoros"] >= 2
    assert summ["streakDays"] >= 2
    assert len(summ["dailyBreakdown"]) == 7
    assert any(c["courseName"] == "线性代数" and c["minutes"] >= 25 for c in summ["courseBreakdown"])

    # 4. /api/v1/analytics includes focusSummary automatically
    analytics = (await app_client.get("/api/v1/analytics")).json()
    assert analytics["focusSummary"] is not None
    assert analytics["focusSummary"]["totalMinutes"] >= 70
    assert analytics["focusSummary"]["todayMinutes"] >= 25

    # 5. Delete works cleanly
    dl = await app_client.delete(f"/api/v1/focus/sessions/{s1['id']}")
    assert dl.status_code == 200 and dl.json()["deleted"] is True


@pytest.mark.asyncio
async def test_timetable_image_import_binds_active_semester_and_flexible_vision_json(
    app_client: httpx.AsyncClient, monkeypatch
) -> None:
    """测试用例：验证截图导课支持宽松多厂商视觉 JSON 解析，并自动绑定至当前激活学期以便立即显示在课表网格中。"""
    import gateway as gateway_module

    # 1. 创建一个激活学期
    sem_res = await app_client.post(
        "/api/v1/semesters",
        json={"name": "2026-2027 秋季学期", "totalWeeks": 20, "isCurrent": True},
    )
    assert sem_res.status_code == 201, sem_res.text
    sem_id = sem_res.json()["id"]

    # 2. 模拟任意非 DashScope 视觉模型输出（使用别名字段、中文星期与周次字符串）
    async def fake_vision_complete(image_bytes: bytes, **kwargs):
        """模拟多厂商视觉模型输出宽松格式课表 JSON。"""
        payload = {
            "courses": [
                {
                    "name": "高等数学（上）",
                    "instructor": "王教授",
                    "classroom": "教三-204",
                    "day": "周一",
                    "periods": "1-2节",
                    "weeks": "1-16周",
                    "confidence": 0.92,
                },
                {
                    "courseName": "线性代数",
                    "dayOfWeek": 3,
                    "startSection": 3,
                    "endSection": 4,
                    # 缺失周次时自动降级默认 1-16 周并将 confidence 置为 None 提示核对
                },
            ]
        }
        return json.dumps(payload, ensure_ascii=False), "gpt-4o", 120.5

    monkeypatch.setattr(gateway_module, "vision_complete_text", fake_vision_complete)

    preview_res = await app_client.post(
        f"/api/v1/timetable/import/image/preview?semesterId={sem_id}",
        files={"image": ("timetable.png", PNG_1PX, "image/png")},
    )
    assert preview_res.status_code == 200, preview_res.text
    rows = preview_res.json()["rows"]
    assert len(rows) == 2
    assert rows[0]["slot"]["courseName"] == "高等数学（上）"
    assert rows[0]["slot"]["dayOfWeek"] == 1
    assert rows[0]["slot"]["startPeriod"] == 1 and rows[0]["slot"]["endPeriod"] == 2
    assert rows[1]["slot"]["courseName"] == "线性代数"
    assert rows[1]["requiresReview"] is True

    # 3. 确认导入并校验课程立即出现在该学期的课表接口中
    confirm_res = await app_client.post(
        "/api/v1/timetable/import/image/confirm",
        json={"slots": [r["slot"] for r in rows], "semesterId": sem_id},
    )
    assert confirm_res.status_code == 201, confirm_res.text
    assert confirm_res.json()["importedCount"] == 2

    sem_courses = (await app_client.get(f"/api/v1/semesters/{sem_id}/courses")).json()
    names = {c["name"] for c in sem_courses["courses"]}
    assert {"高等数学（上）", "线性代数"}.issubset(names)


@pytest.mark.asyncio
async def test_widget_snapshot_includes_today_slots_and_day_date(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证桌面小组件快照返回 dayDate 与 todaySlots 供安卓本地实时重算倒计时。"""
    feed_res = await app_client.get("/api/v1/reminders/feed", params={"days": 3})
    assert feed_res.status_code == 200, feed_res.text
    snap = feed_res.json()["widgetSnapshot"]
    assert "dayDate" in snap and len(snap["dayDate"]) == 10
    assert isinstance(snap["todaySlots"], list)


@pytest.mark.asyncio
async def test_ota_update_check_and_bundle_download(
    app_client: httpx.AsyncClient, tmp_path, monkeypatch
) -> None:
    """测试用例：验证阿里云热更新检查接口、版本号比较、原生版本门槛校验与更新包安全下载。"""
    import hashlib
    import zipfile

    ota_dir = tmp_path / "ota"
    ota_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "ota_dir", str(ota_dir))

    # 1. 无 latest.json 时平稳返回无更新
    empty_check = await app_client.get(
        "/api/v1/app/update/check",
        params={"currentVersion": "1.0.0", "platform": "android", "nativeVersionCode": 1},
    )
    assert empty_check.status_code == 200, empty_check.text
    assert empty_check.json()["hasUpdate"] is False

    # 2. 写入有效更新包 ZIP 与 latest.json 清单
    zip_name = "zhimai-web-1.0.2.zip"
    zip_path = ota_dir / zip_name
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("index.html", "<!doctype html><html><body>v1.0.2</body></html>")
    zip_bytes = zip_path.read_bytes()
    sha256_hex = hashlib.sha256(zip_bytes).hexdigest()
    (ota_dir / "latest.json").write_text(
        json.dumps(
            {
                "version": "1.0.2",
                "minNativeVersionCode": 1,
                "releaseNotes": "- 修复截图导课\n- 优化桌面小组件",
                "mandatory": False,
                "fileName": zip_name,
                "sha256": sha256_hex,
                "sizeBytes": len(zip_bytes),
                "publishedAt": "2026-12-01T12:00:00Z",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    # 3. 旧版本 1.0.0 检查应返回 hasUpdate=True 且给出 bundleUrl 与 sha256
    up_res = await app_client.get(
        "/api/v1/app/update/check",
        params={"currentVersion": "1.0.0", "platform": "android", "nativeVersionCode": 1},
    )
    assert up_res.status_code == 200, up_res.text
    body = up_res.json()
    assert body["hasUpdate"] is True
    assert body["latestVersion"] == "1.0.2"
    assert body["bundleUrl"] == f"/api/v1/app/update/bundle/{zip_name}"
    assert body["sha256"] == sha256_hex

    # 4. 已更新至 1.0.2 时不再弹窗
    same_res = await app_client.get(
        "/api/v1/app/update/check",
        params={"currentVersion": "1.0.2", "platform": "android", "nativeVersionCode": 1},
    )
    assert same_res.status_code == 200
    assert same_res.json()["hasUpdate"] is False

    # 5. 下载更新包成功，且非法路径穿越被 422 拦截
    dl_res = await app_client.get(f"/api/v1/app/update/bundle/{zip_name}")
    assert dl_res.status_code == 200
    assert dl_res.content == zip_bytes

    bad_res = await app_client.get("/api/v1/app/update/bundle/..secret.zip")
    assert bad_res.status_code in {400, 404, 422}


@pytest.mark.asyncio
async def test_timetable_document_import_docx_and_text_pdf(
    app_client: httpx.AsyncClient,
) -> None:
    """测试用例：验证 Word（.docx）表格课表、PDF 文字版课表本地解析预览与扫描版 PDF 友好拦截。"""
    import io
    import docx  # type: ignore[import-untyped]
    import pymupdf  # type: ignore[import-untyped]

    # 1. 构造含标准网格课表的 Word (.docx)
    word_doc = docx.Document()
    tbl = word_doc.add_table(rows=3, cols=4)
    headers = ["节次", "星期一", "星期二", "星期三"]
    for i, h in enumerate(headers):
        tbl.cell(0, i).text = h
    tbl.cell(1, 0).text = "第1-2节"
    tbl.cell(1, 1).text = "数值分析\n1-16周\n教室：教三-204\n教师：陈教授"
    tbl.cell(2, 0).text = "第3-4节"
    tbl.cell(2, 3).text = "概率论与数理统计\n1-12周(单)\n教室：教一-108"
    buf_docx = io.BytesIO()
    word_doc.save(buf_docx)

    docx_res = await app_client.post(
        "/api/v1/timetable/import/document/preview",
        files={
            "file": (
                "schedule.docx",
                buf_docx.getvalue(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert docx_res.status_code == 200, docx_res.text
    docx_rows = docx_res.json()["rows"]
    assert len(docx_rows) == 2
    by_name = {r["slot"]["courseName"]: r["slot"] for r in docx_rows}
    assert by_name["数值分析"]["dayOfWeek"] == 1
    assert by_name["数值分析"]["startPeriod"] == 1 and by_name["数值分析"]["endPeriod"] == 2
    assert by_name["概率论与数理统计"]["dayOfWeek"] == 3
    assert by_name["概率论与数理统计"]["weekType"] == "odd"

    # 2. 构造纯文字层 PDF（使用 PyMuPDF 内置 CJK 字体或 ASCII+中文写入）
    pdf = pymupdf.open()
    page = pdf.new_page()
    page.insert_text(
        (50, 72),
        "高等数学 周一 第1-2节 1-16周 @教二305 张老师\n数据结构 星期四 第5-6节 1-14周 @实验楼B201 李老师",
        fontname="china-s",
        fontsize=12,
    )
    pdf_bytes = pdf.tobytes()
    pdf.close()

    pdf_res = await app_client.post(
        "/api/v1/timetable/import/document/preview",
        files={"file": ("schedule.pdf", pdf_bytes, "application/pdf")},
    )
    assert pdf_res.status_code == 200, pdf_res.text
    pdf_names = {r["slot"]["courseName"] for r in pdf_res.json()["rows"]}
    assert {"高等数学", "数据结构"}.issubset(pdf_names)

    # 3. 无文字层的纯图片/空白 PDF 应给出明确提示，引导使用「截图 AI 导课」
    blank_pdf = pymupdf.open()
    blank_pdf.new_page()
    blank_bytes = blank_pdf.tobytes()
    blank_pdf.close()
    blank_res = await app_client.post(
        "/api/v1/timetable/import/document/preview",
        files={"file": ("scan.pdf", blank_bytes, "application/pdf")},
    )
    assert blank_res.status_code == 422
    assert "截图 AI 导课" in blank_res.text

















