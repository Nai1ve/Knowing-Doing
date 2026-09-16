# Knowing-Doing 规划收尾实施方案

> 制定日期：2026-09-15
>
> 本文将当前代码审计中确认的缺口转为可交付任务。目标不是继续扩大功能范围，而是完成已确认闭环：**稳定规划 → 正式身份 → 可靠资料 → 混合实践 → 可验证运行时 → 可上线验收**。

## 1. 当前结论与目标

当前仓库已具备 Planner、Practice Card、Mixed Gym、MySQL/Python Runtime、OpenHands Builder、知乎 OAuth/Search/PDF Adapter 的主体代码。未完成部分主要集中在以下四类：

1. 已确认产品规则与代码不一致，例如 Planner 基线轮次仍是 6 而非 3；
2. 外部能力停留在 Adapter 或单点 UI，尚未组成研究与来源自动选取闭环；
3. 已有能力缺少生产开关、真实 smoke、E2E 或独立组件测试；
4. 身份与 OAuth 生命周期还缺退出、会话级 state 绑定和上线验收。

本轮完成标准：

```text
用户进入网站
→ 建立设备会话 / 知乎登录
→ 上传简历或描述方向
→ 三轮内完成基线与诊断
→ 确认需求并生成路线
→ 自动获得带可靠来源的实践卡
→ 完成知识问答与 MySQL/Python 实践
→ 回写能力证据
→ 刷新、重试、退出和服务重启后状态仍正确
```

不在本轮范围：知乎社区写操作、完整推荐系统、专用 Builder 主机迁移、全量监控平台建设。

## 2. 工作包与依赖关系

```text
P0 契约与回归基线
 ├─ P1 Planner 稳定化 ──────────────┐
 ├─ P2 身份与 OAuth 生命周期 ───────┼─ P6 全链路验收与发布
 ├─ P3 PDF 生产接入 ────────────────┤
 ├─ P4 来源库与研究流水线 ──────────┤
 └─ P5 Builder/Runtime 上线验证 ────┘
```

P1、P2、P3、P5 可以立即并行。P4 可以先完成内部数据模型与检索编排，但与 P2 的最终集成需要等身份接口稳定。P6 必须在 P1～P5 合并后执行。

## 3. P0：契约、范围与回归基线

### 目标

冻结本轮对外 API、状态机和 Feature Flag，防止多个开发分支各自修改 DTO 或部署变量。

### 任务

- 明确 Planner 的最终规则：基线最多 3 个用户回合，初始方向消息计入第 1 回合；需求校准最多 5 回合。
- 冻结认证 DTO：`GET /api/auth/session` 为会话读取接口；补充 `POST /api/auth/logout` 的响应和失效语义。
- 冻结研究对象模型：候选来源、研究查询、缓存记录、来源摘要和卡片引用的公开/私有字段。
- 明确 Feature Flag 及依赖：
  - `SIGNED_DEVICE_SESSION_ENABLED`
  - `ZHIHU_OAUTH_ENABLED`
  - `ZHIHU_LOGIN_REQUIRED`
  - `ZHIHU_SOURCE_SYNC_ENABLED`
  - `ZHIHU_PDF_PARSE_ENABLED`
  - `ZHIHU_RESEARCH_ENABLED`（新增）
  - `PRACTICE_CARD_V2_ENABLED`
  - `MIXED_GYM_ENABLED`
- 修正 CI 与 `.env.example` 中已废弃的知乎用户路径变量，避免部署配置与代码脱节。

### 验收

- 后端 API 类型、前端 client 类型和部署变量只保留一份有效定义；
- 所有 Flag 依赖在 `loadConfig()` 和 CI 部署校验中一致；
- 现有测试、后端构建、前端类型检查和构建全部通过。

## 4. P1：Planner 稳定化

### 目标

使“评估暂时没有准备好、诊断题结构校验失败后仍无效”不再造成用户死路，并使实现回到已确认的三轮基线规则。

### 后端任务

- 将 `baselineReady()` 与 `planning_sessions` 约束从 6 回合改为 3 回合；保留“简历或充分证据可提前结束”的路径。
- 保持现有服务端题位分配、12 题覆盖、Schema 校验和一次结构修复；对最终失败写入明确失败分类、诊断摘要和可重试标记。
- 保持页面重新打开时的 `recoverFailedAssessment()`；增加并发打开、重复重试、服务重启和错误模型输出的测试。
- 核验每个公开 Assessment DTO 在终结前都不包含参考答案、rubric、逐题评价或模型原始错误。
- 将路线生成门禁保持为：测评 `completed/abandoned`、当前 Brief `confirmed`、阶段 `ready` 三项同时成立。

### 前端任务

- 测评准备、生成、失败、恢复、重试和弃答状态显示为可解释的阶段，而不是通用错误。
- 非 `ready` 阶段展示服务端 blockers；不通过前端主题判断自行放行路线按钮。
- 诊断阶段禁用自由聊天，只允许保存、提交、跳过、完成或放弃。

### 验收

- 纯文字用户在 3 回合内可进入测评；带简历用户可提前进入；
- 模型连续两次返回非法题目时，用户看到安全错误和重试操作，历史答案不丢失；
- 无法在测评终结前经 API 或 UI 取得答案；
- 未确认需求时路线接口稳定返回 `409 planning_not_ready`；
- 浏览器测试覆盖刷新恢复和重复点击。

## 5. P2：正式身份与 OAuth 生命周期

### 目标

把当前“可连接 OAuth”补齐为可安全运营的登录与退出闭环。

### 后端任务

- 新增 `POST /api/auth/logout`：撤销当前 `learner_sessions` 行、清理 Cookie，并使旧 Cookie 立即失效。
- 将 OAuth state 绑定到具体 `learner_session_id`，而非只绑定 `learner_id`；回调必须同时匹配 state、设备会话、过期时间与一次性消费状态。
- 保留 `provider + provider_user_id` 的全局唯一性；遇到已存在的知乎身份时显式返回安全的 `identity_merge_required`，禁止静默新建空 learner 或隐式丢失历史数据。
- 连接失效、401、Token 无法解密时统一标记为 `reauthorization_required`，并在会话 DTO 暴露安全状态。
- 对断开连接明确策略：删除加密 Token；仅保留被 Practice Card 引用的脱敏来源快照。

### 前端任务

- Auth 页面区分未登录、正在授权、需要重新授权、授权失败和已登录状态。
- 设置页提供断开连接与退出当前设备会话；OAuth 回调保留原始安全 return path。
- 收到 `session_required`、`zhihu_auth_required`、`reauthorization_required` 时统一回到正确的 Auth 流程，而不是继续显示业务页。

### 验收

- 两个浏览器登录不同知乎账号后，来源、路线和卡片完全隔离；
- OAuth state 无法被跨设备、过期或重放使用；
- 退出后旧 Cookie 访问任意业务 API 均为 401；
- Token、App Key、Access Secret 不出现在数据库公开字段、前端状态、日志或错误响应；
- 真实 OAuth smoke 在受保护环境完成一次。

## 6. P3：PDF 解析生产化

### 目标

将已经存在的 PDF Adapter 从“代码可用”提升为“可在生产配置下稳定启用”。

### 任务

- 将 `ZHIHU_PDF_PARSE_ENABLED` 注入 GitHub Actions、服务器 `backend.env`、`deploy/backend.env.example` 与部署前校验。
- 增加依赖校验：启用 PDF 解析时必须存在 `ZHIXING_ZHIHU_ACCESS_SECRET`。
- 把解析失败由通用文本改为安全错误码映射，例如额度耗尽、超时、上游故障、扫描件无文本和本地降级失败。
- 明确上传临时文件的保留与清理策略，避免无限积累。
- 前端展示等待、处理中、降级解析、完成、可重试失败；不显示供应商任务 ID、下载 URL 或原始错误体。

### 验收

- 真实可文本化 PDF 完成“上传 → 知乎解析或本地降级 → Planner 上下文”；
- 上游超时和 429 不丢失文档记录，并给用户可理解的重试状态；
- 服务重启后能凭持久化租约继续或安全重置任务；
- 不可访问的结果下载地址、私网地址和恶意重定向被拒绝。

## 7. P4：来源库与研究流水线

### 目标

将现有知乎搜索、全网搜索、问题推荐与直答 API 从独立客户端能力，接成“路线节点自动获得可追溯来源”的受控流水线。

### 7.1 来源同步

- 实现收藏夹列表同步、每收藏夹首页优先、后续 cursor 分页；不再仅同步最近 20 条收藏。
- 将收藏、个人内容、关注动态分别保存来源类型、可见性、同步 cursor 与最近更新时间。
- 首期保留既定上限：收藏最多 5000 条、个人内容最多 200 条、动态最近 30 天或 200 条；超过上限可恢复续跑。
- 使用 `provider + external_id`、规范 URL 和内容 hash 三重去重；只在完整同步成功后标记远端删除。

### 7.2 研究编排

- 新增 `ZHIHU_RESEARCH_ENABLED` 与 `ResearchService`，由服务端而非 Planner 触发。
- 对当前 `CardIntent` 构建有限候选集：用户来源、知乎搜索、全网搜索、问题推荐、直答辅助结果；每类请求限制数量、超时、缓存 TTL 和错误分类。
- 统一规范为 `ResearchCandidate`，保存 provider、查询、时间、来源链接、摘要、可信度与检索证据。
- 使用确定性去重和排序：路线目标相关度、能力缺口、质量、时效、来源类型；低于阈值的候选不得进入卡片。
- 只将最多两个来源的 `SourceDigest` 交给 Practice Card Generator；无来源时降级为纯路线卡片。
- 明确直答定位为研究辅助，不作为事实或评分依据；事实性内容必须保留原始来源链接与未核实状态。

### 验收

- 用户收藏、公共搜索和全网搜索不会跨 learner 泄露；
- 同一计划单元重复生成不重复请求外部平台，命中幂等记录或缓存；
- 卡片最多展示两条真实采用的来源，且不暴露全文或私有内容；
- 没有候选、外部限流、直答超时时仍可生成无来源卡片；
- 有测试覆盖 429、分页恢复、来源去重、低相关度过滤、公共/私有可见性与断开清理。

## 8. P5：Builder 与 Runtime 上线验证

### 目标

验证已实现的受控构建代码能在目标主机上真实工作，并补齐独立测试与操作证据。

### 任务

- 为 `case-builder-agent` 提取可注入的核心服务模块，补充 `npm test`：请求鉴权、参数限制、事件 cursor、标签清理、任务取消、Manifest 单文件约束、日志脱敏和 MySQL 受控执行。
- 补充后端与 Agent 的 HTTP 契约测试：Adapter 不能接受非法 Manifest、未知 digest、错误资源标签或越权执行响应。
- 在服务器预构建 OpenHands 扩展镜像与基础 Runtime 镜像；业务部署只校验并启动，不在线构建。
- 执行受保护的 Python smoke：模型调用 → Builder → Manifest → 后端验证 → 无网络 Workspace pytest。
- 执行 MySQL smoke：案例构建 → 初始/参考 EXPLAIN → 无端口运行时 → 受控 SQL 执行 → 20 分钟租约回收。
- 记录 smoke 的 build ID、镜像 digest、耗时和安全摘要；不要记录模型密钥或 Docker inspect 原文。

### 验收

- Builder 的单元和契约测试可由 CI 执行；
- 真实 smoke 仅在手动/部署后受保护工作流执行；
- MySQL 和 Python 至少各有一条真实成功证据；
- Agent 成功声明无法绕过后端 Manifest 与 Verifier 校验；
- 失败任务 24 小时后被清理，成功临时资源立即清理。

## 9. P6：全链路验收、发布与回滚

### 目标

将单元测试通过转化为可发布证据，并按 Feature Flag 逐步开启。

### 发布顺序

1. 部署 P0、P1、P2、P3 迁移和代码，保持业务 Flag 关闭；
2. 用 Fake OAuth、Fake Zhihu 与 Fake Builder 跑完整 CI；
3. 在受保护环境完成真实 OAuth、PDF 和 Builder smoke；
4. 开启 `SIGNED_DEVICE_SESSION_ENABLED`；
5. 验证后开启 `ZHIHU_OAUTH_ENABLED`，最后才开启 `ZHIHU_LOGIN_REQUIRED`；
6. 开启 `ZHIHU_SOURCE_SYNC_ENABLED` 与 `ZHIHU_RESEARCH_ENABLED`；
7. 开启 `PRACTICE_CARD_V2_ENABLED`，再开启 `MIXED_GYM_ENABLED`；
8. 稳定观察后关闭旧 Case 入口。

### 浏览器验收路径

```text
首次打开
→ 登录 / 授权
→ 上传 PDF 简历
→ Planner 三轮内进入测评
→ 分批回答、刷新、完成或放弃
→ 确认需求并生成路线
→ 自动生成带来源的 Practice Card
→ 知识题两次尝试
→ MySQL 或 Python Runtime
→ 反思、完成、能力证据回写
→ 退出 → 旧 Cookie 失效
```

### 回滚策略

- 数据迁移仅追加或采用可恢复重建步骤，不删除历史学习证据；
- 任何外部能力故障可关闭对应 Flag，不影响既有路线和卡片读取；
- Builder 异常时关闭 `CASE_BUILDER_ENABLED`，恢复 Legacy Case Flow；
- OAuth 异常时保持已存在来源只读，不从前端暴露或转发 Token。

## 10. 并行执行建议

| 工作流 | 负责人建议 | 可立即开始 | 依赖 | 交付物 |
| --- | --- | --- | --- | --- |
| A：Planner 稳定化（P1） | Terra 后端 + Luna 前端 | 是 | P0 的轮次/DTO 冻结 | 三轮基线、恢复 UI、测试 |
| B：身份与 OAuth（P2） | Terra 后端 + Luna 前端 | 是 | P0 的认证 DTO 冻结 | logout、session-bound state、Auth UI |
| C：PDF 生产化（P3） | Terra 后端 + Luna 前端 | 是 | 无业务依赖 | 部署 Flag、错误 UX、smoke |
| D：来源同步（P4.1） | Terra | 是 | 仅需 P0 数据模型冻结 | 收藏夹 cursor、同步任务、测试 |
| E：研究编排（P4.2） | Terra 后端；Luna 仅消费 DTO | 可以先做 | 最终接入等 P2、P4.1 | ResearchService、来源候选、卡片联动 |
| F：Builder 质量（P5） | Terra / 主 Agent | 是 | 服务器 Docker 与密钥 | Agent 测试、契约测试、smoke |
| G：E2E 与发布（P6） | 主 Agent 独占 | 否 | A～F 合并 | 真实 smoke、浏览器验收、开关发布 |

### 推荐的两智能体分工

**Terra**：P1 后端、P2 后端、P3 后端、P4 数据与服务、P5 Agent/Adapter 测试。每个主题独立提交，不修改前端页面或部署脚本。

**Luna**：P1 测评恢复与门禁 UI、P2 Auth/Settings 生命周期、P3 PDF 状态 UI、P4 来源与卡片展示。只使用冻结 DTO 和 Mock Fixture，不修改迁移、后端服务或 Docker 配置。

**主 Agent**：P0 契约和部署变量、合并冲突、真实密钥与服务器 smoke、CI、发布、E2E、CodeGraph 和最终安全审核。

## 11. 实施顺序建议

第一批并行交付 A + B + C + F，先解决用户可见故障、身份安全和运行时可用性；第二批完成 D + E，将外部内容真正接到 Practice Card；最后由主 Agent 执行 G，依据真实 smoke 决定是否开启生产 Flag。

这样可以避免让“知乎研究功能”阻塞 Planner 修复，也不会在身份模型未稳定前贸然同步私人收藏或开放自动选源。
