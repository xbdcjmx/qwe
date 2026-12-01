# ScholarPulse（智脉笔记）竞赛提交报告

> 第 20 届中国大学生软件创新大赛 · AI 赋能学习生产力赛项  
> 多模态时空可验证学习引擎：让每一次课堂推导都可回溯、可纠正。  
> 更新日期：2026-11-28

---

## 1. 作品概述

ScholarPulse（智脉笔记）围绕高校 45–90 分钟真实课堂与小组研讨场景，构建从**端侧采集 → 4D 时空证据链编译 → 人机复核纠错 → 主动掌握检验 → 跨课组织与多源报告产出**的完整可验证 AI 学习闭环：

- **4D 时空可验证证据链**：每条 `NoteBlock` 绑定 `EvidenceLink`（课堂 · 毫秒区间 · 幻灯片页码 · 归一化图像包围盒），低置信内容自动标记待复核；可验证 RAG 与多源合成报告均生成可点击 `[Evidence]` 溯源引文。
- **推导证明树（Proof Tree）**：后端实时抽取笔记真实前提/假设条件并按置信度、复核率、证据覆盖率动态计算严谨度 `rigor_score`，前端在课堂工作台可视化呈现证明脉络与一键回听。
- **端侧增强与手写闭环**：拍板书内置端侧四角透视拉平与黑白板去反光增强（课堂采集与首页 AI 拍板书均已串联）；全闭环 `StylusCanvas` 支持叠图批注、多笔色/荧光笔/撤销、云端跨端同步、一键转公式以及直连 `/sessions/{id}/region-ask` 的音频时间窗语境问答。
- **主动学习与资料关联**：苏格拉底辅导后衔接「学会了吗」隐藏提示同构变式题检验与个人薄弱点画像；支持课件 ↔ 课堂实录自动对齐与 v1→v2 页级 Diff、跨课程复习专题/实验项目聚合、保留公式的双语对照与一键沉淀专业词库。
- **协作、离线与 Android 原生能力**：小组会议纪要支持免登录分享链接协同勾选行动项与批注回写；支持多源证据一键合成带溯源脚注的实验报告/综述草稿（导出 DOCX/MD）；断网状态下支持本地浏览近期笔记与刷到期闪卡（联网自动同步）；Android 原生提供前台保活录音（课堂与会议通用）、通知栏常驻计时与快捷「记疑问」、以及 `ACTION_SEND` 系统级分享直导。

---

## 2. 系统架构（2026-11-28 现状）

```text
apps/web (Next.js 15 + React 19 + Tailwind + KaTeX + React Flow + Dexie + Capacitor 7)
  ├── 29 个 App Router 页面（Capacitor 静态导出 32 条静态路径）
  ├── Android 原生层（6 个 Java 类）：
  │     BackgroundRecordingService / BackgroundRecorderPlugin / ShareIntentPlugin
  │     PortalBrowserPlugin / PortalBrowserActivity / MainActivity
  │
  │  REST /api/v1/* (198 路由，兼容 /api/*)     WebSocket /ws/asr/{id}, /ws/sync/{user}
  ▼
apps/api (FastAPI + SQLAlchemy 2.0 + SQLite WAL/FTS5 + ChromaDB · 严格 11 个平铺 .py 模块)
  ├── auth.py / config.py / database.py (PRAGMA user_version = 14) / schemas.py
  ├── gateway.py (多服务商 LLM/VLM/ASR 路由 · 官方推理等级 · 本地优先 Sherpa/Whisper)
  ├── intelligence.py (4D 对齐 · 可验证 RAG · 主动学习 · 双语对照 · 多源报告 · PyMuPDF)
  ├── jobs_and_sync.py (异步任务队与重试 · SyncHub 跨端同步)
  ├── math_typeset.py (公式规范化与 DOCX/MD 排版)
  ├── routes.py (27 业务子路由 + WS) / main.py / test_backend.py (187 项测试)
  └── 独立账号工作区：data/accounts/{account_hex}/ (SQLite + Storage + ChromaDB)
```

全量 198 个 HTTP + 2 条 WebSocket 路由明细见 [scholarpulse_backend_changes_for_frontend.md](./scholarpulse_backend_changes_for_frontend.md)。

---

## 3. 隐私、安全与数据自主权

1. **账号级目录隔离**：每个登录账号拥有独立 SQLite 数据库、媒体目录与 Chroma 向量库，不跨账号混用。
2. **隐私与数据自主管理（`/settings`）**：
   - 支持开启「编译后自动清理原始大音频」，保留逐字稿与笔记块同时自动释放音频空间，并可随时一键手动清理；
   - 支持一键导出全部个人数据 ZIP（涵盖课程、笔记、音频转写、闪卡、词库、专题、会议、多源报告与课表，严格排除 API Key）；
   - 支持永久注销账号（`DELETE /api/v1/auth/account`），吊销全部会话与分享链接，并物理清理云端账号目录及本机 IndexedDB 缓存。
3. **教务零存密导入**：`/timetable/import-browser` 明确公示并执行本地零存密承诺，教务凭据仅在本机 WebView 会话使用，不上传云端。
4. **Release 安全签名**：`apps/web/android/app/build.gradle` 已配置条件式 `signingConfigs.release`，私钥文件与口令完全通过本地 `keystore.properties` 或环境变量注入，不入代码库。

---

## 4. 自动化与构建验证结果（2026-11-28）

| 验证维度 | 执行命令 / 范围 | 实测结果 |
| --- | --- | --- |
| 后端全量回归 | `.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q` | **185 passed, 2 skipped, 0 failed**（0 Warning） |
| 后端架构约束 | `apps/api/*.py` 数量、`py_compile -W error::SyntaxWarning`、`fitz` 扫描 | **11 文件**、0 语法告警、0 `fitz` 残留 |
| 前端类型与核心算法 | `tsc --noEmit`、`check:timetable`、`check:math` | **0 errors**，33 组数学规范化与课表纯算法全通过 |
| 视觉规范一致性 | 旧兼容类名（`paper`/`ink-*`/`ember`/`indigo-soft`/`sage-soft`）扫描 + `DESIGN.md` | **0 残留**，首页 4×3 中性灰/品牌蓝布局对齐 `DESIGN.md` |
| Capacitor 静态导出 | `$env:CAPACITOR_BUILD="1"; npm --prefix apps/web run build` | **32/32 静态页导出成功**（含 `/share/meeting` 静态与动态页） |
| Android 原生编译 | JDK 21 + Android SDK + Gradle 8.11.1 `assembleDebug` | **`BUILD SUCCESSFUL`**（6 个 Java 类编译通过，产出 9.89 MB `app-debug.apk`） |
| Playwright 端到端测试 | `audit-fixes`、`board-stylus-offline`、`active-learning`、`collab-and-reports`、`native-capabilities` | **16/16 全部通过**（390px 零横向溢出、零原生 `<select>`） |

> 注：2 项真实模型集成测试需用户提供 `DEEPSEEK_API_KEY` / `DASHSCOPE_API_KEY` 并设置 `RUN_REAL_MODEL_TESTS=1` 运行；生产路由无任何假数据兜底，缺密钥时明确返回 503。
