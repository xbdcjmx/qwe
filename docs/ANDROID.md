# 智脉笔记 Android（Capacitor 7）原生能力、阿里云热更新与构建指南

> 更新日期：2026-12-01（应用与安装包统一命名为 **智脉笔记**，产物：`artifacts/智脉笔记.apk`）

## 1. 工程与原生能力清单

| 项目 | 路径 / 配置 | 说明 |
| --- | --- | --- |
| 应用名称与图标 | `res/values/strings.xml` / `mipmap-anydpi-v26/ic_launcher*.xml` / `mipmap-*` | 应用名与桌面名称统一为 **智脉笔记**；采用透明背景流体玻璃笔记脉冲图标（全分辨率 + Adaptive Icon + Android 13 Material You 单色主题图标） |
| Capacitor 平台 | `apps/web/capacitor.config.ts` / `apps/web/android` | Capacitor 7，`appId = com.scholarpulse.app`，`appName = 智脉笔记`，`webDir = out`，`androidScheme = https` |
| 主入口 Activity | `MainActivity.java` | 启动前执行热更新目录准备与崩溃自动回滚看门狗，注册全部 5 个自定义原生插件 |
| **阿里云自托管热更新** | `AppUpdaterPlugin.java` + `src/lib/ota-updater.ts` + `src/components/ota-update-modal.tsx` | 启动自动检查阿里云后端 `/api/v1/app/update/check`，发现新版自动弹窗，下载后校验 SHA-256、安全防 Zip Slip 解压、切换 Capacitor `serverBasePath` 并自动重启应用；内置两次启动失败自动回滚看门狗 |
| **安卓 4×2 桌面小组件** | `ScholarPulseWidgetProvider.java` + `StudyReminderWidgetPlugin.java` + `res/layout/widget_scholarpulse.xml` | 本地实时重算今日上课状态与倒计时（离线不过期）、右上角独立 `↻` 按钮后台直连刷新（`goAsync`）、浅色/深色系统自适应、Android 12+ 实时预览图、四格均衡入口（待复习 / 待交作业 / 去录课 / 看课表）独立深链直达 |
| 后台保活录音服务 | `BackgroundRecordingService.java` + `BackgroundRecorderPlugin.java` | Android 前台 `microphone` 服务 + `PARTIAL_WAKE_LOCK` + 常驻计时通知栏 + 快捷「记疑问」与「停止录音」 |
| 系统级分享直导 | `ShareIntentPlugin.java` | 接收微信/QQ/浏览器/文件管理分享的 PPT、PDF、图片、音频或纯文本，直接导入课件仓库、当前课堂或 AI 助教 |
| 教务零存密浏览器 | `PortalBrowserPlugin.java` + `PortalBrowserActivity.java` | 本机 WebView 登录教务并采集课表 DOM，密码绝不上传云端 |

## 2. 阿里云自托管热更新发布流程（推送后用户自动弹窗更新并重启）

已安装的手机端「智脉笔记」只需首次安装一次 `智脉笔记.apk`（并在「设置 → 后端连接」或构建时配置好你的阿里云后端地址）。后续你修改前端页面或功能代码后，**无需重新打包或发送 APK**，按以下任一方式发布热更新包即可：

### 方式 A：直接在阿里云 Linux 服务器上发布（推荐）

将更新后的代码上传（`git pull` 或 `rsync`）到阿里云服务器项目根目录后，执行一行命令：

```bash
chmod +x scripts/publish_ota.sh
./scripts/publish_ota.sh 1.0.1 "1. 优化截图导课体验
2. 修复首页细节"
# 若需强制用户更新（隐藏“稍后再说”按钮），在末尾追加 --mandatory
```

### 方式 B：在本地 Windows 打包后上传至阿里云

```powershell
# 1) 本地构建静态资源并生成 data/ota/zhimai-web-1.0.1.zip 与 data/ota/latest.json
.\scripts\build_ota_bundle.ps1 -Version "1.0.1" -Notes "优化课表与笔记体验"

# 2) 上传 data/ota 目录至阿里云后端项目目录的 data/ota/
scp -r .\data\ota\* root@<你的阿里云IP>:/srv/zhimai-notes/data/ota/
```

### 工作原理与安全保障
1. 后端通过 `GET /api/v1/app/update/check`（免登录公开接口）读取 `data/ota/latest.json`，对比 `currentVersion` 与 `version`；通过 `GET /api/v1/app/update/bundle/{filename}` 安全分发 ZIP 资源包（亦可在 `latest.json` 中填写 `bundleUrl` 指向阿里云 OSS / CDN）。
2. 用户下次打开「智脉笔记」后约 1.5 秒自动弹出 **「发现新版本 vX.Y.Z」** 提示框（同时也可在「设置 → 检查软件更新」手动检测）。
3. 用户点击 **「立即更新并重启」** 后，原生插件自动流式下载、校验 **SHA-256** 完整性、防 Zip Slip 安全解压、切换 WebView 资源路径并**自动重启智脉笔记**生效。
4. 若某次热更新包异常导致无法完成前端启动，连续两次启动失败后看门狗将自动回滚至 APK 内置稳定版本，避免白屏。
5. 仅当未来修改了原生 Java 代码、新增 Android 权限或升级 Capacitor 原生插件时，才需要提高 `apps/web/android/app/build.gradle` 中的 `versionCode` 并在 `latest.json` 中提高 `minNativeVersionCode`（附 `apkDownloadUrl` 引导下载新 APK）。

## 3. 完整 APK 打包命令（Windows PowerShell）

```powershell
# 1) 静态导出前端（可按需注入阿里云公网后端地址）
$env:CAPACITOR_BUILD = "1"
$env:NEXT_PUBLIC_APP_WEB_VERSION = "1.0.0"
# $env:NEXT_PUBLIC_API_BASE_URL = "https://<你的阿里云域名>"
npm --prefix apps/web run build

# 2) 同步静态资源到 Android 工程
npm --prefix apps/web run cap:sync

# 3) 编译 Debug / Release APK
Set-Location apps/web/android
.\gradlew.bat assembleDebug
Copy-Item app\build\outputs\apk\debug\app-debug.apk ..\..\..\artifacts\智脉笔记.apk -Force
```

> Release 签名：复制 `apps/web/android/keystore.properties.example` 为 `apps/web/android/keystore.properties`（已加入 `.gitignore`），填写签名配置后运行 `.\gradlew.bat assembleRelease`。
