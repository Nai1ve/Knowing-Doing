<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { RUNE_TO_SCENARIO_ID, useS3JourneyStore, type S3JobKey } from '@/stores/s3Journey'

interface DnfRuneNode {
  id: string
  col: 1 | 2 | 3 | 4 | 5
  icon: string
  tier: 'base' | 'active' | 'boss' | 'ultimate'
  label: string
  xp: number
  deps: string[]
  tech: string
  bookSource: string
  cardConcept: string
  pitfall: string
  verifierGoals: string[]
  terminalCmd: string
  terminalOutput: string
}

interface JobTreeConfig {
  key: S3JobKey
  emblem: string
  shortName: string
  name: string
  awakeningTitle: string
  colHeaders: [string, string, string, string, string]
  nodes: DnfRuneNode[]
}

const BASE_CLASS_RUNES: DnfRuneNode[] = [
  {
    id: 'B1',
    col: 1,
    icon: '🧱',
    tier: 'base',
    label: '内存与数据结构',
    xp: 120,
    deps: [],
    tech: '计算机基石 · 共享',
    bookSource: '《CSAPP 深入理解计算机系统》',
    cardConcept: '理解哈希表装载因子、CPU Cache Line 局部性与对象内存布局，是写高性能代码的起点。',
    pitfall: '盲目创建海量临时小对象或嵌套大对象，触发 GC 抖动与内存碎片。',
    verifierGoals: ['剖析对象内存开销', '把 O(N²) 热点降为 O(1) 哈希查找'],
    terminalCmd: 'python3 -m cProfile -s tottime bench_lookup.py',
    terminalOutput: '[verified] lookup reduced 420ms -> 3.1ms (O(1) hash)',
  },
  {
    id: 'B2',
    col: 1,
    icon: '⚡',
    tier: 'base',
    label: '异步并发与时序',
    xp: 150,
    deps: [],
    tech: '计算机基石 · 关联第一幕实测',
    bookSource: '《DDIA》+《Redis 设计与实现》',
    cardConcept: '掌握异步事件循环窗口期竞争，用进程内 inflight Task（Singleflight）把 50 次并发回源合并为 1 次。',
    pitfall: '以为写了普通 if(cache.get()) 就防住了击穿，忽略 await 期间其余协程同时穿透。',
    verifierGoals: ['第一幕 50 并发突发 DB ≤ 1', '热读 0 回源', '异常后 finally 清理槽位'],
    terminalCmd: 'pytest -q tests/test_singleflight.py',
    terminalOutput: '[bench] 50 concurrent -> db_hits=1, warm_hits=0, error_recovery=PASS',
  },
  {
    id: 'B3',
    col: 1,
    icon: '🐧',
    tier: 'base',
    label: 'OS 进程与网络栈',
    xp: 130,
    deps: [],
    tech: '计算机基石 · 关联真实沙箱',
    bookSource: '《Linux 性能优化实战》',
    cardConcept: '区分 MemFree 与 MemAvailable，结合 cgroup memory.current 与 ss -tan 定位容器 OOM 与 CLOSE-WAIT 连接泄漏。',
    pitfall: '误把 Linux Page Cache 当成内存泄漏，或看不懂 TCP 四次挥手状态机。',
    verifierGoals: ['准确区分 MemAvailable', '定位 CLOSE-WAIT 泄漏根因'],
    terminalCmd: 'ss -tan state close-wait | wc -l && cat /sys/fs/cgroup/memory.current',
    terminalOutput: 'CLOSE-WAIT: 0 | cgroup memory: 312MB / 512MB (Healthy)',
  },
]

const JOB_TREES: Record<S3JobKey, JobTreeConfig> = {
  software: {
    key: 'software',
    emblem: '⚔️',
    shortName: '软件工程师',
    name: '⚔️ 软件工程师 · 高并发架构师',
    awakeningTitle: '一觉：高并发破浪者 → 二觉：分布式架构主宰',
    colHeaders: ['🎓 计算机基石 (共享)', '⚡ 专精初阶 Lv.20', '🔥 一次觉醒 Lv.35', '🌌 深水攻坚 Lv.50', '👑 二次觉醒 Lv.70'],
    nodes: [
      { id: 'SW1', col: 2, icon: '🌲', tier: 'active', label: 'B+树覆盖索引斩', xp: 150, deps: ['B1', 'B2'], tech: 'MySQL / EXPLAIN', bookSource: '《高性能 MySQL（第 4 版）》', cardConcept: '设计符合最左前缀的联合覆盖索引，彻底消除回表随机 I/O 与函数失效导致的 SCAN 全表扫。', pitfall: '在 WHERE 中对索引列套用 substr/YEAR 函数导致索引失效。', verifierGoals: ['EXPLAIN 命中 Using index', '扫描行数 100 万 → < 500'], terminalCmd: 'pytest -q tests/test_mysql_index.py', terminalOutput: 'type: range | key: idx_user_status_created | Extra: Using index' },
      { id: 'SW2', col: 2, icon: '🔥', tier: 'active', label: 'Redis UNLINK 卸压', xp: 140, deps: ['B2', 'B3'], tech: 'Redis 单线程内核', bookSource: '《Redis 深度历险》', cardConcept: '单线程模型下同步 DEL 大 Hash 会卡死全实例；采用 HSCAN 分批与 UNLINK 后台异步释放。', pitfall: '不知默认未开启 lazyfree 时，大 Key 过期自动清理也会阻塞主线程 500ms。', verifierGoals: ['主线程阻塞 < 5ms', '小 Key 并发读 P99 < 15ms'], terminalCmd: 'pytest -q tests/test_redis_bigkey.py', terminalOutput: '[redis] UNLINK 0.2ms -> GET P99 dropped 185ms -> 4ms' },
      { id: 'SW3', col: 3, icon: '⛓️', tier: 'boss', label: 'InnoDB 间隙锁破局', xp: 200, deps: ['SW1'], tech: '一次觉醒 BOSS · 事务锁', bookSource: '《MySQL 技术内幕：InnoDB》', cardConcept: '读懂 SHOW ENGINE INNODB STATUS 锁等待链，统一加锁顺序并用原子条件扣减根治 1213 Deadlock。', pitfall: '只背死锁四条件，无法在 RR 隔离级别下排查 Next-Key Lock 环路等待。', verifierGoals: ['500 并发压测 0 次 1213 Deadlock', '库存严格守恒'], terminalCmd: 'pytest -q tests/test_deadlock.py', terminalOutput: '[verified] lock ordering normalized -> 0 deadlocks / 500 tx' },
      { id: 'SW4', col: 4, icon: '🌀', tier: 'active', label: 'Kafka Rebalance 稳态', xp: 180, deps: ['SW2', 'SW3'], tech: 'Kafka / 异步削峰', bookSource: '《深入理解 Kafka》', cardConcept: '合理控制 max.poll.records 与 max.poll.interval.ms，结合消费端幂等去重消除积压与重复扣款。', pitfall: '盲目把 Consumer 扩容超过 Partition 数，触发反复 Rebalance 雪崩。', verifierGoals: ['Consumer Lag 清零', 'Rebalance 次数 = 0'], terminalCmd: 'pytest -q tests/test_kafka_rebalance.py', terminalOutput: 'TOPIC: orders | LAG: 0 | REBALANCE_STATE: STABLE' },
      { id: 'SW5', col: 5, icon: '👑', tier: 'ultimate', label: '万级 QPS 秒杀主宰', xp: 280, deps: ['SW4'], tech: '★ 二次觉醒终极奥义', bookSource: '知行全栈高并发终面综合试炼', cardConcept: '串联限流、Singleflight 防击穿、Redis 预扣与 Kafka 异步落库，保障万级 QPS 下零超卖与稳延迟。', pitfall: '单点优化漂亮，串联后因连接池打满或下游抖动引发全链路雪崩。', verifierGoals: ['1000 QPS 零超卖', '全链路 P99 < 80ms', '产出实测复盘长文'], terminalCmd: 'k6 run seckill-fullchain.js --vus 200 --duration 15s', terminalOutput: '[PASS] 0 oversell | P99=62ms | Software Architect Offer Ready!' },
    ],
  },
  ai: {
    key: 'ai',
    emblem: '🤖',
    shortName: 'AI 工程师',
    name: '🤖 AI 工程师 · 智能体系统架构师',
    awakeningTitle: '一觉：大模型驭模师 → 二觉：自愈智能体宗师',
    colHeaders: ['🎓 计算机基石 (共享)', '⚡ 专精初阶 Lv.20', '🔥 一次觉醒 Lv.35', '🌌 深水攻坚 Lv.50', '👑 二次觉醒 Lv.70'],
    nodes: [
      { id: 'AI1', col: 2, icon: '📐', tier: 'active', label: 'Structured Output 契约', xp: 150, deps: ['B1', 'B2'], tech: 'LLM 工程契约', bookSource: '《AI Engineering》', cardConcept: '通过 JSON Schema 严格校验、自动修复重试与 Token 预算控制，让大模型输出可稳定接入生产系统。', pitfall: '把自由文本直接正则解析进数据库，线上频繁因格式漂移崩溃。', verifierGoals: ['结构化解析成功率 100%', '异常输出 1 轮自愈'], terminalCmd: 'pytest -q tests/test_structured_gateway.py', terminalOutput: '4 passed in 0.18s | schema_repair_rate=100%' },
      { id: 'AI2', col: 2, icon: '🔎', tier: 'active', label: '混合 RAG 检索增强', xp: 150, deps: ['B1'], tech: 'FTS5 + Vector', bookSource: '《Designing Data-Intensive AI Apps》', cardConcept: '结合词法 FTS5 BM25 与向量语义检索 + Rerank，精准召回专业术语与代码片段，压低幻觉率。', pitfall: '纯向量切块破坏代码与表格上下文，导致检索召回率暴跌。', verifierGoals: ['Top-3 召回率 > 92%', '引用溯源 0 编造'], terminalCmd: 'python3 eval_rag_recall.py --dataset zhixing-cards', terminalOutput: 'Hybrid BM25+Vec Recall@3 = 94.6% (PASS)' },
      { id: 'AI3', col: 3, icon: '🕸️', tier: 'boss', label: 'Multi-Agent 状态机', xp: 200, deps: ['AI1', 'AI2'], tech: '一次觉醒 BOSS · 编排', bookSource: '《Building Effective Agents》', cardConcept: '设计有界上下文编译、工具调用沙箱与循环熔断，防止多智能体陷入死循环或上下文爆炸。', pitfall: '把全量历史聊天无脑塞进 Prompt，延迟飙升且模型注意力涣散。', verifierGoals: ['上下文严格 ≤ 4000 tokens', '工具超时优雅降级'], terminalCmd: 'pytest -q tests/test_agent_state_machine.py', terminalOutput: '[verified] bounded context 3410 tok | 0 infinite loops' },
      { id: 'AI4', col: 4, icon: '🌊', tier: 'active', label: 'SSE 流式网关背压', xp: 180, deps: ['B2', 'B3', 'AI3'], tech: '高并发推理网关', bookSource: '知行流式网关工程实践', cardConcept: '处理千级并发 SSE 长连接断连回收、TTFT 首字延迟优化与多模型路由降级。', pitfall: '客户端断连后未及时 Abort 上游推理请求，白白烧光 GPU 算力。', verifierGoals: ['TTFT < 450ms', '断连 100% 释放上游句柄'], terminalCmd: 'node bench-sse-gateway.js --clients=200', terminalOutput: '[gateway] TTFT p95=310ms | aborted streams cleaned=100%' },
      { id: 'AI5', col: 5, icon: '👑', tier: 'ultimate', label: '生产级自愈 Agent 宗师', xp: 280, deps: ['AI4'], tech: '★ 二次觉醒终极奥义', bookSource: '知行 AI 系统全链路验收', cardConcept: '构建集评测护栏、实时观测、记忆沉淀与自主修复于一体的生产级 Agentic 平台。', pitfall: 'Demo 很炫酷但缺少 Eval 基准，改一行 Prompt 就线上大面积退化。', verifierGoals: ['端到端任务通过率 > 90%', '幻觉率 < 1%'], terminalCmd: 'python3 run_agent_eval_suite.py --full', terminalOutput: '[PASS] Eval Score 93.4% | AI Systems Architect Offer Ready!' },
    ],
  },
  embedded: {
    key: 'embedded',
    emblem: '🔧',
    shortName: '嵌入式工程师',
    name: '🔧 嵌入式工程师 · 硬实时内核专家',
    awakeningTitle: '一觉：硬实时铸魂者 → 二觉：硅基内核守护神',
    colHeaders: ['🎓 计算机基石 (共享)', '⚡ 专精初阶 Lv.20', '🔥 一次觉醒 Lv.35', '🌌 深水攻坚 Lv.50', '👑 二次觉醒 Lv.70'],
    nodes: [
      { id: 'EM1', col: 2, icon: '🔄', tier: 'active', label: '零拷贝 RingBuffer', xp: 150, deps: ['B1'], tech: 'DMA / 无锁队列', bookSource: '《嵌入式系统实时概念》', cardConcept: '利用内存屏障与 2 的幂次掩码实现单生产/单消费无锁环形缓冲，消除高频串口/传感器丢包。', pitfall: '在中断上下文中调用 malloc/加锁导致系统死锁或丢帧。', verifierGoals: ['100kHz 采样 0 丢包', '零动态内存分配'], terminalCmd: './test_ringbuf_lockfree --rate=100000', terminalOutput: '[verified] 100,000 frames | drops=0 | heap_allocs=0' },
      { id: 'EM2', col: 2, icon: '⏱️', tier: 'active', label: 'RTOS 优先级反转破除', xp: 160, deps: ['B2', 'B3'], tech: 'FreeRTOS / 调度器', bookSource: '《FreeRTOS 内核源码剖析》', cardConcept: '复现高优先级控制任务被低优先级持锁阻塞的经典故障，启用优先级继承互斥量根治。', pitfall: '用普通二值信号量代替支持 Priority Inheritance 的 Mutex。', verifierGoals: ['高优任务抖动 < 50us', '0 次看门狗复位'], terminalCmd: './rtos_sim --check-priority-inversion', terminalOutput: '[rtos] priority inheritance active -> max jitter 28us (PASS)' },
      { id: 'EM3', col: 3, icon: '⚡', tier: 'boss', label: '中断下半部硬实时调优', xp: 200, deps: ['EM1', 'EM2'], tech: '一次觉醒 BOSS · ISR', bookSource: '《Linux 设备驱动程序》', cardConcept: '拆分顶半部极速响应与底半部延迟处理，将关中断时间压缩到微秒级。', pitfall: '在 ISR 里做复杂协议解析或打印日志，拖垮全系统中断响应。', verifierGoals: ['ISR 执行时长 < 15us', '硬实时截止期命中 100%'], terminalCmd: 'cyclictest -p 99 -i 200 -l 10000', terminalOutput: 'Max Latency: 14 us | Deadline Misses: 0 (PASS)' },
      { id: 'EM4', col: 4, icon: '🔬', tier: 'active', label: 'eBPF 与内存泄漏追踪', xp: 180, deps: ['B3', 'EM3'], tech: 'Linux 内核排障', bookSource: '《BPF 性能之巅》', cardConcept: '在资源受限的边缘设备/嵌入式 Linux 上无侵入追踪 syscall、页错误与静态内存池水位。', pitfall: '线上设备只能靠重启续命，无法定位长达 72 小时才爆发的慢泄漏。', verifierGoals: ['定位并修复 72h 内存泄漏', 'CPU 采样开销 < 2%'], terminalCmd: "bpftrace -e 'tracepoint:kmem:kmalloc { @[comm] = count(); }'", terminalOutput: '[ebpf] leak source pinned: sensor_parser.c:142 -> fixed' },
      { id: 'EM5', col: 5, icon: '👑', tier: 'ultimate', label: '高可靠硅基内核守护神', xp: 280, deps: ['EM4'], tech: '★ 二次觉醒终极奥义', bookSource: '车规/工业级固件全链路验收', cardConcept: '构建抗掉电、看门狗自愈、OTA 双分区回滚与微秒级实时响应的工业级固件架构。', pitfall: 'OTA 升级中途断电变砖，缺乏原子切换与校验机制。', verifierGoals: ['100 次随机断电 0 变砖', 'OTA 回滚 < 3s'], terminalCmd: './hil_power_cut_stress.sh --cycles=100', terminalOutput: '[PASS] 100/100 power-cut recoveries | Embedded Expert Offer Ready!' },
    ],
  },
}

const router = useRouter()
const s3 = useS3JourneyStore()

const selectedRuneId = ref<string>('B2')
const previewTermRun = ref<Record<string, boolean>>({})
const stageRef = ref<HTMLElement | null>(null)
const svgViewBox = ref('0 0 800 420')
const svgEdges = ref<Array<{ d: string; lit: boolean; stroke: string }>>([])
let resizeObserver: ResizeObserver | null = null

const jobList = computed(() => [JOB_TREES.software, JOB_TREES.ai, JOB_TREES.embedded])
const activeJobConfig = computed(() => JOB_TREES[s3.activeJob])
const allNodes = computed(() => [...BASE_CLASS_RUNES, ...activeJobConfig.value.nodes])

function getRuneState(node: DnfRuneNode): 'verified' | 'guided' | 'mock-lit' | 'unlocked' | 'locked' {
  if (s3.verifiedRunes.includes(node.id)) return 'verified'
  if (s3.guidedRunes.includes(node.id)) return 'guided'
  if (s3.mockLitRunes.includes(node.id)) return 'mock-lit'
  if (!node.deps.length) return 'unlocked'
  const depsMet = node.deps.every((depId) => {
    const dep = allNodes.value.find((n) => n.id === depId)
    if (!dep) return false
    const st = getRuneState(dep)
    return st === 'verified' || st === 'guided' || st === 'mock-lit'
  })
  return depsMet ? 'unlocked' : 'locked'
}

const hudStats = computed(() => {
  let realLit = 0
  let mockLit = 0
  let earnedXp = 0
  let totalXp = 0
  for (const n of allNodes.value) {
    totalXp += n.xp
    const st = getRuneState(n)
    if (st === 'verified' || st === 'guided') {
      realLit += 1
      earnedXp += n.xp
    } else if (st === 'mock-lit') {
      mockLit += 1
      earnedXp += n.xp
    }
  }
  const pct = totalXp ? Math.round((earnedXp / totalXp) * 100) : 0
  let rank = 'Lv.1 计算机初心者'
  if (pct >= 100) rank = 'Lv.70 二次觉醒·传奇宗师 🏆'
  else if (pct >= 65) rank = 'Lv.50 深水区觉醒者'
  else if (pct >= 30) rank = 'Lv.35 一次觉醒突破'
  else if (earnedXp > 0) rank = 'Lv.18 基石初成'
  return { realLit, mockLit, earnedXp, totalXp, pct, rank }
})

const selectedNode = computed(
  () => allNodes.value.find((n) => n.id === selectedRuneId.value) ?? allNodes.value[0],
)
const selectedState = computed(() => getRuneState(selectedNode.value))
const mappedScenarioId = computed(() => RUNE_TO_SCENARIO_ID[selectedNode.value.id] ?? null)

const selectedStatusText = computed(() => {
  const st = selectedState.value
  if (st === 'verified') return '🟢 已实测点亮（独立验证 · 永久生效）'
  if (st === 'guided') return '🟡 已实测点亮（引导完成 · 永久生效）'
  if (st === 'mock-lit') return '🟣 演示加点已点亮（已解锁下游流光导管）'
  if (st === 'unlocked') return '🔵 前置已满足 · 随时可进入试炼点亮'
  return `🔒 尚未解锁 · 需先点亮前置：${selectedNode.value.deps.join(', ')}`
})

function columnsForJob() {
  return ([1, 2, 3, 4, 5] as const).map((colIdx) => ({
    colIdx,
    title: activeJobConfig.value.colHeaders[colIdx - 1],
    nodes: allNodes.value.filter((n) => n.col === colIdx),
  }))
}

function lvBadgeText(st: ReturnType<typeof getRuneState>) {
  if (st === 'verified') return 'MAX ✓'
  if (st === 'guided') return 'MAX'
  if (st === 'mock-lit') return 'LV.1 ⚡'
  if (st === 'unlocked') return 'LV.0'
  return '🔒'
}

function redrawEdges() {
  const stage = stageRef.value
  if (!stage) return
  const stageRect = stage.getBoundingClientRect()
  if (stageRect.width === 0 || stageRect.height === 0) return

  svgViewBox.value = `0 0 ${stage.scrollWidth} ${stage.scrollHeight}`
  const nextEdges: Array<{ d: string; lit: boolean; stroke: string }> = []

  for (const node of allNodes.value) {
    const toSlot = stage.querySelector<HTMLElement>(`[data-rune-slot="${node.id}"]`)
    if (!toSlot) continue
    const toR = toSlot.getBoundingClientRect()
    const x2 = toR.left - stageRect.left + stage.scrollLeft
    const y2 = toR.top - stageRect.top + toR.height / 2

    for (const depId of node.deps) {
      const fromSlot = stage.querySelector<HTMLElement>(`[data-rune-slot="${depId}"]`)
      const depNode = allNodes.value.find((x) => x.id === depId)
      if (!fromSlot || !depNode) continue
      const fromR = fromSlot.getBoundingClientRect()
      const x1 = fromR.right - stageRect.left + stage.scrollLeft
      const y1 = fromR.top - stageRect.top + fromR.height / 2
      const cx = (x1 + x2) / 2
      const depSt = getRuneState(depNode)
      const lit = depSt === 'verified' || depSt === 'guided' || depSt === 'mock-lit'
      const stroke = lit ? (depSt === 'verified' ? '#34d399' : '#818cf8') : '#2d3a6b'
      nextEdges.push({ d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, lit, stroke })
    }
  }
  svgEdges.value = nextEdges
}

function scheduleRedraw() {
  void nextTick(() => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(redrawEdges)
    else redrawEdges()
  })
}

function switchJob(job: S3JobKey) {
  s3.setActiveJob(job)
  if (!allNodes.value.some((n) => n.id === selectedRuneId.value)) {
    selectedRuneId.value = 'B2'
  }
  scheduleRedraw()
}

function launchMappedSandbox() {
  if (!mappedScenarioId.value) return
  s3.selectScenarioAndEnterWorkbench(mappedScenarioId.value)
  void router.push({ name: 'overview' })
}

watch([() => s3.activeJob, () => s3.verifiedRunes, () => s3.guidedRunes, () => s3.mockLitRunes], scheduleRedraw, {
  deep: true,
})

onMounted(() => {
  if (s3.recommendedRuneId && allNodes.value.some((n) => n.id === s3.recommendedRuneId)) {
    selectedRuneId.value = s3.recommendedRuneId
  }
  scheduleRedraw()
  if (typeof ResizeObserver !== 'undefined' && stageRef.value) {
    resizeObserver = new ResizeObserver(() => scheduleRedraw())
    resizeObserver.observe(stageRef.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})
</script>

<template>
  <section class="dnf-skill-tree-panel" aria-label="职业觉醒技能树">
    <!-- Top Class Awakening Altar HUD -->
    <div class="dnf-altar-hud">
      <div class="dnf-top-row">
        <div>
          <div class="altar-eyebrow">CLASS AWAKENING ALTAR · 计算机初心者 → 职业觉醒圣殿</div>
          <div class="altar-title-row">
            <span class="hud-rank-pill">{{ hudStats.rank }}</span>
            <strong class="altar-role-title">当前转职：{{ activeJobConfig.name }}</strong>
          </div>
          <div class="altar-honest">
            实测点亮：{{ hudStats.realLit }} 项 | 演示加点：{{ hudStats.mockLit }} 项 · 底层「计算机基石」点亮后三大转职流派永久共享！
          </div>
        </div>

        <div>
          <div class="xp-head">
            <span>当前流派觉醒进度 / EXP</span>
            <span>{{ hudStats.earnedXp }} / {{ hudStats.totalXp }} EXP (觉醒度 {{ hudStats.pct }}%)</span>
          </div>
          <div class="hud-xp-track">
            <div class="hud-xp-fill" :style="{ width: `${hudStats.pct}%` }" />
          </div>
          <div class="xp-tip">点亮前置基石与一觉 Boss → 解锁「★ 二次觉醒终极奥义」直达 Offer 胜任力</div>
        </div>

        <div class="altar-badge-col">
          <span class="shared-pill">✦ 跨职业共享基石</span>
        </div>
      </div>

      <!-- 3 Selectable Job Awakening Cards -->
      <div class="job-switcher-grid">
        <button
          v-for="job in jobList"
          :key="job.key"
          type="button"
          class="job-card"
          :class="{ active: s3.activeJob === job.key }"
          :data-job="job.key"
          @click="switchJob(job.key)"
        >
          <span class="job-emblem" aria-hidden="true">{{ job.emblem }}</span>
          <div>
            <div class="job-name">
              <span>{{ job.shortName }}</span>
              <span class="job-tag" :class="{ current: s3.activeJob === job.key }">
                {{ s3.activeJob === job.key ? '当前主修' : '可转职预览' }}
              </span>
            </div>
            <div class="job-sub">{{ job.awakeningTitle }}</div>
          </div>
        </button>
      </div>
    </div>

    <!-- Main Starlight Canvas + Right Skill Tome Inspector -->
    <div class="dnf-layout">
      <div class="dnf-canvas-wrap">
        <div class="dnf-canvas-head">
          <div>
            <strong class="canvas-title">{{ activeJobConfig.name }} · 职业觉醒星轨树</strong>
            <span class="canvas-hint">点击任意技能符文查看详情并试炼加点</span>
          </div>
          <div class="canvas-legend">
            <span>🟢 实测通关</span>
            <span>🟣 演示加点</span>
            <span>🔵 可挑战</span>
            <span>🔒 未解锁</span>
          </div>
        </div>

        <div ref="stageRef" class="dnf-tree-stage">
          <svg class="dnf-svg-edges" :viewBox="svgViewBox" aria-hidden="true">
            <template v-for="(edge, i) in svgEdges" :key="i">
              <path v-if="edge.lit" :d="edge.d" fill="none" :stroke="edge.stroke" stroke-opacity="0.28" stroke-width="6" />
              <path
                v-if="edge.lit"
                class="edge-lit"
                :d="edge.d"
                fill="none"
                :stroke="edge.stroke"
                stroke-width="2.5"
              />
              <path
                v-else
                :d="edge.d"
                fill="none"
                :stroke="edge.stroke"
                stroke-width="1.6"
                stroke-dasharray="4 4"
              />
            </template>
          </svg>

          <div class="dnf-columns">
            <div
              v-for="col in columnsForJob()"
              :key="col.colIdx"
              class="dnf-col"
              :class="{ 'dnf-col-base': col.colIdx === 1 }"
            >
              <div class="dnf-col-title" :class="{ gold: col.colIdx === 5 }">{{ col.title }}</div>
              <button
                v-for="node in col.nodes"
                :key="node.id"
                type="button"
                class="rune-node"
                :class="[
                  `tier-${node.tier}`,
                  `state-${getRuneState(node)}`,
                  { selected: selectedRuneId === node.id, recommended: s3.recommendedRuneId === node.id },
                ]"
                :data-rune-id="node.id"
                @click="selectedRuneId = node.id"
              >
                <div class="rune-slot" :data-rune-slot="node.id">
                  <span v-if="s3.recommendedRuneId === node.id" class="rune-recommend-tag">🎯 测评推荐</span>
                  <span v-else-if="node.tier === 'boss'" class="rune-tier-tag">一觉 BOSS</span>
                  <span v-else-if="node.tier === 'ultimate'" class="rune-tier-tag">★ 二觉终极</span>
                  <span aria-hidden="true">{{ node.icon }}</span>
                  <span class="rune-lv-badge">{{ lvBadgeText(getRuneState(node)) }}</span>
                </div>
                <div class="rune-label">{{ node.label }}</div>
                <div class="rune-sp">+{{ node.xp }} EXP</div>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Right DNF Skill Tome Inspector -->
      <aside class="skill-tome-card" aria-label="技能书详情检视器">
        <div class="tome-head">
          <div class="rune-slot tome-slot" :class="{ verified: selectedState === 'verified' }">
            {{ selectedNode.icon }}
          </div>
          <div>
            <div class="tome-meta">{{ selectedNode.id }} · {{ selectedNode.tech }} · +{{ selectedNode.xp }} EXP</div>
            <h3 class="tome-title">{{ selectedNode.label }}</h3>
          </div>
        </div>

        <div class="tome-block tome-status">{{ selectedStatusText }}</div>

        <div class="tome-block">
          <div class="tome-label blue">📚 权威教材与工程本质</div>
          <div class="tome-source">出处：{{ selectedNode.bookSource }}</div>
          <div>{{ selectedNode.cardConcept }}</div>
        </div>

        <div class="tome-block tome-pitfall">
          <strong>⚠ 常见八股误区：</strong>{{ selectedNode.pitfall }}
        </div>

        <div class="tome-block">
          <div class="tome-label green">✓ Verifier 试炼通关指标</div>
          <ul class="tome-list">
            <li v-for="goal in selectedNode.verifierGoals" :key="goal">{{ goal }}</li>
          </ul>
        </div>

        <pre class="tome-terminal">$ {{ selectedNode.terminalCmd }}<template v-if="previewTermRun[selectedNode.id]">
{{ selectedNode.terminalOutput }}
[verifier] 试炼指标通过！</template></pre>

        <div class="tome-actions">
          <button
            v-if="mappedScenarioId"
            type="button"
            class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill"
            @click="launchMappedSandbox"
          >
            ⚡ 进入真实沙箱实测点亮 →
          </button>
          <button
            v-else
            type="button"
            class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill"
            @click="previewTermRun = { ...previewTermRun, [selectedNode.id]: true }"
          >
            ▶ 预览容器试炼终端
          </button>

          <button
            type="button"
            class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill"
            :disabled="selectedState === 'locked'"
            @click="s3.toggleMockRune(selectedNode.id)"
          >
            {{ s3.mockLitRunes.includes(selectedNode.id) ? '取消演示加点' : '✦ 演示注入 SP 点亮技能' }}
          </button>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.dnf-altar-hud {
  background:
    radial-gradient(ellipse 640px 220px at 85% 0%, rgba(123, 97, 255, 0.35), transparent 70%),
    linear-gradient(115deg, #0d1229 0%, #192252 60%, #242e72 100%);
  color: #fff;
  border: 1px solid rgba(145, 162, 255, 0.25);
  border-radius: 22px;
  padding: 18px 22px;
  margin-bottom: 18px;
  box-shadow: 0 18px 44px rgba(13, 18, 41, 0.28);
}

.dnf-top-row {
  display: grid;
  grid-template-columns: 1.15fr 1.25fr auto;
  gap: 18px;
  align-items: center;
  margin-bottom: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

@media (max-width: 960px) {
  .dnf-top-row {
    grid-template-columns: 1fr;
  }
}

.altar-eyebrow { font-size: 11px; color: #93c5fd; letter-spacing: 0.6px; margin-bottom: 4px; }
.altar-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.altar-role-title { font-size: 18px; }
.altar-honest { font-size: 12px; color: #cbd5ff; margin-top: 5px; }

.hud-rank-pill {
  display: inline-block;
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #161b33;
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 800;
  padding: 3px 11px;
  border-radius: 999px;
}

.xp-head { display: flex; justify-content: space-between; font-size: 12px; font-family: var(--mono); }
.hud-xp-track {
  height: 12px;
  background: rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  overflow: hidden;
  margin: 6px 0 5px;
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.hud-xp-fill {
  height: 100%;
  background: linear-gradient(90deg, #34d399, #22d3ee, #818cf8);
  transition: width 0.45s ease;
}
.xp-tip { font-size: 11px; color: #a5b4fc; }
.altar-badge-col { display: flex; justify-content: flex-end; }
.shared-pill {
  font-family: var(--mono);
  font-size: 11px;
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(52, 211, 153, 0.4);
  padding: 3px 10px;
  border-radius: 999px;
}

.job-switcher-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 860px) {
  .job-switcher-grid {
    grid-template-columns: 1fr;
  }
}

.job-card {
  text-align: left;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 14px;
  padding: 11px 14px;
  color: #dbe4ff;
  display: flex;
  align-items: center;
  gap: 12px;
  transition: transform 0.14s, background 0.15s, border-color 0.15s, box-shadow 0.15s;
}

.job-card:hover {
  background: rgba(255, 255, 255, 0.11);
  border-color: rgba(165, 180, 252, 0.5);
  transform: translateY(-1px);
}

.job-card.active {
  background: linear-gradient(135deg, rgba(90, 109, 255, 0.36) 0%, rgba(123, 97, 255, 0.28) 100%);
  border-color: #818cf8;
  box-shadow: 0 0 22px rgba(99, 102, 241, 0.38);
  color: #fff;
}

.job-emblem {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 20px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.job-card.active .job-emblem {
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  border-color: #c7d2fe;
}

.job-name { font-size: 14px; font-weight: 800; display: flex; align-items: center; gap: 6px; }
.job-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.14); color: #e2e8f0; }
.job-tag.current { background: rgba(16, 185, 129, 0.28); color: #a7f3d0; }
.job-sub { font-size: 11.5px; color: #a5b4fc; margin-top: 2px; }

.dnf-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.38fr) 360px;
  gap: 18px;
  align-items: start;
}

@media (max-width: 1120px) {
  .dnf-layout {
    grid-template-columns: 1fr;
  }
}

.dnf-canvas-wrap {
  background:
    radial-gradient(circle at 20% 25%, rgba(56, 189, 248, 0.12), transparent 45%),
    radial-gradient(circle at 82% 55%, rgba(168, 85, 247, 0.18), transparent 50%),
    linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px),
    #0c1026;
  background-size: auto, auto, 28px 28px, 28px 28px, auto;
  border: 1px solid #283366;
  border-radius: 22px;
  padding: 18px;
  box-shadow: 0 20px 50px rgba(11, 16, 40, 0.32);
  color: #e2e8f0;
  overflow-x: auto;
}

.dnf-canvas-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
}

.canvas-title { font-size: 14.5px; color: #fff; }
.canvas-hint { font-size: 11.5px; color: #94a3b8; margin-left: 10px; }
.canvas-legend { display: flex; gap: 12px; font-size: 11px; color: #cbd5e1; }

.dnf-tree-stage {
  position: relative;
  min-width: 780px;
  padding: 8px 4px 12px;
}

.dnf-svg-edges {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

.dnf-svg-edges .edge-lit {
  stroke-dasharray: 9 5;
  animation: energyFlow 1.2s linear infinite;
}

.dnf-columns {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: 1.05fr 1fr 1fr 1fr 1.05fr;
  gap: 18px;
  align-items: center;
}

.dnf-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
}

.dnf-col-base {
  background: rgba(56, 189, 248, 0.06);
  border: 1px dashed rgba(56, 189, 248, 0.3);
  border-radius: 16px;
  padding: 12px 8px 16px;
}

.dnf-col-title {
  font-size: 11px;
  font-family: var(--mono);
  font-weight: 700;
  text-align: center;
  color: #93c5fd;
  background: rgba(30, 41, 88, 0.85);
  border: 1px solid rgba(129, 140, 248, 0.35);
  padding: 4px 10px;
  border-radius: 999px;
  white-space: nowrap;
}

.dnf-col-title.gold {
  color: #fde68a;
  border-color: rgba(250, 204, 21, 0.55);
  background: rgba(71, 45, 16, 0.72);
}

.rune-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  width: 124px;
  text-align: center;
  background: transparent;
  border: none;
  padding: 4px;
  color: #e2e8f0;
}

.rune-slot {
  position: relative;
  width: 66px;
  height: 66px;
  border-radius: 16px;
  background: linear-gradient(145deg, #1b244d 0%, #101633 100%);
  border: 2px solid #334173;
  display: grid;
  place-items: center;
  font-size: 26px;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}

.rune-node:hover .rune-slot {
  transform: translateY(-3px) scale(1.04);
  border-color: #818cf8;
}

.rune-node.selected .rune-slot {
  box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.7), 0 0 22px rgba(99, 102, 241, 0.6);
  border-color: #a5b4fc;
}

.rune-node.tier-boss .rune-slot {
  border-radius: 18px;
  border-color: #c084fc;
  background: linear-gradient(145deg, #2d1b59 0%, #161336 100%);
}

.rune-node.tier-ultimate .rune-slot {
  width: 78px;
  height: 78px;
  border-radius: 22px;
  font-size: 31px;
  border: 2.5px solid #fbbf24;
  background: linear-gradient(145deg, #451a6b 0%, #1f1647 55%, #4a2e0b 100%);
  animation: ultAura 2.4s ease-in-out infinite;
}

.rune-node.state-locked .rune-slot {
  opacity: 0.48;
  filter: grayscale(0.75);
  border-style: dashed;
}

.rune-node.state-unlocked .rune-slot {
  border-color: #60a5fa;
  box-shadow: 0 0 14px rgba(96, 165, 250, 0.35);
}

.rune-node.state-verified .rune-slot {
  border-color: #34d399;
  background: linear-gradient(145deg, #0f3d35 0%, #11243e 100%);
  box-shadow: 0 0 22px rgba(52, 211, 153, 0.52);
}

.rune-node.state-guided .rune-slot {
  border-color: #fbbf24;
  box-shadow: 0 0 20px rgba(251, 191, 36, 0.45);
}

.rune-node.state-mock-lit .rune-slot {
  border-color: #818cf8;
  background: linear-gradient(145deg, #27337d 0%, #171e4c 100%);
  box-shadow: 0 0 20px rgba(129, 140, 248, 0.55);
}

.rune-lv-badge {
  position: absolute;
  bottom: -7px;
  right: -7px;
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  background: #1e293b;
  border: 1px solid #475569;
  color: #cbd5e1;
}

.rune-node.state-verified .rune-lv-badge { background: #059669; border-color: #6ee7b7; color: #fff; }
.rune-node.state-mock-lit .rune-lv-badge { background: #4f46e5; border-color: #a5b4fc; color: #fff; }
.rune-node.state-guided .rune-lv-badge { background: #d97706; border-color: #fde68a; color: #fff; }

.rune-tier-tag {
  position: absolute;
  top: -9px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 9px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  white-space: nowrap;
  background: #7c3aed;
  color: #fff;
  border: 1px solid #c4b5fd;
}

.rune-node.tier-ultimate .rune-tier-tag {
  background: linear-gradient(90deg, #f59e0b, #ef4444);
  border-color: #fef08a;
}

.rune-label { font-size: 11.8px; font-weight: 700; line-height: 1.3; color: #f1f5f9; }
.rune-node.state-locked .rune-label { color: #7c89b3; }
.rune-sp { font-family: var(--mono); font-size: 10px; color: #93c5fd; }

.skill-tome-card {
  background: linear-gradient(180deg, #131938 0%, #19214a 100%);
  color: #e2e8f0;
  border: 1px solid #33407a;
  border-radius: 22px;
  padding: 18px;
  box-shadow: 0 18px 44px rgba(13, 18, 41, 0.25);
}

.tome-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.18);
}

.tome-slot {
  width: 54px;
  height: 54px;
  font-size: 24px;
  flex: none;
  border-color: #818cf8;
}

.tome-slot.verified { border-color: #34d399; }
.tome-meta { font-size: 11px; font-family: var(--mono); color: #93c5fd; }
.tome-title { margin: 3px 0 0; font-size: 16.5px; color: #fff; }

.tome-block {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(148, 163, 184, 0.16);
  border-radius: 13px;
  padding: 11px 13px;
  margin-bottom: 10px;
  font-size: 12.4px;
}

.tome-status {
  background: rgba(99, 102, 241, 0.14);
  border-color: rgba(129, 140, 248, 0.35);
  color: #e0e7ff;
  font-weight: 600;
}

.tome-pitfall {
  background: rgba(245, 158, 11, 0.1);
  border-color: rgba(251, 191, 36, 0.3);
  color: #fde68a;
}

.tome-label { font-weight: 700; margin-bottom: 4px; }
.tome-label.blue { color: #93c5fd; }
.tome-label.green { color: #6ee7b7; }
.tome-source { color: #cbd5e1; font-size: 12px; margin-bottom: 4px; }
.tome-list { margin: 0; padding-left: 18px; color: #cbd5e1; }

.tome-terminal {
  margin: 0 0 12px;
  background: #0d1126;
  color: #dbe4ff;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.55;
  border-radius: 10px;
  padding: 10px 12px;
  border: 1px solid #283366;
  white-space: pre-wrap;
  overflow-x: auto;
}

.tome-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.rune-node.recommended .rune-slot {
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.55), 0 0 22px rgba(245, 158, 11, 0.72);
  border-color: #fbbf24;
  animation: recommendedPulse 1.8s infinite ease-in-out;
}
.rune-recommend-tag {
  position: absolute;
  top: -11px;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fff;
  font-size: 9.5px;
  font-weight: 800;
  box-shadow: 0 2px 8px rgba(217, 119, 6, 0.45);
}
@keyframes recommendedPulse {
  0%, 100% { box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.48), 0 0 18px rgba(245, 158, 11, 0.65); }
  50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.25), 0 0 28px rgba(245, 158, 11, 0.92); }
}
</style>
