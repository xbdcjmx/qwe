# ScholarPulse（智脉笔记）源代码导出

导出时间：2026-11-24
来源：`D:\30328\软件创新大赛`（已按功能完整版恢复 + 新版视觉）

## 目录结构

```
apps/
  web/                 Next.js 15 + React 19 前端
    src/               页面、组件、lib、providers、queries
    public/            favicon / manifest
    tests/             Playwright e2e
    scripts/           构建与检查脚本
    android/           Capacitor Android 工程源码（Java / Manifest / gradle）
  api/                 FastAPI 后端（auth、routes、intelligence、gateway 等）
packages/
  shared/              前后端共享 TypeScript 契约
scripts/               启动、停止、构建、服务静态文件
docs/                  说明与交付文档（不含 evidence 截图）
data/
  math-normalize-cases.json   数学归一化测试夹具（非用户数据）
DESIGN.md              视觉与交互规范
.env.example           环境变量模板
package.json           工作区入口
```

## 已排除的内容（避免仓库杂乱与泄密）

- `node_modules/`、`.venv/`、`.next/`、`out/`、`test-results/`
- `data/` 下的数据库、录音、Chroma 向量与账号工作区（首次启动自动创建空库）
- `archive/`、`artifacts/`、`.dev-logs/`、`.bugfix/`、`.codeartsdoer/`
- `ScholarPulse_Mobile_App/`、`ScholarPulse_手机应用提交包/`、`优化前端/`
- `.env`（含真实 API Key，**故意不导出**）
- APK / Android `build/` 产物、`capacitor-cordova-android-plugins/`、`assets/public/` 生成物
- 旧的 AI 改写脚本 `update_agent_page*.py`、`generate_universities.py`

## 本地启动

```powershell
# 1) 后端依赖
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -e "apps/api[dev]"

# 2) 前端依赖（工作区根目录执行）
npm install

# 3) 环境变量
Copy-Item .env.example .env
notepad .env      # 填写 DEEPSEEK_API_KEY 等

# 4) 一键启动（等价于 API 8000 + Web 3000）
.\scripts\start_dev.ps1
```

- Web：http://127.0.0.1:3000
- API 文档：http://127.0.0.1:8000/docs
- 停止：`.\scripts\stop_dev.ps1`

> 默认 `ALLOW_LEGACY_ACCESS=false`，需要先注册/登录账号。若只想在本机免登录使用旧的单用户数据，
> 可在 `.env` 里设 `ALLOW_LEGACY_ACCESS=true`（仅限本机回环地址，对外部署请保持 false）。

默认数据库为空，启动后从「课堂采集」或「会议纪要」创建真实记录；不要再导入示例数据。

## Android

```powershell
cd apps\web
npx cap sync android
cd ..\..
.\scripts\build_android.ps1
```

内置教务浏览器依赖 `PortalBrowserPlugin` / `PortalBrowserActivity`，已在 `apps/web/android/app/src/main/java/com/scholarpulse/app/` 中保留。

## 校验命令

```powershell
npm run typecheck
npm run build
.venv\Scripts\python.exe -m pytest apps/api/test_backend.py -q
```
