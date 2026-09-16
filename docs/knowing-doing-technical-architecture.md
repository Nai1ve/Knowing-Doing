# Knowing-Doing 技术架构说明

> 本文描述仓库当前的实现架构，而非产品愿景。对于受 Feature Flag、外部平台授权或部署配置约束的能力，本文明确标注其运行前提。

## 1. 系统目标与边界

Knowing-Doing 是一个面向工程技能学习的闭环系统。它不把学习过程简化为“看资料”或“完成一次实验”，而是将用户目标、能力诊断、学习路线、知识问答、受控运行时实践、反思与能力证据统一到一条可恢复、可验证的流程中。

核心闭环如下：

```text
身份与上下文
  → 分阶段 Planner
  → 已确认的学习路线
  → Practice Card
  → Knowledge Check + Runtime Practice + Reflection
  → 验证结果与能力证据
  → 后续路线调整与写作沉淀
```

系统的基本原则是：模型可以协助生成和解释，但不能替代用户完成实践，也不能自行宣布学习目标、环境或能力验证已经成立。最终状态由产品服务、持久化状态机和独立 Verifier 共同决定。

## 2. 总体架构

项目采用单仓库、多进程协作的 TypeScript 架构，而非单体 Next.js 应用。Vue 前端负责交互；Fastify 产品 API 承担业务、身份和状态编排；受控 Builder 与 Runner 负责 Docker 相关的环境构建和实践执行。

| 层级 | 主要职责 | 当前实现 |
| --- | --- | --- |
| 呈现层 | 规划、测评、路线、卡片、Gym、写作与设置界面 | Vue 3、Vite、Vue Router、Pinia |
| 产品 API 层 | 身份、业务 API、SSE、幂等、状态门禁与错误模型 | Fastify + TypeScript |
| 智能编排层 | 规划、测评、卡片、Tutor、写作和构建任务编排 | 服务端 Agent Service + 结构化模型适配器 |
| 实践运行时层 | MySQL Lab、Python Workspace、构建、预检、修复与租约回收 | `EnvironmentBuildOrchestrator`、`workspace-runner`、`case-builder-agent` |
| 持久化层 | 用户、会话、路线、证据、来源、卡片、构建与学习记录 | SQLite + 顺序迁移 |
| 外部能力层 | 知乎 OAuth、搜索、直答、PDF 解析与模型服务 | Zhihu Adapter / Gateway、DeepSeek 兼容接口 |

```text
┌──────────────┐      HTTPS / Cookie / CSRF       ┌──────────────────────────────┐
│ Vue Frontend │ ───────────────────────────────→ │ Fastify Product API          │
│ Routes/Pinia │ ←──── DTO / SSE / safe events ── │ Identity + Services          │
└──────────────┘                                   └──────────────┬───────────────┘
                                                                    │
                   ┌────────────────────────────────────────────────┼───────────────────────────┐
                   │                                                │                           │
          ┌────────▼─────────┐                            ┌─────────▼──────────┐     ┌────────▼─────────┐
          │ SQLite Product DB │                            │ Model Providers    │     │ Zhihu Platform    │
          │ migrations/events │                            │ Planner/Tutor/etc. │     │ OAuth/Search/PDF  │
          └──────────────────┘                            └────────────────────┘     └──────────────────┘
                                                                    │
                                                   ┌────────────────▼────────────────┐
                                                   │ Controlled Runtime Boundary      │
                                                   │ case-builder-agent / Runner      │
                                                   │ Docker / MySQL / Python          │
                                                   └─────────────────────────────────┘
```

## 3. 主要业务流水线

### 3.1 身份、简历与学习上下文

首次访问时，后端可以创建服务端签名的设备会话。会话 ID 置于 `HttpOnly` Cookie，修改类请求还必须携带与服务端记录匹配的 CSRF Token。生产模式不信任客户端任意传入的 learner ID。

简历可进入持久化解析任务：系统保存解析状态、租约、错误码和文本结果；在启用知乎 PDF 解析配置时优先调用其异步任务接口，必要时可以降级为本地 `pdfjs` 解析。解析结果被编译为 Planner 的上下文证据，而不是直接覆盖已有用户画像。

### 3.2 分阶段 Planner

`AgentPlanningService` 以服务端状态机控制规划流程：

```text
baseline
→ assessment_preparing
→ assessment_answering
→ assessment_evaluating
→ requirements
→ requirements_review
→ ready
→ generating
→ proposed
→ confirmed
```

- **baseline**：结合用户文字、简历和已有证据确认方向与基础水平；轮次有上限，但信息充分时可提前结束。
- **assessment**：服务端生成并冻结题位、能力维度和题目；用户可分批保存、跳过或放弃。测评未终结前，接口不会返回答案、rubric 或逐题对错。
- **requirements**：基于测评后的画像收敛目标、期限、投入、约束和期望产出，并生成可修改的需求摘要。
- **roadmap**：只有测评终结、需求摘要确认且会话进入 `ready` 后，路线生成才会放行；否则返回明确的阻塞原因。

Planner 的用户画像以证据累积的方式维护，区分自述、简历、诊断、知识问答和运行时实践等来源，并附带置信度与下一步验证建议。

### 3.3 来源、实践卡片与 Mixed Gym

Planner 的边界是生成路线目标，而不是直接承担资料检索和实验编排。每个当前计划单元被转换为受服务端约束的 `CardIntent`，由 Practice Card 层结合学习目标、能力缺口和可用来源生成学习活动。

```text
Plan Unit
  → CardIntent
  → Source selection / safe source digest
  → Practice Card
  → Gym Session
```

Practice Card 支持 `knowledge_only` 与 `mixed` 两种模式，通常包含概念、知识问答、场景判断、至多一项运行时实践和反思活动。公开 DTO 只返回题目、活动、进度和被采用的来源引用；评分规则、参考答案、参考代码和验证器配置保留在服务端私有字段中。

Gym Session 使用以下过程状态：

```text
orienting → checking → preparing_runtime → practicing → reflecting → completed
```

完成结果分为：

- `verified`：核心知识、必要运行时验证与反思证据均满足；
- `completed_with_gaps`：活动已完成，但仍有知识或反思缺口；
- `incomplete`、`failed`、`expired`：尚未完成、执行失败或租约到期。

知识题错误不会阻止用户进入实践，但会影响最终验证状态与画像置信度。

## 4. 智能体构建与协作

系统使用专用智能体职责划分，而不是一个拥有全部权限的通用聊天 Agent。产品服务持有状态、权限和最终判断权。

| 智能体 / 服务 | 职责 | 输入 | 输出与约束 |
| --- | --- | --- | --- |
| Planner Agent | 基线追问、诊断题、需求摘要与路线草案 | 对话、简历、画像与确认需求 | 结构化结果，必须满足阶段门禁 |
| Assessment Designer / Evaluator | 生成并统一评价诊断题 | 冻结画像、学习方向、用户回答 | 不在答题期间泄露答案；无总分导向 |
| Practice Card Generator | 把路线节点转成学习活动 | `CardIntent`、来源摘要、环境目录 | 活动数量、知识题与 Runtime 数量受契约限制 |
| Case Design Agent | 设计 MySQL / Python 案例 | 实践目标、成功标准、资源限制 | 不直接取得 Docker 控制权 |
| OpenHands Builder | 构建、初始化、预检与有限修复环境 | 冻结案例、资源限制、安全诊断 | 返回任务、事件和 Manifest；最多三轮修复 |
| Tutor Agent | 基于真实操作记录提供引导与解释 | SQL、文件、执行结果和阶段状态 | 不替用户提交参考实现或绕过验证 |
| Writing Agent | 将实践证据组织为可编辑写作材料 | 已验证工件、反思、来源与用户意图 | 每个事实段落需要有效证据或来源引用 |

协作关系如下：

```text
Planner Agent
  → Practice Card Generator
  → Case Design Agent
  → OpenHands Builder
  → Independent Verifier
  → Tutor / Writing Agent
  → Learner Profile Evidence
```

模型输出首先经过 Zod 契约与服务端规则校验。非法输出、模型超时或无效结构不会直接污染业务状态；系统会进行有限重试、确定性降级或记录为可诊断失败。

## 5. 受控环境构建与运行时

### 5.1 Build Orchestrator

`EnvironmentBuildOrchestrator` 为每个计划单元管理持久化锁、任务阶段、资源租约、事件游标和修复轮次：

```text
queued → designing → provisioning → initializing → preflighting
                                      ↓
                              repairing（最多三轮）
                                      ↓
                       ready / failed / cleanup_pending
```

OpenHands 不被产品 API 直接访问。后端通过 `OpenHandsBuildAdapter` 调用内部 `case-builder-agent`，由后者执行受控 Docker 操作、记录资源标签并返回 Manifest 与安全事件。服务端会独立校验 Manifest、镜像 digest、资源标签以及预检结果；Agent 的成功声明本身不足以使 Gym 进入 ready。

成功构建后清理临时 Builder 资源；失败资源可根据租约策略保留一段时间供排查，再由 Sweeper 清理。构建并发、CPU、内存、PID、镜像大小、超时和日志长度均应受到部署配置限制。

### 5.2 MySQL 与 Python 的隔离

运行时按照 `runtime_kind` 单一分发，禁止混用：

```text
mysql_lab        → MySQL Builder / Verifier / Runtime Driver
docker_workspace → Workspace Runner / pytest Verifier
```

MySQL 案例由受控容器提供，练习容器不应公开暴露端口；产品服务通过 Adapter 的受控通道执行 SQL。Python Workspace Runner 仅接受服务端签名的环境引用和允许的文件/命令组合，最终容器默认使用无网络模式。调用方不能传入任意镜像、命令、端口或 Docker 参数。

## 6. 知乎与外部内容能力

知乎集成分为身份、授权用户内容和公共研究能力三部分。

| 能力 | 适配组件 | 用途 | 前提 |
| --- | --- | --- | --- |
| OAuth 授权码流程 | `ZhihuGateway` | 关联知乎身份、获取授权 Token | OAuth Feature Flag、应用凭据与固定回调配置 |
| 授权用户来源 | `ZhihuGateway` | 收藏、个人内容等的元数据同步 | OAuth 已连接且来源同步开关已启用 |
| 知乎搜索 | `ZhihuOpenApiClient` | 为计划节点补充可参考的知乎内容 | Data Platform Access Secret |
| 全网搜索 | `ZhihuOpenApiClient` | 发现与补充外部案例 | Data Platform Access Secret |
| 问题推荐 / 回答 | `ZhihuOpenApiClient` | 问题发现、话题扩展与学习材料 | Data Platform Access Secret |
| 知乎直答 | `ZhihuOpenApiClient` | 研究、追问与辅助解释输入 | Data Platform Access Secret |
| PDF 解析 | `ZhihuPdfParseAdapter` | 简历与学习材料解析 | PDF Feature Flag 与平台凭据 |

外部内容不等于正确答案。系统仅将其转换为受控摘要、观点、实践模式、注意事项和可追溯链接；后续卡片生成不直接依赖整篇原文。知乎文章发布、评论、点赞、关注等社区写操作不属于当前实现范围。

授权 Token 以 AES-256-GCM 加密保存；前端、日志、事件和公开 DTO 均不得出现 Access Token、App Key、原始 OAuth 响应或私有收藏原文。

## 7. 数据架构与可恢复性

SQLite 是当前产品状态的权威存储，使用顺序 migration 保证存量数据演进。核心数据域包括：

| 数据域 | 代表性实体 |
| --- | --- |
| 身份与连接 | `learners`、`learner_sessions`、`provider_connections`、OAuth state |
| 规划与画像 | `planning_sessions`、assessment、requirement briefs、profile evidence、roadmaps |
| 来源与资料 | source collections、source items、sync jobs、source digests |
| 实践与环境 | practice cards、gym sessions、learning cases、build jobs、runtime bindings |
| 过程证据 | 事件表、回答尝试、Lab/Workspace 工件、Tutor 调用记录 |
| 写作沉淀 | evidence packs、writing projects、documents、claims、review items |

构建、PDF 解析、来源同步、诊断和路线生成均使用持久化状态、幂等请求标识、租约或事件 cursor。服务重启时应恢复任务上下文或依据外部任务状态继续处理，而不是盲目重复执行。

## 8. 安全模型

系统将用户身份、模型输出、外部内容和 Docker Host 视为彼此独立的安全边界。

- **身份**：设备会话位于 `HttpOnly` Cookie；修改请求校验 CSRF Token；生产环境不接受伪造 learner ID。
- **OAuth**：state 为一次性、带过期时间的随机值；Token 加密存储并限制在后端使用。
- **内容**：外部搜索、收藏与 PDF 结果属于不可信输入，需要长度限制、摘要化和结构校验。
- **模型**：模型响应必须经 Schema、字段长度、引用范围和业务状态校验。
- **Docker**：Docker socket 是高权限主机边界，只应挂载到专用内部 Builder；公共 API 不直接暴露 Docker 能力。
- **运行时**：最终 Python / MySQL 学习环境默认无网络或无公开端口，运行命令由服务端解析并限制。
- **可见性**：公开接口不返回密钥、Token、参考答案、私有 rubric、参考实现、原始 Docker inspect 或私有完整来源内容。

当前生产部署使用固定 HTTP IP 回调时，OAuth 必须显式开启风险配置。HTTP 不能提供传输层保密性，因此该部署方式仅应作为明确接受风险的过渡方案；若平台不接受该回调，应保持 OAuth 关闭，而不是通过前端中转 Token 绕过校验。

## 9. 稳定性、降级与观测

系统稳定性不是依赖模型“总能正确返回”，而是通过服务端边界实现：

- 结构化模型输出与服务端 Zod 校验；
- 有限次数的修复和重试，避免无限 Agent 循环；
- 平台故障与可修复业务失败分开分类，Docker、凭据、资源限制和状态机异常不消耗修复轮次；
- 外部 API 设置超时、错误映射和安全日志，限流场景可采用延迟重试；
- PDF、构建、同步和 Gym 使用事件流与 cursor，页面刷新后可恢复；
- 环境构建失败保留脱敏的阶段、诊断与安全日志尾部，而不暴露内部命令和密钥；
- 旧 Case / Gym 流程可通过 Feature Flag 保留，支持分阶段上线与回滚。

## 10. 部署拓扑

生产部署将前端、产品 API、SQLite 数据、MySQL Lab、Workspace Runner 与 Case Builder 划分为不同进程或容器职责。GitHub Actions 的职责是将经过测试的仓库提交部署到服务器并切换不可变 release；它不在每次业务部署中临时构建 OpenHands 或基础 Runtime 镜像。

```text
GitHub Actions
  → Server Git checkout / immutable release
  → database migration
  → frontend + backend restart

Server-managed setup
  → Docker base images
  → OpenHands extension image
  → case-builder-agent (loopback/internal)
  → MySQL Lab / Workspace Runner
```

运行时密钥位于服务器受限权限的环境文件中，不提交到仓库。OpenHands Builder 的真实 smoke 测试应保持为受保护的手动或部署后任务，避免普通 Pull Request 产生不可控模型成本。

## 11. 当前能力状态与后续重点

当前代码已经包含 Planner 阶段门禁、诊断题结构校验与恢复路径、Practice Card、Mixed Gym、受控环境构建、知乎 OAuth/搜索/PDF 适配器和来源库基础结构。

以下事项仍应以发布前验证或后续迭代为准：

1. 完整收藏夹分页、排序和长期同步策略；
2. 知乎 OAuth 的真实线上 smoke、权限范围及回调兼容性；
3. 知乎研究能力从单点检索扩展为有配额、缓存和可追溯的研究流水线；
4. 将 `ZhihuGateway` 进一步拆分为 OAuth、授权用户数据和来源同步等更清晰的适配层；
5. 将 Docker Builder 从当前生产主机迁移到专用隔离主机；
6. 为长任务增加更完整的指标、告警和操作审计。

这些项目不应影响当前架构原则：**产品服务拥有状态与验证权；智能体负责受约束的生成与协作；实践结果必须通过独立证据验证。**
