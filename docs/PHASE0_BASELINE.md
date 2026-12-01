> **历史归档提示（2026-11-28）**：本文件为 Phase 0 早期基线快照（2026-11-21），仅供阶段演进溯源。最新架构、198 个 HTTP + 2 条 WebSocket 路由、Android 能力与实测验收请查阅 [START_HERE.md](./START_HERE.md)、[DELIVERY_REPORT.md](./DELIVERY_REPORT.md) 与 [ANDROID.md](./ANDROID.md)。

# Phase 0 基线整合与可复现启动

日期：2026-11-21

## 1. 后端来源与整合

| 项 | 值 |
| --- | --- |
| 唯一来源 | `优化后端源码/` |
| 合并前副本 | `archive/apps-api-premerge/`（10 个文件，可回滚） |
| 合并前业务库备份 | `archive/premerge-data/scholarpulse.db{,-wal,-shm}` |
| 整合方式 | 9 个源模块 + `test_backend.py` + `pyproject.toml` 整体复制到 `apps/api/` |
| 第二套后端 | `new/` → `archive/new-legacy/`；`ScholarPulse_全量源码/` → `archive/ScholarPulse_full_source/` |
| 目录约束 | `apps/api` 保持 9 源文件 + 1 测试 + `pyproject.toml`，无子包 |

### 1.1 基线文件 MD5（整合后与优化版一致）

| 文件 | MD5 |
| --- | --- |
| `apps/api/config.py` | 334ca3c72244dc1fa4b693f59d86fa67 |
| `apps/api/database.py` | 3cb47c37753ab4d65b9075d3e122e786 |
| `apps/api/gateway.py` | 1464676c58e9d27788264763a9e67d21 |
| `apps/api/intelligence.py` | 27828ee80322fc4324ed9fe8ffe9ffa4 |
| `apps/api/jobs_and_sync.py` | b11865ee8ae28f5bf08f6eb741045355 |
| `apps/api/main.py` | 40a8df77d20bbbe84ea2b37401a3403d |
| `apps/api/routes.py` | c6eb6a7877e86f9ec5ca9e7450425f6c |
| `apps/api/schemas.py` | b23d89166220ce7d2a4fc935adde9340 |
| `apps/api/test_backend.py` | d4cebd7dd40d692843864f3eed890e89 |
| `apps/api/pyproject.toml` | 0fda4ca2bb80019067f6dac3bbc8ed13 |

整合后差异清单：无（10 个基线文件与来源逐字节一致）。

## 2. 可复现启动

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 依赖安装 | `.venv/Scripts/python.exe -m pip install -e "apps/api[dev]"` | 已有可编辑安装，模块可导入 |
| 根锁文件 | `npm install --package-lock-only` | 生成 `package-lock.json`（含 `apps/web`、`packages/shared`） |
| 锁一致性 | `npm ci --dry-run` | 退出码 0，added 2 workspace packages |
| 启动 | `scripts/start_dev.ps1` | API 与 Web 就绪，PID 写入 `.dev-server-pids.txt` |
| 健康 | `GET http://127.0.0.1:8000/api/v1/health` | 200，DB/Chroma `ok`，无密钥时 `degraded` |
| 契约 | `GET http://127.0.0.1:8000/openapi.json` | 含 `/settings/models`、`/sessions/{id}/quick-note`、`/search`、`/flashcards`、`/courses`、`/sessions` |
| 停止 | `scripts/stop_dev.ps1` | 仅结束本次 PID 进程树，端口释放，PID 文件删除 |

## 3. 测试与构建基线

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 后端收集 | `pytest apps/api/test_backend.py -q --collect-only` | 119 tests collected |
| 后端全量 | `pytest apps/api/test_backend.py -q` | 117 passed, 2 skipped（真实模型用例按开关跳过），24.80s |
| 类型 | `npm run typecheck` | 退出码 0 |
| 构建 | `npm run build` | 退出码 0，`.next/BUILD_ID` 生成 |

## 4. 数据隔离

- `test_backend.py` 顶部强制设置临时 `DATABASE_URL`、`CHROMA_DIR`、`UPLOAD_DIR`，并清空两家供应商密钥；测试样例路径为系统临时目录下 `scholarpulse-harness-*`。
- 测试前后业务库仅由启动时的 `ensure_schema` 增量迁移，未写入测试业务记录；迁移前副本保存在 `archive/premerge-data/`。
- 开发服务默认只绑定 `127.0.0.1`，uvicorn 单 worker 启动。

## 5. 品牌与安装资源

- `apps/web/public/icon.svg`、`favicon.ico`、`manifest.webmanifest` 已齐备；`layout.tsx` 引用 `/manifest.webmanifest`、`/icon.svg`、`/favicon.ico`。
- 普通构建产物包含上述资源入口；静态导出资源在步骤 7 归档时复验。

## 6. 归档与回滚

| 路径 | 内容 |
| --- | --- |
| `archive/apps-api-premerge/` | 整合前 `apps/api` 源码与测试 |
| `archive/premerge-data/` | 迁移前业务库与 WAL/SHM |
| `archive/new-legacy/` | 历史 Vite/单文件后端（不可启动，仅供追溯） |
| `archive/ScholarPulse_full_source/` | 历史全量源码快照 |