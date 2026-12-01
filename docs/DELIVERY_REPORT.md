# ScholarPulse（智脉笔记）交付验收报告

> 更新日期：2026-11-28  
> 状态图例：`实测通过` / `按开关跳过` / `环境依赖待真机`

## 1. 交付架构总览

| 层级 | 当前实现 |
| --- | --- |
| 后端 (`apps/api`) | FastAPI + SQLAlchemy 2.0 + SQLite(WAL/FTS5) + ChromaDB，严格 **11 个平铺 `.py` 文件**（`PRAGMA user_version = 14`），**198 个独立 HTTP 路由**（双挂载 `/api/v1` 与 `/api`）+ **2 条 WebSocket** |
| 共享契约 (`packages/shared`) | 统一前后端 TypeScript DTO（笔记、证据链、闪卡、主动学习、会议协作、多源报告、课表多学期、模型配置与隐私控制） |
| 前端 (`apps/web`) | Next.js 15 App Router + React 19 + Tailwind + KaTeX + React Flow + Dexie；**29 个页面**（静态导出 **32 条路径**），严格遵循 `DESIGN.md` 冷静光学层级与液态玻璃白名单，旧样式令牌残留 `0` |
| 离线能力 | Dexie 本地库：采集五态队列（`pending / syncing / needs_config / retryable / terminal`）+ 断网离线浏览近期笔记与刷到期闪卡（恢复网络自动回传评分） |
| Android (`apps/web/android`) | Capacitor 7（`com.scholarpulse.app`、`webDir = out`），含 **6 个原生 Java 类**（后台保活录音服务、通知栏快捷记疑问、系统级 `ACTION_SEND` 分享导入、本地零存密教务浏览器）及 Release 条件签名配置 |

## 2. 本轮关键交付与问题闭环（2026-11-27 ~ 2026-11-28）

1. **Android 原生后台保活与系统分享**：新增 `BackgroundRecordingService`、`BackgroundRecorderPlugin`、`ShareIntentPlugin`，课堂采集（`/capture`）与会议纪要（`/meetings`）均已复用后台保活录音；实跑 Gradle `assembleDebug` 编译通过。
2. **板书矫正、全闭环手写与离线复习**：端侧四角透视拉平 + 黑白板去反光（`/capture` 与首页「拍板书」`/agent?scene=photo` 双链路打通）；`StylusCanvas` 支持叠图批注、云同步、转公式及直连 `/sessions/{id}/region-ask` 的音频窗语境问答；支持断网看笔记与刷闪卡。
3. **主动学习与资料关联**：上线「学会了吗」隐藏提示同构变式掌握检验 + 个人薄弱点画像、课件 ↔ 课堂实录对齐与 v1→v2 页级 Diff、跨课程复习专题/项目（`/topics`）、保留公式双语对照与划词入词库。
4. **小组协作与多源报告**：上线会议纪要免登录分享协作（`/share/meeting?token=` 与 `/share/meeting/[token]` 双入口，公网地址由 `getPublicShareBase()` 生成）及多源证据实验报告/综述草稿合成（`/reports/compose`，导出 DOCX/MD）。
5. **证明树真实化 & 隐私数据自主管理**：证明树移除硬编码前提/分数并新增前端可视化视图；上线编译后自动清大音频、一键导出个人数据 ZIP、账号注销及目录物理清理、教务零存密提示。
6. **质量清零修复**：修复 `routes.py` 早八（`00:00–08:00`）跨 UTC 日界线 Autopilot 重复建课 Bug；清零全站旧样式令牌（`paper`/`ink-*`/`ember`/`indigo-soft`/`sage-soft`）；清零 Python `SyntaxWarning` 与 `fitz` 弃用告警；收敛首页快捷区为符合 `DESIGN.md` 的 4×3 中性灰/品牌蓝布局。

## 3. 门禁与实测证据（2026-11-28）

| 门禁项 | 执行命令 | 结果 | 状态 |
| --- | --- | --- | --- |
| 后端全量测试 | `.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q` | **185 passed, 2 skipped, 0 failed**（110.59s，0 Warning） | `实测通过` |
| 后端文件数与语法检查 | `apps/api/*.py` 数量、`py_compile -W error::SyntaxWarning` | `11` 文件、0 语法告警、0 `fitz` 引用 | `实测通过` |
| 前端 TypeScript 检查 | `cd apps/web; npx tsc --noEmit` | 退出码 0（0 errors） | `实测通过` |
| 课表与数学算法单测 | `npm run check:timetable`、`npm run check:math` | 全部断言通过（33 组数学向量 p95 = 2.47ms） | `实测通过` |
| 旧样式残留扫描 | 扫描 `apps/web/src` 全部 `.ts/.tsx` | 0 残留 | `实测通过` |
| Capacitor 静态导出 | `$env:CAPACITOR_BUILD="1"; npm --prefix apps/web run build` | **32/32 静态页导出成功**（含 `out/share/meeting.html`） | `实测通过` |
| Android Debug APK 编译 | JDK 21 + Android SDK + Gradle 8.11.1 `assembleDebug --offline` | **`BUILD SUCCESSFUL`**（产出 9.89 MB `app-debug.apk`） | `实测通过` |
| Playwright E2E 回归 | `audit-fixes`（5）+ `board-stylus-offline`（4）+ `active-learning`（3）+ `collab-and-reports`（2）+ `native-capabilities`（2） | **16/16 全部通过**（390px 零横向溢出、零原生 `<select>`） | `实测通过` |
| 真实云端模型集成测试 | `RUN_REAL_MODEL_TESTS=1` | 2 项按无密钥环境开关跳过 | `按开关跳过` |
| 物理真机安装联调 | `adb install` + 真机录屏/锁屏保活 | 需接入实体 Android 设备执行 | `环境依赖待真机` |

## 4. 一键复现命令

```powershell
# 1. 后端全量回归
.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q

# 2. 前端类型、算法与 Capacitor 静态导出
cd apps/web
npx tsc --noEmit
npm run check:timetable
npm run check:math
$env:CAPACITOR_BUILD = "1"; npm run build

# 3. Android Debug APK 编译（需设置 JAVA_HOME 为 JDK 21、ANDROID_HOME 为 Android SDK）
cd android
.\gradlew.bat assembleDebug

# 4. 前端核心 E2E（需已启动 8000 后端与 3000 前端）
cd ..
npx playwright test tests/e2e/audit-fixes.spec.ts tests/e2e/board-stylus-offline.spec.ts tests/e2e/active-learning.spec.ts tests/e2e/collab-and-reports.spec.ts tests/e2e/native-capabilities.spec.ts --reporter=list
```
