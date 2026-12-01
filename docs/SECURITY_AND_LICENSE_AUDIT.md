# ScholarPulse（智脉笔记）工程清理、字体合规、开源许可证与安全漏洞审计报告

> 审计日期：2026-11-29  
> 审计范围：`apps/api`（Python 后端 11 模块）、`apps/web` + `packages/shared`（Next.js 15 / React 19 前端）、`apps/web/android`（Capacitor 7 原生工程）  
> 扫描工具：Python AST / `importlib.metadata`、TypeScript Compiler API、OSV.dev 实时漏洞库（PyPI + npm 全量 472 个依赖包）、静态代码安全扫描（SAST）

---

## 1. 前端无效代码清理与字体商用合规审计

### 1.1 已清理的无效前端代码（全仓库 0 引用）
经静态依赖图扫描确认以下 7 个前端模块及 1 个废弃 API 封装无任何页面或组件引用，已全部安全删除：
- `apps/web/src/components/college-portal-modal.tsx`
- `apps/web/src/components/config-banner.tsx`（已被按需页面内配置引导替代）
- `apps/web/src/components/course-terms-drawer.tsx`
- `apps/web/src/components/flashcard-review.tsx`（已被 `/review` 独立页面替代）
- `apps/web/src/components/model-required-notice.tsx`
- `apps/web/src/components/ui/undo-toast.tsx`
- `apps/web/src/lib/use-auto-draft.ts`
- `apps/web/src/lib/api.ts` 中已废弃的 `purgeDemoCourses()`（对应下线的 `DELETE /courses/demo`）

### 1.2 字体商用版权合规核验与冗余字体删减
1. **UI 界面字体栈（`apps/web/src/app/tokens.css`）**：
   - 不打包、不随安装包分发任何闭源/商用收费字体文件，也不依赖外部 Google Fonts CDN（外链数 `0`）。
   - 已移除 CSS 回退栈中的闭源商业字体名声明，统一为操作系统原生通用字体族 + 开源免费可商用字体回退栈：
     - 正文字体：`system-ui, -apple-system, BlinkMacSystemFont, "HarmonyOS Sans SC", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "Roboto", sans-serif`（SIL OFL 1.1 / Apache-2.0 / 华为免费商用字体 / OS 原生回退）。
     - 等宽字体：`ui-monospace, "Cascadia Mono", "JetBrains Mono", "Roboto Mono", "Noto Sans Mono", monospace`（SIL OFL 1.1 / Apache-2.0 / OS 原生回退）。
2. **数学公式字体（KaTeX）合规与包体瘦身（`apps/web/src/app/katex-woff2.css`）**：
   - 许可证核验：`KaTeX_*` 字体源自 Computer Modern / AMS / TeX Gyre，随 `katex` 按 **SIL OFL 1.1 + MIT** 双重开源许可分发，**可免费商用与竞赛发布**。
   - 删除冗余旧格式字体：原 `katex/dist/katex.min.css` 会在构建产物与 APK 中同时打入 20 个 `.woff2`（253.7 KB）+ 20 个旧版 `.woff`（296.0 KB）+ 20 个旧版 `.ttf`（501.6 KB），合计 **60 个字体文件 / 1,051.3 KB**。
   - 针对现代浏览器与本项目 `minSdkVersion 23`（Android 6.0+ WebView 原生支持 WOFF2），已改用纯 WOFF2 样式表 `apps/web/src/app/katex-woff2.css`，彻底移除 **40 个冗余 `.ttf` / `.woff` 字体文件**，仅保留 **20 个 `.woff2` 字体（253.7 KB）**，字体静态资源体积立减 **797.6 KB（-75.9%）**。

---

## 2. 后端废弃测试路由清理与接口安全收敛

| 原路由 / 位置 | 风险说明 | 处置结果 |
| --- | --- | --- |
| `DELETE /api/v1/courses/demo`（`routes.py`） | 遗留的旧版示例课程清理路由；当前版本为空库启动，已无前端调用 | **已彻底移除**，调用返回 `404/405` |
| `POST /api/v1/settings/clear-test-data`（`routes.py`） | 测试命名的高危破坏性接口，无二次确认参数即可清空全表 `ApiTelemetry` | **已彻底移除**，替换为需显式传参 `confirm=true` 的标准 REST 接口 `DELETE /api/v1/settings/usage`，未传 `confirm=true` 返回 `422` |
| `POST /api/v1/timetable/import/image`（`include_in_schema=False`） | 隐藏的旧版重复路由别名，前端与测试均已迁移至 `/import/image/preview` | **已彻底移除**，消除影子路由面 |
| `POST /api/v1/auth/send-code`（`auth.py`） | 未配置 SMTP 时向所有客户端回显 `debugCode`，若公网误部署存在账号接管风险 | **已加固**：默认仅允许本机回环（`127.0.0.1` / `::1` / `localhost`）或显式配置 `ALLOW_DEV_CODE_PREVIEW=1` 预览；公网/经反向代理（含 `X-Forwarded-For`）请求在未配 SMTP 时直接返回 `503` 拒绝泄露验证码 |

---

## 3. 全栈函数中文注释覆盖报告

通过 Python `ast`、TypeScript Compiler API 与 Java 方法签名解析，对全仓库生产与测试代码补齐语义化中文文档注释，覆盖率达成 **100%**，且全部通过编译校验：

| 层级 | 覆盖范围 | 新增中文注释数 | 覆盖率 | 编译校验 |
| --- | --- | --- | --- | --- |
| 后端 Python | `apps/api/*.py`（11 个平铺文件，含 `routes.py` 350 个路由与辅助函数） | `+1,157` | **100%**（1,165 / 1,165） | `py_compile -W error::SyntaxWarning` 0 告警 |
| 前端 TypeScript / TSX | `apps/web/src` + `packages/shared/src`（135 个源码文件） | `+600` | **100%**（650 / 650 顶层函数/组件） | `tsc --noEmit` 0 errors |
| Android 原生 Java | `apps/web/android/app/src/main/java`（9 个原生插件与服务类） | `+127` | **100%**（138 / 138 方法） | Android Gradle 编译兼容 |

---

## 4. 开源组件 License 合规扫描报告

本次共扫描 **472 个开源第三方依赖**（Python `.venv` 117 个 + Node.js 355 个），同时为项目自身 4 个包补充了显式 `MIT` 许可证声明（自有包 `UNKNOWN` 归零）。

### 4.1 许可证分布总览
- **Node.js 前端依赖（355 个三方包）**：`MIT`（294）、`ISC`（29）、`Apache-2.0`（12）、`BlueOak-1.0.0`（12）、`BSD-3-Clause`（2）、`BSD-2-Clause`（1）、`0BSD`（1）、`Unlicense`（1）、`CC-BY-4.0`（1）、`MPL-2.0`（1：`@vercel/og`）、`Apache-2.0 AND LGPL-3.0-or-later`（1：`@img/sharp-win32-x64`）。
- **Python 后端依赖（117 个三方包）**：绝大多数为 `MIT` / `Apache-2.0` / `BSD-3-Clause` / `ISC` / `PSF-2.0` 宽松许可；含 3 个弱 Copyleft / 双许可（`certifi` `MPL-2.0`、`orjson` `MPL-2.0 AND (Apache-2.0 OR MIT)`、`tqdm` `MPL-2.0 AND MIT`）及 **1 组强 Copyleft 风险依赖（`pymupdf` 系列）**。
- **Android / Capacitor 7 原生依赖**：`@capacitor/android` 与 7 个官方插件均为 `MIT`，`androidx.*` 为 `Apache-2.0`。

### 4.2 需重点关注的 License 项与合规处置建议

| 组件 | 许可证 | 风险等级 | 说明与合规建议 |
| --- | --- | --- | --- |
| **`pymupdf`（及 `pymupdf4llm` / `pymupdf_layout`）** | **AGPL-3.0 / 商业双许可** | **高（强网络传染 Copyleft）** | 仅用于后端 4 处 PDF 渲染与文本提取（`intelligence.py` 3 处、`routes.py` 1 处）。竞赛演示与开源发布符合 AGPL-3.0；**若未来商业闭源上线**，建议替换为纯宽松许可组合 **`pypdf`（BSD-3-Clause）+ `pypdfium2`（Apache-2.0 / BSD-3-Clause）**，或向 Artifex 采购商业授权。 |
| `@img/sharp-win32-x64` | `Apache-2.0 AND LGPL-3.0-or-later` | 低（仅开发态） | Next.js 图像优化可选原生依赖；本项目静态导出配置 `images: { unoptimized: true }`，**未打入静态站点与 Android APK**。 |
| `@vercel/og` | `MPL-2.0` | 低（仅开发态） | Next.js 传递依赖，本项目未使用 OG 服务端图片渲染，**未打入前端产物**。 |
| `certifi` / `orjson` / `tqdm` | `MPL-2.0`（后两者兼容 `MIT`/`Apache-2.0`） | 低（商用友好） | 文件级弱 Copyleft / 双许可，在未修改其上游源码的前提下商业分发完全合规。 |

---

## 5. 全栈漏洞扫描（OSV.dev CVE + SAST）与安全加固结果

### 5.1 静态代码安全扫描（SAST）与已落地加固
本次对后端 Python、前端 TS/TSX、Android Manifest 与 9 个 Java 类执行全面 SAST 扫描：
- **SQL 注入 / 命令注入 / 反序列化**：`eval`/`exec`、`subprocess(..., shell=True)`、`os.system`、`pickle.loads`、`yaml.load`、SQL f-string 拼接均检出 **0 处高危**；全部数据库查询使用 SQLAlchemy 2.0 参数化 ORM。
- **路径穿越（Path Traversal）**：媒体读取与附件存储统一经 `safe_storage_path()` + `_SAFE_ID` 正则校验，阻断 `../` 越权访问。
- **SSRF 防护（`routes.py` `/import/portal-proxy`）**：经 `_validate_portal_target_url()` 对每次请求及最多 8 跳重定向均校验禁止访问 `localhost`、内网私有网段、链路本地与云元数据地址（`169.254.169.254`）；**本轮新增 15 MB 响应体上限拦截**，防止恶意外部站点诱发内存耗尽（OOM）。
- **OWASP 安全响应头（`apps/api/main.py`）**：已在 `RequestContextMiddleware` 全接口统一注入 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy: geolocation=(), payment=()` 与 `X-Frame-Options: DENY`（仅对桌面教务内嵌 iframe 的 `/import/portal-proxy` 豁免）。
- **XSS 与外链安全（前端）**：
  - `apps/web/src/components/katex-markdown-renderer.tsx` 显式锁定 `rehypeKatex` `trust: false`（缓解 KaTeX 潜在原型链污染绕过风险）。
  - `apps/web/src/app/courseware/page.tsx` 原文件新开标签页由 `rel="noreferrer"` 加固为 `rel="noopener noreferrer"`（防 Tabnabbing）。
  - `apps/web/src/app/layout.tsx` 唯一一处 `dangerouslySetInnerHTML` 仅注入常量主题初始化脚本 `themeScript`，不含任何用户输入。
- **Android 移动端安全（`AndroidManifest.xml` & Java）**：
  - 已将 `android:allowBackup="true"` 改为 **`android:allowBackup="false"`**，防止通过 `adb backup` 导出本地账号令牌与离线学习数据库。
  - `PortalBrowserActivity.java` 遇高校自签 HTTPS 证书时弹出显式 `AlertDialog` 由用户确认，取消/关闭默认执行 `handler.cancel()`，不存在静默忽略证书校验漏洞。
  - 注：`usesCleartextTraffic="true"` 系局域网自建 HTTP 后端联调所需，正式公网 HTTPS 上线建议切换为 `network_security_config.xml` 仅对私网/调试放行明文。
- **非密码学哈希核查**：`routes.py:3988-3989` 使用 `hashlib.sha1` 仅用于满足 Anki `.apkg` 协议规范的卡片校验和 `csum` 与 10 位 `guid`，不涉及口令或安全签名；账号口令与验证码均采用加盐 PBKDF2-HMAC-SHA256 / HMAC-SHA256。

### 5.2 开源组件供应链漏洞扫描（OSV.dev 实时查询：472 个依赖包）

| 生态 / 组件 | 当前版本 | 检出漏洞编号 | 严重度 | 实际攻击面评估与处置 |
| --- | --- | --- | --- | --- |
| PyPI `chromadb` | `1.5.9` | `CVE-2026-45829`、`CVE-2026-45833`、`CVE-2026-45830`、`CVE-2026-45831` | CRITICAL / HIGH | **本地不可直接利用（已缓解）**：上述漏洞针对 ChromaDB 独立 HTTP 服务与多租户 RBAC 接口；本项目在 `apps/api/database.py:1788` 仅以进程内嵌入式 `chromadb.PersistentClient` 模式运行，**未暴露任何 Chroma 网络端口**，且按账号隔离目录。建议待官方发布 `>1.5.9` 修复版本后第一时间升级。 |
| npm `postcss` | `8.4.31` | `CVE-2026-45623`、`CVE-2026-73646`、`CVE-2026-69153`、`CVE-2026-41305` | HIGH / MODERATE | **仅开发构建期（零线上运行面）**：PostCSS 仅在本地 `next build` 编译受信任项目 CSS，不运行于浏览器或服务器处理用户输入。建议在可直连 npm 源环境通过 `overrides` 升级至 `postcss >= 8.5.23`。 |
| npm `katex` | `0.16.47` | `CVE-2026-103923`（`GHSA-238p-pmpm-9mq7`） | LOW | **已代码层缓解**：需先存在原型链污染才可能绕过 `trust`；已在 `katex-markdown-renderer.tsx` 显式锁定 `trust: false`，建议后续同步升级至 `katex >= 0.18.2`。 |
| 其余 469 个 PyPI / npm 依赖 | — | **0 条已知漏洞** | PASS | 通过 OSV.dev 批量核验。 |
