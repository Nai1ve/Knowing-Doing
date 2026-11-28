# 后端队友 A 任务包：M0 模型基座 + 知识卡底座 + M1 规划 + M4 写作

> **你的分支**：`be/planning-writing`（从 `feat/web-v2` 拉取；开工前等 Tech Lead 完成 M0 路由拆分后拉取最新 `feat/web-v2`）
> **联调对象**：与 Tech Lead 对接前端数据流；与后端队友 B 通过 [`01-CONTRACTS.md`](./01-CONTRACTS.md) 中的交接物 A（`NodeExperimentIntent`）和交接物 C（统一 `artifacts`）解耦，**双方不直接修改对方代码**。

---

## ⚠️ 给 AI 编程助手的强制规则（每次派活必贴）

```text
1. 唯一契约源：先读取 docs/v2/01-CONTRACTS.md，所有请求路径、JSON 字段、SSE 帧格式、错误码与迁移号必须逐字对齐，严禁私自改名或增删字段。
2. ✅ 允许修改的文件（白名单）：
   - backend/src/llm/* [新建]
   - scripts/knowledge-extract/* [新建]
   - backend/src/planning/* [新建]
   - backend/src/agent-planning.ts, backend/src/planning.ts, backend/src/planning-context.ts
   - backend/src/writing/* [新建]
   - backend/src/writing-agent.ts, backend/src/writing-service.ts, backend/src/curation-service.ts
   - backend/src/routes/planning.ts, backend/src/routes/writing.ts（M0 拆出后）
   - backend/migrations/product/066_knowledge_cards.sql, 067_planning_experiment_intent.sql, 070_writing_rewrites_and_polish.sql（仅按契约登记号新建，禁止修改 001-065）
   - 对应的 backend/test/*.test.ts
3. ⛔ 严禁触碰的文件（黑名单）：
   - case-builder-agent/, workspace-runner/, frontend/
   - backend/src/gym-build-service.ts, backend/src/case-*.ts, backend/src/environment-*.ts
   - backend/src/tutor*, backend/src/context.ts, backend/src/practice-service.ts, backend/src/mixed-gym-service.ts
   - backend/src/app.ts, backend/src/product-types.ts（如需追加类型或路由接线，在 PR 说明中列出，由 Tech Lead 合并）
4. 验收原则：禁止只通过 Mock 单测就宣称完成，必须提供针对真实 DeepSeek API 与本地 SQLite 的端到端验证命令和实测结果。
```

---

## 阶段 A1：统一 `ModelClient` 基座（M0）

### 目标
替换目前散落在 `agent-planning.ts`、`writing-agent.ts` 等处各自手写的 `fetch` 调用，建立统一模型网关。

### 关键实现要点
1. 新建 `backend/src/llm/model-client.ts` 与 `backend/src/llm/config.ts`，实现 [`01-CONTRACTS.md` §2](./01-CONTRACTS.md#2-m0-统一-modelclient-接口与环境变量契约) 的 `ModelClient` 接口：
   - **主用 DeepSeek + 4 角色覆盖**：优先读 `PLANNER_MODEL_*` / `WRITING_MODEL_*` 等，未配则回退全局 `MODEL_*`。
   - **提供商兼容**：仅当目标 URL 为 DeepSeek 且 `disableThinking !== false` 时附带 `thinking: { type: 'disabled' }`，不污染通用 OpenAI 兼容端点。
   - **重试策略**：内置指数退避重试（默认 2 次），仅对 `429`、`5xx`、网络超时/断开重试；`400`/`401`/`403` 立即失败。
   - **结构化输出修复**：`structured()` 自动剥离 `<think>` 与 Markdown 代码围栏，跑 `JSON.parse` + Zod 校验；校验失败时把 Zod error issues 发给模型进行最多 1–2 轮定点修复。
   - **可观测日志**：每次调用打印结构化 JSON 日志：`{ role, model, latencyMs, promptTokens, completionTokens, repaired, errorCode }`。

### 验收标准
- 单元测试覆盖：`thinking` 开关条件判断、429/500 重试与 401 不重试、`structured()` 损坏 JSON 自动修复；
- 使用真实 DeepSeek Key 跑通一次 `chat`、`stream`、`structured` 冒烟脚本。

---

## 阶段 A2：基于 DeepTutor 思路的“书籍拆解 → 权威知识卡库”

### 目标
解决“大模型直接编路线容易胡说八道”的问题，参考开源项目 **`HKUDS/DeepTutor`**（Apache 2.0）的知识抽取管线，建立**只读权威知识卡库**作为 M1 规划的事实底座。

### 关键实现要点
1. **离线拆解工具（`scripts/knowledge-extract/`）**：
   - 借鉴 `HKUDS/DeepTutor` 的文档切分 + 实体概念关系抽取思路，配合开源 **`PyMuPDF4LLM`** 或 **`Docling`** 把技术书籍（PDF / Markdown）按章节解析。
   - 结合 `kamranahmedse/developer-roadmap`（roadmap.sh 开源 JSON）校验前置依赖关系。
   - 输出标准 `KnowledgeCard` JSON（见契约 §4.1）：含核心概念、前置依赖、**真实工程问题场景（`typicalProblems`）**、书内锚点。
   - 首轮样板库先覆盖核心 4 大方向：**Python、MySQL、Linux Shell、Redis**（可用开源技术书或权威文档章节先建 40–80 张高质量知识卡）。
2. **数据库与只读仓储**：
   - 新增迁移 `066_knowledge_cards.sql`：建 `knowledge_books`、`knowledge_cards`、`knowledge_cards_fts`（SQLite FTS5 索引，支持中文/英文关键词匹配）。
   - 新建 `backend/src/planning/knowledge-card-repository.ts`：提供按关键词、能力域、前置依赖查询知识卡的方法。

### 验收标准
- 跑通离线导入脚本，将至少 2 份真实技术教材/文档拆解并导入 SQLite；
- SQLite FTS5 查询“MySQL 慢查询 索引”等关键词可在 10ms 内返回带 `typicalProblems` 的标准知识卡。

---

## 阶段 A3：M1 Planning Agent 重构与提速

### 目标
为 Planning Agent 瘦身减负：把 1745 行的 `agent-planning.ts` 拆清，**剥离 RAG 查文章与搭环境职责**，专注于「快速精准摸底 → 结合知识卡排好动手实践路线」。

### 关键实现要点
1. **模块拆分**（原 `agent-planning.ts` 保留薄门面导出保证既有测试不破）：
   - `backend/src/planning/schemas.ts`
   - `backend/src/planning/dialogue-service.ts`（基线对话）
   - `backend/src/planning/assessment-service.ts`（水平诊断）
   - `backend/src/planning/roadmap-generator.ts`（路线编译）
   - `backend/src/planning/plan-adjustment.ts`（路线微调）
2. **1A 水平诊断优化**：
   - **简历事实卡**：简历解析完成后提取结构化事实卡放入 `system` 上下文，基线对话 Prompt 明确约束**不重复问简历或首轮目标里已明确的事**，最多 3 轮切入测评。
   - **双档题量（`067` 迁移）**：支持 `mode: 'quick' | 'deep'`，**默认 `quick`（6–8 题）**，可选 `deep`（12 题）；结合简历和目标定制维度。
   - **隐私隔离不可破**：任何公开 DTO 严禁泄露 `rubric` / `referenceAnswer` / `answerKey`。
3. **1B 路线规划优化（查知识卡 + 并发 + 渐进 SSE）**：
   - **主查知识卡库**：根据诊断画像从 `KnowledgeCardRepository` 检索候选知识卡，跳过已掌握项，围绕薄弱点排序生成**以动手实践为主、结合真实工程问题**的路线节点。
   - **受控并发提速**：`domain` → `module` 产出后，各 `module` 的 `unit` 生成改为**并发度 3** 并行调用（复用 `roadmap_generation_phase_attempts` 缓存单分支失败重试）。
   - **渐进式 SSE**：实现 `GET /api/product/roadmap-generation-runs/:id/stream`，遵循 [`01-CONTRACTS.md` §3.2](./01-CONTRACTS.md#32-统一-sse-事件帧)，每产出一个 `domain` / `module` / `unit` 分支立即推送 `artifact`。
   - **标准交接输出**：每个实验叶节点必须产出完整 `NodeExperimentIntent`（见契约 §4.2）。

### 验收标准
- 上传真实 PDF 简历 → 2–3 轮对话不重复追问 → 默认 6–8 题快速测评（检查网络响应无私有字段）→ 确认需求 → 并发生成路线图（SSE 实时收到局部节点，耗时较串行明显下降）；
- 生成节点 100% 携带合法 `NodeExperimentIntent`；
- `backend/test/` 中既有 `agent-planning.test.ts` 与新增并发/知识卡测试全绿。

---

## 阶段 A4：M4 Writing Agent 叙事写作重构

### 目标
清理旧 10 章节固定 JSON 模板与双管线冗余，升级为「**先扫一眼勾选证据 → 流式叙事 + 实时播报反查 → 局部改写 → 一键去 AI 味润色与引用守卫**」的写作体验。

### 关键实现要点
1. **证据清单接口（`GET .../writing/evidence-checklist`）**：
   - 从统一 `artifacts` 表读取本次实验的 `terminal_command`（自动折叠重复报错只留关键转折）、`file_diff`、`verifier_result`（前后指标对比）、`judgment_shift`（M3 沉淀的认知转折）及关联知识卡，供用户勾选或剔除。
2. **流式叙事管线（`POST .../writing/draft-stream`）**：
   - 遵循统一 SSE 协议：
     - `phase(indexing)`：汇编用户勾选的证据包；
     - `tool(...)`：Tool Calling 阶段每调一次 `search_evidence` / `read_evidence` / `get_practice_timeline` / `get_judgment_shifts` 实时向前端推送一条可读播报；
     - `delta(...)`：反查完成后切 `stream: true` 实时吐出 Markdown 正文，保留 `[[ref:<type>:<id>]]` 锚点。
   - **诚实边界**：Prompt 严禁编造未在勾选证据中出现过的命令输出、指标或结论。
3. **段落级局部改写（`POST .../writing/blocks/:blockId/rewrite`）**：
   - 支持 4 种模式：`deepen_principle`（结合知识卡补原理）、`add_evidence`（融入指定证据）、`concise`（精简）、`custom`（自定义要求）；SSE 流式输出改写候选片段，不直接覆盖原文。
4. **一键去 AI 味润色 + `remark` 引用守卫（`POST .../writing/humanize`）**：
   - 改为初稿完成后由用户手动一键触发，调用 `vendor/skills/humanizer-zh/SKILL.md`。
   - 引入 **`unified` + `remark`** 解析 AST，做程序化 **Citation Guard**：检查润色后所有 `[[ref:...]]` 是否合法存在、是否有整段丢失；若发现某段丢失引用，自动定向修补或告警。
5. **干净导出（`GET .../writing/export`）**：
   - 用 `remark` AST 剥离内部 `[[ref:...]]` 标记，可选文末附「复现命令清单 & 参考知识卡」，支持 `markdown` 与 `zhihu` 两种格式。

### 验收标准
- 使用一条真实终端实验记录，调用清单接口 → 勾选证据 → 流式生成文章（实时看到 `tool` 反查与 `delta` 正文）→ 局部改写一段 → 一键润色后所有引用 ID 100% 合法可点击 → 导出 `.md` 无 `[[ref:...]]` 残留。
