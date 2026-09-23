# 项目结构与模块导航

更新：2026-09-23。当前基线 `1523c56`。本文件同时列出已有代码和桌面目标，目标目录尚未实现。

桌面范围与任务：[desktop-development-plan.md](desktop-development-plan.md)。历史桌面方案：[desktop-local-first-plan.md](desktop-local-first-plan.md)。

## 当前物理结构（已存在）

```text
Knowing-Doing/
├── backend/
│   ├── src/server.ts                 当前Web启动和装配
│   ├── src/app.ts                    HTTP路由/服务接线
│   ├── src/config.ts                 环境变量配置
│   ├── src/product-repository.ts     产品持久化入口
│   ├── src/agent-planning.ts         诊断/需求/路线及模型实现
│   ├── src/planning.ts               规划业务、简历处理
│   ├── src/tutor.ts                  当前实验导师（需要解耦）
│   ├── src/writing-service.ts        当前实践文章服务（需要解耦）
│   ├── src/writing-agent.ts          文章模型适配
│   ├── src/mixed-gym-service.ts      混合Gym
│   ├── src/gym-build-service.ts      环境构建编排
│   ├── src/zhihu-gateway.ts          知乎连接/内容适配
│   ├── src/research-service.ts       当前来源研究
│   ├── migrations/product/          SQLite历史迁移
│   └── test/                        后端测试
├── frontend/src/
│   ├── router/                      页面路由和守卫
│   ├── api/                         HTTP/SSE客户端
│   ├── stores/                      页面状态
│   ├── views/PlanningView.vue       Planner
│   ├── views/LessonView.vue         当前学习/Gym页面
│   ├── views/NotesView.vue          当前笔记入口
│   ├── views/WritingView.vue        当前文章入口
│   └── components/                  页面组件
├── workspace-runner/               Python等实验执行；不纳入桌面首版
├── case-builder-agent/             OpenHands构建；不纳入桌面首版
├── deploy/                         服务器部署；桌面首版不依赖
└── docs/                           方案、结构与交接
```

## 桌面目标结构（待实现）

```text
desktop/src/
  main/                             窗口、密钥、系统对话框
  preload/                          受限DesktopBridge
  service-host/                     产品服务子进程
contracts/src/                      跨进程/公开DTO，不含私有评分内容
backend/src/
  bootstrap/                        createProductService与装配
  platform/                         web/desktop配置和身份
  models/                           ModelGateway、配置、调用记录
  learning/                         LearningSession、Tutor、总结
  documents/                        笔记/文章草稿、版本、引用
  vault/                            导出、冲突、文件映射
  persistence/                      新仓储和备份适配
frontend/src/
  platform/                         运行环境和桌面桥类型
  components/learning/               独立学习对话
  components/documents/              Markdown编辑和版本
  components/vault/                  导出/冲突界面
docs/modules/                       实际模块建立后补充说明
```

既有Planner/Writing文件先留原位，通过接口解耦。目标目录按工作包逐个建立，不要求一次搬迁。

## 目标模块依赖图（设计，未实现）

```mermaid
flowchart TD
  Host[Electron Main] --> Service[Product Service 装配]
  Host --> Secrets[系统密钥适配]
  UI[Vue 学习界面] --> API[本地鉴权 HTTP/SSE]
  API --> Planner[Planner]
  API --> Learning[Learning]
  API --> Documents[Notes / Writing]
  Planner --> Models[ModelGateway]
  Learning --> Models
  Documents --> Models
  Planner --> Profile[能力证据]
  Learning --> Profile
  Learning --> Documents
  Documents --> Export[Vault Export]
  Export --> Vault[Obsidian Markdown]
  Planner --> DB[(SQLite)]
  Learning --> DB
  Documents --> DB
  Export --> DB
  Service --> API
```

箭头表示调用/数据流，不授权模块随意访问对方内部实现。学习到文档采用应用用例协调，资料由用户明确选择。

## 快速定位

| 要修改的行为 | 当前先看 | 桌面目标负责人模块 |
| --- | --- | --- |
| 启动、退出、缺少依赖 | server.ts、app.ts、config.ts | Bootstrap / Desktop Host |
| 测评和路线 | agent-planning.ts、PlanningView.vue | Planner |
| 对话上下文和提示 | tutor.ts、context.ts | 新Learning，保留旧实验Tutor |
| 学习进度与证据 | planning.ts、product-repository.ts | Learning / Profile |
| 笔记界面 | NotesView.vue、api/notesService.ts | Documents |
| 文章素材和生成 | writing-service.ts、writing-agent.ts、WritingView.vue | Writing |
| Obsidian保存与冲突 | 当前无实现 | Vault Export |
| 模型地址和凭据 | config.ts和各模型Agent | Models / SecretStore |
| 数据升级 | migrations/product、product-repository.ts | Persistence |
```

## 更新规则

1. 当前图只列已存在路径；目标图明确标记待实现。
2. 模块交付后同步路径、职责、依赖、测试入口和状态；移动文件必须修复文档链接。
3. 每个新模块维护 docs/modules/<module>.md：公开接口、数据所有权、允许依赖、恢复行为。
4. P0增加索引路径与依赖边界校验并加入CI；本条目前是任务要求，不代表已有校验脚本。
5. 每阶段重建CodeGraph作为补充索引；本Markdown仍为开发者第一导航入口。
