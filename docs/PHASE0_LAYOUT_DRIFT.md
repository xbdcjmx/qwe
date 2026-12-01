> **历史归档提示（2026-11-28）**：本文件为 Phase 0 早期布局漂移审计快照（2026-11-21）。最新视觉规范与前端验收状态请查阅根目录 `DESIGN.md` 与 [FRONTEND_UPGRADE_REPORT.md](./FRONTEND_UPGRADE_REPORT.md)。

# Phase 0 Layout Drift Register

This register records the gap between the locked blueprint and the repository
state. Items marked "Phase 1" are intentionally deferred; Phase 0 does not
migrate business code.

## 1. Backend layout

- Current: `apps/api/app/` is a nested package with `routers/`, `services/`,
  `core/`, `infra/`, `api/v1/`, plus far more than 10 Python files.
- Phase 0 action: registered only.
- Phase 1 action: converged to nine flat modules at `apps/api/*.py`; `app/` and
  `tests/` removed. Drift closed.

## 2. Shared contracts

- Current before Phase 0: only `packages/shared/src/index.ts`, no `contracts.ts`.
- Phase 0 action: added `packages/shared/contracts.ts`; `src/index.ts` became a
  pure re-export. Contract baseline is recorded in `CONTRACTS_BASELINE.md`.
- Responsible phase: Phase 0 (done), with database convergence deferred to Phase 1.

## 3. Environment variable names

- Current before Phase 0: `CHROMA_PERSIST_DIR`, `STORAGE_DIR`, `NEXT_PUBLIC_API_BASE`.
- Phase 0 action: canonical `CHROMA_DIR`, `UPLOAD_DIR`, `NEXT_PUBLIC_API_BASE_URL`
  added; old names remain as compatibility aliases with new-name precedence.
- Responsible phase: Phase 0 (done); old aliases may be retired in a later release.

## 4. Harness file

- Current before Phase 0: `apps/api/test_backend.py` missing; the exit-gate
  command could not collect any test.
- Phase 0 action: added the file with four `harness` cases using a file-backed
  SQLite database and ASGITransport.
- Responsible phase: Phase 0 (done).

## 5. Historical empty directories

- `apps/api/app/api/v1/`, `apps/api/app/core/`, `apps/api/app/infra/` exist but
  contain no Python modules.
- Phase 0 action: left untouched; they are not imported.
- Phase 1 action: removed together with the legacy `app/` package. Drift closed.

## 6. Error envelope

- Current after Phase 1: every error response is RFC 7807
  `application/problem+json` with six required fields plus the legacy nested
  `error{code,message,hint,path}` object. Drift closed.

## 7. Telemetry and knowledge tables

- Current after Phase 3: `api_telemetry` has `request_id`, `cached_tokens` and
  `error_code`; `ingestion_jobs` has the eight persistent-job columns;
  `idempotency_keys` exists; audio/visual rows carry `sha256` with partial unique
  indexes; `user_version = 3`. There is still no `knowledge_nodes` table.
- Phase 0 action: recorded in `CONTRACTS_BASELINE.md`.
- Deferred: `knowledge_nodes` belongs to Phase 5.

## 8. Root route

- Current: `/` returns `health: "/api/v1/health"` after Phase 0; the legacy
  `/api/health` alias remains served by the same handler.
- Responsible phase: Phase 0 (done), dual-prefix contract preserved.

## 9. Component adjustment beyond the planned rollback boundary

- `apps/web/src/components/config-banner.tsx` was updated (two field reads) from
  `deepseek_configured` / `dashscope_configured` to camelCase because the health
  and config endpoints are now camelCase on the wire. Without this, the banner
  would silently treat configured keys as missing.
- All other files under `apps/web/src/components/**` and `apps/web/src/app/**`
  are unchanged.
## 10. Exit Gate 0 evidence

| Command | Result | Exit |
| --- | --- | --- |
| `.venv/Scripts/python.exe -m pytest apps/api/test_backend.py -k harness -q` | `4 passed` | `0` |
| `npm --prefix apps/web run typecheck` | 0 TypeScript errors | `0` |
| `npm --prefix apps/web run build` | Next.js production build succeeded (9/9 static pages) | `0` |
| `.venv/Scripts/python.exe scripts/check_phase0.py` | `SUMMARY: 6/6 PASS` | `0` |
| `.venv/Scripts/python.exe -m pytest apps/api/tests -q` | `24 passed, 2 skipped` (skips require real model keys) | `0` |
| Live dual-prefix probe (`/api/v1/*` vs `/api/*`) | keys identical, `journalMode=wal`, `walEnabled=True`, 2 warnings with no keys, no secret/path leakage | `0` |

Phase 0 did not implement business routes, did not migrate the backend directory,
and did not enter Phase 1.