# ScholarPulse（智脉笔记）全方位真实用户体验评估报告

> **评估方式说明**：本次评估并非单纯静态看代码，而是**真实启动本地前后端服务**，先后以**手机端主流视口（`390×844` 亮色 / 深色模式）**与**桌面宽屏视口（`1440×900`）**从零完成退出旧态、注册新账号、添加课表、录课速记、会议协作、AI 提问、拍板书、搜索、复习刷卡、开番茄钟、建专题、写作业、出报告、改设置等 **210+ 步完整真机路径操作**，并结合全部 35 个路由页面与 50+ 个交互组件的源码逐行交叉核验。

---

## 一、 总体诊断：为什么普通用户用起来会觉得“别扭、不顺手”？

站在一个真实大学生日常高频使用的角度（对标 WakeUp 课程表、Flomo、Apple 备忘录、Notion、豆包/ChatGPT），ScholarPulse 功能储备极其庞大，但**离“好用的消费级 App”隔着五道明显断层**：

```mermaid
flowchart TD
    A["普通学生打开智脉笔记"] --> B["断层 1：比赛答辩/工程后台语言裸露"]
    A --> C["断层 2：底层课程与课堂模型串味污染"]
    A --> D["断层 3：同质功能拆成 3~4 个孤立入口"]
    A --> E["断层 4：弹窗抽屉反直觉 + 返回键陷阱"]
    A --> F["断层 5：毛玻璃滥用 + 深色模式白底白字"]
```

1. **“软件比赛答辩面板”当成了用户界面**：普通学生只想看“我哪门课没学会、今天背哪几张卡”，页面上却大面积展示 `SM-2 闪卡`、`接地率`、`端侧带宽节省`、`跨端同步延迟 P50/P95`、`CITATION_GROUNDING_FAILED`、`needsReview=false`、`DEEPSEEK_API_KEY 未配置返回 503`、`邮箱验证码（本地测试可选，云端部署后必填）`。
2. **核心数据模型“串味”，全站筛选器被污染**：
   - 在课表里建了 `高等数学 A`，又在课堂录音里建了 `高等数学 A`，结果全站筛选胶囊出现**两个一模一样的 `高等数学 A`**；
   - 在“随手速记”不填课程时，笔记要么被**悄悄塞进毫无关系的第一节其它课里**，要么生成一个叫 `随手速记` 的“伪课程”，在录音页里显示成 `整段课堂录音 · 00:00 - 00:05`；
   - 在“随堂作业”新建一条作业，系统自动创建一个叫 `完成高数第一章极限习题 1-10 · 随堂作业` 的**假课堂**，随后首页课程栏、知识图谱课程栏、学科报告里全都把**作业标题当成了一门学科**！
3. **功能严重碎片化，学生不知道该去哪**：
   - **4 个“报告/统计”页面**：学习周报（`/weekly`）、合成报告（`/reports/compose`，其实是 AI 写实验报告/论文，根本不是学情报告）、学科报告（`/report`）、学习统计（`/analytics`）；
   - **4 个“复习/刷卡”入口**：今日复习（`/review`）、闪卡仓库（`/flashcards`，能看能建却不能打分复习，且两处都**不能编辑已有闪卡**）、期末冲刺（`/sprint`）、待复核抽屉（`ReviewQueueDrawer`，把“语音识别校对”和“背书复习”混在一起）；
   - **3 套互不相通的 AI 提问**（`/agent`、`/workspace` 右侧问答、`/review?tab=qa` 独立问答）与 **2 套重复的全局搜索**（`/search` 与 `/notes` 内置五类搜索）。
4. **弹窗抽屉操作违背人类肌肉记忆**：全站所有 `Dialog` / `BottomDrawer` **一刀切禁止点击半透明蒙层关闭**，也没有移动端下拉拖拽关闭手势，只留右上角一个仅 `32×32px`（小于规范要求的 `44×44px`）的小 `X`；单手握手机时拇指根本够不到。更糟的是，全站还有 **14+ 个手写的野生 `fixed inset-0` 弹层**绕过了弹窗栈，按安卓返回键不会关弹窗，而是直接退出当前页面甚至直接退出整个 App。
5. **自定视觉规范（[DESIGN.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/DESIGN.md)）被代码全面违背，且深色模式大面积“失明”**：`DESIGN.md` 严令“严禁给正文卡片套毛玻璃”与“禁止彩虹图标汤”，但实际代码给几乎所有 `.card`、输入框、次按钮都套了 `backdrop-filter: blur()`，工具中心用了 11 种彩虹色，且 15+ 个页面在深色模式下写死 `bg-white` 配浅白字 `text-fg`，导致输入和阅读完全看不清。

### 实操现场截图实证

````carousel
![移动端首页（390×844）实拍：彩虹图标、两个重复的「高等数学 A」胶囊、「展开 >」按钮直接叠压在胶囊文字上、左下角 Hydration 报错遮挡首页 Tab](C:/Users/30326/.gemini/antigravity/brain/ae0a5c68-b816-44bd-a215-789257960b31/browser_evidence/7e058e2c-ce14-4b7f-b42a-84578e9afde1/final_step_118.png)
<!-- slide -->
![桌面端知识图谱页（1440×900）实拍：作业标题「完成高数第一章极限习题 1-10」与「会议记录」「随手速记」全部混入课程筛选栏，选中「图谱视图」仍停留在空列表态，右下角直接暴露 DEEPSEEK_API_KEY 503 内部提示，左侧栏缺失 10 个核心工具入口](C:/Users/30326/.gemini/antigravity/brain/ae0a5c68-b816-44bd-a215-789257960b31/browser_evidence/7e058e2c-ce14-4b7f-b42a-84578e9afde1/final_step_211.png)
````

---

## 二、 微观交互审计：弹窗、抽屉、气泡、手势与返回逻辑

> [!IMPORTANT]
> 这一部分是普通用户每天高频触碰的“手感层”。哪怕功能再强，只要弹窗关不掉、点外面没反应、按返回键直接退页、误触一下数据没了，用户就会立刻产生挫败感。

### 2.1 底部抽屉与模态框（[dialog.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/dialog.tsx)）
- **点蒙层完全没反应（违背全行业直觉）**：[dialog.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/dialog.tsx#L162-L165) 写死了禁止点击遮罩关闭，连轻量级预览抽屉、`Ctrl+K` 命令面板、课表课程详情卡片都必须去点右上角关闭。正常 App 应当**仅在有未保存输入或不可逆破坏操作时拦截蒙层点击**，普通抽屉/菜单点外部即关。
- **无下拉手势、无进出场过渡动画、无背景滚动锁定**：
  - `BottomDrawer` 没有顶部拖拽横条（Grabber），不支持手指下滑关闭；
  - [dialog.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/dialog.tsx#L153) 直接 `if (!open) return null` 生硬闪现/瞬移消失，没有任何阻尼过渡；
  - 打开弹窗时**未锁定 `document.body` 滚动**，手指在半透明背景上滑动时底层页面跟着乱滚；
  - 右上角关闭按钮仅 `32×32px`（[dialog.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/dialog.tsx#L198)），远低于 `44×44px` 触控底线。
- **退出登录弹窗没有“取消”按钮**：[settings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/settings/page.tsx#L1092-L1107) 的 `footer` 只有一个蓝色的 `退出登录` 按钮（甚至不是警示红色），没有 `取消` 按钮，叠加“点蒙层不关闭”，用户想反悔只能去右上角找小叉号。
- **确认弹窗组件精神分裂**：代码库同时存在禁止写“取消”的 [ConfirmDialog](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/dialog.tsx#L247) 和写着“取消”的 [DeleteConfirmDialog](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/ui/delete-confirm-dialog.tsx#L55)，甚至在 [session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx#L188)、[review-queue-drawer.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/review-queue-drawer.tsx#L109)、[stylus-canvas.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/stylus-canvas.tsx#L587) 里直接混用浏览器原生阻塞式 `alert()` / `window.confirm()`。

### 2.2 高危破坏性操作“零确认秒删”
正常 App 对删除、清空、归档当前学期都有二次确认或撤销（Undo Toast），但本应用中多处高危按钮**紧挨常用按钮且一点即毁**：
1. **一键永久删整个学期**：[timetable-modals.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/timetable-modals.tsx#L276-L283) 中，仅 `28×28px` 的红色垃圾桶离 `归档` 按钮只有 `4px` 间距，误触即刻 `DELETE` 整个学期及课程，**零确认弹窗**。
2. **一键清空手写批注（本地+云端双删且不可 Ctrl+Z）**：[stylus-canvas.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/stylus-canvas.tsx#L764-L786) 中，`清空` 紧挨 `保存批注`（间距 `6px`），点一下立即清空画布、清空撤销栈、删本地 IndexedDB 并删服务端批注，**零确认**；反之点右上角 `X` 关闭画布却不检查未保存笔迹，直接静默丢弃。
3. **一键归档正在上的“当前学期”**：[archive/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/archive/page.tsx#L621-L732) 中，连标着 `当前` 的本学期也能一键无确认归档；下方课程卡片右上角甚至标着一个误导性的 **`+` 号图标**，点一下不是添加而是直接归档该课程。
4. **一键清空 AI 费用统计 / 撤销群分享链接 / 删冲突课 / 删专题资料**：[model-settings-form.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/model-settings-form.tsx#L816-L825)、[meeting-collab-panel.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/meeting-collab-panel.tsx#L285-L293)、[timetable-modals.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/timetable-modals.tsx#L999-L1005)、[topics/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/topics/page.tsx#L567) 全部无二次确认或撤销。

### 2.3 自定义气泡菜单“吞点击”与野生弹层“返回键陷阱”
- **气泡菜单点空白处关不掉，还把全屏点击吞了**：实测课表顶部的 `第 1 周` 切换气泡与 AI 助教底部的 `回答设置` 菜单，点菜单外部空白区域无法收起其全屏透明遮罩，反而把发送按钮和顶栏按钮全部挡死（在 AI 助教里只能按键盘 `Escape` 脱困，手机上甚至没有 `Escape` 键！）。
- **安卓系统返回键/侧滑返回陷阱**：
  - 新手引导遮罩（[first-run-onboarding.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/first-run-onboarding.tsx#L332-L355)）未接入 `dialog-stack`：首次打开 App 弹出引导时，用户习惯性按一下手机返回键想跳过引导，结果触发 `exitNativeApp()` **直接把整个 App 退回桌面**！
  - 板书四角矫正（`BoardEditorModal`）、待复核抽屉（`ReviewQueueDrawer`）、课堂证据全屏层（`session-workspace.tsx`）、AI 历史对话抽屉、手写全屏画布、复习页苏格拉底抽屉等 **10 余处自定义全屏层**均未注册 `dialog-stack`，按手机返回键直接离开当前页面，导致正在裁切的图片或正在写的推导瞬间丢失。
  - 课表的三个子页面（`/timetable/start-date`、`/timetable/systems`、`/timetable/import-browser`）完全没有包裹 `AppShell`，安卓物理返回键在这三页直接失效；其中 `/timetable/import-browser` 左上角页面内 `返回` 按钮在实测中点击后 URL 原地卡死，无法返回。

### 2.4 手势与返回按钮文案错乱
- **首页下拉 24px 强弹键盘，抢走“下拉刷新”**：[page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx#L289-L322) 在页面顶部监听向下拉动 `24px`（或笔记本触控板惯性滚到顶 `deltaY <= -20`），立即展开搜索框并 `.focus()` 弹出手机软键盘！正常人下拉首页是为了**刷新课表或同步状态**（而首页恰恰没有下拉刷新），莫名弹出软键盘极其打断体验。
- **左滑删除与系统边缘返回手势打架**：[swipeable-session-row.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/swipeable-session-row.tsx#L59-L97) 未做屏幕左右边缘 `24px` 避让，也未加 `touch-action: pan-y` 方向锁，斜向滑动列表时页面上下滚动与卡片左右拖拽同时触发，手感发飘。
- **左上角返回按钮“嘴上写着 A，实际跳去 B”**：[app-shell.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/app-shell.tsx#L272-L290) 静态渲染各页面写死的 `mobileBack.label`（如从首页点进课堂详情，左上角却写着 `← 笔记`；从首页进期末冲刺，左上角却写着 `← 工具`），但点击时调用的是历史栈 `goBack()`，文案与真实去向经常不一致。

---

## 三、 全功能模块逐页实操评估（覆盖全部业务链路）

### 3.1 首次进入、新手引导与账号体系（`/`、`/settings`）
| 实操环节 | 发现的不合理现象 | 代码位置 / 根因 |
| :--- | :--- | :--- |
| **未登录进首页** | 没有任何欢迎页或“登录以同步数据”引导，直接展示空荡荡的“暂无学习记录”，后台静默报 5 个 `HTTP 401`。去 `我的 → 模型配置` 才撞上一堵 401 报错墙，让用户自己退回上一页找登录。 | [page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx)、[settings/models/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/settings/models/page.tsx#L88-L95) |
| **新手引导空头支票** | 引导第 4 步明确写着 **“也可在「我的 → 新手引导」随时重温”**，但去 `/settings` 翻遍全页，**根本不存在“新手引导”入口**！此外引导高亮聚光灯上画着跳动的点击手势图标，用户真点上去却只是切下一步，不会打开对应功能。 | [first-run-onboarding.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/first-run-onboarding.tsx#L130) |
| **注册/登录弹窗** | 1. 字段直接写着 **`邮箱验证码（本地测试可选，云端部署后必填）`**、提示写着 **`部署云服务器配置 SMTP 后将真实发送至邮箱`**，把开发运维备注直接给终端学生看；<br>2. 提交空表单或错误邮箱格式没有统一清晰的表单红字校验反馈；<br>3. 深色模式下“密码登录 / 验证码登录”选中态 `bg-white text-fg` 变成**纯白底配白字，完全看不见字**。 | [settings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/settings/page.tsx#L786-L872) |
| **首次进首页并发崩 500** | 新账号注册完成刚跳回首页，前端并发请求两次周报接口，后端无锁插入触发 `UNIQUE constraint failed: weekly_digests.week_start` 抛 `HTTP 500`。 | [routes.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/routes.py#L14496) |

### 3.2 首页、学习工具中心与随手速记（`/`、`/tools`、`QuickNoteDrawer`）
- **倒计时反人类表达**：距离下节课还有 3 小时 40 分钟时，首页主视觉大卡片写着 **`220 分钟后`**，正常人类习惯在超过 60 分钟时阅读 `3 小时 40 分钟后` 或具体上课时间 `14:00 开始`。
- **首页布局挤压与遮挡**：
  - 手机端 `最近记录` 下方的课程横向胶囊条，右侧 `展开 >` 按钮直接浮在最后一个课程胶囊上方把字挡住；
  - 开发环境下首页与助教页存在 React Hydration Mismatch，左下角报错胶囊直接盖住底部导航栏的 `首页` 图标；
  - 底部悬浮导航栏在 `/settings` 初始视口高度下遮挡底部的 `退出登录` 按钮。
- **随手速记逻辑混乱（最违背直觉的设计之一）**：
  - 用户在工具中心（`/tools`）点击“随手速记”，不是在当前页弹出速记抽屉，而是**强制跳回首页 `/?quickNote=1`**，关掉抽屉后人回不到工具中心（[tools/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/tools/page.tsx#L143-L153)）；
  - 不填课程直接保存时，[page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx#L339-L355) 会把这条随手记**静默塞进 `visibleSessions[0]`（比如刚录的某节其它课）**，Toast 只说“速记已保存到课堂笔记”，既不告诉用户塞去了哪，也没有“点击查看”按钮；
  - 若当时没有课，它会建一个 5 秒的空课堂，在首页显示 `随手速记 · 5 秒 · 1 条笔记`，点进 `/capture` 居然显示 **`整段课堂录音 · 00:00 - 00:05`**——明明是纯文字速记，却伪装成一段 5 秒录音！
  - 抽屉副标题在 `390px` 宽度下把最后一个“记”字孤零零挤到第二行（孤字），多行文本框右下角还露着桌面浏览器的斜纹拖拽柄。
- **工具中心文案不一致**：固定栏图标视觉文字写 `传课件`，无障碍标签却叫 `课件仓库`；进入编辑模式后顶部蓝色提示横幅仍占着屏幕不收起。

### 3.3 课表与导课全套流程（`/timetable` 及 4 个子路由）
- **顶栏右上角 `+` 号严重误导**：所有课表类 App（如 WakeUp、超级课程表）右上角的 `+` 都是“添加课程”或弹出导课菜单，而本应用点 `+` 却整页跳转到 `/timetable/manage`（课表与学期管理页），真正的手动添课反而藏在别处或空状态里。
- **空课表底部浮条严重截断**：`390px` 手机屏上，底部引导条硬把两行说明文字 + `教务导课` + `截图导课` + `添课` + `X` 挤在一排，文字被切得只剩 `当前暂无课...` / `支持全国高校...`。
- **课表文案与显示低级 Bug**：
  - 点击课程格弹出的详情卡片写着 **`周次: 1-20周 周`**（多拼接了一个“周”字）；
  - 未设置开学日期时，课表左上角月份写死兜底显示 **`11月`**（[timetable/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/timetable/page.tsx#L775) `calendarDays.month || 11`），哪怕现在是 12 月或 3 月也显示 11 月；
  - 课程格内教室 `教1-202` 仅 6 个字符就被截断成 `教1-...`；
  - 页面代码里写了 `semesterDrawerOpen` 与 `quickImportOpen` 两个完整弹窗（[timetable/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/timetable/page.tsx#L155-L164)），但全页没有任何按钮能触发它们（死代码），点顶部学期名只能切周次不能切学期。
- **导课功能连环翻车**：
  - **“截图 AI 导课”点击无反应**：在 `/timetable/manage` 实测点击无弹窗无报错反馈；
  - **“扫码 / 文件快速导课”挂羊头卖狗肉**：标着二维码图标写着“扫码”，点开根本没有摄像头扫码功能，而是一个等宽字体代码框让普通大学生**手动粘贴 JSON 口令或 HTML 源码片段**（[timetable/manage/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/timetable/manage/page.tsx#L724-L749)）；
  - **教务导课学校写死 + 后端 500**：用户在注册时填了所属大学，进 `/timetable/systems` 却完全无视用户资料，默认锁死 **`沈阳理工大学`**；同时页面初始化并发调用 `seed_university_catalog` 触发 `UNIQUE constraint failed: schools.id` 连抛两个 `HTTP 500`（[intelligence.py](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/api/intelligence.py#L5786)）；
  - **内置导课浏览器满屏黑话**：`/timetable/import-browser` 把 `手机UA/电脑UA`、`源码/XHR采集`、`粘贴 kbList/lessonList`、`DOM 结构快照`、`AES-GCM`、`按哈希去重` 全摆在明面上，文科或大一新生根本看不懂；
  - **导出 `.ics` 日历鉴权缺失**：直接使用裸 `<a href=".../timetable/export/ics" download>`，未携带 `localStorage` 里的 Bearer Token，登录后导出直接因无鉴权失败，在安卓 WebView 里还会直接崩出纯文本。

### 3.4 课堂录音、跨页悬浮条与课堂工作台（`/capture`、`/session/[id]`）
- **核心卖点“跨页灵动岛悬浮录音条”完全是断联死代码**：
  - [DESIGN.md](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/DESIGN.md#L53) 重点宣传跨页 `FloatingRecorderBar`，组件也挂在了 [app-shell.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/app-shell.tsx#L346)，但 `/capture` 和 `/meetings` **从头到尾都没调用 `GlobalRecorderProvider`**！
  - 实测在 `/capture` 开启课堂录音后点底部 `首页`，Web 端**直接中断并结束录音**（且点击页内“闪卡仓库/随堂作业”链接也会瞬间掐断正在进行的课堂录音，零二次确认！）；而在安卓原生端离开页面虽然系统后台还在录，App 内却**没有任何悬浮录音条**提示正在录音。
- **新建课堂无法从课表选课**：明明刚刚在课表里录入了课程，在 `/capture` 点 `+ 新建` 时，“课程名称”却是一个纯手打输入框，没有下拉选择已有课表课程的能力，稍微多打个空格就会裂变成两门课。
- **顶栏标题被挤成两个字 + 时间差 8 小时**：
  - `390px` 宽度下，`/capture` 顶栏塞了标题 + `+ 新建` + `切换 (2)` + `看笔记` + 删除，课堂标题被压缩成 `高等...`；
  - 点开 `切换 (2)` 列表，课堂时间直接渲染 **UTC 时间**（下午 `16:48` 录的课显示 `12/01 08:48`），整整慢了 8 小时！
- **课堂详情页（`/session/[id]`）假功能与跳转毫秒 Bug**：
  - **假“圈选提问”**：点击板书上的 `圈选提问` 弹出“公式与板书圈选提问”弹窗，但图片预览区**根本没有绑定任何鼠标/触摸框选事件**（[session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx#L1669-L1691)），代码直接写死截取固定坐标，解析失败弹原生 `alert()`，解析出的公式还直接裸印 `$$...$$` 源码不渲染 KaTeX！
  - **点击时间戳永远跳回 `00:00`**：全站共有 **5 处音频证据跳转**（[unified-search-results.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/unified-search-results.tsx#L558)、[session-workspace.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/session-workspace.tsx#L1253)、[notes-search.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/notes-search.tsx#L247)、[courseware/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/courseware/page.tsx#L1005)、[review/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/review/page.tsx#L900) 及 [homework/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/homework/page.tsx#L321)）把毫秒除以 `1000` 变成秒传给期待**毫秒**的 `locateTimeAnchor(ms)`，导致录了 40 分钟的课点定位全部跳到第 2 秒！
  - **纠错抽屉“接受审计”反把错字存回去**：[correction-drawer.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/correction-drawer.tsx#L187-L208) 拿到 AI 修正后的 `correctedMarkdown` 既不展示，点“接受审计（仅标记已核对）”反而把**修改前的原文**重新保存并消掉待核对红点；打开抽屉还自动聚焦最底部的文本框，直接把顶部的原声和板书证据顶出屏幕。
  - **按钮堆砌与工程黑话**：手机首屏顶部堆了 7~8 个操作按钮折成三行，充斥 `编译可验证笔记`、`向量索引已重建`、`接地率`、`concept/theorem` 英文枚举。

### 3.5 会议纪要与组员协作分享（`/meetings`、`/share/meeting`）
- **点 `+ 新建` 零命名直接建无名会议，且时间慢 8 小时**：标题显示本地时间 `会议 · 12/01 16:50`，紧挨着的列表副标题却显示 UTC 时间 `12/01 08:50`，同一张卡片上两个时间差 8 小时，极其滑稽。
- **Web 录音断网或切页静默丢录音**：不同于课堂录音有本地离线队列，[meetings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/meetings/page.tsx#L446) 一旦切去别的页面（比如点了页内的“合成报告”按钮）或网络抖动（`line 656` `.catch(() => undefined)`），最多近 2 分钟的音频分片直接静默蒸发。
- **编辑纪要点“取消”不回滚草稿**：改乱了纪要点 `取消`（[meetings/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/meetings/page.tsx#L1171)），预览区居然还显示改乱后的草稿，给人“已经保存”的错觉，一刷新又全没了。
- **外部同学点开分享链接看到“返回主端”**：微信群同学免登录打开分享链接（[public-meeting-share-view.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/public-meeting-share-view.tsx#L160-L165)），右上角赫然放着 `返回主端` 按钮，点进去直接掉进未登录的空白后台。
- **空内容可点生成 + 裸露环境变量报错**：没录任何内容也能点 `一键生成会议纪要`，未配 Key 时直接弹窗提示用户 `DEEPSEEK_API_KEY 未配置，无法调用推理模型。`。

### 3.6 AI 助教与拍板书（`/agent`）
- **首页点“拍板书”进不去拍板书界面**：实测当 `/agent` 里已经有过哪怕一条旧聊天记录时，从首页点 `拍板书`（`/agent?scene=photo&from=home`）进入页面，**直接恢复上次的文字聊天**，根本看不到拍板书引导卡！必须用户自己猜到去点右上角 `新开对话` 才会出现拍板书卡片。
- **上传图片刷新即裂图**：[agent/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/agent/page.tsx#L770) 把临时 `URL.createObjectURL`（`blob:` 链接）存进 `localStorage` 历史消息，只要刷新网页或重启 App，历史对话里的所有图片全部变成裂图图标。
- **上传 PDF / Word / 代码文件后发送键灰色锁死**：只传文档不打字时，发送按钮 `disabled={!inputText.trim()}` 一直置灰且没有任何提示告诉用户“请至少输入一句指令”（而传图片却会自动填字）。
- **明知没配模型还先白搜 5 个网页再报错**：未配置模型时发消息，前端先跑好几秒个人库检索 + 联网搜 5 个网页，最后才红字报错“请在设置中配置并启用可用的问答模型后重试”，且这行红字**连个跳转去配置的按钮都没有**；空对话居中却突兀挂着下划线链接 `前往配置 API 服务商`，也没有任何预设提问示例卡片。

### 3.7 知识沉淀模块（`/search`、`/notes`、`/courseware`、`/topics`、`/workspace`、`/terms`）
- **全局搜索召回残缺 & 空态误导**：
  - 实测建了标题含“极限”的课堂 `第1讲：函数与极限`，在 `/search` 搜 `极限` 竟然**搜不到这堂课**，只搜出随手速记；
  - `/search` 空输入时展示 5 张大卡片（笔记/课件/逐字稿/闪卡/术语），长得像分类浏览入口，点一下却没有任何跳转，只是把后续搜索偷偷锁死在单一类型；且课程超过 12 门会被直接硬截断 `.slice(0, 12)` 无法筛选；数学公式片段含 `\$` 时直接丢失关键词高亮。
- **手机端“上下分栏折叠陷阱”（课件、专题、合成报告通病）**：`/courseware`、`/topics`、`/reports/compose` 在桌面是左右分栏，在手机上直接上下堆叠。因为第 1 项默认已选中，用户在手机上半屏点击切换第 3 个课件或第 2 个专题时，**变化发生在屏幕下方几百像素之外，当前视口毫无反应**，用户以为没点上！
- **课件双语阅读器不经询问自动消耗大模型 Token**：点开 `双语对照`（[bilingual-reader.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/bilingual-reader.tsx#L134-L136)）直接静默把最多 30 页 PPT 发去调翻译接口，每次切换语言按钮又全量重调一遍；“自建仓库”新建的文件夹只存在内存 `useState` 里，没传文件前刷新页面文件夹直接消失。
- **知识图谱在手机上几乎不可用**：
  - 实测当节点为 0 时，点击切换 `图谱视图` 按钮变蓝，但下方视图毫无变化，仍卡在列表空状态；
  - 有节点时，`520px` 高的画布嵌在长滚动页中间形成滚动陷阱，`<MiniMap>` 小地图和 `<Controls>` 占掉 `390px` 手机屏一半以上面积，节点全排在一个死圆环上超过 15 个就糊成一团，连线标签直接显示数据库字段 `prerequisite_of`、`derives_from`！
- **专题与专业词库“只许建和删，不许改”**：`/topics` 创建专题后无法改名或改简介；`/terms` 添加词条后只有删除图标，**没有编辑按钮**，打错一个字母只能删了重录。

### 3.8 复习、番茄钟、闪卡、冲刺与作业（`/review`、`/flashcards`、`/sprint`、`/homework`）
- **专注番茄钟（`FocusPomodoroBar`）切页即“隐身”，超时回来成绩作废**：
  - 用户从工具中心点 `专注计时` 进 `/review?focus=1` 开启 25 分钟番茄钟，随后切去 `/notes` 或 `/courseware` 看笔记复习——**离开 `/review` 后全站没有任何悬浮倒计时条**！
  - 更严重的是（[focus-pomodoro-bar.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/focus-pomodoro-bar.tsx#L145-L156)）：如果这 25 分钟在看笔记时自然走完，不仅没有提示音，等用户回到 `/review` 时组件看到剩余时间为 0，**直接重置回 `idle` 而不调用后端打卡接口**，辛辛苦苦专注 25 分钟直接归零！反过来在 `00:00` 没开始计时时，展开面板点一下 `打卡 25m` 却能零成本刷一条假 25 分钟专注记录。
- **闪卡仓库与今日复习割裂**：在 `/flashcards` 新建一张闪卡，默认归入 `通用学习`，切去 `/review` 却显示 `0 今日闪卡`（且底部一直转圈显示空白骨架块）；两边都**不支持修改已有闪卡正反面内容**。
- **待复核抽屉（`ReviewQueueDrawer`）死循环**：`/review` 顶部红字统计全站所有课堂的待复核总数，点开抽屉却只加载第一堂课且不能切换课堂；抽屉里的“待核对原声录音”既没放音频播放器也没放“标记已核对”按钮，“待解答随堂疑问”也没放解答按钮——红点永远消不掉！
- **随堂作业承诺落空 + 污染全站**：
  - 工具介绍写着“随堂作业清单、截止提醒与苏格拉底解题辅导”，实测进 `/homework`：**既没有截止日期（DDL）输入框，作业卡片上也没有任何“苏格拉底辅导”按钮，还不能编辑作业标题**；
  - 点击作业文字任意位置直接秒勾完成并从待办列表消失（极易误触且无撤销）；
  - 新建作业时乱挂到其它课的课堂上，或自动生成假课堂把全站课程筛选器彻底搞乱。

### 3.9 四类报告、统计、归档与孤儿页（`/weekly`、`/reports/compose`、`/report`、`/analytics`、`/archive`、`/autopilot`、`/about`）
- **学习周报默认展示全 0 的“上周”**：新用户第一周兴致勃勃录了课、做了复习，点开 `/weekly` 默认停在 `上周周报`（全屏都是 `0`），必须自己注意到去切 `本周实时` 才能看到数据。
- **合成报告手机端文案穿帮**：`390px` 竖屏下页面明明是上下排列，副标题却写着 **`在左侧勾选任意多门课程...`**；编辑草稿时切一下“预览”或点另一篇历史报告，未保存的正文修改直接静默丢失。
- **学习统计与学科报告充满“自相矛盾的工程指标”**：[course-report.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/course-report.tsx#L311) 把纠错次数 `correctionsTotal / 40` 画成进度条——语音识别错得越多，进度条越满！`/analytics` 首屏编译耗时长达 ~10 秒，且把随手速记和作业标题全列进“各学科量化报告”。
- **`/autopilot` 半废弃闪屏路由**：仅剩 `/agent` 一处老代码跳往 `/autopilot`，闪一下“正在打开课堂…”又重定向去 `/capture`。
- **`/about` 个人微信号裸露**：关于页联系方式直接硬编码个人微信号（`xbdcjmx`），且版本号写死 `v1.0.0`（与 `package.json` `0.1.0` 不一致）。

### 3.10 设置、模型配置与提醒（`/settings/*`）
- **模型配置预置了一堆“根本不存在的科幻模型名”，真填 API Key 必报错**：
  - [model-settings-form.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/model-settings-form.tsx#L60-L291) 默认预填了 `deepseek-v4-pro`、`deepseek-flash`、`gpt-6.2-astra`、`claude-sonnet-5-5`、`qwen4-max` 等虚构模型 ID，甚至在 `syncLatestPresetModels()` 里**主动把真实可用的 `deepseek-chat`、`deepseek-reasoner`、`gpt-4o`、`qwen-max` 当成“旧模型”自动删掉**！普通用户就算去官网充了钱拿到真 DeepSeek Key 填进去，一调接口必报 `model_not_found`！
  - 此外，表单要求普通学生自己理解 `/v1/chat/completions` 协议差异、Base URL 等开发概念；点“测试连通”会未经同意直接覆盖保存后台配置，关抽屉却直接丢弃未存的 Key。
- **Web 浏览器里强推“安卓 4×2 桌面小组件”与假权限状态**：
  - 在电脑浏览器打开 `/settings/reminders`，头图大卡依然让你点 **`一键添加到手机桌面`**，还宣称“锁屏、后台及重启后自动准时触发”（实际 Web 端只是页面内 `setTimeout`，关掉标签页根本不会响）；
  - `/settings` 里的“系统权限管理”弹窗把麦克风、相机、屏幕常亮等 6 项权限**全部硬编码显示绿色 `已开启`**，完全不管浏览器真实授权状态！
  - `/settings/usage` 在调用次数为 `0` 时显示 `成功 100%`；三个设置子页（`models`、`reminders`、`usage`）的顶部返回栏长成了三种完全不同的样式。

---

## 四、 视觉观感、深色模式与多端适配问题汇总

> [!WARNING]
> 深色模式（Dark Mode）与安卓打包静态导出（Capacitor Static Export）目前处于**不可直接交付**状态，存在大面积文字隐形与点击 404 问题。

### 4.1 深色模式“白底白字失明”重灾区
1. **课表主页（`/timetable`）深色模式彻底崩坏**：实测切换深色模式后，底部导航栏变黑了，顶栏标题 `第 1 周` 变成了浅白字，但**整张课表背景依然是刺眼的亮白色**——顶部白字叠在白底上几乎完全隐形！
2. **15+ 个页面写死 `bg-white` / `bg-white/75` 配 `text-fg`**：深色模式下 `text-fg` 为浅白色 `#F4F4F7`，导致课堂录音转写编辑框（`/capture`）、会议纪要编辑与协作区（`/meetings`）、全部笔记卡片（`/notes`）、课件仓库与双语阅读器（`/courseware`）、跨课专题（`/topics`）、闪卡仓库（`/flashcards`）、合成报告（`/reports/compose`）、手写画布工具栏（`StylusCanvas`）在深色模式下全部出现**白底白字看不清**。
3. **底层 CSS 变量名拼写错误**：[globals.css](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/globals.css#L280-L314) 的 `.input-base` 和 `.btn-secondary` 引用了根本不存在的 `--sp-stroke`、`--sp-fg`、`--sp-fg-subtle`（[tokens.css](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/tokens.css#L19-L23) 实际定义名是 `--sp-border`、`--sp-text`、`--sp-text-subtle`）。

### 4.2 视觉噪音与排版瑕疵
- **全屏毛玻璃叠加造成低端机掉帧**：`body` 使用 `background-attachment: fixed` 多重渐变，上面每一张 `.card`、`.list-group`、`.input-base` 再叠一层 `backdrop-filter: blur(12px~34px)`，既违背 `DESIGN.md`“内容层绝对冷静纸感”原则，又在安卓 WebView 滚动时引发严重掉帧。
- **双纵向滚动条频发**：实测“手动添课”弹窗、“调整上课时间”弹窗、“周报海报分享”弹窗、`/timetable/import-browser` 均出现外层与内层两条并排滚动条。
- **多处 UTC 时间未转本地时区**：`/capture` 课堂切换菜单、`/meetings` 历史列表、`/topics` 资料加入时间、`/reports/compose` 草稿时间全部直接切了 UTC 字符串展示，比北京时间慢 8 小时。

### 4.3 桌面端与 Capacitor 安卓端断层
- **桌面端左侧导航栏漏掉一半功能**：[app-shell.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/components/app-shell.tsx#L50-L61) 的桌面侧边栏漏掉了 `今日复习`、`随堂作业`、`期末冲刺`、`专业词库`、`学习周报`、`学科报告`、`归档库`、`全局搜索`、`工具中心` 共 9+ 个模块；且 `Ctrl+K` 命令面板在课表页和 AI 助教页因顶栏隐藏而没有按钮入口，搜“课表 / 会议 / 助教”也搜不到对应页面跳转。
- **Capacitor 安卓包点击课堂/分享直接 404**：首页（[page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/page.tsx#L1027)）、课件页（[courseware/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/courseware/page.tsx#L1237)）、闪卡页（[flashcards/page.tsx](file:///c:/Users/30326/Desktop/ScholarPulse-源代码-20261124/apps/web/src/app/flashcards/page.tsx#L613)）硬编码了 `/session/${id}` 而未调用 `buildSessionLink(id)`，会议协作硬编码了 `/share/meeting/${token}`，在静态导出安卓 APK 中点击必报找不到页面。

---

## 五、 建议整改优先级路线图

| 阶段 | 核心目标 | 必改事项清单 |
| :--- | :--- | :--- |
| **P0 阻断与丢数据修复** | 消灭崩盘、丢录音、假模型、失明与 404 | 1. 恢复模型配置中的真实模型 ID（`deepseek-chat`、`qwen-max` 等），移除虚构模型自动替换逻辑；<br>2. 修复全站深色模式 `bg-white` 硬编码、课表白底白字及 `globals.css` 错误变量名；<br>3. 修复 5 处音频定位时间戳 `÷1000` 单位错误与 4 处 UTC 8 小时时差；<br>4. 修复首页周报与高校列表首次并发初始化的 SQLite `IntegrityError` 500；<br>5. 接通 `GlobalRecorderProvider` + `FloatingRecorderBar`，防止切页直接掐断录音/丢分片；修复番茄钟切页不可见与超时丢打卡；<br>6. 修复 Capacitor 动态路由硬编码 404 与 `.ics`/海报/报告 WebView 导出。 |
| **P1 交互手感与防呆重构** | 让弹窗、手势、返回键符合正常人直觉 | 1. 重构 `Dialog` / `BottomDrawer`：普通抽屉开放点击蒙层关闭 + 下拉拖拽关闭 + 进出场阻尼动画 + `body` 锁滚动 + `44×44px` 关闭热区；补齐退出登录等弹窗的“取消”按钮；<br>2. 将 14+ 个野生 `fixed inset-0` 弹层与自定义气泡菜单统一收归 `Dialog` / 标准 Popover（点外部即关、支持安卓物理返回键关弹层）；<br>3. 为删学期、清空手写画布、归档学期/课程、清空用量等破坏性操作补齐二次确认或撤销 Toast；<br>4. 把首页下拉手势改为真正的“下拉刷新”，移除下拉 24px 强弹键盘。 |
| **P2 信息架构与数据解耦** | 消除数据串味，合并重复零散页面 | 1. **彻底隔离课程实体与临时记录**：随手速记独立归入“速记本”而非塞进其它课或伪装成 5 秒录音；随堂作业建独立待办表（补齐截止日期与编辑能力），严禁生成假课堂污染课程筛选器；打通课表课程与课堂录音选课下拉框并按规范化课程名去重；<br>2. **收敛重复页面**：将 `/flashcards` 并入 `/review`（支持就地编辑与复习）；将 `/report` 与 `/analytics` 合并为统一的“学情统计”，将 `/reports/compose` 更名为“AI 写作 / 实验报告生成”移出统计心智；合并 `/search` 与 `/notes` 搜索；补齐桌面侧边栏缺失入口。 |
| **P3 视觉降噪与去工程味** | 真正落地 `DESIGN.md` 冷静原生质感 | 1. 移除正文卡片与输入框上的 `backdrop-filter`，仅保留底栏 Dock、顶栏与跨页悬浮条的液态玻璃；收敛 11 色“彩虹图标汤”为主品牌蓝 + 中性灰底座；<br>2. 全站文案“学生化翻译”：清退 `SM-2`、`接地率`、`P50/P95`、`DEEPSEEK_API_KEY`、`本地测试可选`、`prerequisite_of` 等工程术语；<br>3. Web 端隐藏仅限安卓原生的“4×2 桌面小组件”与假“系统权限全开启”面板，重做真“圈选提问”框选交互与真二维码扫码导课。 |
