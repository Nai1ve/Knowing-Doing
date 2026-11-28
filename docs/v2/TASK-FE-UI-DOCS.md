# 前端 2 位队友协作任务包：UI 视觉精修 + 项目文档维护

> **你们的分支**：`fe/ui-docs`（两位队友共用这一个任务包，可自行拆为「UI 页面视觉」和「项目文档 & 视觉走查」，基于最新 `feat/web-v2` 拉分支）
> **协作边界说明**：本项目的核心前端工程连接（SSE/WS 客户端、`xterm.js`、`CodeMirror 6`、`@dagrejs/dagre`、`Milkdown`、Pinia Stores、API 对接、卡点遥测）由 **Tech Lead 主导开发**；你们重点负责 **UI 视觉/交互展示精修** 与 **项目文档持续维护**。

---

## ⚠️ 给 AI 编程助手的强制规则（每次派活必贴）

```text
1. 唯一契约源：先读取 docs/v2/00-MASTER-PLAN.md 与 docs/v2/01-CONTRACTS.md。
2. ✅ 允许修改的文件（白名单）：
   - frontend/src/styles/tokens.css, frontend/src/styles/base.css
   - frontend/src/components/layout/*（AppShell.vue, AppSidebar.vue, PageToc.vue）
   - 五大页面（OverviewView / PlanningView / RouteView / ProfileView / CodeWorkspaceView / WritingView）及其子组件的 <template> 视觉排版和 <style scoped> 样式
   - README.md（根目录重写与维护）
   - docs/v2/PROJECT_MAP.md [新建], docs/v2/DEMO_FLOW.md [新建], docs/v2/screenshots/* [新建]
3. ⛔ 严禁修改的文件（黑名单）：
   - backend/*, workspace-runner/*, case-builder-agent/*
   - frontend/src/api/*, frontend/src/stores/*, frontend/src/utils/*, frontend/src/router/index.ts
   - 任何组件的 <script setup> 中的 API 调用逻辑、Store 方法名、Props/Emits 类型定义（如需增补展示用 prop，先向 Tech Lead 申请）
4. 视觉基调约束：保留 Knowing-Doing 既有的「纸张暖白底色 + Serif 标题 + Mono 技术标签 + 克制蓝/橙/绿语义色」编辑部风格，不推翻重做成刺眼霓虹风；终端与代码区使用高对比暗色面板。
```

---

## Part 1：UI 视觉与展示精修任务（5 大板块）

> 建议：在 Tech Lead 接好核心数据流期间，你们可以先基于现有组件结构和静态示例数据打磨布局与 CSS，再随着 `feat/web-v2` 合并做真实数据走查。

### 1. 全局设计令牌与导航外壳
- **设计令牌补全（`frontend/src/styles/tokens.css`）**：
  - 保留纸张暖色系（`--paper`、`--paper-deep`、`--ink`、`--blue`、`--orange`、`--green`、`--red`）；
  - 补充终端/代码区暗色令牌（`--terminal-bg`、`--terminal-fg`、`--code-bg`）、抽屉阴影、状态胶囊（`独立验证` / `引导完成` / `自评` / `待验证`）视觉规范。
- **侧栏收敛（`AppSidebar.vue`）**：
  - 主导航收敛为 5 个清晰主闭环入口：**新建规划 → 总览 → 学习路线 → 实验工作台 → 写作沉淀**（工具区：能力档案、设置），去掉冗余历史入口。
- **总览页（`OverviewView.vue`）**：
  - 突出三块核心卡片：当前路线进度条 + **下一场待做实验（含直接进入终端/构建按钮）** + 最近沉淀的文章草稿。

### 2. 规划测评、路线生成与能力画像页
- **快速 / 深度测评切换（`PlanningView.vue` / `PlanningAssessmentCard.vue`）**：
  - 设计清晰的分段切换器：**「快速摸底（6–8 题 · 约 3 分钟）」 vs 「深度诊断（12 题）」**，补充答题进度指示与未答/跳过清晰状态。
- **路线图渐进生成态（`PlanningRoadmapGenerationCard.vue`）**：
  - 配合后端 SSE 局部推送，展示「能力域 → 分支 → 实验节点」逐块点亮的骨架列表，替代单调等待提示。
- **能力画像可视化（`ProfileView.vue`）**：
  - 按维度展示掌握度横向进度条/对比雷达；每条能力旁用明确徽章区分证据来源：**`诊断评估`**、**`独立验证（verified）`**、**`引导完成（guided_completed）`**，视觉上做到诚实可区分。

### 3. 路线图脑图与详情抽屉
- **节点卡片精修（`RoadmapMindmapNode.vue`）**：
  - 配合 `@dagrejs/dagre` 自动树布局，统一节点宽高、层级颜色（能力域 / 能力分支 / 实践实验节点）、当前高亮框与状态图标。
- **右侧滑出详情抽屉（`RouteView.vue`）**：
  - 将原本堆在画布底部的 `node-inspector` 改为**右侧可折叠滑出抽屉**，支持边看脑图边查看节点目标、预期验证信号、关联书籍知识卡摘要与「进入构建 / 打开终端」主按钮；
  - 增加顶栏 **「脑图视图 / 大纲列表」** 切换按钮的视觉排版。

### 4. 一体化实操工作台（核心体验页）
- **构建过程时间线（`GymBuildPanel.vue`）**：
  - 清晰展示 5 个确定性构建阶段：**文档规则化 → 组件蓝图 → 容器创建 → 初始故障预检 → 参考解预检**；命中缓存时显示“已命中已验证环境缓存，直接就绪”。
- **三栏实验工作台布局（`CodeWorkspaceView.vue` + `WorkspaceTerminal.vue`）**：
  - **左栏（约 280px）**：实验场景、递进 Task 清单（支持勾选状态）、Verifier 校验按钮与 **「优化前 vs 优化后」指标对比卡片**（耗时 / 退出码 / 关键行变化一目了然）。
  - **中栏（弹性主区）**：上半部分为代码/SQL 编辑器区（带文件标签页与保存状态），下半部分为 **暗色高对比 `xterm.js` 真终端面板** + 顶部可点击快捷命令条（点击直接发送命令到终端）。
  - **右栏（约 340px）**：Tutor 对话区——显示当前引导档位胶囊（`L1 观察 / L2 聚焦 / L3 步骤`）、动态追问与建议气泡、**非打断式卡点主动提示气泡**（带醒目但不刺眼的呼吸边框），以及 L3 解锁后的 **「查看参考解法（将记为引导完成）」** 兜底折叠面板。

### 5. 证据确认与三栏叙事写作工作区
- **第一步：扫一眼证据清单页（`WritingView.vue`）**：
  - 按时间线展示采集到的终端命令、代码 Diff、指标对比和认知转折卡片，支持全选/单选复选框、折叠冗长输出、一键“开始生成叙事初稿”。
- **第二步：三栏协作写作工作区（`WritingArticleWorkspace.vue`）**：
  - **左栏**：文章大纲/章节目录导航（点击平滑滚动定位）+ 进度状态；
  - **中栏**：纸张感阅读/编辑区；展示 Tool Calling 实时反查进度条（如“正在查阅：MySQL EXPLAIN 对比”）、支持鼠标悬浮段落出现「局部 AI 改写」操作条（补原理 / 补证据 / 精简 / 自定义）及改写前后局部对比浮层；顶栏提供 **「一键去 AI 味润色」** 与 **「导出 Markdown / 复制知乎格式」** 按钮；
  - **右栏**：可折叠「证据回查抽屉」，点击正文 `[1][2]` 引用编号高亮对应原始终端输出、Diff 或知识卡。

---

## Part 2：项目文档持续维护任务

你们需要把仓库文档从“历史桌面端遗留态”整理回清晰、真实、可供外部演示与新人上手的 Web v2 状态：

1. **重写根目录 `README.md`**：
   - 项目介绍与「Knowing-Doing 做中学」核心理念；
   - 四智能体闭环图（直接复用 `00-MASTER-PLAN.md` Mermaid 图）；
   - 技术栈与成熟开源项目致谢（DeepTutor、xterm.js、dockerode、CodeMirror 6、dagre、Milkdown、unified/remark 等）；
   - 完整的本地开发环境搭建与一键启动指南（环境变量、`backend`、`frontend`、`workspace-runner`、Docker 前置条件）。
2. **维护 `docs/v2/PROJECT_MAP.md`**：
   - 只记录**当前仓库真实已存在的目录与模块**（严禁把尚未开工的设计目录写成已实现），每次大功能合入后同步更新模块状态。
3. **编写并更新 `docs/v2/DEMO_FLOW.md`**：
   - 按真实主闭环（目标/简历 → 快速测评 → 路线图 → 选文章/知识点搭实验 → 真终端操作 + Tutor 卡点指导 → 证据勾选 + 叙事写作导出）配齐步骤说明与浏览器真实截图（存放在 `docs/v2/screenshots/`）。

---

## 交付与走查验收清单

每次提交前请完成以下三项自检：
- [ ] **三档分辨率可用**：在 `1440×900`（宽屏桌面）、`1280×800`（笔记本标准屏）、`768×1024`（平板窄屏）下无横向溢出、按钮不遮挡、工作台终端与编辑器可正常拖拽/滚动；
- [ ] **工程边界零越界**：`git diff --name-only` 确认未修改任何 `api/`、`stores/`、`router/`、`backend/` 文件；
- [ ] **前端构建与既有测试通过**：在 `frontend/` 目录运行 `npm run typecheck && npm test && npm run build` 全部通过，并附带修改页面的真实截图。
