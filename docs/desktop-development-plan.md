# 个人桌面学习软件开发计划

更新：2026-09-23。状态：开发交接方案，未实施。

本文件是桌面首版范围的权威说明，覆盖旧 `desktop-local-first-plan.md` 中首版资料库、Gym 和运行时建设安排。旧文件保留为历史设计参考。当前检查基线为 `1523c56`；执行者开始前重新核对 HEAD、工作区和仓库指令。

## 1. 产品目标与范围

首版闭环：本地启动 → 配置模型 → 诊断与规划 → 节点学习对话 → 摘录/整理笔记 → 编写文章 → 保存到 Obsidian → 恢复学习。

必须交付：macOS Apple Silicon 桌面应用、本地身份、用户模型配置、现有 Planner、独立学习会话、笔记与文章编辑、Obsidian 手动保存与冲突处理、数据备份恢复。

不进入本轮：Docker、OpenHands、自动环境构建、实验执行、通用知识库索引、向量检索、知乎接入、云同步、多用户、多工作区切换、插件市场、自动更新、其他平台发行。Markdown 文件导出不依赖 Obsidian 安装或运行。

现有实验/Web 代码保留为兼容实现，桌面装配不得初始化它们。首版不承诺实践验证；学习记录区分用户确认、对话评估、诊断测评和历史实践证据。

## 2. 技术决策

| 选项 | 复用代价 | 本轮决定 |
| --- | --- | --- |
| TypeScript + Electron + Vue + Fastify/SQLite | 复用现有业务、类型、测试；需验证原生模块打包 | 默认采用 |
| Tauri + Node sidecar | 可复用业务，但新增 Rust、sidecar 分发和生命周期 | 仅在 Electron 原型出现明确阻断时评估 |
| Rust/Go 重写后端 | 状态机、SQL、模型、测试均需迁移 | 不采用 |
| Python 后端 | 仍需迁移业务并增加发行运行时 | 不采用 |

允许后续按性能证据替换独立适配器；不得因个人语言偏好重写业务内核。Electron 及打包器版本在 P0 验证后锁定，不在文档中猜测最新版本。新增依赖锁定版本和 lockfile。

保留 backend/frontend 目录，新增 desktop 和最小 contracts 包。第一轮不更换包管理器、不大规模搬文件。目录重排与行为修改分开提交。

## 3. 架构与模块边界

结构导航见 [项目结构图](PROJECT_MAP.md)，其中明确区分当前文件与目标目录。

依赖方向：桌面/Web 入口 → 应用服务 → 领域规则和端口；基础设施实现端口，由入口注入。领域规则不引用 Electron、Fastify、环境变量、Docker、知乎。前端只引用公共 DTO，不能导入后端评分规则或模型密钥。

| 模块 | 拥有的数据与规则 | 允许依赖 | 禁止承担 |
| --- | --- | --- | --- |
| Desktop Host | 窗口、系统权限、密钥、服务进程 | OS、生命周期协议 | Planner/评分/文章规则 |
| Bootstrap | 配置解析、模块装配、启停 | 各模块入口 | 业务状态机 |
| Planner | 基线、测评、需求、路线门禁 | ModelGateway、画像、规划仓储 | 实验启动、Vault 写入 |
| Learning | 节点会话、消息、理解检查、总结 | ModelGateway、路线只读接口、证据接口 | 伪造实践成功 |
| Notes | 草稿、摘录、版本、来源关联 | NotesRepository | 任意磁盘访问 |
| Writing | 素材选择、大纲、文章版本 | ModelGateway、显式选定素材 | 自动发布、强制依赖 PracticeRun |
| Vault Export | Vault 绑定、文件映射、冲突、导出记录 | 文件系统适配器、文档快照 | 修改未授权文件 |
| Profile | 能力证据、待验证项 | 证据仓储 | 将对话等同实践 |
| Models | 配置版本、调用、取消、用量 | 协议客户端、SecretResolver | 业务通过/失败判定 |
| Persistence | SQLite、事务、迁移、备份 | 文件系统、数据库 | 后台模型调用 |

跨模块写操作通过应用接口完成。共享单库允许跨仓储事务，但由用例定义事务边界；不让每个模块自行提交而破坏原子性。不建立包办全部业务的巨型 Manager。

## 4. 现有代码复用与必要改造

| 当前入口 | 复用内容 | 必需改造 |
| --- | --- | --- |
| backend/src/server.ts、app.ts | HTTP/SSE 与服务装配经验 | 提取 createProductService；路由分组；无副作用导入；desktop 不初始化 Lab scheduler |
| backend/src/agent-planning.ts、planning.ts | 诊断、需求、路线、PDF 与恢复 | 注入模型配置；桌面路线不依赖可用实验目录；保留学习目标和历史数据 |
| backend/src/tutor.ts、context.ts | 流式输出、模型错误、上下文裁剪、消息清洗 | 新增 LearningTutor，不直接沿用 SQL/pytest 阶段提示 |
| backend/src/writing-service.ts、writing-agent.ts | 大纲、段落、版本、证据引用 | 新增 learning-note 模板和 WritingMaterialProvider；允许不绑定 PracticeRun |
| backend/src/product-repository.ts | SQL、迁移、现有模型 | 新模块用窄仓储接口；旧仓储逐步代理，不一次重写 |
| frontend/src/views/PlanningView.vue | 阶段互斥界面、恢复 | 桌面身份与模型可用性适配 |
| frontend/src/views/NotesView.vue、WritingView.vue | 页面、编辑与生成流程 | 审计后复用；增加版本和 Vault 保存状态 |
| frontend/src/api/client.ts | 错误、CSRF、请求 | 运行时地址注入；桌面会话不用持久化 bearer token |
| Zhihu / Runtime 服务 | 历史记录读取能力 | 不装配、不展示；后续单独删除 Provider 代码 |

特别禁止：为复用文章流程伪造 PracticeRun；为完成路线虚构 Verifier 结果；为绕过登录关闭所有本地鉴权。

## 5. 桌面宿主与本地服务

Main 启动 Node 产品服务子进程；子进程以 127.0.0.1:0 提供打包静态前端和 API。端口和 bootstrap 经私有进程通道交换，建立短期窗口会话后加载页面。凭据不出现在 URL、日志或 localStorage。

Renderer 禁用 Node、启用上下文隔离和沙箱。IPC 仅允许具体操作：选择/解除 Vault、保存凭据、选择备份路径、查看服务状态；验证来源和参数，不暴露通用 execute/readFile/send。

生命周期：工作区锁 → 版本检查 → 必要备份/迁移 → 启动服务 → 建立窗口会话 → 展示页面。关闭顺序为拒绝新任务、取消/等待活动任务、停止轮询、关闭 HTTP、关闭数据库。stop 幂等，失败可逆序释放。服务模块不调用 process.exit。

单实例；固定一个默认工作区。关闭窗口与退出区分，活动生成退出前提供取消退出或终止任务。异常重启恢复已知状态，不自动重发结果未知的付费请求。重启次数有上限；失败显示重试、日志摘要和数据目录入口。

P0 必须验证真实打包后的 better-sqlite3、迁移 SQL、PDF worker、静态文件和资源路径；不能只验证 Electron 开发窗口。

## 6. 模型与 Planner

首版一个默认配置：label/baseUrl/model/secretRef/timeout/configRevision。支持 DeepSeek 预设和兼容 Chat Completions 的自定义端点；不宣称所有兼容服务都支持结构化输出。无配置可浏览历史和写笔记。

连接测试覆盖文本和结构化输出；显示鉴权、连接、模型和结构问题。SecretStore 由 Main 管理，失败时只允许内存保存并明确告知；API 仅返回 hasSecret。子进程按需解析指定 secretRef，不继承所有主机环境凭据。

新任务冻结配置版本；取消用 AbortSignal 传播；有限重试记录次数。超时结果未知时保存 interrupted/unknown，不后台自动重发。调用记录保存状态、用量与安全错误，不默认保存原始敏感 Prompt。

保留基线最多3轮、测评12–15题、需求最多5轮及确认门禁。测评终结前无答案泄露。桌面能力目录只有 conversational_learning；推荐工程题目可以保留，但 UI 清楚表达本应用暂不执行实验。旧路线的 runtime 必需项不自动改为已完成。

## 7. 学习会话

新增与 PracticeRun 解耦的 LearningSession：learnerId、planUnitId、status、revision、createdAt、updatedAt。消息持久化，模型调用以 requestId 幂等，支持断流恢复和显式取消。

学习入口：继续学习、讲解一下、考考我、我卡住了、整理本次学习。快捷入口是意图提示，普通对话同样有效。上下文由目标、完成标准、画像摘要、最近消息、有界历史摘要和用户选择的笔记组成。

学习检查按用户回答提供反馈；本轮不建设第二套大型考试状态机。用户确认节点已学习；系统保存 unresolvedQuestions 和 nextValidation。完成显示为 learned/needs_review 等学习语义，独立于历史 verified 实践状态。

生成学习总结为草稿，由用户采用。自动保留原始对话；摘要可重建，不能替代原始证据。知识错误或证据不足明确保留，不因用户点击完成提升为实践验证。

## 8. 笔记与文章

统一 Markdown 文档核心，kind=note|article；保存标题、正文、revision、关联节点、来源引用、时间。手工编辑自动保存到数据库；离开页面前显示保存状态。请求带 expectedRevision，冲突返回409。

笔记入口：新建、消息摘录、会话总结。摘录保存 messageId、原始片段和当时版本；内容编辑后仍保留出处关联。

文章输入为用户选定的笔记版本/对话片段，先生成大纲、用户确认、再生成文章。不得自动将所有历史消息发送给模型。学习文章默认结构：问题、理解过程、概念与示例、个人结论、未决问题、参考资料；不强制实验验证章节。

AI 输出独立 candidate revision；只有采用后更新当前文档。生成期间用户编辑不丢失；采用时检查基准 revision，发生变化要求比较或另存。重试不覆盖历史候选。不自动外部发布。

编辑器首版使用 Markdown 文本编辑与安全预览，可复用现有 markdown-it/DOMPurify；不引入完整富文本系统。禁止执行内嵌 HTML 脚本，链接点击交给受控外部打开。

## 9. Obsidian 文件协议

用户通过系统选择目录绑定一个 Vault；无需插件、账号、URI协议或 Obsidian 进程。默认只创建 Knowing-Doing/学习笔记 和 Knowing-Doing/文章草稿；不自动索引整个 Vault。

文件名使用清洗标题加短稳定ID，避免同名覆盖；frontmatter 含稳定 id、type、title、created、updated、tags，通过 YAML serializer 正确转义。标题改变默认不自动重命名文件。

数据库是应用草稿的权威来源，Vault 文件是可外部编辑的导出副本。记录 documentId、相对路径、lastExportRevision、lastExportHash、exportStatus。默认手动导出；进入文档或再次保存时检查外部变化。

| 文件状态 | 行为 |
| --- | --- |
| 文件未变、应用已改 | 正常导出 |
| 应用未改、文件已改 | 提供载入外部版本，保留原版本 |
| 两边都改 | 冲突界面：比较、保留两份或明确选择覆盖 |
| 文件消失/移动 | 关联失效；重新绑定或另存，不擅自扫描整个 Vault |
| 文件被其他ID占用 | 拒绝覆盖，生成新文件名 |
| Vault 不可访问 | 草稿照常保存，导出可重试 |

写入前再次检查文件 hash，应用内串行化同一路径导出；同目录临时文件、刷新、原子替换；旧版本备份保留在应用数据中。外部编辑器不参与锁，因此仍存在极短的并发窗口，需保留覆盖前字节供恢复，不宣称绝对无冲突。

导出过程保存 operationId 与 prepared/written/committed 状态。进程在文件替换后、数据库提交前退出，恢复时比对目标 hash，完成记录而不是重复生成文件。

拒绝 ../、绝对路径注入及符号链接逃逸；根目录授权使用 canonical path。断开绑定不删除文件。首版支持文本笔记/代码块，不承诺附件双向同步；附件可后续增加。

## 10. 数据与接口契约

建议新增表族（实施前核对已有表以复用，不机械重复建表）：

- model_profiles、model_invocations：配置版本与调用。
- learning_sessions、learning_messages、learning_summaries：独立学习记录。
- documents、document_revisions、document_source_refs：笔记/文章及版本。
- writing_jobs：选定素材快照、大纲/草稿任务（优先复用现有表）。
- vault_bindings、document_exports、export_operations：文件映射及导出恢复。

保留 learner/planUnit 外键；事务写入用户消息与对应生成任务，防止重复发送。迁移编号由主 Agent 独占；现有重复数字前缀先核实迁移器标识规则，禁止重编号历史 migration。

公共 API 建议命名空间：/api/settings/models、/api/learning-sessions、/api/documents、/api/writing-jobs、/api/vault-exports、/api/backups。Planner API 复用。具体 DTO 在 P0 固定，前后端不得各自决定。

创建/生成/导出接受 Idempotency-Key；文档编辑用 expectedRevision；事件含 sequence、entityId、safePayload，支持 afterSequence 恢复。统一错误 code/message/retryable，冲突返回当前 revision 或文件状态，不返回密钥和文件系统任意信息。

## 11. 工作包与验收

| 工作包 | 依赖 | 内容 | 完成门槛 |
| --- | --- | --- | --- |
| P0 契约与打包试验 | 无 | 基线、DTO、结构索引、迁移规则；最小Electron包 | 打包内SQLite/PDF/静态资源可用；锁定版本 |
| P1 服务可嵌入 | P0 | 工厂、生命周期、desktop/web装配、可选依赖 | 无实验/知乎依赖启动；关闭释放；Web关键回归 |
| P2 本地身份和模型 | P1 | 会话、SecretStore、设置、模型适配 | 重启恢复设置；未授权请求拒绝；无配置可记笔记 |
| P3 规划与学习对话 | P2 | 复用Planner、新LearningSession、节点状态 | 目标→路线→对话→总结；中断恢复；不产生假实践证据 |
| P4 笔记和Vault | P2，可与P3部分并行 | 文档版本、摘录、Markdown、导出与冲突 | 外部修改/改名/不可写/崩溃恢复均不丢草稿 |
| P5 文章 | P3、P4 | 选素材、大纲确认、候选稿、采用与导出 | 编辑期间生成不覆盖；引用可追溯 |
| P6 备份与个人发行 | P3–P5 | 一致性备份、恢复、安装包、使用说明 | 新机器完整闭环；升级保留数据；恢复演练 |

个人预览A=P0–P3：可以规划、对话。个人预览B=P4：可以沉淀到Obsidian。首版完成=P5–P6：文章与可靠恢复齐备。预估两名开发执行者加集成审核需约10–15个有效开发日，P0后重估；不以缩短期限为由省略冲突和恢复。

## 12. 并行开发和提交规则

主 Agent：契约、desktop主进程/IPC、生命周期装配、迁移编号、集成、结构索引、打包与最终验收。

Terra：后端学习会话、模型适配、文档版本、文章素材与Vault服务；Luna：前端首次使用、设置、学习对话、Markdown编辑、文章与冲突UI。每批仅两个并行工作树，从相同契约提交开始。文件所有权在派工单中明确；共享文件由主 Agent合并。

每个工作包独立提交：实现、必要测试、文档和结构索引更新同批交付。机械搬迁独立提交并保留兼容导出，业务验证通过后删除兼容入口。不得访问生产、部署、自动推送主分支。

## 13. 验证矩阵

- 生命周期：端口冲突、服务崩溃、重复关闭、数据库占用、迁移失败、睡眠唤醒。
- 模型：鉴权失败、超时、断流、输出校验失败、取消、重复请求和配置变更。
- 学习：无知乎路线生成、测评私有字段隔离、会话恢复、未验证证据语义。
- 文档：自动保存冲突、AI候选与人工编辑并发、引用冻结、版本恢复。
- Vault：同名、非法路径、符号链接、外部修改、只读目录、文件删除、写入各阶段崩溃。
- 备份：WAL一致性、附件清单、恢复前备份、版本不兼容拒绝、排除密钥和Token。
- 安装包：无Node/npm环境运行；无模型可写笔记；无Docker/知乎不影响学习。

全量现有测试记录基线；新增模块跑针对性测试，集成跑前后端类型检查/测试/构建与打包smoke。真实模型人工验收需记录模型和日期。任何暂未执行项写明，不以mock通过声称真实可用。

## 14. 结构图维护与交接

PROJECT_MAP.md 是快速导航入口。每次新增模块、移动入口或改变依赖，必须同步更新其目录状态、职责表和关键流程。维护的是模块级图，不逐文件画图。

新增 docs/modules/<module>.md，固定包含：职责、非职责、公开接口、拥有的数据、依赖、入口文件、测试、恢复行为。仅在模块实际建立时创建，不生成空文档堆。

P0新增结构校验脚本：检查标为“已存在”的索引路径有效、生产代码不跨禁止边界引用、公开契约不包含私有字段。图中的目标路径不能被当作已实现路径。CI运行该校验；CodeGraph可补充调用索引，不能替代人工模块说明，阶段完成后重建。

交付物：个人安装包、启动与配置说明、测试报告、已知限制、更新后的PROJECT_MAP、模块文档、剩余任务清单。所有阶段采用未开始/进行中/已验收，标记已验收必须附提交与验证证据。

## 15. 开发任务启动提示

按本文P0–P6实现个人桌面版。先读取仓库指令、现有桌面规划、PROJECT_MAP和实际代码，记录基线。先冻结契约并验证打包，再并行开发。保留TypeScript和现有业务规则；以独立LearningSession解除Tutor/文章对实验的强制依赖。首版无知乎、Docker和OpenHands。笔记与文章、Obsidian导出、冲突保护均为必需交付。最多两个子Agent，主Agent负责集成和每阶段验收。持续更新模块结构文档，不能把设计图中的目标模块报告为已完成。
