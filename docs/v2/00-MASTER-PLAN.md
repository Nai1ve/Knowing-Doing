# Knowing-Doing Web v2 总体架构与团队协作总纲

> **基线版本**：基于 `main`（`90f3461`，Web 完整版）切出 `feat/web-v2`；桌面端分支 `feature/desktop-app`（`89e9bb2`）保留存档不删除。
> **文档性质**：本文件为团队 5 人协作总纲与排期基线。所有跨模块数据结构与接口以 [`01-CONTRACTS.md`](./01-CONTRACTS.md) 为唯一事实源。

---

## 1. 核心定位与四智能体做中学闭环

Knowing-Doing（知行）Web v2 聚焦于**“摸清水平 → 权威规划 → 动态搭实验环境 → 真终端实操 + 导师实时指导 → 证据驱动叙事写作”**的完整做中学闭环：

```mermaid
flowchart LR
  User["学习者目标 + 简历 PDF"] --> M1

  subgraph M1["M1 Planning Agent"]
    P1["1A 水平诊断<br/>（默认 6-8 题，可选 12 题）"] --> P2["1B 路线规划<br/>（查书籍知识卡库，并发生成实验序列）"]
  end

  M1 -->|NodeExperimentIntent| M2

  subgraph M2["M2 Env Builder Agent + Runtime"]
    E1["文档规则化<br/>（知乎/书籍 RAG 或直接粘贴文档）"] --> E2["5 类组件 LabBlueprint JSON<br/>+ 双阶段预检 + 指纹缓存"]
    E2 --> E3["沙箱容器 + dockerode/WS<br/>xterm.js 真交互终端"]
  end

  E3 <-->|"实时热上下文 / L1-L3 引导 / 卡点感知"| M3["M3 Tutor Agent"]
  E3 -->|"terminal_command / file_diff / verifier_result"| Artifacts[("统一实操证据流<br/>artifacts & practice_events")]
  M3 -->|"judgment_shift 判断转折"| Artifacts

  Artifacts --> M4

  subgraph M4["M4 Writing Agent"]
    W1["证据清单勾选"] --> W2["流式叙事写作 + 工具反查播报"]
    W2 --> W3["段落局部 AI 改写 / 一键润色 + remark 引用守卫"]
  end
```

---

## 2. 团队 5 人分工与职责边界

针对**“两名前端队友协作偏 UI 视觉与文档维护、两名后端队友主要依靠 AI 编程并行推进、Tech Lead 负责基座与核心集成”**的团队结构，职责按文件域物理隔离切分：

| 角色 | 分支 | 核心职责 | 文件边界概览 |
| --- | --- | --- | --- |
| **Tech Lead（总控）** | `feat/web-v2` | ① M0 地基：机械拆分 `backend/src/app.ts` 路由、冻结契约、统一分配 `066+` 迁移号；② 审核并合入所有 PR 与共享入口变更；③ 前端核心工程层实现（SSE/WS 客户端、`xterm.js`、`CodeMirror 6`、`@dagrejs/dagre`、`Milkdown`/`TipTap`、卡点遥测）；④ 端到端全链路联调 | `docs/v2/*`、`backend/src/app.ts`、`backend/src/product-types.ts`、`frontend/src/{api,stores,utils,router}/*` |
| **后端队友 A** | `be/planning-writing` | ① M0 统一 `ModelClient`（DeepSeek 主用 + 4 角色可选覆盖）；② 基于 DeepTutor 思路的书籍拆知识卡脚本与只读仓储；③ **M1 Planning Agent**（诊断拆分 + 并发路线图）；④ **M4 Writing Agent**（证据清单 + 流式叙事 + 局部改写 + 一键润色） | `backend/src/llm/*`[新建]、`scripts/knowledge-extract/*`[新建]、`backend/src/planning/*`[新建]、`backend/src/writing/*`[新建] 及对应路由/单测 |
| **后端队友 B** | `be/env-tutor` | ① **M2 真 Web 终端**：`workspace-runner` 升级 `dockerode` + WebSocket PTY + Bash Hook 证据采集；② **M2 轻量组件化 Env Builder**：文档规则化 + 5 类组件 `LabBlueprint` + 双阶段预检 + 缓存（第一批 Python/MySQL/Linux/Redis，第二批 Kafka/Nginx）；③ **M3 Tutor Agent**：热上下文编译器 + L1–L3 阶梯引导 + `StuckDetector` 卡点监控 + 参考解法兜底 | `workspace-runner/*`、`backend/src/env-builder/*`[新建]、`backend/src/tutor/*`[新建]、`backend/src/gym-build-service.ts`、`backend/src/case-*.ts`、`backend/src/environment-*.ts`、`backend/src/practice-service.ts` 及对应路由/单测 |
| **前端队友 × 2（合包）** | `fe/ui-docs` | ① 视觉令牌与五大核心页面 UI 样式精修、响应式布局与交互反馈打磨；② 持续维护根 `README.md`、`docs/v2/PROJECT_MAP.md` 与 `docs/v2/DEMO_FLOW.md` | `frontend/src/styles/*`、五大页面纯展示模板/样式、`README.md`、`docs/v2/{PROJECT_MAP,DEMO_FLOW}.md`（**严禁修改 `api/`、`stores/`、`router/`**） |

> 详细文件白名单、黑名单与 AI 编程提示词红线见各任务包：
> - [`TASK-BE-A.md`](./TASK-BE-A.md)
> - [`TASK-BE-B.md`](./TASK-BE-B.md)
> - [`TASK-FE-UI-DOCS.md`](./TASK-FE-UI-DOCS.md)

---

## 3. 「不重复造轮子」成熟开源组件复用清单

所有模块优先接入已验证的开源项目与标准库，禁止在核心链路手造脆弱轮子：

| 能力环节 | 选型方案 | 接入模块 | 解决的核心痛点 |
| --- | --- | --- | --- |
| **书籍拆解 → 知识卡** | `HKUDS/DeepTutor`（Apache 2.0）+ `HKUDS/LightRAG` 思路 | M1 知识底座 | 提取结构化知识卡与概念依赖，确保知识点正确、不靠 LLM 凭空编造 |
| **书籍 / PDF 转 Markdown** | `Docling` / `PyMuPDF4LLM` / `Marker` | M1 离线脚本 | 保留目录层级、表格与代码块，替代脆弱正则提取 |
| **权威路线骨架参考** | `kamranahmedse/developer-roadmap`（roadmap.sh JSON） | M1 知识底座 | 校验主流技术栈先后依赖，补齐主干知识点图谱 |
| **Web 真交互终端（前端）** | `@xterm/xterm` + `@xterm/addon-fit` + `@xterm/addon-web-links` | M2 / M5 | 替代“按钮式假终端”，实现浏览器真命令行交互 |
| **容器 PTY 桥接（后端）** | `dockerode` + `@fastify/websocket`（参考 `ttyd` / `educates` 模式） | M2 | 通过 Docker Engine API 直连容器 TTY 双向流，免去 C++ `node-pty` 编译坑 |
| **代码 / SQL 编辑器** | `CodeMirror 6` | M2 / M5 | Python / SQL / Shell / YAML 语法高亮与行号编辑，替代纯 `<textarea>` |
| **路线图自动防重叠布局** | `@dagrejs/dagre` + `@vue-flow/core` | M1 / M5 | 自动层次化树布局，彻底解决当前径向坐标节点重叠问题 |
| **写作 Markdown 编辑器** | `Milkdown` / `TipTap` | M4 / M5 | 替代原生 `contenteditable`，消除光标跳动与富文本粘贴污染 |
| **Markdown AST & 引用守卫** | `unified` + `remark` | M4 | 精准解析段落、提取目录、校验与剥离 `[[ref:...]]` 引用锚点 |
| **本地文档/知识检索** | `SQLite FTS5`（按需可选 `sqlite-vec`） | M1 / M2 | 零额外运维服务，复用现有 SQLite 单库完成高速检索 |

---

## 4. AI 编程协作防乱 5 条硬红线

为防止多人配合 AI 编程时出现接口漂移、合并冲突和“假完成”，全员必须遵守：

1. **先拆入口，再拉分支**：M0 由 Tech Lead 先把 `backend/src/app.ts` 机械拆分为 `backend/src/routes/{planning,workspace,tutor,writing,auth}.ts`，再由队友从 `feat/web-v2` 拉子分支，物理隔离路由冲突。
2. **文件白名单 / 黑名单刚性约束**：每次给 AI 编程助手下发任务时，必须把对应 `TASK-*.md` 顶部的「允许修改 / 严禁触碰」规则一起粘贴；PR 中出现越界文件修改直接打回。
3. **契约冻结优先，禁止自造字段**：任何跨模块 API、SSE 事件、WS 消息或数据库表结构变更，必须先更新 [`01-CONTRACTS.md`](./01-CONTRACTS.md) 并经 Tech Lead 确认，前后端禁止私自增删改字段名。
4. **禁止仅凭 Mock 单测宣告完成**：单测用于回归保护，但每个阶段交付必须附上**真实环境变量下的端到端运行证据**（真实 DeepSeek API / 真实 Docker 容器终端 / 真实浏览器链路）。
5. **1–2 天小步合并 + 每周联调**：每个子里程碑（如 `A1`、`B1`）完成后即提小 PR 合回 `feat/web-v2`，不攒跨周大 PR；数据库迁移编号统一由 Tech Lead 按 `066+` 顺序分配，严禁重编号 `001`–`065` 历史迁移。

---

## 5. 迭代排期路线图

| 阶段 | 时间目标 | 后端 A（`be/planning-writing`） | 后端 B（`be/env-tutor`） | 前端队友（`fe/ui-docs`） + Tech Lead |
| --- | --- | --- | --- | --- |
| **M0 地基** | Day 0.5–1 | —（待 Tech Lead 落完基座后拉分支） | — | **Tech Lead**：切 `feat/web-v2`、拆 `app.ts` 路由、冻结契约、确认基线测试全绿 |
| **Wave 1** | Day 2–5 | **A1** 统一 `ModelClient`；**A2** 书籍拆知识卡脚本 + `066` 迁移；**A3** M1 Planning 拆分、6–8/12 题评测、并发路线图 | **B1** `dockerode`/WS 真终端 + Hook 证据采集；**B2** 文档规则化 + 5 类组件蓝图第一批（Python / MySQL / Linux / Redis）+ 预检缓存 | **前端队友**：`tokens.css` 视觉规范、侧栏/总览/规划/路线图 UI 精修 + 重写 `README.md`<br>**Tech Lead**：前端 `xterm.js` + `CodeMirror 6` + `@dagrejs/dagre` + SSE/WS 客户端对接 |
| **Wave 2** | Day 6–9 | **A4** M4 Writing 管线（证据勾选、流式叙事、局部改写、一键润色 + `remark` 引用守卫） | **B3** M3 Tutor（热上下文、L1–L3 引导、`StuckDetector` 卡点监控、参考解法兜底）；**B4** M2 第二批扩展（Kafka KRaft/Redpanda + Nginx） | **前端队友**：实操三栏工作台、指标对比卡、三栏写作区 UI 精修 + `PROJECT_MAP.md` & `DEMO_FLOW.md`<br>**Tech Lead**：前端 `StuckDetector` 遥测、`Milkdown` 写作联动、四端全链路联调 |
| **收口验收** | Day 10 | 全链路回归测试、Bug 修复 | 全链路容器与租约回收压测、Bug 修复 | 全浏览器断点走查（1440 / 1280 / 768）与最终文档定稿 |
