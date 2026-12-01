# ScholarPulse（智脉笔记）后端架构与全量 API 路由清单

> 更新日期：2026-11-28  
> **后端架构**：`apps/api/` 严格保持 **11 个平铺 `.py` 文件**（10 个生产模块 + `test_backend.py`，`PRAGMA user_version = 17`），SQLite (WAL) + FTS5 (`trigram`) + ChromaDB，支持按登录账号隔离独立工作区目录（`data/accounts/{account_hex}/`）。  
> **路由规模**：**222 个独立 HTTP 路由**（双挂载于 `/api/v1/*` 与 `/api/*` 兼容前缀，共 444 条 HTTP 映射）+ **2 条 WebSocket 路由**（`/ws/asr/{session_id}`、`/ws/sync/{user_id}`）。

---

## 一、11 个平铺模块职责一览

| 文件 | 核心职责 |
| --- | --- |
| `config.py` | 环境变量与运行时热更新配置、存储路径安全校验、媒体魔数校验（含 `.wav/.mp3/.m4a/.ogg/.webm/.opus/.aac`）、多服务商目录预设 |
| `database.py` | 全量 SQLAlchemy ORM 模型、SQLite WAL/外键 pragma、自动迁移（`user_version = 17`，含 `weekly_digests` 每周学习周报表、`exam_sprints` 期末冲刺表与归档列）、笔记/音频双 FTS5 `trigram` 触发器、账号工作区生命周期管理（`prepare_account_workspace` / `dispose_account_workspace`）、ChromaDB 持久化客户端 |
| `auth.py` | 邮箱/账号注册登录、验证码（SMTP/本地预览）、Token/MediaToken 会话、跨工作区会议分享索引 `ShareLinkIndex`、`AccountMiddleware`、`DELETE /auth/account` 账号注销与工作区目录彻底清理 |
| `schemas.py` | 全部请求/响应 Pydantic `ApiModel`（统一 `camelCase` 别名）与共享错误契约 |
| `gateway.py` | 多提供商 LLM/VLM/ASR/Embedding/Rerank 统一网关、各官方模型推理等级适配、本地优先 ASR（Sherpa-ONNX / faster-whisper / DashScope）与多模态视觉解析 |
| `jobs_and_sync.py` | 后台异步任务队列（PDF 逐页解析、长录音转写、异步编译）、任务重试与 SSE 事件流、`SyncHub` 跨端 WebSocket 广播 |
| `intelligence.py` | 4D 时空对齐编译、可验证 RAG 与苏格拉底辅导、「学会了吗」同构变式掌握检验、个人薄弱点画像、课件↔课堂实录对齐与 v1→v2 页级 Diff、保留公式双语对照翻译、多源证据报告合成（DOCX/MD）、SM-2 闪卡、课表三层解析器与 AI 助教流式执行（已全面采用 `import pymupdf`） |
| `math_typeset.py` | 公式规范化与 Markdown / DOCX 数学排版管线 |
| `routes.py` | 30 个业务子路由 + `ws_router` 装配（含动态前提提取与数据驱动 `rigor_score` 的证明树、隐私自动清音频/全量 ZIP 导出、归档库、上课/截止本地提醒与安卓小组件 Feed、期末冲刺引擎、每周学习周报、全局 5 类统一搜索、会议分享协作、跨课专题、手写批注云同步等） |
| `main.py` | FastAPI 应用工厂、CORS（含 `https://localhost`）、`AccountMiddleware`、统一问题体异常处理与双前缀挂载 |
| `test_backend.py` | 全量 192 项后端自动化测试（覆盖契约、幂等、并发、课表、RAG、主动学习、Anki `.apkg` & Obsidian 知识库导出、每周学习周报、全局统一 5 类搜索、归档库、提醒与小组件 Feed、期末冲刺引擎、协作报告、证明树、隐私导出与账号注销） |

---

## 二、全量 API 路由清单（统一前缀 `/api/v1`，兼容 `/api`）

### 1. 健康检查与状态 `health_router` (2)
- `GET /health`
- `GET /config/status`

### 2. 认证与账号自主管理 `auth_router` (10)
- `POST /auth/send-code`
- `POST /auth/register`
- `POST /auth/login`
- `POST /auth/login-code`
- `POST /auth/reset-password`
- `GET /auth/me`
- `GET /auth/profile`
- `PUT /auth/profile`
- `POST /auth/logout`
- `DELETE /auth/account`（永久注销账号、撤销令牌并物理清除账号独立工作区目录）

### 3. 模型、服务商与隐私设置 `settings_router` (14)
- `GET /settings/models`
- `PUT /settings/models`
- `POST /settings/models/test`
- `GET /settings/privacy`（原始音频计数、体积及自动清理开关状态）
- `PUT /settings/privacy`（切换「编译后自动清理原始大音频」）
- `POST /settings/privacy/clean-audio`（立即清理已编译课堂的原始大音频，保留转写文本与笔记）
- `GET /settings/privacy/export-all`（一键导出全部个人数据 ZIP，不含 API Key）
- `GET /settings/providers`
- `POST /settings/providers`
- `PUT /settings/providers/{provider_id}`
- `DELETE /settings/providers/{provider_id}`
- `POST /settings/providers/{provider_id}/test`
- `GET /settings/usage`
- `POST /settings/clear-test-data`

### 4. 课程与专业词库 `course_router` (11)
- `POST /courses`
- `GET /courses`（默认排除已归档课程，支持 `?includeArchived=true`）
- `DELETE /courses/demo`
- `GET /courses/{course_id}`
- `PATCH /courses/{course_id}`
- `DELETE /courses/{course_id}`
- `POST /courses/{course_id}/archive`（单门课程移入归档库）
- `POST /courses/{course_id}/restore`（单门课程还原至当期工作区）
- `GET /courses/{course_id}/terms`
- `POST /courses/{course_id}/terms`
- `DELETE /courses/{course_id}/terms/{term_id}`

### 5. 课堂会话、音频、快照、手写批注与圈画问 AI `session_router` (27)
- `POST /sessions`
- `GET /sessions`
- `GET /sessions/{session_id}`
- `PATCH /sessions/{session_id}`
- `DELETE /sessions/{session_id}`
- `DELETE /sessions/{session_id}/audio-segments`
- `POST /sessions/{session_id}/audio/merge`
- `POST /sessions/{session_id}/audio/retranscribe`
- `PATCH /sessions/{session_id}/speakers/rename`
- `DELETE /sessions/{session_id}/audio-segments/{segment_id}`
- `DELETE /sessions/{session_id}/snapshots/{snapshot_id}`
- `GET /sessions/{session_id}/jobs`
- `POST /sessions/{session_id}/audio-chunk`
- `POST /sessions/{session_id}/audio-chunk/async`
- `POST /sessions/{session_id}/transcript-ingest`
- `POST /sessions/{session_id}/snapshot`
- `POST /sessions/{session_id}/ppt-upload`
- `POST /sessions/{session_id}/ppt-upload/async`
- `POST /sessions/{session_id}/doubt-marker`
- `GET /sessions/{session_id}/doubt-markers`
- `POST /sessions/{session_id}/live-summary/stream`
- `GET /sessions/{session_id}/review-queue`
- `POST /sessions/{session_id}/region-ask`（结合当堂音频时间窗与手写圈画 `bbox` 的语境化问答）
- `GET /sessions/{session_id}/annotations`
- `GET /sessions/{session_id}/annotations/{target_id:path}`
- `PUT /sessions/{session_id}/annotations/{target_id:path}`
- `DELETE /sessions/{session_id}/annotations/{target_id:path}`

### 6. 笔记编译、证明树、纠错与审计 `notes_router` (15)
- `POST /sessions/{session_id}/compile`（支持同步/异步；开启隐私开关时编译后自动清理原始大音频）
- `POST /sessions/{session_id}/decompose`
- `GET /sessions/{session_id}/detail`
- `GET /sessions/{session_id}/proof-tree`（真实前提抽取与数据驱动 `rigor_score`）
- `GET /notes/{block_id}`
- `PATCH /notes/{block_id}`
- `POST /notes/{block_id}/audit`
- `GET /notes/{block_id}/audit`
- `POST /sessions/{session_id}/audit`
- `POST /sessions/{session_id}/notes`
- `POST /notes/from-agent`
- `POST /sessions/{session_id}/quick-note`
- `DELETE /notes/{block_id}`
- `PATCH /doubt-markers/{marker_id}`
- `DELETE /doubt-markers/{marker_id}`

### 7. 课堂互动与作业看板 `classroom_router` (7)
- `POST /sessions/{session_id}/events`
- `GET /sessions/{session_id}/events`
- `GET /homework`
- `POST /sessions/{session_id}/classroom-extract`
- `POST /events/{event_id}/answer`
- `PATCH /events/{event_id}`
- `DELETE /events/{event_id}`

### 8. 课件仓库、实录对齐与版本 Diff `courseware_router` (10)
- `GET /courseware`
- `POST /courseware`
- `GET /courseware/{courseware_id}`
- `PATCH /courseware/{courseware_id}`
- `POST /courseware/{courseware_id}/analyze`
- `POST /courseware/{courseware_id}/flashcards/generate`
- `DELETE /courseware/{courseware_id}`
- `POST /courseware/{courseware_id}/align-session`
- `POST /courseware/{courseware_id}/versions`
- `GET /courseware/{courseware_id}/diff`

### 9. 会议纪要与小组分享协作 `meeting_router` (10) + `share_router` (3)
- `GET /meetings/{session_id}/minutes`
- `POST /meetings/{session_id}/minutes/generate`
- `PUT /meetings/{session_id}/minutes`
- `GET /meetings/{session_id}/collab`
- `POST /meetings/{session_id}/share`
- `DELETE /meetings/{session_id}/share`
- `POST /meetings/{session_id}/actions`
- `PATCH /meetings/{session_id}/actions/{action_id}`
- `DELETE /meetings/{session_id}/actions/{action_id}`
- `POST /meetings/{session_id}/comments`
- `GET /share/meetings/{share_token}`（免登录访客协作查看）
- `PATCH /share/meetings/{share_token}/actions/{action_id}`（免登录勾选行动项并同步回主端）
- `POST /share/meetings/{share_token}/comments`（免登录补充批注并同步回主端）

### 10. 多源证据报告合成 `reports_router` (8) + 单课导出 `export_router` (2)
- `GET /reports/sources`
- `GET /reports`
- `POST /reports/generate`
- `GET /reports/{report_id}`
- `PATCH /reports/{report_id}`
- `DELETE /reports/{report_id}`
- `GET /reports/{report_id}.md`
- `GET /reports/{report_id}.docx`
- `GET /export/{session_id}.md`
- `GET /export/{session_id}.docx`

### 11. 跨课复习专题 / 实验项目 `topics_router` (8)
- `GET /topics/candidates`
- `GET /topics`
- `POST /topics`
- `GET /topics/{topic_id}`
- `PATCH /topics/{topic_id}`
- `DELETE /topics/{topic_id}`
- `POST /topics/{topic_id}/items`
- `DELETE /topics/{topic_id}/items/{topic_item_id}`

### 12. 主动学习：RAG、苏格拉底、「学会了吗」掌握检验、双语对照与 AI 助教
- `rag_router` (2): `POST /rag/query`、`POST /rag/query/stream`
- `tutor_router` (5): `POST /tutor/socratic`、`POST /tutor/socratic/stream`、`POST /tutor/mastery/generate`、`POST /tutor/mastery/{check_id}/submit`、`GET /tutor/mastery/history`
- `bilingual_router` (2): `POST /bilingual/translate`、`POST /bilingual/define-term`
- `agent_router` (5): `POST /agent/attachments`、`POST /agent/chat/stream`、`GET /agent/memories`、`POST /agent/memories`、`DELETE /agent/memories/{memory_id}`

### 13. 闪卡、检索、知识图谱与学习统计
- `flashcards_router` (6): `POST /sessions/{session_id}/flashcards/generate`、`GET /flashcards`、`POST /flashcards/from-agent`、`GET /flashcards/{card_id}`、`POST /flashcards/{card_id}/review`、`DELETE /flashcards/{card_id}`
- `search_router` (3): `GET /search`、`GET /search/audio`、`GET /search/unified`（一框同时检索课堂笔记、课件全文含页码定位、录音逐字稿含时间戳、知识闪卡、专业术语，按类型分组并支持课程与归档过滤）
- `graph_router` (3): `GET /graph`、`GET /graph/concepts/{concept}`、`POST /graph/extract`
- `analytics_router` (3): `GET /analytics`、`GET /analytics/course/{course_id}/evaluation`、`GET /analytics/weakness-profile`

### 14. 课表、多学期、院校适配器与教务导入
- `timetable_router` (17): `GET/PUT /timetable/config`、`GET /timetable/week`、`GET /timetable/current`、`POST /timetable/slots`、`PATCH/DELETE /timetable/slots/{slot_id}`、`POST /timetable/import/{batch,csv,ics,image/preview,image,image/confirm,html/preview,html}`、`GET /timetable/export/ics`、`POST /timetable/autopilot/start`（已修复 00:00–08:00 跨 UTC 日界线续接幂等）
- `semesters_router` (13): `GET/POST /semesters`、`GET/PATCH/DELETE /semesters/{semester_id}`、`PATCH /semesters/{semester_id}/config`、`POST /semesters/{semester_id}/archive`（整学期归档，自动跳过跨活跃学期在修课程）、`POST /semesters/{semester_id}/restore`、`GET/POST /semesters/{semester_id}/courses`、`PATCH/DELETE /semesters/{semester_id}/courses/{slot_id}`、`POST /semesters/{semester_id}/courses/import`
- `archive_router` (2): `GET /archive/vault`（归档库概览、按学期分组与当期待归档候选）、`GET /archive/courses/{course_id}`（归档课程历史课堂/课件/闪卡/作业/词库深度浏览）
- `schools_router` (6): `GET/POST /schools`、`GET/POST /schools/{school_id}/systems`、`PATCH/DELETE /schools/{school_id}/systems/{system_id}`
- `adapters_router` (4): `GET/POST /adapters`、`GET/PUT /adapters/{adapter_id}`
- `import_router` (2): `POST /import/parse`、`POST /feedback/url-error`

### 15. 异步任务、多端续接与实时流
- `jobs_router` (3): `POST /jobs/{job_id}/retry`、`GET /jobs/{job_id}`、`GET /jobs/{job_id}/events`
- `sync_router` (2): `GET /sync/handoff`、`PUT /sync/handoff`
- `ws_router` (2): `WEBSOCKET /ws/asr/{session_id}`、`WEBSOCKET /ws/sync/{user_id}`

### 16. 本地提醒、桌面小组件 Feed、期末冲刺与每周学习周报
- `reminders_router` (3): `GET /settings/reminders`、`PUT /settings/reminders`、`GET /reminders/feed`（聚合 7 天内课前提醒、作业截止提醒、每日复习提醒、期末冲刺倒计时提醒、周一学习周报提醒与安卓 4×2 桌面小组件实时快照）
- `sprint_router` (6): `GET /sprints`、`POST /sprints`、`GET /sprints/{sprint_id}`、`PATCH /sprints/{sprint_id}/tasks/{task_id}`、`POST /sprints/{sprint_id}/regenerate`（重排时完整保留已打卡任务）、`DELETE /sprints/{sprint_id}`
- `weekly_router` (4): `GET /weekly-reports/current`（按周一自动生成上周周报或实时预览本周，返回录课时长、复习完成率、薄弱知识点环比变化与 7 日节律）、`GET /weekly-reports`、`POST /weekly-reports/generate`、`PATCH /weekly-reports/{report_id}/home`（控制是否发到首页展示或关闭）
