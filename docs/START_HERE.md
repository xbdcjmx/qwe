# ScholarPulse（智脉笔记）提交包 · 从这里开始

> 第 20 届中国大学生软件创新大赛 · AI 赋能学习生产力赛项  
> 多模态时空可验证学习引擎：让每一次课堂推导都可回溯、可纠正。  
> 最后更新：2026-12-01（应用与安装包统一命名为 **智脉笔记**，最新安装包：`artifacts/智脉笔记.apk`）

## 1. 5 分钟启动（Windows PowerShell）

```powershell
# 1) 创建 Python 虚拟环境并安装后端
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -e "apps/api[dev]"

# 2) 安装前端依赖
npm --prefix apps/web install

# 3) 可选：配置 .env（也可直接在应用「设置 → 模型配置」中热更新多服务商 API Key）
Copy-Item .env.example .env

# 4) 一键启动 API + Web
.\scripts\start_dev.ps1
```

- Web：http://127.0.0.1:3000
- API 文档：http://127.0.0.1:8000/docs
- 健康检查：http://127.0.0.1:8000/api/v1/health（`/api/health` 为兼容别名）
- 停止：`.\scripts\stop_dev.ps1`；Linux / macOS：`./scripts/start_dev.sh`

## 2. 干净初始数据与核心功能入口

本版本默认空库启动，不含示例/演示课堂数据；所有课程、课表、笔记、闪卡与会议纪要均来自真实采集与导入。

主要页面入口（36 个 App Router 页面，静态导出 39 条路径）：

1. `/`（首页）、`/search`（全局统一搜索）与 `/tools`（学习工具中心）：极简日期/周次顶栏、**断网可见离线提示与待上传队列计数条**（断网时显示「当前已离线 · 待上传 N 条」，恢复联网自动提供「立即同步」）、**一框 5 类全局统一搜索**（笔记、课件全文含命中页码、录音逐字稿含时间戳、闪卡、专业术语按类型分组直达）、情境动态卡（上课时极光 Hero **支持右上角一键「隐藏」收起为单行精简条并随时「展开」**，课余切换「今日学习脉搏」）、**每周学习周报首页速览卡**、课堂录音/会议纪要双主卡、单排 5 格自定义快捷栏（前 4 项可编辑定制 + 第 5 格固定「更多」直达 4 大场景分区工具中心，全站横向胶囊条带动态渐隐遮罩）、**首次打开全屏聚光灯漫游引导（默认跟随系统浅/深色切换白/黑面板）**（自动高亮真实界面 4 步核心入口：导入课表 → 录第一节课 → 体验 AI 整理助教 → 一框全局搜索，其余背景压暗，白天模式采用纯白面板与白色跳过胶囊、暗黑模式切换深空暗黑面板，附呼吸脉冲光环与弹跳点击动效提示，随时可顶部一键「跳过引导」、支持在「我的 → 新手引导教程」或首页空态随时重温），以及支持左滑/长按删除的最近记录流。
2. `/capture`：手机采集（Android 原生前台保活录音 + 通知栏快捷「记疑问」、拍板书四角透视拉平与黑白板去反光增强、传课件、速记、离线五态队列、关键节点原生震动触感反馈）。
3. `/session/{id}` / `/session?id=`：证据链审阅、**推导证明树**（真实前提抽取与数据驱动严谨度）、**板书/PPT 叠图手写批注**（多笔色/荧光笔/撤销/跨端同步/转公式/直连 `region-ask` 音频语境问 AI）、低置信复核、保留公式双语对照与划词入词库。
4. `/sprint`、`/notes`、`/review`、`/flashcards`、`/archive`：**期末冲刺模式（`/sprint`）**（考试倒计时、备考就绪度评分、基于真实薄弱点/闪卡/作业的逐日排程、内嵌「学会了吗」同构变式检验通过即自动打卡）、笔记检索、**复习专注番茄钟**（25/45/15 分钟预设、关联学科计时、时长自动计入 `/analytics` 学习统计与 7 天柱图）、**离线近期笔记与到期闪卡复习**（联网自动补传评分）、**闪卡与笔记互通导出**（支持一键导出 **Anki `.apkg` 牌组包**含按课程分级牌组与 MathJax 公式，及 **Obsidian Markdown 知识库 `.zip`/单课 `.md`** 含 YAML Frontmatter、课程 MOC、`[[术语/...]]` 自动双链与 `#flashcards` 间隔复习卡片）、**个人薄弱点画像**，以及**学期归档库（Archive Vault）**。
5. `/courseware`：课件仓库、**课件 ↔ 课堂实录对齐**、**v1 → v2 页级变更 Diff**、双语阅读与一键生成闪卡。
6. `/meetings` & `/share/meeting?token=`：长时研讨录音（复用 Android 后台保活录音）、AI 纪要与**免登录组员分享协作**（勾选行动项、补充批注并同步回主端）。
7. `/topics` & `/reports/compose`：**跨课程复习专题/实验项目**聚合、**多源证据合成实验报告/综述草稿**（带可点击 `[Evidence]` 溯源脚注，支持导出 DOCX / MD）。
8. `/agent`：多服务商流式 AI 助教（官方推理等级、联网检索、图片视觉解析、首页「拍板书」直通四角透视矫正流程）。
9. `/timetable` & `/timetable/import-browser`：多学期课表、本地零存密教务 WebView 导入、全天候跨 UTC 日界线幂等 Autopilot 上课。
10. `/weekly`、`/settings/usage`、`/settings/reminders`、`/workspace`、`/analytics`、`/terms`、`/report`、`/settings`：**每周学习周报（`/weekly`）**（每周一自动汇总上周录课时长、复习完成率、薄弱知识点环比变化，支持一键发到首页与离线渲染 1080×1440 高清 PNG 分享图）、**AI 用量与费用看板（`/settings/usage`）**（面向自配密钥用户，按月/7天/30天统计真实 Prompt/缓存/Output Token 消耗，基于各厂商模型公开定价与 Prompt Cache 折扣自动估算 CNY/USD 费用、月底线性预测、月度预算进度条、按模型与学习场景分布及中转站自定义单价覆盖）、**上课/截止/复习/期末倒计时/周一学习周报本地提醒与安卓 4×2 桌面小组件**、知识图谱、学习统计、专业词库、学科学习报告，以及「设置 → 隐私与数据自主管理」（编译后自动清大音频、一键导出个人数据 ZIP、彻底注销清理账号目录）。

## 3. 文件地图

| 路径 | 内容 |
| --- | --- |
| `apps/api` | FastAPI + SQLAlchemy 2.0 + SQLite(WAL/FTS5) + ChromaDB，严格 **11 个平铺 `.py` 文件**：`auth` / `config` / `database` / `gateway` / `intelligence` / `jobs_and_sync` / `main` / `math_typeset` / `routes`（顶部含 **35 分区目录索引**与阿里云 OTA 热更新接口） / `schemas` / `test_backend`（`PRAGMA user_version = 18`） |
| `apps/web` | Next.js 15 + React 19 + Tailwind + KaTeX（按需懒加载）+ React Flow（按需懒加载）+ Dexie + Capacitor 7（36 个路由页、透明玻璃桌面图标、多厂商截图 AI 导课、阿里云热更新弹窗与自动重启、首页 `170 kB` / 录音页 `220 kB` 首屏体积优化、完整浅/深色主题） |
| `apps/web/android` | Android 原生工程：10 个 Java 类（含新增 `AppUpdaterPlugin` 阿里云热更新与崩溃回滚看门狗，重构 `ScholarPulseWidgetProvider` 实时倒计时 + 独立 `↻` 后台刷新 + 浅/深色自适应 4×2 桌面小组件）与 Release `signingConfigs` |
| `artifacts/智脉笔记.apk` | 最新编译验收通过的 Android 安装包（`10.94 MB`，桌面名称 `智脉笔记`，支持后续阿里云热更新无需重发安装包） |
| `scripts/build_ota_bundle.ps1` & `scripts/publish_ota.sh` | Windows / Linux（阿里云 ECS）一键构建并发布移动端 OTA 热更新包脚本 |
| `packages/shared` | 前后端共享 TypeScript 契约 |
| `DESIGN.md` | 移动端原生质感与液态玻璃设计规范 |
| `docs/scholarpulse_backend_changes_for_frontend.md` | 11 文件架构与全量 222 HTTP + 2 WS 路由清单 |
| `docs/ANDROID.md` & `docs/android-permissions.md` | Android 原生插件、权限清单、Release 签名与构建说明 |
| `docs/DELIVERY_REPORT.md` & `docs/SUBMISSION_REPORT.md` | 最新交付验收报告与竞赛提交报告 |
| `docs/SECURITY_AND_LICENSE_AUDIT.md` | 前端死代码清理、字体商用合规、废弃路由下线、全栈中文注释覆盖、472 组件开源许可证与 OSV/SAST 漏洞审计报告 |
| `docs/DEVELOPMENT_EXECUTION_PLAN.md` | 全周期演进与执行计划记录 |

## 4. 最新实测验证结果（2026-12-01）

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 后端全量测试 | `.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q` | **197 passed, 2 skipped, 0 failed, 0 warnings**（含截图 AI 导课多厂商兼容与激活学期绑定、小组件实时 `todaySlots` 快照、阿里云热更新检查与安全下载接口全量实测） |
| 后端文件约束 & 告警 | `apps/api/*.py` 数量、`py_compile -W error::SyntaxWarning` | `11` 文件、0 语法告警、100% 中文函数注释覆盖 |
| 前端类型 & 纯算法检查 | `npx tsc --noEmit`、`check:timetable`、`check:math` | **0 errors**，全部通过 |
| Capacitor 静态导出 & 字体瘦身 | `$env:CAPACITOR_BUILD="1"; npm --prefix apps/web run build` | **39/39 静态页导出成功**；首屏 JS：`/` `170 kB`、`/capture` `220 kB` |
| Android 原生 APK 编译 | JDK 21 + Android SDK + Gradle 8.11.1 `assembleDebug` | **`BUILD SUCCESSFUL`**，产出 `artifacts/智脉笔记.apk`（`10.94 MB`，`aapt2` 验证 `application-label:'智脉笔记'`、透明自适应图标、深浅色小组件与 `AppUpdaterPlugin` 全部就绪） |
| Playwright E2E 回归 | `mobile-release-overhaul.spec.ts` + 全量回归套件 | **全量通过**（截图导课默认勾选导入、启动自动弹出热更新提示框与浅/深色视觉验收、390px 零横向溢出） |

## 5. 隐私与限制说明

- 本机未内置外部厂商 API Key，2 项真实模型集成测试按 `RUN_REAL_MODEL_TESTS=1` 开关跳过；应用内可在「设置 → 模型配置」随时热配置多服务商密钥，缺密钥时明确返回 503，绝不返回伪造 AI 结果。
- 登录账号拥有独立数据工作区目录（`data/accounts/{account_hex}/`）；用户可在「设置 → 隐私与数据自主管理」随时开启编译后自动清理原始大音频、一键打包导出全部个人数据（不含 API Key），或永久注销账号并物理清空云端账号目录。
- 教务课表导入严格遵循本地零存密承诺，教务账号密码仅在本机浏览器会话中使用，绝不上传后端。
