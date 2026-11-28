# Knowing-Doing Web v2 跨模块接口与数据契约（唯一事实源）

> **状态**：v2.0 冻结草案（所有前后端与 Agent 开发必须严格对齐本文档）。
> **修改规则**：任何人不得私自在代码中新增或重命名跨模块字段；如需调整，先改本文档并经 Tech Lead 确认后再同步双方分支。

---

## 1. 数据库迁移编号登记表

`main` 分支（`90f3461`）当前最高迁移为 `065`，且历史中存在 `003`、`004`、`060`、`065` 四组重复数字前缀。
**硬规则**：**严禁修改或重编号 `001`–`065` 任何历史迁移文件**；新增迁移文件必须严格匹配 `^\d+_.+\.sql$`，由 Tech Lead 按下表从 `066` 起唯一分配：

| 迁移编号 | 预留文件名 | 归属任务 | 核心表与用途 |
| --- | --- | --- | --- |
| `066` | `066_knowledge_cards.sql` | 后端 A（A2） | `knowledge_books`、`knowledge_cards`、`knowledge_cards_fts`（FTS5 全文索引） |
| `067` | `067_planning_experiment_intent.sql` | 后端 A（A3） | `planning_assessments` 扩展 `mode`（`quick` \| `deep`）、路线节点扩展 `experiment_intent_json` & `knowledge_card_id` |
| `068` | `068_lab_blueprints_and_cache.sql` | 后端 B（B2） | `normalized_source_docs`、`lab_blueprints`、`lab_blueprint_cache`、`lab_preflight_runs` |
| `069` | `069_terminal_and_tutor_signals.sql` | 后端 B（B1/B3） | `workspace_terminal_sessions`、`tutor_stuck_signals`、`practice_runs` 支持 `guided_completed` 语义与 `judgment_shifts` |
| `070` | `070_writing_rewrites_and_polish.sql` | 后端 A（A4） | 证据清单勾选持久化、段落级局部改写记录、润色快照与引用校验状态 |

---

## 2. M0 统一 `ModelClient` 接口与配置契约

文件位置：`backend/src/llm/model-client.ts`[新建]

### 2.1 环境变量配置（DeepSeek 主用 + 按角色可选覆盖）

```ini
# 全局默认（线上主用 DeepSeek）
MODEL_BASE_URL=https://api.deepseek.com
MODEL_API_KEY=...
MODEL_NAME=deepseek-chat
MODEL_TIMEOUT_MS=120000

# 四个 Agent 可选独立覆盖（未设置时自动回退全局默认）
PLANNER_MODEL_BASE_URL=
PLANNER_MODEL_API_KEY=
PLANNER_MODEL_NAME=
PLANNER_MODEL_TIMEOUT_MS=

BUILDER_MODEL_BASE_URL=
BUILDER_MODEL_API_KEY=
BUILDER_MODEL_NAME=

TUTOR_MODEL_BASE_URL=
TUTOR_MODEL_API_KEY=
TUTOR_MODEL_NAME=

WRITING_MODEL_BASE_URL=
WRITING_MODEL_API_KEY=
WRITING_MODEL_NAME=
```

### 2.2 TypeScript 调用接口

```ts
export type AgentRole = 'planner' | 'builder' | 'tutor' | 'writing'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  tool_call_id?: string
  name?: string
}

export interface ModelRequestOptions {
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  disableThinking?: boolean // 仅当检测到 DeepSeek 端点且为 true 时附带 thinking: { type: 'disabled' }
  tools?: Array<Record<string, unknown>>
  signal?: AbortSignal
  retries?: number          // 默认 2；仅对 429 / 5xx / 网络瞬断指数退避重试
}

export interface ModelUsage {
  promptTokens?: number
  completionTokens?: number
  latencyMs: number
  model: string
}

export interface ModelClient {
  chat(role: AgentRole, req: ModelRequestOptions): Promise<{
    content: string
    toolCalls?: ChatMessage['tool_calls']
    usage: ModelUsage
  }>

  stream(
    role: AgentRole,
    req: ModelRequestOptions,
    onDelta: (delta: string) => Promise<void> | void,
  ): Promise<{ content: string; usage: ModelUsage }>

  structured<T>(
    role: AgentRole,
    req: ModelRequestOptions,
    schema: import('zod').ZodType<T>,
    options?: { maxRepairRounds?: number; repairSystemPrompt?: string },
  ): Promise<{ data: T; raw: string; repaired: boolean; usage: ModelUsage }>
}
```

---

## 3. 统一 HTTP 错误体与 SSE 流式事件协议

### 3.1 统一错误响应体

```ts
export interface ApiErrorBody {
  error: {
    code: string
    message: string
    retryable: boolean
    details?: Record<string, unknown>
  }
}
```

### 3.2 统一 SSE 事件帧（Planning / Env Build / Tutor / Writing 共用）

所有流式接口统一使用 `text/event-stream; charset=utf-8`，每个事件严格为：

```text
event: <phase | tool | delta | artifact | completed | failed>
data: {"event":"...","sequence":1,"timestamp":"2026-11-28T10:00:00.000Z","payload":{...}}

```

```ts
export type UnifiedStreamEventType =
  | 'phase'     // 阶段推进，例如 { phase: 'unit', label: '生成知识点分支', progress: 0.5 }
  | 'tool'      // 工具调用播报，例如 { tool: 'search_evidence', summary: '查阅优化前后 EXPLAIN' }
  | 'delta'     // 增量文本，例如 { text: '...' }
  | 'artifact'  // 阶段性局部产物，例如 { kind: 'roadmap_branch' | 'terminal_command' | 'citation', data: ... }
  | 'completed' // 任务完成，payload 为最终结果对象
  | 'failed'    // 任务失败，payload 为 { code, message, retryable }
```

---

## 4. 交接物 A：M1 知识卡 & 规划输出契约（M1 → M2）

### 4.1 权威知识卡（来自 DeepTutor 思路 + 书籍拆解）

```ts
export interface KnowledgeCard {
  id: string
  bookId: string
  bookTitle: string
  chapterPath: string               // 例: "第5章 事务与锁 / 5.3 间隙锁与幻读"
  title: string
  summary: string
  keyConcepts: string[]             // 核心概念术语
  prerequisites: string[]           // 前置知识点 key 或标题
  typicalProblems: Array<{          // 真实工程问题场景（供 M1/M2 出题与造故障）
    title: string
    symptom: string
    rootCause: string
  }>
  sourceAnchor: string              // 书内定位锚点（页码/小节）
  tags: string[]
}
```

### 4.2 规划输出实验蓝图意图（`NodeExperimentIntent`）

Planning Agent 产出的实验叶节点必须附带以下标准字段，交接给 M2 Env Builder（Planning **不负责**查文章或搭建容器）：

```ts
export type SupportedRuntime =
  | 'python'
  | 'mysql'
  | 'linux_shell'
  | 'redis'
  | 'kafka'
  | 'nginx'
  | 'go'
  | 'postgresql'

export interface NodeExperimentIntent {
  nodeId: string
  knowledgeCardId?: string          // 命中书籍知识卡时必填
  title: string
  objective: string                 // 动手要解决的核心工程问题
  targetGap: string                 // 对应诊断出的薄弱维度说明
  learnerLevel: 'unknown' | 'exposed' | 'applied' | 'independent' | 'advanced'
  suggestedRuntime: SupportedRuntime
  verificationGoal: string          // 学生在终端/代码里应观察到的客观结果
  topicKeywords: string[]           // 供 M2 匹配课程/知乎文章/组件模板
}
```

### 4.3 M1 新增 / 调整 API

- `POST /api/product/planning-sessions/:sessionId/assessments`
  - 请求体新增可选字段：`{ mode?: 'quick' | 'deep', clientRequestId?: string }`
  - `quick`（默认）：**6–8 题**，覆盖 3–4 个核心维度；`deep`：**12 题**，覆盖 4–6 个维度。
  - **隐私红线**：返回给前端的题目 DTO **严禁包含** `rubric`、`referenceAnswer`、`answerKey`、`answerHash`。
- `GET /api/product/roadmap-generation-runs/:id/stream`
  - 遵循 §3.2 统一 SSE 协议；每完成 `domain` / `module` / 单个 `unit` 分支即推送 `event: artifact`（`kind: 'roadmap_branch'`），供前端渐进绘制路线图。

---

## 5. 交接物 B：M2 文档规则化 & 组件化实验蓝图契约

### 5.1 文档规则化结果（`NormalizedSourceDoc`）

支持两种来源归一化：**① 知乎/书籍 RAG 自动检索结果**；**② 用户直接粘贴课程文档/技术文章 Markdown 或 URL**。

```ts
export interface NormalizedSourceDoc {
  id: string
  sourceType: 'zhihu_article' | 'book_chapter' | 'pasted_markdown' | 'url'
  title: string
  sourceUrl?: string
  problemStatement: string          // 提取出的真实工程故障或任务背景
  extractedSnippets: Array<{
    kind: 'code' | 'sql' | 'config' | 'command' | 'error_log'
    language?: string
    content: string
    context: string
  }>
  keyConcepts: string[]
  contentHash: string               // sha256，用于缓存指纹
}
```

### 5.2 五类标准可组合实验组件（`LabBlueprint`）

Env Builder Agent 不直接写不可控的 Dockerfile/大段命令，而是产出如下 5 类组件 JSON，由平台确定性引擎校验并渲染容器：

```ts
export interface LabBlueprint {
  version: 2
  blueprintHash: string
  runtime: {
    primary: SupportedRuntime       // 第一批: python | mysql | linux_shell | redis；第二批: kafka | nginx
    imageRef: string                // 来自平台白名单镜像表
    initServices?: string[]         // 如 ['redis-server'] 或 ['mysqld']
  }
  workspaceAssets: Array<{
    path: string                    // 相对 /workspace，禁止 .. 与绝对路径
    content: string
    editable: boolean
  }>
  problemSpec: {
    title: string
    scenario: string                // 贴近生产的场景描述（不泄露答案）
    symptom: string                 // 初始可复现的故障现象
  }
  taskSteps: Array<{
    key: string
    title: string
    instruction: string
    expectedObservation: string
    suggestedCommands: string[]     // 可一键填入终端的推荐命令
  }>
  // ⚠️ 服务端私有字段：绝不下发给前端或 Tutor Prompt
  verifier: {
    checks: Array<{
      id: string
      label: string
      command: string               // 平台侧在容器内执行
      expectExitCode: number
      stdoutRegex?: string
      metricExtractRegex?: string   // 用于提取前后指标对比（如耗时、rows、QPS）
    }>
  }
  // ⚠️ 服务端私有字段：仅在 L3 之后用户显式点击“查看参考解法”时下发
  referenceSolution: {
    explanation: string
    patchFiles: Array<{ path: string; content: string }>
    verifyCommands: string[]
  }
}
```

### 5.3 M2 环境构建新增 API

- `POST /api/product/env-builds`
  - 请求体：`{ planUnitId?: string, experimentIntent?: NodeExperimentIntent, customSource?: { kind: 'pasted_markdown' | 'url' | 'zhihu_article', title?: string, content: string } }`
  - 响应：`202 Accepted`，`{ buildJobId: string, cacheHit: boolean }`
- `GET /api/product/env-builds/:buildJobId/stream`
  - 遵循 §3.2 统一 SSE 协议，推送 `normalizing_doc → generating_blueprint → provisioning → preflight_initial_fail → preflight_solution_pass → ready`。

---

## 6. 交接物 C：真 Web 终端与统一实操证据流（M2 → M3 & M4）

### 6.1 `ArtifactKind` 扩展（复用 `artifacts` 与 `practice_events`）

在保留既有枚举基础上，标准化以下实操证据结构（`payload` / `metadata` JSON 规范）：

| `ArtifactKind` | 产生时机 | 标准结构字段 |
| --- | --- | --- |
| `terminal_command` | 学生在 Web 终端执行每条命令结束时（Hook 自动采集） | `{ command, cwd, exitCode, stdoutTail, stderrTail, durationMs }`（单条输出截断 ≤ 4KB） |
| `file_diff` | 编辑器保存文件时 | `{ path, unifiedDiff, linesAdded, linesRemoved }` |
| `verifier_result` | 点击“运行验证”时 | `{ passed, checks: [{ id, label, passed, actual }], metricsBefore?, metricsAfter? }` |
| `judgment_shift` | Tutor 对话/反思确认认知转折时 | `{ initialHypothesis, keyEvidenceRef, revisedConclusion }` |

### 6.2 WebSocket 真交互终端协议

- **端点**：`WS /api/product/workspaces/:workspaceRunId/terminal`（握手沿用现有签名设备 Cookie 鉴权 + 同源检查）
- **Client → Server 消息**：
  ```ts
  type TerminalClientMessage =
    | { type: 'input'; data: string }
    | { type: 'resize'; cols: number; rows: number }
    | { type: 'ping' }
  ```
- **Server → Client 消息**：
  ```ts
  type TerminalServerMessage =
    | { type: 'output'; data: string }
    | { type: 'status'; status: 'connected' | 'closed' | 'expired'; reason?: string }
    | { type: 'command_recorded'; artifactId: string; command: string; exitCode: number }
    | { type: 'stuck_signal'; signal: StuckSignal }
  ```

---

## 7. M3 Tutor Agent & 卡点感知契约

### 7.1 Tutor 引导档位与请求/SSE 响应

- `POST /api/product/practice-runs/:runId/tutor/stream`（遵循 §3.2 SSE 协议）
  - 请求体：`{ message: string, hintLevelOverride?: 1 | 2 | 3, triggerSource?: 'user' | 'stuck_bubble' }`
  - `completed` 事件 payload：
    ```ts
    {
      reply: string,
      hintLevelUsed: 1 | 2 | 3,
      nextQuestion: string,               // 动态生成，禁止写死模板
      suggestedActions: string[],         // 如可执行命令或下一步提问
      referencedArtifactIds: string[],
      canRevealReferenceSolution: boolean // 仅在达到 L3 后置 true
    }
    ```

### 7.2 前端状态遥测 & 卡点信号（`StuckDetector`）

- **端点**：`POST /api/product/practice-runs/:runId/telemetry`
  - 请求体：`{ eventType: 'idle_stall' | 'edit_thrash' | 'tab_switch', taskKey: string, durationMs?: number, metadata?: Record<string, unknown> }`
  - 响应：`{ stuckDetected: boolean, signal?: StuckSignal }`
  ```ts
  export interface StuckSignal {
    id: string
    rule: 'repeated_error' | 'idle_stall' | 'edit_thrash' | 'verify_loop'
    reason: string            // 例："最近 3 次执行都遇到 ConnectionRefusedError"
    suggestedPrompt: string   // 用户点击气泡后自动发送给 Tutor 的预设问题
    cooldownUntil: string     // ISO 时间戳，同任务 3 分钟内不重复打扰
  }
  ```

### 7.3 参考解法兜底与诚实完成状态

- **端点**：`POST /api/product/practice-runs/:runId/reference-solution`
  - 前置门禁：当前练习必须已达到 L3 提示档位（否则返回 `409 solution_locked_until_l3`）。
  - 副作用：在服务端记录 `solution_revealed = true`，该练习后续通过 Verifier 后状态记为 **`guided_completed`**，严格区分于独立完成的 **`verified`**。

---

## 8. M4 Writing Agent 写作契约

- `GET /api/product/practice-runs/:runId/writing/evidence-checklist`
  - 返回按时间线分组的证据清单：`{ items: Array<{ artifactId, kind, title, summary, timestamp, defaultSelected: boolean }>, judgmentShifts: Array<...> }`，供用户先扫一眼并勾选。
- `POST /api/product/practice-runs/:runId/writing/draft-stream`
  - 请求体：`{ selectedArtifactIds: string[], title?: string }`
  - 遵循 §3.2 SSE 协议：`phase(indexing)` → `tool(...)` → `delta(markdownChunk)` → `completed({ documentId, blocks, citations })`。
- `POST /api/product/practice-runs/:runId/writing/blocks/:blockId/rewrite`
  - 请求体：`{ mode: 'deepen_principle' | 'add_evidence' | 'concise' | 'custom', instruction?: string, extraArtifactIds?: string[] }`
  - SSE 流式返回候选片段，前端显示局部 Diff，用户点击采用才落库。
- `POST /api/product/practice-runs/:runId/writing/humanize`
  - 触发 `humanizer-zh` 一键润色，经 `remark` 引用守卫校验通过后返回 `{ document, citationReport: { preservedCount, repairedCount } }`。
- `GET /api/product/practice-runs/:runId/writing/export?format=markdown|zhihu`
  - 返回已剥离内部 `[[ref:...]]` 锚点的纯净 Markdown 文本与可选文末「复现步骤 & 参考资料」附录。
