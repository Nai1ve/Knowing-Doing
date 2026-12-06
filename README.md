# 知行 Knowing-Doing · 在知乎真实工程故障里「做中学」

> **知乎 S3 Hackathon 参赛作品（Track 1 · AI × 知识与探索）**  
> **核心主张**：计算机「八股」的本质，是前人在线上踩坑后凝练出的最优工程解。知行把知乎高赞技术故障帖转化为**可运行、可压测、可交互排障**的实战沙箱，打通 **「知乎真问题 → 双轨极速沙箱 + 真交互终端 → 编码感知 Tutor → 证据驱动知乎复盘写作 → DNF 职业觉醒技能树」** 的完整双段飞轮。

---

## 一、 双段飞轮架构

```mermaid
flowchart LR
  Z["知乎真实能力<br/>zhihu_search · 知乎直答"] --> S{"双轨沙箱引擎"}
  S -->|"经典母题 <0.2s 秒进"| F["8 大预构建跨流派沙箱<br/>(Singleflight / MySQL / Redis / Kafka / Linux / AI / 嵌入式)"]
  S -->|"任意新知乎问题 5~8s"| D["DeepSeek 动态铸造微沙箱<br/>+ 宿主机 150ms 双阶段 pytest 预检 + SQLite 缓存"]
  F --> W["三栏实战工作台<br/>语法高亮编辑器 · 免 Docker PTY 终端 · Bento 遥测"]
  D --> W
  W <-->|"热上下文 (最新 Diff / 报错 / 终端命令)"| T["Live Sensing Tutor<br/>L1→L2.5→L3 渐进引导 + 认知转折提取"]
  W --> E[("统一实操证据流<br/>file_diff · terminal_command · verifier_result · 破局感悟")]
  T --> E
  E --> WR["实测写作台<br/>证据勾选 · 4 模式改写 · 权威书卡 · 知乎纯净导出"]
  WR -->|"反哺知乎社区"| Z
  E --> R["🧭 水平测评 → ⚔️ DNF 职业觉醒技能树<br/>5 颗 CS 通识共享 → 软件 / Agent 算法 / 嵌入式分化 + 跨职共鸣"]
```

---

## 二、 核心能力与知乎深度融合

1. **知乎实时检索 + 双轨极速沙箱**：
   - 接入真实知乎搜索 API 与**知乎直答 SSE 流式模态窗**（与 Tutor 职责分离：直答查社区共识原理，Tutor 盯你手写代码与实时报错）。
   - **轨道 A（`< 0.2s` 秒进）**：覆盖 4 大方向 **8 个精调固定案例**，自动挂载实时搜出的知乎原帖上下文。
   - **轨道 B（`5~8s` 动态铸造）**：输入任意长尾知乎技术问题（如「令牌桶限流突发毛刺」「LRU 并发淘汰」「重试风暴」），由 DeepSeek 动态生成自包含 Python 故障代码与 `pytest` 断言，并在宿主机 `150ms` 内完成「初始必挂 + 参考解必过」双阶段实跑预检后入场。
2. **2C4G 极速架构 + 免 Docker 真交互终端**：
   - 默认 `WORKSPACE_RUNNER_MODE=local`，在 2 核 4 GB 轻量云主机上无需拉起笨重容器，直接通过预装 Python 虚拟环境 + 本地 Python `pty` 桥接 WebSocket 真终端，空闲内存 **~140 MB**；
   - 自动剥离 `MODEL_API_KEY` / `ZHIHU_ACCESS_SECRET` 等敏感环境变量，强制 `15s` 防死循环超时与危险宿主机命令拦截；
   - 高配主机可无缝切 `WORKSPACE_RUNNER_MODE=docker` 启用 `workspace-runner` 容器强隔离（`deploy/docker-compose.production.yml` 已保留 `full-docker` profile）。
3. **热上下文 Tutor + 体验收集与知乎纯净写作闭环**：
   - Tutor 实时读取用户最新 `file_diff`、`pytest` 失败堆栈与终端命令，在对话中自动提炼 `judgment_shift`（认知转折）落库。
   - 写作台支持**证据清单勾选**、**4 模式局部精修**（补底层原理 / 塞实测数据 / 精简干货 / 去 AI 味）、关联 **24 张跨 6 本权威教材知识卡**，以及**一键剥离内部锚点的知乎纯净 Markdown 预览与导出**。
4. **DNF 职业觉醒技能树（32 节点 + 双视图）**：
   - 阶段 0 为 **5 颗计算机通识基石（`CS1`–`CS5`：数据结构算法 / 体系结构 / 编程语言工程 / OS与Linux基础 / 计算机网络）**，跨 **⚔️ 软件工程师**、**🤖 Agent 算法工程师**、**🔧 嵌入式工程师**三大转职流派 100% 共享；
   - 转职后按专业纵深高度分化（80% 独立技能树）+ **3 组「✦ 跨职共鸣」桥梁**（Linux 内存剖析 `SW7↔EM7`、混合检索引擎 `SW8↔AI5`、模型量化与算子对齐 `AI2↔EM8`），支持 **🌟 星轨觉醒树 ⇄ 🗺 全景能力大纲矩阵** 双视图切换与动态沙箱一键铸造。

---

## 三、 8 大预构建秒开案例 + 20 项动态沙箱节点

| 符文 | 职业流派 | 实战场景 | 核心验证红线 |
| --- | --- | --- | --- |
| `SW1` | ⚔️ 软件工程师 | Singleflight 缓存击穿与并发请求合并 | 50 并发回源 `50 → 1`、热读 0 回源、异常自动恢复 |
| `SW2` | ⚔️ 软件工程师 | MySQL B+ 树联合覆盖索引消除回表 | 命中覆盖索引、消除全表扫描 |
| `SW3` | ⚔️ 软件工程师 | Redis 大 Key 阻塞与 `UNLINK` 异步卸压 | 避免同步 `DEL` 阻塞单线程事件循环 |
| `SW4` | ⚔️ 软件工程师 | InnoDB 间隙锁与 1213 死锁加锁顺序治理 | 统一加锁顺序、高并发 0 Deadlock |
| `SW6` | ⚔️ 软件工程师 | Kafka Consumer Group Rebalance 稳态治理 | 消除心跳超时踢出与重复消费 |
| `SW7` / `EM7` | ⚔️ 软件 ↔ 🔧 嵌入式共鸣 | Linux `MemAvailable`、火焰图与 `CLOSE-WAIT` 排障 | 区分 PageCache/可用内存、定位连接句柄泄漏 |
| `AI3` | 🤖 Agent 算法工程师 | LLM Structured Output & Tool Call 契约自愈 | 围栏剥离 + Schema 严格校验 + 1 轮自动修复 |
| `EM3` | 🔧 嵌入式工程师 | 传感器高频采样 SPSC 零拷贝无锁 RingBuffer | 满/空边界无覆盖、零丢帧回绕 |

---

## 四、 本地开发 & 2C4G 云主机极速启动

### 1. 一键预装 2C4G 宿主机轻量沙箱环境
```bash
bash deploy/setup-2c4g-host.sh
```

### 2. 启动后端（端口 `3001`）
```bash
cd backend
cp .env.example .env   # 填入 MODEL_BASE_URL / MODEL_API_KEY / ZHIHU_ACCESS_SECRET
npm install
export WORKSPACE_RUNNER_MODE=local
npm run dev
```

### 3. 启动前端（端口 `4175`）
```bash
cd frontend
npm install
npm run dev -- --port 4175
```
访问 `http://localhost:4175/` 即可体验完整闭环（详见 [3 分钟评委演示手册](./docs/s3/DEMO_FLOW.md)）。
