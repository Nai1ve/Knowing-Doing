import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type Database from 'better-sqlite3'
import { buildKnowledgeCardSearchText, type KnowledgeCard } from './knowledge-card-repository.js'

interface SeedBook {
  id: string
  title: string
  domain: string
  author: string
  cards: Array<Omit<KnowledgeCard, 'bookId' | 'bookTitle' | 'domain'>>
}

const SEED_BOOKS: SeedBook[] = [
  {
    id: 'book-ddia',
    title: '数据密集型应用系统设计 (DDIA)',
    domain: 'distributed_systems',
    author: 'Martin Kleppmann',
    cards: [
      {
        id: 'card-ddia-singleflight',
        chapterPath: '第 5 章 · 复制与高并发读扩展',
        title: '缓存击穿与并发请求合并 (Singleflight)',
        summary: '当热点 Key 在缓存中过期瞬间，大量并发协程同时判定未命中并打向数据库，形成惊群效应。通过进程内 inflight Task 合并回源并在 finally 清理异常槽位，可将 50+ 次并发回源收敛为 1 次。',
        keyConcepts: ['Singleflight', '缓存击穿', 'inflight Task', 'finally 异常清理', '惊群效应'],
        prerequisites: ['异步事件循环', 'TTL 过期机制'],
        typicalProblems: [{ title: '热点过期瞬间 DB QPS 飙升 50 倍', symptom: '缓存 miss 窗口期内多协程穿透', rootCause: '缺少对同一 Key 回源请求的并发合并' }],
        sourceAnchor: 'DDIA Ch.5',
        tags: ['cache', 'singleflight', 'concurrency', 'redis'],
      },
      {
        id: 'card-ddia-fencing',
        chapterPath: '第 8 章 · 分布式系统的麻烦',
        title: '分布式锁与 Fencing Token 防脑裂',
        summary: '在 GC 停顿或网络延迟下，持有过期租约的节点仍可能向存储层写入脏数据。存储端必须校验单调递增的 Fencing Token，拒绝旧令牌写入。',
        keyConcepts: ['分布式锁', 'Fencing Token', '租约过期', 'GC STW'],
        prerequisites: ['时钟漂移', '互斥锁'],
        typicalProblems: [{ title: '锁过期后双写覆盖', symptom: '库存或状态被旧请求回滚', rootCause: '仅靠客户端超时续租未在存储层校验版本令牌' }],
        sourceAnchor: 'DDIA Ch.8',
        tags: ['distributed-lock', 'consistency'],
      },
      {
        id: 'card-ddia-retry',
        chapterPath: '第 8 章 · 超时与重试风暴',
        title: '指数退避与抖动 (Exponential Backoff + Jitter)',
        summary: '下游抖动时若客户端立刻固定间隔重试，会把瞬时毛刺放大为全链路雪崩。引入带随机抖动的指数退避与重试预算上限，配合幂等键保护下游恢复窗口。',
        keyConcepts: ['指数退避', 'Jitter 抖动', '重试风暴', '幂等键'],
        prerequisites: ['超时控制', '熔断器'],
        typicalProblems: [{ title: '下游短暂超时引发重试雪崩', symptom: '上游 QPS 翻倍放大拖垮恢复中的服务', rootCause: '同步无抖动立即重试' }],
        sourceAnchor: 'DDIA Ch.8',
        tags: ['retry', 'backoff', 'resilience'],
      },
      {
        id: 'card-ddia-kafka-rebalance',
        chapterPath: '第 11 章 · 流处理与消费者组',
        title: 'Kafka Consumer Group Rebalance 稳态治理',
        summary: '单批拉取过多导致处理耗时超过 max.poll.interval.ms 会触发消费者被踢出并引发反复 Rebalance。应缩小 max.poll.records、解耦耗时处理并做好消费端幂等去重。',
        keyConcepts: ['Kafka', 'Rebalance', 'max.poll.interval.ms', 'Consumer Lag', '幂等消费'],
        prerequisites: ['Partition 分配策略', 'Offset 提交'],
        typicalProblems: [{ title: '消费组频繁 Rebalance 导致积压暴涨', symptom: 'Consumer Lag 持续上升且重复消费', rootCause: '单次 poll 处理超时触发心跳踢出' }],
        sourceAnchor: 'DDIA Ch.11',
        tags: ['kafka', 'rebalance', 'mq'],
      },
    ],
  },
  {
    id: 'book-high-perf-mysql',
    title: '高性能 MySQL（第 4 版）',
    domain: 'mysql',
    author: 'Silvia Botros / Jeremy Tinley',
    cards: [
      {
        id: 'card-mysql-covering-index',
        chapterPath: '第 4 章 · 创建高性能的索引',
        title: 'B+ 树联合索引最左前缀与覆盖索引 (Using index)',
        summary: '当查询所需列全部包含在二级索引叶子节点中时，InnoDB 无需按主键回表执行随机 I/O，EXPLAIN 的 Extra 呈现 Using index，可将百万行扫描压降到毫秒级。',
        keyConcepts: ['覆盖索引', '最左前缀', 'Using index', '回表', 'B+树'],
        prerequisites: ['聚簇索引', 'EXPLAIN 执行计划'],
        typicalProblems: [{ title: '慢查询回表随机 I/O 过高', symptom: 'EXPLAIN type=ALL 或扫描百万行', rootCause: '缺少覆盖联合索引或在索引列上使用函数' }],
        sourceAnchor: 'High Performance MySQL Ch.4',
        tags: ['mysql', 'index', 'explain', 'sql'],
      },
      {
        id: 'card-mysql-deadlock',
        chapterPath: '第 1 章 · InnoDB 事务与锁机制',
        title: 'InnoDB 间隙锁 (Gap Lock) 与死锁加锁顺序治理',
        summary: 'RR 隔离级别下范围更新会加 Next-Key Lock。不同事务以相反顺序锁定同一组记录会形成环路等待触发 1213 Deadlock；统一按主键升序加锁或改用原子条件更新可根治死锁。',
        keyConcepts: ['InnoDB', '死锁', '1213 Deadlock', 'Next-Key Lock', '统一加锁顺序'],
        prerequisites: ['行锁与表锁', '事务隔离级别'],
        typicalProblems: [{ title: '高并发扣减频繁报 1213 Deadlock', symptom: '事务回滚率飙升', rootCause: '并发事务交叉锁定多行资源' }],
        sourceAnchor: 'High Performance MySQL Ch.1',
        tags: ['mysql', 'deadlock', 'innodb', 'lock'],
      },
      {
        id: 'card-mysql-explain',
        chapterPath: '第 6 章 · 查询性能优化',
        title: 'EXPLAIN 关键字段诊断：type / key / rows / Extra',
        summary: '排查慢 SQL 应首先关注 type（避免 ALL/index）、key（确认命中预期索引）、rows（估算扫描行数）以及 Extra 中的 Using filesort / Using temporary。',
        keyConcepts: ['EXPLAIN', 'Using filesort', 'Using temporary', '扫描行数'],
        prerequisites: ['SQL 执行流程'],
        typicalProblems: [{ title: 'ORDER BY 触发磁盘临时表排序', symptom: 'CPU 与磁盘 I/O 飙升', rootCause: '排序列未纳入联合索引有序后缀' }],
        sourceAnchor: 'High Performance MySQL Ch.6',
        tags: ['mysql', 'explain', 'performance'],
      },
      {
        id: 'card-mysql-pool',
        chapterPath: '第 7 章 · 连接池与并发控制',
        title: '数据库连接池大小与长事务阻塞',
        summary: '过大的连接池会加剧上下文切换与锁争用，而长事务占坑会迅速耗尽连接池引发全站排队。应控制事务粒度只包核心写 SQL，避免在事务内调用外部 HTTP。',
        keyConcepts: ['连接池', '长事务', '锁等待超时', 'P99 尾延迟'],
        prerequisites: ['TCP 连接复用'],
        typicalProblems: [{ title: 'P99 陡增且连接池打满', symptom: '大量请求卡在获取连接阶段', rootCause: '事务内嵌慢 RPC 导致连接长时间不归还' }],
        sourceAnchor: 'High Performance MySQL Ch.7',
        tags: ['mysql', 'connection-pool', 'latency'],
      },
    ],
  },
  {
    id: 'book-redis-internals',
    title: 'Redis 设计与实现',
    domain: 'redis',
    author: '黄健宏',
    cards: [
      {
        id: 'card-redis-bigkey-unlink',
        chapterPath: '第 12 章 · 事件循环与渐进式内存释放',
        title: 'Redis 大 Key 阻塞与 UNLINK 异步惰性删除',
        summary: 'Redis 主线程单线程处理命令，直接 DEL 含数万元素的 Hash/List 会同步释放内存卡死全实例数百毫秒。改用 UNLINK 将释放交给后台 BIO 线程，或用 HSCAN 分批清理。',
        keyConcepts: ['BigKey', 'UNLINK', 'lazyfree', 'HSCAN', '单线程事件循环'],
        prerequisites: ['Redis 内存回收'],
        typicalProblems: [{ title: '清理大 Key 时全站 Redis 超时', symptom: '普通 GET P99 从 2ms 飙升至 200ms', rootCause: '主线程执行同步 DEL 阻塞事件循环' }],
        sourceAnchor: 'Redis Internals Ch.12',
        tags: ['redis', 'bigkey', 'unlink', 'latency'],
      },
      {
        id: 'card-redis-ratelimit',
        chapterPath: '第 20 章 · Lua 脚本与原子限流',
        title: '令牌桶与滑动窗口限流的原子实现',
        summary: '非原子的读取-判断-扣减在高并发突发流量下会出现竞态超发。使用令牌桶算法按时间差补充令牌并配合锁/Lua 原子执行，可兼顾平滑限流与可控突发。',
        keyConcepts: ['令牌桶', 'Token Bucket', '滑动窗口', '原子性', '突发流量'],
        prerequisites: ['并发竞争条件'],
        typicalProblems: [{ title: '突发流量突破限流阈值打垮下游', symptom: '瞬时放行请求数远超 QPS 上限', rootCause: '令牌补充与扣减非原子或未做容量封顶' }],
        sourceAnchor: 'Redis Internals Ch.20',
        tags: ['redis', 'rate-limit', 'token-bucket'],
      },
      {
        id: 'card-redis-lru',
        chapterPath: '第 9 章 · 内存淘汰策略与近似 LRU/LFU',
        title: 'LRU 缓存淘汰与 O(1) 双向链表+哈希表实现',
        summary: '经典 LRU 通过哈希表实现 O(1) 定位、双向链表维护访问时序；高并发场景下必须保证读写移动节点与淘汰队尾的线程安全，避免链表断裂或内存泄漏。',
        keyConcepts: ['LRU', 'LFU', '双向链表', 'O(1) 淘汰', '线程安全'],
        prerequisites: ['哈希表', '链表指针操作'],
        typicalProblems: [{ title: '缓存超出容量或淘汰了热点 Key', symptom: '命中率骤降或内存持续上涨', rootCause: '读取命中未刷新节点位置或未锁定并发写' }],
        sourceAnchor: 'Redis Internals Ch.9',
        tags: ['redis', 'lru', 'cache'],
      },
      {
        id: 'card-redis-logical-expire',
        chapterPath: '第 9 章 · 缓存高可用模式',
        title: '逻辑过期与互斥重建的工程权衡',
        summary: '对极高并发热点商品页，可采用物理永不过期 + Value 内嵌逻辑过期时间，读取过期时先返回旧值并异步单协程刷新，以短暂弱一致换取极低 P99 延迟。',
        keyConcepts: ['逻辑过期', '弱一致性', '异步重建', 'P99 稳态'],
        prerequisites: ['缓存击穿'],
        typicalProblems: [{ title: '等待缓存重建导致请求排队超时', symptom: '强一致互斥锁下尾延迟偏高', rootCause: '阻塞所有并发读等待慢查询返回' }],
        sourceAnchor: 'Redis Internals Ch.9',
        tags: ['redis', 'cache', 'tradeoff'],
      },
    ],
  },
  {
    id: 'book-linux-perf',
    title: 'Linux 性能优化实战',
    domain: 'linux_shell',
    author: '倪朋飞',
    cards: [
      {
        id: 'card-linux-memavailable',
        chapterPath: '第 15 讲 · 内存性能指标与 PageCache',
        title: '区分 MemFree 与 MemAvailable，精准诊断容器 OOMKill',
        summary: 'Linux 会把空闲内存用于 PageCache 加速磁盘读，因此 MemFree 低并不代表内存泄漏；真实可用内存看 MemAvailable，容器内则需结合 cgroup memory.current 与 Working Set 判断 OOM 风险。',
        keyConcepts: ['MemAvailable', 'MemFree', 'PageCache', 'cgroup', 'OOMKiller'],
        prerequisites: ['虚拟内存与 RSS'],
        typicalProblems: [{ title: '误报内存告警或容器突遭 OOMKill', symptom: 'free -m 显示 free 很低但服务正常，或容器被 Exit 137 杀掉', rootCause: '混淆 PageCache 与不可回收匿名页 RSS' }],
        sourceAnchor: 'Linux Perf Ch.15',
        tags: ['linux', 'oom', 'memory', 'cgroup'],
      },
      {
        id: 'card-linux-closewait',
        chapterPath: '第 33 讲 · TCP 连接状态机排障',
        title: '定位海量 CLOSE-WAIT 与文件描述符泄漏',
        summary: 'TCP 四次挥手中，对端发 FIN 后本端内核进入 CLOSE-WAIT，等待应用层调用 close()。出现大量 CLOSE-WAIT 几乎必然是本端代码未正确关闭 HTTP/DB 连接句柄。',
        keyConcepts: ['CLOSE-WAIT', 'TIME-WAIT', 'ss -tan', '文件描述符泄漏', '连接池归还'],
        prerequisites: ['TCP 四次挥手'],
        typicalProblems: [{ title: '服务运行几小时后报 Too many open files', symptom: 'ss -tan 显示数千条 CLOSE-WAIT', rootCause: '异常分支漏关 response/socket 句柄' }],
        sourceAnchor: 'Linux Perf Ch.33',
        tags: ['linux', 'tcp', 'close-wait', 'network'],
      },
      {
        id: 'card-linux-context-switch',
        chapterPath: '第 03 讲 · CPU 上下文切换分析',
        title: '自愿与非自愿上下文切换定位锁竞争',
        summary: 'vmstat / pidstat 中非自愿切换 (nvcswch) 飙升意味着 CPU 争抢激烈，自愿切换 (cswch) 飙升则常指向 I/O 或互斥锁阻塞。',
        keyConcepts: ['上下文切换', 'pidstat', '锁竞争', 'CPU 调度'],
        prerequisites: ['进程与线程调度'],
        typicalProblems: [{ title: 'CPU 利用率高但业务吞吐下降', symptom: '系统态 sys% 占比异常偏高', rootCause: '线程数远超核数引发剧烈锁争抢与切换' }],
        sourceAnchor: 'Linux Perf Ch.03',
        tags: ['linux', 'cpu', 'concurrency'],
      },
      {
        id: 'card-linux-io-latency',
        chapterPath: '第 25 讲 · 磁盘 I/O 与尾延迟',
        title: 'iostat await 与同步落盘 fsync 抖动',
        summary: '高频同步写盘与日志刷盘会引发周期性 await 尖峰；通过批量缓冲、异步写盘与顺序追加可显著压低磁盘尾延迟。',
        keyConcepts: ['iostat', 'await', 'fsync', '顺序写'],
        prerequisites: ['文件系统缓冲'],
        typicalProblems: [{ title: '每隔几秒出现一次延迟毛刺', symptom: '磁盘 util% 瞬时打满', rootCause: '脏页集中刷盘或同步 fsync 阻塞业务线程' }],
        sourceAnchor: 'Linux Perf Ch.25',
        tags: ['linux', 'io', 'disk'],
      },
    ],
  },
  {
    id: 'book-ai-engineering',
    title: 'AI Engineering 生产级大模型系统',
    domain: 'ai_engineering',
    author: 'Chip Huyen',
    cards: [
      {
        id: 'card-ai-structured-output',
        chapterPath: '第 4 章 · 提示工程与结构化输出契约',
        title: 'LLM Structured Output 契约校验与 1 轮自愈修复',
        summary: '大模型输出常夹带 Markdown 代码围栏、思考标签或缺失必填字段。生产网关必须执行剥离清洗 + JSON Schema 严格校验 + 带错误诊断的 1 轮定向自愈重试，确保下游零崩溃。',
        keyConcepts: ['Structured Output', 'JSON Schema', '自愈重试', 'Fence 剥离', '契约校验'],
        prerequisites: ['JSON 解析', 'LLM API 调用'],
        typicalProblems: [{ title: '大模型偶尔输出多一行解释导致 json.loads 崩溃', symptom: '生产任务随机失败', rootCause: '未做围栏清洗、Schema 校验与受控重试' }],
        sourceAnchor: 'AI Engineering Ch.4',
        tags: ['ai', 'llm', 'structured-output', 'json'],
      },
      {
        id: 'card-ai-hybrid-rag',
        chapterPath: '第 6 章 · RAG 与混合检索架构',
        title: 'FTS5 词法检索 + 向量语义混合召回',
        summary: '纯向量检索对错误码、函数名和精确技术术语召回不佳；结合 BM25/FTS5 词法匹配与语义向量 Rerank，能显著提升工程文档与代码问答准确率。',
        keyConcepts: ['Hybrid RAG', 'BM25', 'FTS5', 'Rerank', '引用溯源'],
        prerequisites: ['倒排索引', '向量相似度'],
        typicalProblems: [{ title: '提问包含具体错误码却搜不到对应文档', symptom: '大模型编造通用废话', rootCause: '纯向量切分丢失精确字面匹配能力' }],
        sourceAnchor: 'AI Engineering Ch.6',
        tags: ['ai', 'rag', 'search'],
      },
      {
        id: 'card-ai-agent-bounds',
        chapterPath: '第 7 章 · Agentic 工作流与上下文治理',
        title: '有界热上下文编译与工具调用防环熔断',
        summary: '将全量历史对话直接塞进 Prompt 会导致 Token 爆炸与注意力稀释。应构建固定预算的热上下文窗口（最新 Diff + 最近报错 + 关键转折），并对工具调用设置最大步数熔断。',
        keyConcepts: ['Bounded Context', '热上下文', '工具调用熔断', 'Token 预算'],
        prerequisites: ['状态机设计'],
        typicalProblems: [{ title: 'Agent 反复调用同一失败工具耗尽额度', symptom: '请求超时且费用飙升', rootCause: '缺少步数上限与错误状态收敛' }],
        sourceAnchor: 'AI Engineering Ch.7',
        tags: ['ai', 'agent', 'context'],
      },
      {
        id: 'card-ai-sse-backpressure',
        chapterPath: '第 9 章 · 推理服务与流式网关',
        title: 'SSE 流式响应与客户端断连 Abort 回收',
        summary: '用户中途关闭页面或切换问题时，网关必须监听连接 close 事件并立即 Abort 上游模型流，防止僵尸生成请求持续占用推理配额与内存。',
        keyConcepts: ['SSE', 'AbortController', 'TTFT', '背压控制'],
        prerequisites: ['HTTP 流式传输'],
        typicalProblems: [{ title: '高频刷新页面导致后端上游并发打满', symptom: '模型接口频繁 429', rootCause: '客户端断开后未中止上游流式请求' }],
        sourceAnchor: 'AI Engineering Ch.9',
        tags: ['ai', 'sse', 'streaming'],
      },
    ],
  },
  {
    id: 'book-embedded-rtos',
    title: '嵌入式实时操作系统与内核实践',
    domain: 'embedded',
    author: 'Richard Barry / Jonathan Corbet',
    cards: [
      {
        id: 'card-embedded-ringbuffer',
        chapterPath: '第 3 章 · 零拷贝 DMA 与无锁环形缓冲区',
        title: 'SPSC 无锁 RingBuffer 满/空边界与位掩码回绕',
        summary: '高频传感器/串口中断上下文禁止加锁或动态分配堆内存。单生产单消费 (SPSC) RingBuffer 采用 2 的幂次容量 + 读写单调索引（或留空一格）区分满/空状态，实现零拷贝零丢帧。',
        keyConcepts: ['RingBuffer', 'SPSC', '无锁队列', '满/空判据', '零拷贝'],
        prerequisites: ['位运算取模', '内存可见性'],
        typicalProblems: [{ title: '缓冲区满时覆盖未读数据或误判为空', symptom: '100kHz 采样出现静默丢帧', rootCause: 'head == tail 未区分满与空状态' }],
        sourceAnchor: 'Embedded RTOS Ch.3',
        tags: ['embedded', 'ringbuffer', 'lockfree', 'rtos'],
      },
      {
        id: 'card-embedded-priority-inversion',
        chapterPath: '第 5 章 · RTOS 调度与同步原语',
        title: '优先级反转与优先级继承互斥量 (Priority Inheritance)',
        summary: '低优先级任务持锁期间被中优先级任务抢占，会间接饿死等待该锁的高优先级实时任务。使用支持优先级继承的 Mutex 临时提升持锁任务优先级，可确保硬实时截止期。',
        keyConcepts: ['优先级反转', '优先级继承', 'Mutex', '硬实时抖动'],
        prerequisites: ['抢占式调度'],
        typicalProblems: [{ title: '高优控制任务偶尔超时触发看门狗复位', symptom: '延迟抖动突破毫秒级', rootCause: '使用普通二值信号量导致优先级反转' }],
        sourceAnchor: 'Embedded RTOS Ch.5',
        tags: ['embedded', 'rtos', 'mutex'],
      },
      {
        id: 'card-embedded-isr',
        chapterPath: '第 7 章 · 中断上半部与下半部拆分',
        title: '微秒级 ISR 顶半部响应与底半部延迟处理',
        summary: '中断服务程序 (ISR) 应仅完成寄存器读取、写 RingBuffer 与发信号量唤醒工作线程，绝不在 ISR 内做复杂解析或阻塞打印，将关中断窗口压到 15us 以内。',
        keyConcepts: ['ISR', '顶半部/底半部', '关中断延迟', '实时响应'],
        prerequisites: ['硬件中断机制'],
        typicalProblems: [{ title: '串口高速收包伴随定时器抖动', symptom: '周期控制任务丢失节拍', rootCause: '在 ISR 中直接执行协议解析与日志输出' }],
        sourceAnchor: 'Embedded RTOS Ch.7',
        tags: ['embedded', 'isr', 'latency'],
      },
      {
        id: 'card-embedded-ota',
        chapterPath: '第 10 章 · 工业级固件可靠性设计',
        title: '双分区 A/B OTA 升级与掉电自动回滚',
        summary: '工业与车规设备升级中途随时可能断电。通过 A/B 双分区写入、CRC/签名校验与 Bootloader 首次启动健康计数，确保 100% 抗掉电不“变砖”。',
        keyConcepts: ['OTA 双分区', '原子切换', '看门狗回滚', 'CRC 校验'],
        prerequisites: ['Flash 分区布局'],
        typicalProblems: [{ title: '升级中途断电设备无法启动', symptom: '现场设备变砖需返厂烧录', rootCause: '原地擦写单分区固件且缺少回滚标志' }],
        sourceAnchor: 'Embedded RTOS Ch.10',
        tags: ['embedded', 'ota', 'reliability'],
      },
      {
        id: 'card-embedded-dma-cache',
        chapterPath: '第 3 章 · DMA 与内存一致性',
        title: 'DMA 零拷贝传输与 CPU Cache 一致性维护',
        summary: '带 D-Cache 的 MCU/SoC 上，DMA 直接读写 SRAM 会绕过 CPU 缓存。DMA 发送前须执行 Cache Clean，接收后须执行 Cache Invalidate，否则 CPU 会读到陈旧脏数据。',
        keyConcepts: ['DMA', 'D-Cache', 'Cache Coherency', 'Clean/Invalidate'],
        prerequisites: ['CPU 缓存行', '物理地址映射'],
        typicalProblems: [{ title: '开启 D-Cache 后串口 DMA 收到旧数据', symptom: '接收缓冲区内容偶尔错乱', rootCause: '读取 DMA 接收缓冲区前未失效对应 Cache Line' }],
        sourceAnchor: 'Embedded RTOS Ch.3',
        tags: ['embedded', 'dma', 'cache'],
      },
      {
        id: 'card-embedded-stack-overflow',
        chapterPath: '第 5 章 · RTOS 任务栈治理',
        title: 'FreeRTOS 任务栈高水位监控与 MPU 栈溢出硬件保护',
        summary: '嵌入式任务栈空间常仅有数 KB，在函数中定义大局部数组或深递归会静默踩坏相邻任务控制块。应通过 uxTaskGetStackHighWaterMark 定期巡检并启用 MPU 硬件越界异常。',
        keyConcepts: ['Stack High Water Mark', 'MPU', '栈溢出', 'TCB 内存破坏'],
        prerequisites: ['C 语言栈帧布局'],
        typicalProblems: [{ title: '设备偶发 HardFault 且调用栈乱码', symptom: '日志打印后随机重启', rootCause: '任务栈分配过小叠加 printf 栈开销导致越界写' }],
        sourceAnchor: 'Embedded RTOS Ch.5',
        tags: ['embedded', 'rtos', 'stack'],
      },
      {
        id: 'card-embedded-jitter',
        chapterPath: '第 7 章 · 硬实时定时器与抖动治理',
        title: '高精度硬件定时器与硬实时周期抖动 (Jitter) 压缩',
        summary: '软件 tick 延时受同优先级任务抢占影响会产生毫秒级抖动。工业伺服与电机控制应采用硬件定时器中断配合最高实时优先级，将周期抖动压缩至 15us 以内。',
        keyConcepts: ['Jitter 抖动', '硬件定时器', 'cyclictest', '实时截止期'],
        prerequisites: ['中断优先级分组'],
        typicalProblems: [{ title: '控制环路周期抖动导致电机异响', symptom: 'cyclictest 最大延迟超过 500us', rootCause: '关闭全局中断时间过长或使用普通软件延时' }],
        sourceAnchor: 'Embedded RTOS Ch.7',
        tags: ['embedded', 'realtime', 'jitter'],
      },
      {
        id: 'card-embedded-ebpf-leak',
        chapterPath: '第 8 章 · 边缘嵌入式 Linux 排障',
        title: 'eBPF / tracepoint 无侵入追踪 72 小时慢内存泄漏',
        summary: '边缘网关设备常在连续运行数天后 OOM 重启。使用 eBPF 挂载 kmem:kmalloc / uprobe malloc 聚合未释放调用栈，可在 < 2% CPU 开销下精准定位慢泄漏源头。',
        keyConcepts: ['eBPF', 'bpftrace', 'kmem tracepoint', '慢内存泄漏'],
        prerequisites: ['Linux 内核符号表'],
        typicalProblems: [{ title: '边缘设备每 3 天触发 OOM 重启', symptom: 'RSS 每日缓慢增长 15MB', rootCause: '协议解析异常分支漏调用 free() 释放缓冲区' }],
        sourceAnchor: 'Embedded RTOS Ch.8',
        tags: ['embedded', 'ebpf', 'memory-leak'],
      },
      {
        id: 'card-embedded-mempool',
        chapterPath: '第 8 章 · 确定性内存分配',
        title: '固定块静态内存池 (Memory Pool) 消除长期运行堆碎片',
        summary: '长期运行的固件若高频调用变长 malloc/free，会导致堆内存外部碎片化，最终明明有空闲总量却分配失败。采用固定块大小的静态内存池可保证 O(1) 分配且零碎片。',
        keyConcepts: ['Memory Pool', '静态内存池', '堆碎片', 'O(1) 确定性分配'],
        prerequisites: ['空闲链表'],
        typicalProblems: [{ title: '运行一周后 malloc 返回 NULL', symptom: '总剩余内存充足但大包申请失败', rootCause: '变长小包高频分配释放产生严重外部碎片' }],
        sourceAnchor: 'Embedded RTOS Ch.8',
        tags: ['embedded', 'memory-pool', 'reliability'],
      },
      {
        id: 'card-embedded-watchdog',
        chapterPath: '第 10 章 · 工业级看门狗自愈架构',
        title: '硬件看门狗 (Watchdog) 分级健康监测与防活锁',
        summary: '若单独开一个高优定时器盲目喂狗，即使业务主线程早已死锁，看门狗也无法复位。应由各关键任务定期上报心跳位图，仅当全链路任务健康时才统一喂狗。',
        keyConcepts: ['Watchdog', '心跳位图', '活锁检测', '故障自愈'],
        prerequisites: ['多任务同步'],
        typicalProblems: [{ title: '业务线程卡死但设备不自动重启', symptom: '网络无响应但硬件看门狗未触发', rootCause: '中断里无条件喂狗掩盖了任务死锁' }],
        sourceAnchor: 'Embedded RTOS Ch.10',
        tags: ['embedded', 'watchdog', 'reliability'],
      },
    ],
  },
]

function resolveBundlesDir(): string | null {
  const candidates = [
    resolve(process.cwd(), '../scripts/knowledge-extract/bundles'),
    resolve(process.cwd(), 'scripts/knowledge-extract/bundles'),
    resolve(import.meta.dirname ?? process.cwd(), '../../../scripts/knowledge-extract/bundles'),
  ]
  return candidates.find((dir) => existsSync(dir)) ?? null
}

interface ExtractedBundleFile {
  book?: {
    id?: string
    title?: string
    domain?: string
    author?: string
    sourceType?: string
    sourcePath?: string
    version?: string
  }
  cards?: Array<{
    id: string
    bookId?: string
    bookTitle?: string
    domain?: string
    chapterPath: string
    title: string
    summary: string
    keyConcepts?: string[]
    prerequisites?: string[]
    typicalProblems?: Array<{ title: string; symptom: string; rootCause: string }>
    sourceAnchor?: string
    tags?: string[]
  }>
}

export function ensureSeededKnowledgeCards(db: Database.Database): { seeded: boolean; books: number; cards: number } {
  const now = new Date().toISOString()
  const upsertBookStmt = db.prepare(`
    INSERT INTO knowledge_books(id, title, domain, author, source_type, source_path, version, card_count, metadata_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      domain = excluded.domain,
      author = excluded.author,
      card_count = excluded.card_count,
      updated_at = excluded.updated_at
  `)

  const upsertCardStmt = db.prepare(`
    INSERT INTO knowledge_cards(
      id, book_id, book_title, domain, chapter_path, title, summary,
      key_concepts_json, prerequisites_json, typical_problems_json,
      source_anchor, tags_json, search_text, content_hash, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      book_title = excluded.book_title,
      domain = excluded.domain,
      chapter_path = excluded.chapter_path,
      title = excluded.title,
      summary = excluded.summary,
      key_concepts_json = excluded.key_concepts_json,
      prerequisites_json = excluded.prerequisites_json,
      typical_problems_json = excluded.typical_problems_json,
      source_anchor = excluded.source_anchor,
      tags_json = excluded.tags_json,
      search_text = excluded.search_text,
      content_hash = excluded.content_hash,
      updated_at = excluded.updated_at
  `)

  let seededAny = false
  const existingBookCounts = new Map<string, number>(
    (db.prepare('SELECT id, card_count FROM knowledge_books').all() as Array<{ id: string; card_count: number }>).map((r) => [
      r.id,
      r.card_count,
    ]),
  )

  for (const book of SEED_BOOKS) {
    const existingCount = existingBookCounts.get(book.id)
    if (existingCount !== undefined && existingCount >= book.cards.length) continue
    db.transaction(() => {
      upsertBookStmt.run(book.id, book.title, book.domain, book.author, 'book', 'builtin://s3-seeds', '1.0', book.cards.length, now, now)
      for (const c of book.cards) {
        const fullCard: KnowledgeCard = {
          ...c,
          bookId: book.id,
          bookTitle: book.title,
          domain: book.domain,
        }
        const searchText = buildKnowledgeCardSearchText(fullCard)
        const contentHash = createHash('sha256').update(`${fullCard.id}|${searchText}`).digest('hex')
        upsertCardStmt.run(
          fullCard.id,
          book.id,
          book.title,
          book.domain,
          fullCard.chapterPath,
          fullCard.title,
          fullCard.summary,
          JSON.stringify(fullCard.keyConcepts),
          JSON.stringify(fullCard.prerequisites),
          JSON.stringify(fullCard.typicalProblems),
          fullCard.sourceAnchor,
          JSON.stringify(fullCard.tags),
          searchText,
          contentHash,
          now,
          now,
        )
      }
    })()
    existingBookCounts.set(book.id, book.cards.length)
    seededAny = true
  }

  // Also idempotently hydrate any pre-extracted textbook bundles (e.g. for 2C4G cloud deployments)
  const bundlesDir = resolveBundlesDir()
  if (bundlesDir) {
    const existingBookIds = new Set(
      (db.prepare('SELECT id FROM knowledge_books').all() as Array<{ id: string }>).map((r) => r.id),
    )
    const files = readdirSync(bundlesDir).filter((f) => f.endsWith('.json')).sort()
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(resolve(bundlesDir, file), 'utf-8')) as ExtractedBundleFile
        const book = parsed.book
        const cards = parsed.cards ?? []
        if (!book?.id || !book.title || !cards.length || existingBookIds.has(book.id)) continue
        db.transaction(() => {
          upsertBookStmt.run(
            book.id,
            book.title,
            book.domain || 'system_design',
            book.author || '',
            book.sourceType || 'book',
            book.sourcePath || `bundles://${file}`,
            book.version || '1.0',
            cards.length,
            now,
            now,
          )
          for (const c of cards) {
            const fullCard: KnowledgeCard = {
              id: c.id,
              bookId: book.id!,
              bookTitle: book.title!,
              domain: c.domain || book.domain || 'system_design',
              chapterPath: c.chapterPath,
              title: c.title,
              summary: c.summary,
              keyConcepts: c.keyConcepts ?? [],
              prerequisites: c.prerequisites ?? [],
              typicalProblems: c.typicalProblems ?? [],
              sourceAnchor: c.sourceAnchor ?? '',
              tags: c.tags ?? [],
            }
            const searchText = buildKnowledgeCardSearchText(fullCard)
            const contentHash = createHash('sha256').update(`${fullCard.id}|${searchText}`).digest('hex')
            upsertCardStmt.run(
              fullCard.id,
              book.id,
              book.title,
              fullCard.domain,
              fullCard.chapterPath,
              fullCard.title,
              fullCard.summary,
              JSON.stringify(fullCard.keyConcepts),
              JSON.stringify(fullCard.prerequisites),
              JSON.stringify(fullCard.typicalProblems),
              fullCard.sourceAnchor,
              JSON.stringify(fullCard.tags),
              searchText,
              contentHash,
              now,
              now,
            )
          }
        })()
        existingBookIds.add(book.id)
        seededAny = true
      } catch {
        // skip malformed bundle
      }
    }
  }

  const finalBooks = (db.prepare('SELECT COUNT(*) as total FROM knowledge_books').get() as { total: number } | undefined)?.total ?? 0
  const finalCards = (db.prepare('SELECT COUNT(*) as total FROM knowledge_cards').get() as { total: number } | undefined)?.total ?? 0
  return { seeded: seededAny, books: finalBooks, cards: finalCards }
}
