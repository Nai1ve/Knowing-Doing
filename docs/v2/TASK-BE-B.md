# 后端队友 B 任务包：M2 环境搭建与真 Web 终端 + M3 实验导师

> **你的分支**：`be/env-tutor`（从 `feat/web-v2` 拉取；开工前等 Tech Lead 完成 M0 路由拆分与后端 A 落地 `ModelClient` 接口后拉取最新 `feat/web-v2`）
> **联调对象**：与 Tech Lead 对接 `xterm.js` WebSocket 终端和前端遥测；与后端队友 A 通过 [`01-CONTRACTS.md`](./01-CONTRACTS.md) 中的 `NodeExperimentIntent` 和统一 `artifacts` 解耦，**双方不直接修改对方代码**。

---

## ⚠️ 给 AI 编程助手的强制规则（每次派活必贴）

```text
1. 唯一契约源：先读取 docs/v2/01-CONTRACTS.md，所有接口路径、WS 消息、ArtifactKind、LabBlueprint 组件格式与错误码必须逐字对齐，严禁私自改名。
2. ✅ 允许修改的文件（白名单）：
   - workspace-runner/*（升级 dockerode + WebSocket PTY + 命令采集）
   - backend/src/env-builder/* [新建]（文档规则化、组件蓝图、预检、缓存）
   - backend/src/gym-build-service.ts, backend/src/case-*.ts, backend/src/environment-*.ts
   - backend/src/workspace-runner-client.ts, backend/src/mysql-dynamic-case-service.ts
   - backend/src/tutor/* [新建], backend/src/tutor.ts, backend/src/context.ts, backend/src/practice-service.ts, backend/src/mixed-gym-service.ts
   - backend/src/routes/workspace.ts, backend/src/routes/tutor.ts（M0 拆出后）
   - backend/migrations/product/068_lab_blueprints_and_cache.sql, 069_terminal_and_tutor_signals.sql（仅按契约登记号新建，禁止修改 001-065）
   - 对应的 backend/test/*.test.ts 与 workspace-runner/test/*.test.ts
3. ⛔ 严禁触碰的文件（黑名单）：
   - frontend/
   - backend/src/llm/model-client.ts（只能调用，不能改写）
   - backend/src/planning/*, backend/src/agent-planning.ts, backend/src/planning*.ts
   - backend/src/writing/*, backend/src/writing-*.ts, backend/src/curation-service.ts
   - backend/src/app.ts, backend/src/product-types.ts（如需追加类型或路由接线，在 PR 说明中列出，由 Tech Lead 合并）
4. 安全红线不可破：容器沙箱必须坚持 --network none、非 root、--cap-drop=ALL、内存/CPU/PIDs 配额与租约自动销毁；绝不能把隐藏 Verifier 脚本或参考解法泄露给前端或未达 L3 的 Tutor。
```

---

## 阶段 B1：真 Web 交互终端 + 统一实操证据采集（M2 底座）

### 目标
彻底淘汰目前 `workspace-runner` 的“按钮式 HTTP 单次执行”假终端，改为**容器真实 PTY + WebSocket 双向交互终端**，并无感采集终端与编辑器证据供 M3 和 M4 使用。

### 关键实现要点
1. **`workspace-runner` 升级（引入 `dockerode` + `@fastify/websocket`）**：
   - 使用 **`dockerode`**（参考 `tsl0922/ttyd` / `educates` 模式）直连 Docker Engine API 创建和附加容器 `exec` TTY 流，支持 `resize(cols, rows)` 与双向字节流，**不需要编译 C++ `node-pty`**。
   - 保留既有安全限制：`--network none`、非 root 用户、`--cap-drop=ALL`、`--security-opt no-new-privileges`、tmpfs/memory/cpu/pids 配额、空闲与总租约到期自动销毁容器。
   - 开放内部 WS 接口，由 `backend` 鉴权（校验设备 Cookie Session 与归属权）后代理为 `WS /api/product/workspaces/:workspaceRunId/terminal`（格式见契约 §6.2）。
2. **无感实操证据采集（统一写 `artifacts`）**：
   - **终端命令采集**：在容器启动时注入只读 Shell Hook（如 Bash `PROMPT_COMMAND` / `DEBUG` trap 写容器内受控事件文件或流标记），每条命令执行完毕自动上报 `{ command, cwd, exitCode, stdoutTail, stderrTail, durationMs }` 到后端落库为 `terminal_command`，并向 WS 推送 `{ type: 'command_recorded', ... }`。
   - **文件 Diff 采集**：编辑器保存文件时计算与上一次版本的 unified diff，落库为 `file_diff`。
   - **Verifier 结构化指标**：运行验收脚本时将通过状态与前后指标对比落库为 `verifier_result`。

### 验收标准
- `workspace-runner` 拉起真实 Docker 容器，通过 WebSocket 连接后可交互式执行 `ls`、`vim`/`cat`、`python`、`pytest` 等命令并正确回显 ANSI 颜色与窗口缩放；
- 执行命令与保存文件后，SQLite `artifacts` 表中自动生成对应的 `terminal_command` 与 `file_diff` 记录。

---

## 阶段 B2：轻量组件化 Env Builder 第一批（取代重型 OpenHands 自动构建）

### 目标
用**「文档规则化 → LLM 生成 5 类组件 JSON → 平台确定性渲染容器 → 双阶段预检 + 缓存」**的轻量可控架构，替代之前慢且易失败的 OpenHands 重型自由构建，并支持从**课程/知乎文章/书籍知识卡**动态搭出贴近生产问题的实验环境。

### 关键实现要点
1. **文档规则化器（`backend/src/env-builder/source-normalizer.ts`）**：
   - 统一摄入 `NodeExperimentIntent`（关联书籍知识卡 / 知乎文章）或用户直接粘贴的课程 Markdown / URL，规则清洗并调用 `ModelClient` 提炼为 `NormalizedSourceDoc`（契约 §5.1），提取出核心故障场景、代码/SQL/配置/报错片段。
2. **5 类标准实验组件蓝图（`backend/src/env-builder/blueprint-generator.ts`）**：
   - 调用 `ModelClient.structured('builder', ...)` 严格产出 `LabBlueprint` JSON（契约 §5.2），彻底摆脱之前 `openhands-build.py` 写死 `orders` 表的限制：
     - `runtime` + `workspaceAssets` + `problemSpec` + `taskSteps` + `verifier` + `referenceSolution`。
   - 平台侧做严格路径校验（禁 `..`、禁绝对路径）与资源/命令安全检查。
3. **第一批 4 大核心运行时模板镜像与确定性装配**：
   - **Python**（`python-3.12` + `pytest` + 常用库）
   - **MySQL 8**（动态建表与造数脚本 + `mysql` CLI / SQL 工作台）
   - **Linux Shell**（通用排障容器：预装 `curl`、`ss`、`jq`、`strace`、模拟日志与轻量故障进程）
   - **Redis**（`redis-server` + `redis-cli` + 预设键值/慢查询/内存淘汰/持久化故障场景）
4. **双阶段自动预检 + 指纹缓存（`068` 迁移）**：
   - **预检 Gate**：拉起临时验证容器跑 `verifier` —— ① 初始态必须**失败**（证明故障真实存在）；② 应用 `referenceSolution` 后必须**通过**（证明题目有解且验证脚本有效），通过后立即销毁临时环境。
   - **指纹缓存**：按 `(knowledgeCardId / sourceContentHash + runtime + version)` 缓存已通过预检的 `LabBlueprint` 和底座快照，二次进入秒开，无需重调 LLM 和预检。

### 验收标准
- 分别输入 4 份真实技术文章/知识卡（Python Bug、MySQL 慢查询、Linux 进程/端口排障、Redis 缓存穿透/大 Key），均能在 15–30 秒内生成 `LabBlueprint`、通过双阶段预检并进入真终端开始动手；
- 二次创建相同输入命中指纹缓存，秒级进入终端。

---

## 阶段 B3：M3 Tutor Agent + 前端状态卡点监控 + 参考解法兜底

### 目标
取消直接实验前的多余拦截——学生**直接进终端**，由 Tutor 第一句开场引导，边敲命令边根据实时上下文给出 L1–L3 启发式指导，并能通过前端状态监控主动感知用户“卡住”。

### 关键实现要点
1. **有界热上下文编译器（`backend/src/tutor/context-builder.ts`）**：
   - 每次调用 Tutor 时，从统一 `artifacts` 组装 ≤ 4000 tokens 的实时上下文：
     1. 当前实验场景与当前 Task（**严禁注入 `verifier` 源码与 `referenceSolution`**）；
     2. 最近 8–10 条 `terminal_command`（命令 + 退出码 + 报错摘要）；
     3. 最近保存的 `file_diff`；
     4. 最近一次 `verifier_result` 失败项；
     5. 最近 8 轮 `user / assistant` 标准多轮对话历史；
     6. 关联 `NormalizedSourceDoc` 的 1–2 段原理摘要（标注来源，防幻觉）。
2. **L1–L3 阶梯引导与动态追问（`backend/src/tutor/tutor-service.ts`）**：
   - 废除 `tutor.ts` 中按 stage 写死的静态 `nextQuestion` 与 `suggestedActions`，每次流式回复后输出**与当前报错/操作强相关的 1 个追问 + 2 个可执行建议**。
   - 根据学生在当前任务中的连续失败/求助次数自动进阶：
     - **L1（观察引导）**：指明去查哪条命令、哪段日志或哪个指标；
     - **L2（假设聚焦）**：收敛到 1–2 个可能根因，给出一条最小排查命令；
     - **L3（步骤脚手架）**：给出清晰修复步骤与方向，留最后一步让用户在终端实操验证；同时置 `canRevealReferenceSolution = true`。
   - **沉淀认知转折**：识别并记录 `judgment_shift` 到 `artifacts`，供 M4 Writing 使用。
3. **卡点感知引擎 `StuckDetector`（`069` 迁移）**：
   - 消费两部分信号：① 后端终端连续 ≥ 3 次同类非零错误（经 WS 推送 `stuck_signal`）；② 前端上报 `POST /api/product/practice-runs/:runId/telemetry`（`idle_stall` 空转超时、`edit_thrash` 反复修改未验证、`tab_switch` 高频切屏）。
   - 命中后记录 `tutor_stuck_signals`，**设置 3 分钟冷却期**（绝不连续弹窗轰炸），返回温和提示词供前端侧栏亮气泡；用户点击气泡才发请求调用 DeepSeek。
4. **参考解法兜底端点（`POST /api/product/practice-runs/:runId/reference-solution`）**：
   - 仅 L3 后解锁；返回 `referenceSolution` 并将当前 `practice_run` 标记为 `solution_revealed = true`。后续通过 Verifier 时诚实记为 **`guided_completed`**，不伪造独立 `verified`。

### 验收标准
- 新建实验直接进入终端，Tutor 首条开场白基于当前实验场景发出合理引导；
- 故意在终端连续敲错 3 次命令，或上报 `idle_stall`，系统触发 `stuck_signal` 且 3 分钟内不重复触发；
- 连续求助从 L1 升到 L3 后解锁「查看参考解法」，查看并通关后数据库正确记为 `guided_completed`；
- Prompt 与接口响应中全程无任何隐藏 `verifier` 泄露。

---

## 阶段 B4：M2 第二批运行时组件扩展（Kafka + Nginx）

### 目标
沿阶段 B2 的 `LabBlueprint` 与确定性渲染器插槽，平滑接入：
1. **Kafka**：采用 **Kafka KRaft 单节点** 或 **Redpanda**（单容器、无 ZooKeeper、秒级启动、100% 兼容 Kafka 协议），支持主题/分区/消费组积压/偏移量排查实验；
2. **Nginx**：支持反向代理 502、超时参数、缓存/限流、Rewrite 配置排障实验。

### 验收标准
- Kafka 与 Nginx 各跑通至少 1 份真实故障文章的蓝图生成、双阶段预检、真终端排查与 Verifier 验证闭环。
