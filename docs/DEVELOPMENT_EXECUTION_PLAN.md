# ScholarPulse（智脉笔记）全栈优化与功能演进执行文档

> **产品定位**：面向移动终端的多模态可验证学习生产力引擎  
> **文档性质**：产品架构收敛、功能补全与工程落地执行指南（基于 2026-11-27 代码库现状）  
> **适用范围**：前端 Web / Android 原生、后端 API / AI 管线、端云协同、自动化测试与发布交付

---

## 一、总体架构思路与产品收敛目标

### 1.1 核心产品主线

ScholarPulse 以 **4D 时空证据链（会话 · 毫秒 · 幻灯片页 · 图像包围盒）** 为数据底座，以 **课表场景感知与个人知识库** 为上下文，打通大学生 **“课前准备 → 课中采集 → 课后内化 → 主动验证 → 协作产出”** 全周期的端云协同学习闭环。

### 1.2 开发演进核心原则

1. **架构收敛优先**：把现有已实现的独立功能（教务课表、沉浸上课、课堂录音、会议纪要、课件仓库、随堂作业、AI 助教、专业词库、闪卡复习、数学公式排版）统一串联到“场景感知 → 多模态采集 → 证据审阅 → 主动巩固 → 协作产出”主链路中，消除入口孤岛与模块割裂。
2. **移动终端优先**：保障手机与平板端的完整可用性——所有核心功能在移动端触手可及，长时录音、拍板书、手写批注、系统分享与离线弱网恢复均达到真机日常使用标准。
3. **可验证与零硬编码**：严禁在业务逻辑中保留硬编码结论或静态兜底分数；笔记、证明树、RAG 问答、报告生成与统计看板全部基于真实数据与可回溯证据链驱动。
4. **隐私可控与高工程质量**：教务导入坚持本地授权、零存密；音频与个人数据支持本地可控清理；前后端构建、类型检查、单元测试与端到端回归测试全部闭环通过。

### 1.3 全链路系统架构图

```mermaid
flowchart LR
    A["课前：场景自感知"] --> B["课中：移动多模态采集"]
    B --> C["课后：可验证审阅与内化"]
    C --> D["深化：主动反馈与独立验证"]
    D --> E["产出：协作研讨与溯源创作"]

    A1["原生教务导课 / 课表<br/>课程专业词库预热"] -.-> A
    B1["Android前台保活录音<br/>Sherpa声纹分人<br/>透视矫正拍板书 / 疑问打点<br/>端侧VAD + 离线队列"] -.-> B
    C1["4D时空证据链对齐<br/>低置信黄标强制复核<br/>板书叠加手写批注<br/>课件vs课堂差异对齐<br/>推导证明树可视化"] -.-> C
    D1["可验证RAG / 知识图谱<br/>带个人记忆AI助教<br/>苏格拉底 + 独立变式检验<br/>SM-2闪卡 / 薄弱点画像"] -.-> D
    E1["声纹分人会议纪要分享<br/>行动项分工追踪<br/>多源证据一键生成文档报告<br/>学科学习效能统计"] -.-> E
```

---

## 二、代码库现状审计与待解决核心问题

基于当前代码库的完整核查（后端 `147` 个 API 路由、`30` 张数据表、Sherpa-ONNX 声纹转写引擎、Android 原生教务浏览器及前端 `25+` 个页面），梳理出以下 6 类关键待优化项：

| 编号 | 问题类别 | 代码库中的具体现状 | 优先级 |
| :---: | :--- | :--- | :---: |
| **G1** | **核心功能入口断层** | `apps/web/src/app/terms/page.tsx`（专业词库）与 `apps/web/src/app/report/page.tsx`（学科学习报告）在前端存在 **0 处导航入口**；移动端 `apps/web/src/components/app-shell.tsx` 仅提供 4 个底部 Tab，导致手机端无法进入知识图谱（`/workspace`）和学习统计（`/analytics`）；首页已请求 `fetchDeviceHandoff()` 但未渲染跨端接力卡片。 | **P0** |
| **G2** | **Android 长时录音保活缺失** | `apps/web/android/app/src/main/AndroidManifest.xml` 缺少 `FOREGROUND_SERVICE` 与 `FOREGROUND_SERVICE_MICROPHONE`；`apps/web/src/app/capture/page.tsx`（L1409）在切后台或调用相机时会中断 WebView 录音，无法支撑 45–90 分钟完整课堂。 | **P0** |
| **G3** | **推导证明树存在硬编码且缺前端渲染** | `apps/api/routes.py`（L2549–2630）`session_proof_tree` 已实现接口，但 L2618 硬编码了 `assumptions=["局部凸性保持", "一阶可微"]`，L2629 硬编码 `rigor_score=0.98/0.92`，且前端仅在 `types.ts` 定义类型，尚未实现可视化视图。 | **P0** |
| **G4** | **手写批注与拍板书未形成移动端闭环** | `apps/web/src/components/stylus-canvas.tsx` 固定高度 `180px`、仅单色笔、仅存本地 IndexedDB 未同步跨端，尚未衔接后端已有的 `region-ask` / `parse_handwriting`；拍板书仅有模糊/亮度检测，缺少斜拍透视拉平与画质增强。 | **P0** |
| **G5** | **视觉样式残留与 E2E 环境未修绿** | `apps/web/src/app/page.tsx` 快捷区使用了多种高饱和彩色图标底托，与 `DESIGN.md` 第 5 节规范冲突；`correction-drawer.tsx`（31 处）、`rag-answer.tsx`（25 处）、`session-workspace.tsx`（12 处）等 9 个文件仍残留旧类名（`bg-paper`、`ink-*`、`ember`）；`test-results/.last-run.json` 存在 12 个因 Playwright 浏览器环境未安装导致的失败记录。 | **P0** |
| **G6** | **高阶学习与协作闭环待补全** | 苏格拉底推导辅导缺少提示后的“独立掌握检验”环节；课件仓库与课堂实录缺少跨源对齐、差异标注与版本演化；会议纪要缺少面向小组成员的轻量分享与多源证据报告创作流；现有文档与最新代码功能存在版本滞后。 | **P1** |

---

## 三、分阶段详细执行方案（4 大阶段 · 14 个工作包）

每个工作包（WP）均包含 **目标、涉及文件、具体开发步骤、验收标准（DoD）**，按依赖顺序依次推进。

---

### 阶段一：架构收敛、入口打通与工程基座修复（P0）

**阶段目标**：打通全站移动端可达性、统一设计体系、消除后端硬编码隐患、确保全量自动化测试与构建门禁通过。

#### WP-01：移动端信息架构重组与全功能入口打通
* **目标**：确保手机端与桌面端均可顺畅访问全部核心模块，激活已有的跨端续接数据。
* **涉及文件**：
  - [app-shell.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/app-shell.tsx)
  - [page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx)
  - [settings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/settings/page.tsx)
  - [notes/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/notes/page.tsx)
* **开发步骤**：
  1. **补齐桌面侧栏与移动端导航入口**：
     - 桌面侧栏 `secondaryNav` 补充「专业词库（`/terms`）」「随堂作业（`/homework`）」「复习推导（`/review`）」。
     - 移动端保持底部 4 Tab（`首页 / 课表 / AI 助教 / 我的`），优化首页工具区布局：核心录音卡保持「课堂录音」「会议纪要」；工具区直接暴露「今日复习」「传课件」「随堂作业」「知识图谱（`/workspace`）」「专业词库（`/terms`）」「闪卡仓库」，将「随手速记」「拍板书」收敛至顶部/悬浮快捷操作或采集页。
     - 在「我的（`/settings`）」新增 **「学习数据与统计」分组**：提供直达「学习统计与遥测（`/analytics`）」「学科学习报告（选择课程跳转 `/report/[courseId]`）」「专业词库（`/terms`）」的入口。
     - 在课程筛选区与课堂详情页顶部增加该课程对应的「专业词库」和「学科报告」快捷入口。
  2. **渲染首页「跨端接力卡（Device Handoff）」**：
     - 复用首页已请求的 `fetchDeviceHandoff()` 数据，当 `handoff?.sessionId` 存在且在最近 24 小时内更新时，渲染紧凑的跨端续接横幅：展示来源设备、课程与课堂标题、上次时间戳 `cursorMs`、待核对数量、最近转写片段 `recentTranscriptSnippet`，点击通过 `buildSessionLink(handoff.sessionId, { t, noteId })` 直接跳转定位。
* **验收标准（DoD）**：
  - 390×844 移动端视口下，无需手动输入路由即可通过界面导航进入 `/workspace`、`/terms`、`/analytics`、`/report/[courseId]` 及所有业务页。
  - 在设备 A 审阅课堂并定位到指定时间戳，设备 B 首页正确展示跨端接力卡并可一键跳转至同一进度。

#### WP-02：全站视觉体系与设计规范统一
* **目标**：严格对齐 [DESIGN.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/DESIGN.md) 的语义 Token、光学层级与深浅色模式标准，消除页面间视觉割裂。
* **涉及文件**：
  - [page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx)
  - [correction-drawer.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/correction-drawer.tsx)
  - [rag-answer.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/rag-answer.tsx)
  - [session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx)
  - [workspace/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/workspace/page.tsx)、[error-routing.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/error-routing.tsx)、[stylus-canvas.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/stylus-canvas.tsx)、[socratic-panel.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/socratic-panel.tsx)、[course-report.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/course-report.tsx)
* **开发步骤**：
  1. **收敛首页图标配色**：将 [page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx#L399-L505) 快捷入口的高饱和彩色图标底托统一为 **中性灰底（`bg-surface-muted text-fg`）+ 主品牌蓝（`bg-primary/10 text-primary`）**，仅在「课堂录音」保留语义红点/红底。
  2. **迁移全部旧版样式类名**：将上述组件中的 `border-ink-*`、`bg-paper`、`text-ink-*`、`text-ember`、`bg-indigo-soft` 全部替换为语义类 `border-stroke`、`bg-canvas/bg-surface`、`text-fg/text-fg-muted`、`text-warning`、`bg-primary/10`。
  3. **深浅色一致性与防溢出校验**：检查所有核心页面在 `390×844`、`1024×768`、`1440×900` 深浅色下的对比度、圆角规范与 `overflow-x` 情况，适配 `StylusCanvas` 在深色模式下的画布底色与笔色。
* **验收标准（DoD）**：
  - `apps/web/src` 内旧样式类名命中数为 `0`。
  - 三种视口 × 深浅色模式下无横向溢出、无高对比度缺失块。

#### WP-03：推导证明树（Proof Tree）去硬编码重构与交互视图实现
* **目标**：清除后端静态硬编码逻辑，上线可交互、可回溯原声与板书的推导证明树界面。
* **涉及文件**：
  - 后端：[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py#L2549-L2630)、[schemas.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/schemas.py)
  - 前端：新建 `apps/web/src/components/proof-tree-view.tsx`，集成至 [session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx)
* **开发步骤**：
  1. **重构 `session_proof_tree` 后端计算逻辑**：
     - 移除 `routes.py` L2618 的固定假设 `["局部凸性保持", "一阶可微"]` 与 L2629 的静态 `rigor_score`。
     - `assumptions` 改为从 `NoteBlock.content_md` 中通过规则抽取（匹配“已知/设/若/假设/前提/条件”等条件句）并结合同课程 `KnowledgeEdge` 前驱概念真实构建；无条件句则返回空数组。
     - `rigor_score` 改为真实加权计算：`0.5 * 证据覆盖率 + 0.3 * 核对或高置信占比 + 0.2 * 平均置信度`（空课堂返回 `0.0`）。
     - `ProofStep` 补充 `visual_snapshot_id`、`bbox_json`、`ppt_page_num`、`depends_on_step_ids` 字段。
  2. **开发前端证明树组件 `ProofTreeView`**：
     - 在课堂审阅页（`session-workspace.tsx`）的笔记区域增加「列表视图 | 推导证明树」切换器。
     - 按「定义/公理 → 边界条件 → 推导步 → 定理/推论」纵向连线展示，支持 KaTeX 渲染、置信状态徽标与前提标签；点击节点联动定位左侧原声播放时间并高亮板书包围盒。
* **验收标准（DoD）**：
  - 新增后端单测覆盖无公式课堂、含推导课堂、低置信未核对课堂，确保无硬编码输出。
  - 前端证明树支持移动端纵向阅读与平板/桌面左右联动回放。

#### WP-04：测试环境修复与自动化校验门禁闭环
* **目标**：恢复并跑绿后端单元测试、前端类型/构建检查与端到端回归测试。
* **涉及文件**：
  - [playwright.config.ts](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/playwright.config.ts)
  - `apps/web/tests/e2e/*.spec.ts`
  - [test_backend.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/test_backend.py)
* **开发步骤**：
  1. **修复 Playwright 浏览器启动问题**：安装对应 Chromium 可执行文件（`npx playwright install chromium`），同时在 `playwright.config.ts` 中提供环境变量切换本机 Edge（`channel: "msedge"`）的兼容配置。
  2. **回归并更新 E2E 用例**：运行 `agent.spec.ts`、`college-portal.spec.ts`、`settings-flow.spec.ts`、`responsive.spec.ts`、`a11y-dialog.spec.ts`、`phase3–7.spec.ts`，修正因 UI 重构变更的定位器断言。
  3. **后端与构建门禁校验**：跑通 `.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q`、`npm run typecheck`、`npm run build` 以及静态导出构建。
* **验收标准（DoD）**：
  - 后端单测、前端类型检查、生产构建、静态导出与全量核心 E2E 用例全部通过。

---

### 阶段二：移动终端原生能力与端云协同攻坚（P0）

**阶段目标**：补齐 Android 原生硬件协同能力，解决真实教室场景下的后台断录、资料导入繁琐、斜拍板书模糊与手写跨端割裂问题。

#### WP-05：Android 原生前台保活录音服务
* **目标**：实现手机息屏、切换应用或调用相机拍板书期间的 45–90 分钟不间断课堂录音与端侧静音过滤。
* **涉及文件**：
  - [AndroidManifest.xml](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/android/app/src/main/AndroidManifest.xml)
  - 新建 `apps/web/android/app/src/main/java/com/scholarpulse/app/ClassroomRecorderService.java`
  - 新建 `apps/web/android/app/src/main/java/com/scholarpulse/app/ClassroomRecorderPlugin.java`
  - [MainActivity.java](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/android/app/src/main/java/com/scholarpulse/app/MainActivity.java)
  - [device.ts](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/lib/device.ts)、[capture/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/capture/page.tsx)、[meetings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/meetings/page.tsx)
* **开发步骤**：
  1. **Manifest 与权限配置**：添加 `FOREGROUND_SERVICE` 与 `FOREGROUND_SERVICE_MICROPHONE` 权限，声明 `foregroundServiceType="microphone"` 的 `ClassroomRecorderService`。
  2. **原生 `AudioRecord` 采集与端侧 VAD**：
     - 启动常驻前台通知，展示课程名、实时录制时长，并提供两个通知栏快捷操作：**「记疑问」** 与 **「暂停/结束」**。
     - 后台线程以 `16kHz / 16bit / 单声道` 采集 PCM，每 8 秒计算 RMS 能量：高于阈值则写为 WAV 临时文件并通过 Capacitor Event 上报 `{ filePath, startMs, endMs, rms, skippedSilence, bytesSaved }`；低于阈值直接跳过上传并统计节省字节。
     - 点击通知栏「记疑问」时记录 `elapsedMs` 并在应用内/恢复前台时自动落库为 `DoubtMarker`。
  3. **统一设备抽象层接入**：在 `device.ts` 封装统一录音控制接口，Android 原生端调用 `ClassroomRecorderPlugin`，Web 端保持 Web Audio API 逻辑，两者统一写入 `offline-queue.ts` 五态队列上传。
* **验收标准（DoD）**：
  - Android 真机实测连续录音过程中依次执行：切出至其他应用、拍照、锁屏 5 分钟后解锁，录音不中断、时间轴连续无丢段、通知栏打点准确入库。

#### WP-06：Android 系统分享接收（Share Target）与离线端云协同增强
* **目标**：支持从微信、QQ、浏览器、文件管理器直接转发 PPT/PDF/图片/音频进入应用，并在完全断网下支持完整离线录记与复习。
* **涉及文件**：
  - [AndroidManifest.xml](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/android/app/src/main/AndroidManifest.xml)
  - [MainActivity.java](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/android/app/src/main/java/com/scholarpulse/app/MainActivity.java) & 新建 `ShareIntentPlugin.java`
  - [courseware/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/courseware/page.tsx)、[offline-queue.ts](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/lib/offline-queue.ts)、[review/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/review/page.tsx)
* **开发步骤**：
  1. **注册 Android `ACTION_SEND` 接收器**：支持 `application/pdf`、`application/vnd.ms-powerpoint`、`application/vnd.openxmlformats-officedocument.presentationml.presentation`、`image/*`、`audio/*`。收到 Intent 后通过 ContentResolver 复制文件至私有缓存目录并派发事件给前端。
  2. **前端快速归档弹窗**：收到外部文件后结合当前课表自动预选所属课程，支持一键「存入课件仓库并 AI 提炼」或「导入到当前课堂」。
  3. **离线复习与断网续传扩展**：
     - 扩展 `db.ts` 与 `offline-queue.ts`，缓存近期笔记、课件摘要及到期闪卡；新增 `flashcard-review` 离线队列类型，无网状态下支持正常刷卡评分，联网后幂等回放同步。
     - 断网录课时在顶栏清晰展示离线暂存条数与网络恢复自动同步状态。
* **验收标准（DoD）**：
  - 外部应用分享 PDF/PPTX 至 ScholarPulse 可一步入库解析。
  - 飞行模式下可完成录音、拍板书、记疑问、刷闪卡，恢复网络后队列自动清空且无重复记录。

#### WP-07：教室拍板书端侧透视矫正与画质增强
* **目标**：解决教室后排/侧排斜拍黑板或投影屏幕导致的倾斜、反光与字迹发灰问题，在上传多模态模型前完成端侧增强。
* **涉及文件**：
  - [edge-preprocess.ts](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/lib/edge-preprocess.ts)
  - 新建 `apps/web/src/components/board-crop-enhancer.tsx`
  - [capture/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/capture/page.tsx)
* **开发步骤**：
  1. **实现轻量纯 Canvas 透视拉平算法**：基于四角控制点求解 3×3 单应性矩阵（Homography），通过双线性插值重采样输出正视角矩形图，零重型第三方库依赖。
  2. **内置三档板书滤镜**：提供「原图 / 白板提亮去灰 / 黑板高对比增强」（局部对比度拉伸 + 轻量锐化），拍照确认页支持一键跳过直传或微调四角后上传。
  3. **接入端侧遥测**：将透视矫正、画质增强与上传前压缩节省的字节写入 `EdgeEvent`，自动反映到 `/analytics` 统计看板。
* **验收标准（DoD）**：
  - 端侧处理 2000px 级照片耗时 `< 400ms`；斜拍板书矫正后视觉清晰度明显提升，且不影响低端机内存稳定性。

#### WP-08：沉浸式手写批注升级、云端同步与“圈画即问”闭环
* **目标**：升级触控笔/手写体验，实现“平板叠加板书批注 → 圈画直问 AI / 转 LaTeX → 多端同步可见”。
* **涉及文件**：
  - 后端：[database.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/database.py)（新增 `InkAnnotation` 表）、[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py)（`GET/PUT /sessions/{id}/annotations` + WebSocket 广播）
  - 前端：[stylus-canvas.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/stylus-canvas.tsx)、[session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx)
* **开发步骤**：
  1. **数据模型与同步接口**：新增 `InkAnnotation` 表（`id, session_id, target_type[block|snapshot], target_id, strokes_json, version, updated_at`），笔画点坐标归一化到 `[0, 1]` 以适配不同分辨率屏幕；保存时推送 `annotation_synced` WebSocket 事件。
  2. **画布工具栏与叠加层升级**：
     - 增加 4 种笔色（墨黑/红笔/蓝笔/半透明荧光黄）、橡皮擦、撤销/重做、全屏批注弹窗。
     - 支持直接叠加在 `VisualSnapshot`（板书/PPT 图像）之上进行批注，保留压感线宽映射与 rAF 合帧渲染。
  3. **打通手写 AI 动作**：
     - **「转公式入笔记」**：导出当前手写笔迹图片调用后端已有 `parse_handwriting`，转成规范 LaTeX Markdown 写入课堂笔记。
     - **「圈画问助教」**：合成底图与手写红圈（提取圈选归一化 `bbox`），直接调用已有 `POST /sessions/{id}/region-ask`（支持 `handwriting_image_base64`），返回结合当前音频上下文的解答并支持一键存为笔记。
* **验收标准（DoD）**：
  - 平板在板书照片上叠加红笔圈画后，桌面端实时看到同等比例位置笔迹；点击「圈画问助教」准确针对圈中区域结合原声作答。

---

### 阶段三：主动学习、资料关联与协作创作闭环（P1）

**阶段目标**：补齐高价值学习闭环——让 AI 不仅能“记录与解答”，还能验证学生是否独立学会、发现跨材料差异、支持小组协作与带溯源成果创作。

#### WP-09：主动学习「独立掌握验证（Mastery Check）」与薄弱点画像
* **目标**：在苏格拉底启发式辅导之后形成“独立复现检验”闭环，量化学习理解深度并精准定位薄弱点。
* **涉及文件**：
  - 后端：[database.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/database.py)（新增 `MasteryCheck` 表）、[intelligence.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/intelligence.py)、[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py)（`POST /tutor/mastery-check/generate`、`POST /tutor/mastery-check/{id}/submit`、扩展 `GET /analytics/course/{id}/evaluation`）
  - 前端：[socratic-panel.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/socratic-panel.tsx)、[review/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/review/page.tsx)、[course-report.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/course-report.tsx)
* **开发步骤**：
  1. **后端变式检验引擎**：
     - `generate`：基于当前推导题干、学生原错误步骤（`first_error_step`、`error_type`）与已用提示等级（`hint_level_used`），生成一道 **结构同构但参数或条件微调的 1 分钟巩固变式题**。
     - `submit`：接收用户独立提交的文本/手写图答案，判定是否独立通过（`independent_pass`）、给出简明反馈并持久化记录；未通过时可选一键生成针对性 SM-2 闪卡。
  2. **前端检验流程**：在 `SocraticPanel` 展开 Hint 2/3 后出现「独立检验是否学会」按钮；进入检验模式自动折叠先前提示，完成后展示掌握状态徽标。
  3. **薄弱点画像聚合**：融合 `DoubtMarker`、低置信/高频纠错概念、SM-2 低 `ease_factor` 闪卡与 `MasteryCheck` 未通过记录，在 `/review` 与 `/report/[courseId]` 输出 **Top-5 薄弱知识点列表** 与 **独立掌握率（Independent Mastery Rate）**。
* **验收标准（DoD）**：
  - 完整跑通“提交错误推导 → 阶梯提示 → 隐藏提示独立作答变式题 → 结果写入数据库并在课程报告聚合展示”。

#### WP-10：课件与课堂实录跨源对齐、版本差异与专题项目组织
* **目标**：打通课件仓库与课堂笔记的孤岛，实现跨材料差异发现、版本追踪以及按专题/项目跨课程聚合资料。
* **涉及文件**：
  - 后端：[database.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/database.py)（`Courseware` 扩展 `version_num / parent_courseware_id / diff_summary_md`；新增 `StudyProject`、`StudyProjectItem`、`CoursewareAlignment` 表）、[intelligence.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/intelligence.py)、[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py)
  - 前端：[courseware/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/courseware/page.tsx)、[session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx)、[workspace/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/workspace/page.tsx)
* **开发步骤**：
  1. **课件 ↔ 课堂实录跨源对齐（`POST /sessions/{id}/align-courseware/{coursewareId}`）**：
     - 将课堂笔记块与关联课件的每页文本进行相似度匹配与语义比对，为每条笔记打上锚定页码及 3 类差异标记：
       - **口头补充**（课件未出现但课堂重点讲授）
       - **推导展开**（课件略过步骤，板书/口述补全）
       - **表述差异**（课件与课堂符号或条件存在差异，提示核对）
  2. **课件版本演进（v1 → v2 Diff）**：
     - 支持对已有课件上传新版本，后端按页做文本差分并调用模型提炼 `diff_summary_md`（列出新增/修改/删除的页号与要点），在课件详情中可切换查看版本变更记录。
  3. **专题 / 项目组织视图**：
     - 新增 `CRUD /projects` 接口，允许将跨课程的课堂会话、课件、会议纪要归入同一专题项目（如“期中复习专题”“课程实验项目”），并支持在 RAG 问答与 AI 助教中选择按“当前专题项目”范围检索。
* **验收标准（DoD）**：
  - 上传两版有差异的课件，自动产出准确页级变更摘要。
  - 绑定课件与课堂后，审阅页清晰标注口头补充与差异项并支持原声/PPT 页码双向跳转。

#### WP-11：小组研讨轻量协作分享与“带证据溯源”报告生成流
* **目标**：将单人会议纪要与导出能力升级为支持小组协作确认和基于多源真实证据的成果文档创作。
* **涉及文件**：
  - 后端：[database.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/database.py)（新增 `SharedResource`、`ShareComment` 表）、[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py)（`POST /share`、`GET /share/{token}`、`POST /share/{token}/comments`、`PATCH /share/{token}/action-items`、`POST /projects/{id}/draft-report`）
  - 前端：[meetings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/meetings/page.tsx)、新建 `apps/web/src/app/share/page.tsx`（兼容静态导出 `?token=`）、[workspace/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/workspace/page.tsx)
* **开发步骤**：
  1. **轻量小组协作分享页（`/share?token=...`）**：
     - 在会议纪要页或专题项目页支持生成带有效期与权限控制（仅查看 / 允许勾选行动项与留评）的分享链接，支持随时撤销链接。
     - 协作者无需安装 App，在手机/桌面浏览器打开即可查看分人讨论要点、已定事项、待确认问题，认领/勾选行动项并添加批注，变更同步回主工作区。
  2. **多源带证据溯源报告生成器（`POST /projects/{id}/draft-report`）**：
     - 支持勾选若干课堂笔记、课件摘要与小组研讨纪要，选择输出模板（实验报告 / 课程综述 / 汇报提纲）。
     - 复用已有 `verify_citations` / `repair_citations` 校验引擎，确保生成文档的每段核心结论均绑定真实 `[Evidence: 来源 / 时间戳或页码]` 引用，并支持一键导出排版规范的 **DOCX（附完整证据溯源索引表）** 与 Markdown。
* **验收标准（DoD）**：
  - 两台设备间完成“生成分享链接 → 浏览器勾选行动项并留言 → 主端刷新同步”闭环，且撤销链接后立即失效返回 404/410。
  - 生成的 DOCX 报告中全部引用均可回溯至真实数据库记录，无虚构来源。

#### WP-12：轻量双语学术学习与专业术语反哺闭环
* **目标**：支持英文教材/课件与双语课堂的上下文对照理解，并将划词沉淀的术语反哺到后续转写与笔记整理。
* **涉及文件**：
  - 后端：[routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py)（`POST /terms/explain-in-context`、`POST /courseware/{id}/bilingual`）、[intelligence.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/intelligence.py)
  - 前端：[courseware/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/courseware/page.tsx)、[session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx)、[terms/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/terms/page.tsx)
* **开发步骤**：
  1. **保留原文结构的双语对照**：对英文课件页和双语课堂转写提供「双语对照」切换开关，按段落并排展示原文与专业译文，完整保留 LaTeX 数学公式与图表引用。
  2. **划词释义一键入词库**：划选专业英文词时调用 `explain-in-context` 结合当前段落给出学科释义，点击「收录至本课词库」直接写入 `CourseTerm`（canonicalTerm + 英文别名 + 释义）。
  3. **词库命中追踪**：在转写后处理与笔记合成注入 `CourseTerm` 时准确递增 `hit_count`，在 `/terms` 页面实时展示术语反哺效果。
* **验收标准（DoD）**：
  - 英文 PDF 课件开启双语对照后公式无错乱；划词入词库后再次整理同课程转写，对应词条 `hit_count` 正确累加。

---

### 阶段四：隐私合规、工程发布与文档同步（P0）

**阶段目标**：完善隐私安全与数据控制能力、构建可稳定分发的正式版移动端安装包与云端环境、同步所有技术与实证文档。

#### WP-13：隐私合规加固、数据自主控制与正式版发布打包
* **目标**：确保教务导入、录音处理、多账号数据隔离与客户端发布达到可公开分发的工程标准。
* **涉及文件**：
  - [timetable/import-browser/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/timetable/import-browser/page.tsx)
  - [settings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/settings/page.tsx)
  - [apps/web/android/app/build.gradle](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/android/app/build.gradle)
  - [scripts/build_android.ps1](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/scripts/build_android.ps1)
* **开发步骤**：
  1. **隐私透明与数据自主控制**：
     - 教务导入页首次使用展示清晰的本地化说明（账号密码仅在本地 WebView 登录，不经过后端、不落盘，支持 ICS/CSV/截图离线替代导入）。
     - 设置页新增「隐私与存储管理」：支持“编译完成后自动清理原始大音频仅保留结构化笔记与证据片段”、一键导出个人全部数据（ZIP/JSON+MD）、一键注销账号并物理清理对应 `data/accounts/{id}` 目录。
  2. **正式签名 Release APK 与云端部署适配**：
     - 在 `build.gradle` 中配置基于环境变量的正式 Release 签名（密钥文件与口令绝不入库）。
     - 支持 App 首次启动默认连接配置的 HTTPS 服务端地址，同时在设置页保留「自定义/自托管服务器地址」切换入口与连通性检测。
* **验收标准（DoD）**：
  - 成功产出已签名 Release APK 并在 Android 真机全新安装运行，连接 HTTPS 服务端全链路可用，安全扫描无任何硬编码密钥泄露。

#### WP-14：真实学科数据验证与全套技术文档同步
* **目标**：消除文档与代码的脱节，沉淀真实课堂环境下的系统性能与学习效能实测基线。
* **涉及文件**：
  - 更新 [README-源代码说明.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/README-源代码说明.md)
  - 更新 [docs/ANDROID.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/docs/ANDROID.md)
  - 更新 [docs/SUBMISSION_REPORT.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/docs/SUBMISSION_REPORT.md) / [docs/DELIVERY_REPORT.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/docs/DELIVERY_REPORT.md)
  - 新建 `docs/REAL_WORLD_BENCHMARK.md`
* **开发步骤**：
  1. **真实课堂全链路验证**：选取理工推导类与专业研讨/双语类两类真实课程素材，完整走通“教务导课 → 沉浸录音与拍板书 → 证据链审阅与证明树 → 课件对齐 → 苏格拉底 + 独立变式检验 → 会议纪要与溯源报告导出”。
  2. **真实指标采集与归档**：基于 `/analytics` 与 `/report/[courseId]` 导出真实数据库聚合指标（证据覆盖率、低置信召回率、纠错前后质量变化、端侧 VAD 带宽节省率、跨端同步 P50/P95 时延、Android 长时录音稳定性、独立变式题通过率）。
  3. **同步更新全套文档**：删除旧文档中已过时的“未构建 APK / 合成样本 / 无真实验证”等历史描述，保持架构图、API 列表、构建命令与当前源码 100% 一致。
* **验收标准（DoD）**：
  - 仓库文档与最新代码完全同步，所有启动/构建/测试/打包命令在干净环境下一次复现通过。

---

## 四、模块依赖关系与推荐执行顺序

```mermaid
flowchart TD
    WP01["WP-01 入口打通与接力卡"] --> WP02["WP-02 全站视觉统一"]
    WP03["WP-03 证明树去硬编码与UI"] --> WP04["WP-04 测试门禁修绿"]
    WP02 --> WP04

    WP04 --> WP05["WP-05 Android前台录音保活"]
    WP04 --> WP06["WP-06 系统分享接收与离线增强"]
    WP04 --> WP07["WP-07 拍板书透视矫正增强"]
    WP04 --> WP08["WP-08 手写升级与云端同步"]

    WP08 --> WP09["WP-09 独立掌握验证与薄弱画像"]
    WP06 --> WP10["WP-10 课件差异对齐与项目视图"]
    WP10 --> WP11["WP-11 研讨分享与溯源报告"]
    WP01 --> WP12["WP-12 双语对照与词库反哺"]

    WP05 --> WP13["WP-13 合规加固与Release打包"]
    WP09 --> WP14["WP-14 真实学科验证与文档同步"]
    WP11 --> WP14
    WP12 --> WP14
    WP13 --> WP14
```

* **并行建议**：阶段一 `WP-01`、`WP-02`、`WP-03` 可同步推进，完成后以 `WP-04` 作为第一道质量门禁；进入阶段二后，Android 原生改造（`WP-05`、`WP-06`）与前端/全栈改造（`WP-07`、`WP-08`）可双线并行；阶段三 4 个能力闭环解耦度高，可按需逐个合入并持续回归。

---

## 五、总执行检查清单（Master Checklist）

### 阶段一：架构收敛与基座修复
- [ ] `WP-01` 补全移动端访问 `/workspace`、`/terms`、`/analytics`、`/report/[courseId]` 的导航入口
- [ ] `WP-01` 首页上线「跨端接力卡（`DeviceHandoff`）」并验证跨端进度续接
- [ ] `WP-02` 收敛首页图标配色，全站清零旧样式类名（`bg-paper`、`border-ink-*`、`text-ink-*`、`ember`）
- [ ] `WP-03` 清除 `session_proof_tree` 硬编码假设与分数，上线交互式推导证明树组件
- [ ] `WP-04` 修复 Playwright 浏览器环境，跑绿后端 `pytest`、前端 `typecheck` / `build` / 静态导出与 E2E

### 阶段二：移动终端原生能力与端云协同
- [ ] `WP-05` 实现 Android 原生前台录音保活服务（`FOREGROUND_SERVICE_MICROPHONE`）与通知栏快捷打点
- [ ] `WP-06` 实现 Android `ACTION_SEND` 系统分享接收课件，扩展离线复习同步队列
- [ ] `WP-07` 上线端侧拍板书透视拉平与黑白板画质增强，指标接入 `EdgeEvent`
- [ ] `WP-08` 升级 `StylusCanvas`（叠加板书/多笔色/撤销/云端跨端同步/转公式/圈画直问 `region-ask`）

### 阶段三：高阶学习与协作闭环
- [ ] `WP-09` 实现苏格拉底后置「独立掌握验证（Mastery Check）」与个人薄弱点画像
- [ ] `WP-10` 实现课件 ↔ 课堂差异对齐（口头补充/推导展开/差异核对）、课件版本 Diff 与专题项目组织
- [ ] `WP-11` 上线会议纪要轻量分享协作页（`/share`）与多源证据一键生成带溯源 DOCX/MD 报告
- [ ] `WP-12` 上线轻量双语对照模式与划词一键沉淀至专业词库并统计反哺命中

### 阶段四：隐私合规、发布与文档同步
- [ ] `WP-13` 完成教务本地零存密说明、音频清理与数据导出/注销、HTTPS 服务端适配与正式签名 Release APK
- [ ] `WP-14` 完成真实课堂全链路验证与指标归档，全面同步代码仓库文档
