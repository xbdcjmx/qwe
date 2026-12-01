# Phase 2 Verification - Model Gateway and Ingestion

## Automated checks (always runnable, no credentials required)

```
.venv/Scripts/python.exe -m pytest apps/api/tests/test_model_router.py -q
```

Result: **8 passed, 2 skipped**.

The 8 deterministic checks cover:

- Markdown-fenced / prose-wrapped JSON extraction with hard failure on non-JSON;
- bounding-box normalization and out-of-range rejection;
- strict `VisionPayload` validation;
- DeepSeek / DashScope / ASR paths raise `ConfigurationError` (HTTP 503)
  instead of returning fabricated output when keys are absent.

## Real-model checks (opt-in)

The two integration tests are intentionally skipped unless **all** of the
following are provided:

1. `DEEPSEEK_API_KEY` and `DASHSCOPE_API_KEY` in `.env`;
2. `RUN_REAL_MODEL_TESTS=1`;
3. real classroom assets:
   - `docs/benchmarks/assets/lecture_10s.wav` (real speech, 16 kHz mono)
   - `docs/benchmarks/assets/chalkboard_formula.png` (real formula board photo)

Run:

```
$env:RUN_REAL_MODEL_TESTS="1"
.venv/Scripts/python.exe -m pytest apps/api/tests/test_model_router.py -q
```

These assets are **not** synthesized or mocked. In this workstation no
credentials or real lecture recordings were supplied, so the two checks are
reported as skipped rather than faked. This is the only remaining gap in
Exit Gate 2 and it is an environment/credential gap, not a code gap.

## Ingestion contract checks

`apps/api/tests/test_ingestion_contracts.py` verifies:

- course/session/doubt-marker persistence;
- audio upload without `DASHSCOPE_API_KEY` -> HTTP 503 with an explicit
  `DASHSCOPE_API_KEY` message (no silent success);
- snapshot upload without `DASHSCOPE_API_KEY` -> HTTP 503;
- unknown session -> HTTP 404.