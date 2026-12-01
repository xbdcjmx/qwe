> **历史归档提示（2026-11-28）**：本文件为 Phase 1–3 早期门禁证据快照（2026-11-21）。最新全量测试（185 passed / 2 skipped / 0 failed）、Capacitor 静态导出及 Android Debug APK 编译验收请查阅 [DELIVERY_REPORT.md](./DELIVERY_REPORT.md)。

# ScholarPulse Phase 1 → Phase 3 Gate Evidence

## Phase 1 baseline (before refactor)

| Item | Value |
| --- | --- |
| `test_backend.py -k harness` | collected 4 / passed 4 / failed 0 |
| `apps/api/tests` | collected 26 / passed 24 / skipped 2 / failed 0 |
| `apps/api` recursive `.py` files | 37 |
| `data/scholarpulse.db` tables | 14 |
| `lecture_sessions` rows | 2 |
| `note_blocks` rows | 7 |
| `ingestion_jobs` status distribution | empty (no rows) |
| Migration probe copy | `data/_migration_probe.db` |

### Rollback points fixed for Phase 1

| ID | Trigger | Action | Data impact |
| --- | --- | --- | --- |
| RB1 | Column migration breaks existing reads | Stop reading the new column, keep it in place | New columns keep defaults; no data loss |
| RB2 | Entry switch causes import failures | Temporarily restore `app/` entry and `pyproject`, fix imports | None |
| RB3 | Aggregate query semantics drift | Fall back list path to `build_session_summary`; gate remains failing | None |
| RB5 | FTS triggers break note writes | `DROP TRIGGER` (keep virtual table), fix, `rebuild_note_fts()` | Main data retained; index rebuildable |

## Phase 1 Exit Gate

### Command evidence

| # | Command | Collected | Passed | Failed | Exit | Duration |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k architecture -q` | 14 | 14 | 0 | 0 | 5.42s |
| 2 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k harness -q` | 30 | 28 | 0 | 0 | 7.51s |
| 3 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -q` | 44 | 42 | 0 | 0 | 8.93s |
| 4 | `npm --prefix apps/web run typecheck` | n/a | 0 TS errors | 0 | 0 | n/a |

Skipped: 2 opt-in real-model tests (`RUN_REAL_MODEL_TESTS=1`), unchanged from
Phase 0. Harness includes the 4 original Phase 0 cases plus 24 translated
regression assertions and the 2 opt-in skips.

### File budget evidence

```text
apps/api root .py = 9
config.py / database.py / schemas.py / gateway.py / jobs_and_sync.py /
intelligence.py / routes.py / main.py / test_backend.py
recursive __init__.py = 0
apps/api/app removed = yes
apps/api/tests removed = yes
```

### Migration probe (database copy, run twice)

```text
run1 {'tables': 14, 'ftsAvailable': True, 'ftsRebuilt': True, 'userVersion': 1}
run2 {'tables': 14, 'ftsAvailable': True, 'ftsRebuilt': False, 'userVersion': 1}
note_blocks 7
fts 7
dup 0
jobs []
```

### Cold start (uvicorn main:app --app-dir apps/api --port 8012)

```text
cold_status degraded
journalMode wal
ftsAvailable True
keys_equal True
COLD_EXIT=0
```

### Phase 1 conclusion

PASS. All Exit Gate 1 commands exited 0; the flat nine-file layout is enforced;
FTS5, query budgets, RFC 7807 errors, request IDs and single-line JSON access
logs are live.

## Phase 2 Exit Gate

### Command evidence

| # | Command | Collected | Passed | Failed | Exit | Duration |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k sse -q` | 16 | 16 | 0 | 0 | 6.21s |
| 2 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k architecture -q` | 14 | 14 | 0 | 0 | 5.79s |
| 3 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k harness -q` | 30 | 28 | 0 | 0 | 7.76s |
| 4 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -q` | 60 | 58 | 0 | 0 | 10.53s |

Skipped: the same 2 opt-in real-model checks as Phase 0/1.

### File budget evidence

```text
apps/api root .py = 9
config.py / database.py / schemas.py / gateway.py / jobs_and_sync.py /
intelligence.py / routes.py / main.py / test_backend.py
recursive __init__.py = 0
```

### Telemetry migration probe (database copy, run twice)

```text
run1 {'tables': 14, 'ftsAvailable': True, 'ftsRebuilt': False, 'userVersion': 2}
run2 {'tables': 14, 'ftsAvailable': True, 'ftsRebuilt': False, 'userVersion': 2}
telemetry_cols [..., 'request_id', 'cached_tokens', 'error_code']
indexes [('ix_api_telemetry_task_created',)]
user_version 2
```

### Gate-count naming note

The Phase 1 architecture case formerly named
`test_architecture_health_degraded_not_regressed` was renamed to
`test_architecture_health_degraded_stable`. Its assertions are unchanged; the
rename prevents the substring `sse` in `regressed` from leaking into the
`-k sse` selection. Architecture remains exactly 14 cases and SSE exactly 16.

### Phase 2 conclusion

PASS. Circuit breakers, bounded retries with `Retry-After`, structured-output
self-correction, true SSE framing/keepalive/disconnect cleanup, streaming
endpoints and telemetry columns are implemented and gated.

## Phase 3 Exit Gate

### Command evidence

| # | Command | Collected | Passed | Failed | Exit | Duration |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k "job or idempotency" -q` | 17 | 17 | 0 | 0 | 5.26s |
| 2 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k architecture -q` | 14 | 14 | 0 | 0 | 4.52s |
| 3 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k sse -q` | 16 | 16 | 0 | 0 | 4.90s |
| 4 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k harness -q` | 30 | 28 | 0 | 0 | 7.98s |
| 5 | `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -q` | 77 | 75 | 0 | 0 | 13.74s |

Skipped: the same 2 opt-in real-model checks.

### File budget evidence

```text
apps/api root .py = 9
config.py / database.py / schemas.py / gateway.py / jobs_and_sync.py /
intelligence.py / routes.py / main.py / test_backend.py
recursive __init__.py = 0
```

### Phase 3 migration probe (database copy, run twice)

```text
run1 {'tables': 15, 'ftsAvailable': True, 'ftsRebuilt': False, 'userVersion': 3}
run2 {'tables': 15, 'ftsAvailable': True, 'ftsRebuilt': False, 'userVersion': 3}
jobs_cols [..., 'job_type', 'progress_pct', 'completed_items', 'total_items',
           'heartbeat_at', 'result_json', 'error_message', 'updated_at']
audio_sha/visual_sha present
idempotency_keys table present
ux_audio_segments_session_sha256 / ux_visual_snapshots_session_sha256 present
ix_ingestion_jobs_status_heartbeat / ix_ingestion_jobs_session_created present
user_version 3
```

### Phase 3 conclusion

PASS. Persistent five-state jobs, Semaphore(5) item execution, monotonic
progress, partial success retention, startup zombie sweep, late-subscriber
terminal replay, content fingerprints, idempotency replay/conflict and media
magic-byte rejection are implemented and gated. No Phase 4/5 work was started.