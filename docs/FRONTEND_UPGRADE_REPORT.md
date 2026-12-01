# ScholarPulse 前端升级与设计规范对齐报告

> 更新日期：2026-11-28  
> 设计基准：根目录 [`DESIGN.md`](../DESIGN.md)（冷静光学层级 Optical Calm + 液态玻璃控制层白名单）

## 1. 架构与视觉演进总结

| 维度 | 2026-11-28 当前状态 |
| --- | --- |
| 路由体系 | **29 个 Next.js 15 App Router 页面**，Capacitor 静态导出 **32 条路径**（含 `/session`、`/report`、`/share/meeting` 静态查询参数入口及对应动态页） |
| 语义令牌与旧类名清零 | 全站完成语义令牌迁移（`canvas / surface / surface-muted / fg / stroke / primary / danger / success`），历史兼容类名（`bg-paper`、`ink-*`、`ember`、`indigo-soft`、`sage-soft`）残留 **0 处** |
| 首页设计规范对齐 | 收敛首页快捷区为单一纯白卡片容器内的 **4×3（12 项）** 均匀网格，严格执行 `DESIGN.md` §5.1「禁止彩虹图标汤」，仅保留中性灰底 + 主品牌蓝（仅「课堂录音」保留克制语义红点），去除冗余卡片嵌套 |
| 移动端体验约束 | 全站移动端 390px 视口 **零横向溢出**、**零原生 `<select>`**（全部采用统一圆角下拉/分段/弹窗交互）、触控热区 ≥ 44×44px |
| 高级交互组件 | `BoardEditorModal`（四角透视拉平 + 黑白板去反光）、`StylusCanvas`（叠图批注/多笔色/荧光笔/云同步/转公式/`region-ask` 语境问答）、`ProofTreePanel`（证明树可视化）、`BilingualReader`（公式保护双语对照与划词入词库）、`MasteryCheckPanel`（「学会了吗」隐藏提示变式题检验）、`MeetingCollabPanel` & `PublicMeetingShareView`（小组协作分享）、`ShareImportModal`（Android 系统分享导入） |

## 2. 最新前端构建与测试验证（2026-11-28）

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 类型校验 | `cd apps/web; npx tsc --noEmit` | **0 errors** |
| 课表与数学规范化单测 | `npm run check:timetable`、`npm run check:math` | **全部通过** |
| 旧样式类名扫描 | 正则扫描 `apps/web/src` 全部 `.ts/.tsx` | **0 命中** |
| Capacitor 静态导出构建 | `$env:CAPACITOR_BUILD="1"; npm --prefix apps/web run build` | **32/32 静态页导出成功** |
| 核心功能 Playwright E2E | `audit-fixes`（5）+ `board-stylus-offline`（4）+ `active-learning`（3）+ `collab-and-reports`（2）+ `native-capabilities`（2） | **16/16 全部通过** |

> 历史阶段截图归档（Phase 0–1 基线对比）仍保存在 `docs/evidence/frontend-upgrade/` 供追溯。
