<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { uploadPlanningResume } from '@/api/planningService'
import { saveMyHubProfile } from '@/api/zhihuService'
import { RUNE_NAME_MAP, RUNE_TO_SCENARIO_ID } from '@/data/s3SkillTreeConfig'
import { usePlanningAgentStore } from '@/stores/planningAgent'
import { useS3JourneyStore, type S3JobKey } from '@/stores/s3Journey'
import GlowFrame from '@/components/ui/GlowFrame.vue'

interface QuizQuestion {
  q: string
  opts: string[]
  ans: number
  runeId: string
}

const router = useRouter()
const planning = usePlanningAgentStore()
const s3 = useS3JourneyStore()

const JOB_LABELS: Record<S3JobKey, { title: string; goal: string }> = {
  software: {
    title: '⚔️ 软件工程师（高并发与分布式架构）',
    goal: '成为高并发与分布式架构师，夯实 CS 底层并攻克缓存击穿 Singleflight、MySQL 覆盖索引、InnoDB 死锁、Kafka Rebalance 与性能剖析',
  },
  ai: {
    title: '🤖 Agent 算法工程师（大模型与智能体算法）',
    goal: '成为 Agent 算法工程师，夯实 CS 底层并攻克 Attention/KV-Cache、Structured Output 工具契约、ReAct 规划状态机、Agentic RAG、记忆压缩与 GRPO 后训练评测',
  },
  embedded: {
    title: '🔧 嵌入式工程师（硬实时 RTOS 与系统内核）',
    goal: '成为硬实时嵌入式内核专家，夯实 CS 底层并攻克位运算对齐、外设总线 FSM、零拷贝 RingBuffer、RTOS 优先级继承、ISR 调优与端侧量化',
  },
}

const CS_BASE_QUIZ: QuizQuestion[] = [
  { q: '【CS 通识】在 5 万条记录中高频判断元素是否存在，list 线性查找退化为 O(N²) 的根因与最优解法是？', opts: ['改用哈希表/dict 将均摊复杂度降至 O(1)', '多开几个 for 循环拆分查找', '改用递归遍历列表'], ans: 0, runeId: 'CS1' },
  { q: '【CS 通识】为什么按行主序顺序遍历二维连续数组比跨步列访问快数倍？', opts: ['充分利用 CPU Cache Line 空间局部性减少 Cache Miss', '编译器自动跳过了循环体', '因为行主序不需要栈内存'], ans: 0, runeId: 'CS2' },
  { q: '【CS 通识】Linux 排查进程真实物理内存占用时，为什么不能只看 VIRT（虚拟内存）？', opts: ['VIRT 包含未分配物理页的映射，需看 RSS 与 MemAvailable', 'VIRT 单位是字节而非 KB', 'Linux 不支持虚拟内存'], ans: 0, runeId: 'CS4' },
  { q: '【CS 通识】TCP 通信出现“粘包/半包”问题的本质原因是什么？', opts: ['TCP 是面向字节流的无边界协议，需在应用层做长度/分隔符定界', '网卡丢弃了全部 ACK 包', 'HTTP 不允许发送 JSON'], ans: 0, runeId: 'CS5' },
]

const JOB_SPECIFIC_QUIZ: Record<S3JobKey, QuizQuestion[]> = {
  software: [
    { q: '【软件】高并发下热点 key 刚过期时，普通 get/set 缓存为何依然击穿 DB？', opts: ['并发协程在 await 窗口同时判定 cache miss 穿透回源', 'Redis 内存回收慢', 'TCP 连接数不够'], ans: 0, runeId: 'SW1' },
    { q: '【软件】MySQL 联合索引 (a, b, c) 查询 WHERE a=1 AND c=3，通常用到哪几列？', opts: ['仅用到 a（最左前缀中断）', '用到 a 和 c', '全部失效'], ans: 0, runeId: 'SW2' },
    { q: '【软件】单线程 Redis 下删除千万级字段大 Hash，为什么应改用 HSCAN + UNLINK？', opts: ['同步 DEL 会阻塞主线程导致全实例 P99 飙升', 'UNLINK 可以跳过鉴权', 'DEL 不能删除 Hash 类型'], ans: 0, runeId: 'SW3' },
    { q: '【软件】InnoDB 在 RR 隔离级别下高并发交叉更新易触发 1213 死锁，最根本的工程治本法是？', opts: ['统一资源加锁顺序并采用原子条件扣减', '彻底关闭事务日志', '把隔离级别改为 Serializable'], ans: 0, runeId: 'SW4' },
    { q: '【软件】相比固定时间窗口限流，令牌桶算法的核心优势是什么？', opts: ['消除跨秒边界 2 倍突发毛刺并允许可控平滑突发', '无需记录时间戳', '自动扩容数据库'], ans: 0, runeId: 'SW5' },
    { q: '【软件】Kafka Consumer 单批处理耗时超过 max.poll.interval.ms 会引发什么故障？', opts: ['消费者被踢出组触发反复 Rebalance 与重复消费', 'Broker 自动增加分区', '消息永久加密'], ans: 0, runeId: 'SW6' },
    { q: '【软件】ss -tan 出现大量 CLOSE-WAIT 连接通常说明什么？', opts: ['本端应用未正确关闭连接（句柄泄漏）', 'DNS 解析超时', '磁盘空间不足'], ans: 0, runeId: 'SW7' },
    { q: '【软件】为了避免主库写入成功但搜索引擎/MQ 双写失败导致脏索引，推荐使用？', opts: ['本地消息表（Outbox 模式）+ 幂等异步投递', '去掉数据库事务', '仅依赖前端重试'], ans: 0, runeId: 'SW8' },
  ],
  ai: [
    { q: '【Agent 算法】计算 Softmax 时为何必须先减去 max(logits)（Log-Sum-Exp 技巧）？', opts: ['防止大数值 exp(x) 上溢产生 NaN/Inf', '减少词表长度', '跳过反向传播'], ans: 0, runeId: 'AI1' },
    { q: '【Agent 算法】大模型自回归解码阶段引入 KV-Cache 的核心收益是什么？', opts: ['缓存历史 Key/Value 避免重复计算，将单步生成复杂度降至 O(L)', '彻底消除位置编码', '让模型不再需要注意力掩码'], ans: 0, runeId: 'AI2' },
    { q: '【Agent 算法】Agent 生产接口为何要做 JSON Schema Structured Output 校验与自愈重试？', opts: ['拦截自由文本格式漂移与幻觉字段，保障工具入参 100% 可执行', '减少显卡风扇转速', '替代所有系统提示词'], ans: 0, runeId: 'AI3' },
    { q: '【Agent 算法】ReAct 规划循环中工具持续返回相同报错时，状态机最关键的防御机制是？', opts: ['重复动作检测与最大步数有界熔断降级', '无限放大 Temperature 重试', '清空系统提示词继续跑'], ans: 0, runeId: 'AI4' },
    { q: '【Agent 算法】Agentic RAG 相比纯向量检索，引入 BM25 + 向量 RRF 融合与 Rerank 解决了什么痛点？', opts: ['弥补纯向量对精确代码符号/专有名词召回弱的短板并压低幻觉', '完全不需要文本切块', '取消上下文长度限制'], ans: 0, runeId: 'AI5' },
    { q: '【Agent 算法】长程多轮 Agent 任务中出现“Lost in the Middle”与上下文腐化，应如何治理？', opts: ['对工具长输出折叠摘要并分层编译工作记忆与情景记忆', '把所有原始日志原封不动拼进 Prompt', '只保留最后 1 个字符'], ans: 0, runeId: 'AI6' },
    { q: '【Agent 算法】在 GRPO 可验证奖励（RLVR）后训练 Agent 时，最需防范哪类风险？', opts: ['奖励函数漏洞引发 Reward Hacking（投机跳过真实校验）', '验证集样本太干净', 'Python 缩进为 4 个空格'], ans: 0, runeId: 'AI7' },
    { q: '【Agent 算法】上线 Agent 迭代前，为何必须建立轨迹级 Pass@k 离线 Eval 与间接注入护栏？', opts: ['防止提示词微调导致回归退化，并拦截网页/工具返回的恶意指令劫持', '只是为了画好看的图表', '因为大模型不需要测试'], ans: 0, runeId: 'AI8' },
  ],
  embedded: [
    { q: '【嵌入式】在 C 语言中访问硬件状态寄存器时为何必须声明 volatile？', opts: ['防止编译器将轮询读取优化缓存到寄存器导致死循环', '增大栈空间容量', '自动开启 DMA 通道'], ans: 0, runeId: 'EM1' },
    { q: '【嵌入式】MCU 串口接收变长二进制帧时，为何推荐非阻塞有限状态机（FSM）+ CRC 校验？', opts: ['遇到单字节总线噪声错位可快速重同步，不阻塞其他实时任务', '可以省去波特率配置', '不需要帧头标志'], ans: 0, runeId: 'EM2' },
    { q: '【嵌入式】SPSC 无锁 RingBuffer 要求容量为 2 的幂次，核心工程意图是？', opts: ['用位掩码 & (cap-1) 替代昂贵取模除法，实现零 malloc 高频无锁读写', '为了多占用一倍 SRAM', '方便在中断里调用 malloc'], ans: 0, runeId: 'EM3' },
    { q: '【嵌入式】RTOS 中根治“火星探路者”式优先级反转的标准机制是？', opts: ['支持优先级继承（Priority Inheritance）的互斥量 Mutex', '全程关闭所有硬件中断', '无限增大低优先级任务栈'], ans: 0, runeId: 'EM4' },
    { q: '【嵌入式】为什么要将硬件中断拆分为极短的顶半部（ISR）与延迟处理的底半部？', opts: ['把关中断时间压缩到微秒级，保障全系统硬实时截止期', '让 ISR 里可以安全打印长日志', '减少 Flash 存储占用'], ans: 0, runeId: 'EM5' },
    { q: '【嵌入式】7×24 运行的工业控制器为何倾向用 O(1) 固定块静态内存池替代标准 malloc/free？', opts: ['根除长期运行产生的堆外部碎片并保证分配耗时确定性', '因为标准库不支持指针', '为了提高动态分配随机性'], ans: 0, runeId: 'EM6' },
    { q: '【嵌入式】在嵌入式 Linux 边缘网关上定位潜伏 72 小时的慢内存/句柄泄漏，最佳手段是？', opts: ['结合 MemAvailable、cgroup 水位与低开销 eBPF 追踪分配栈', '每小时定时硬重启设备', '盲目关闭 Swap 分区'], ans: 0, runeId: 'EM7' },
    { q: '【嵌入式】在无 GPU 的边缘 MCU 上部署 INT8 量化算子时，乘累加阶段为何通常使用 INT32 累加器？', opts: ['防止多个 INT8 乘积连续累加溢出导致推理精度崩坏', 'INT32 比 INT8 占用更少内存', '因为 MCU 不支持 8 位加法'], ans: 0, runeId: 'EM8' },
  ],
}

const DEFAULT_JOB_RUNE: Record<S3JobKey, string> = {
  software: 'SW1',
  ai: 'AI3',
  embedded: 'EM3',
}

const targetJob = ref<S3JobKey>(s3.activeJob)
const resumeKeywords = ref('')
const quizMode = ref<6 | 12>(6)
const answers = ref<Record<number, number>>({})
const diagnosed = ref(false)
const diagnosisScore = ref(0)
const streamLog = ref('等待提交测评…')
const launchingAgent = ref(false)
const resumeFileInputRef = ref<HTMLInputElement | null>(null)
const pendingResumeFile = ref<File | null>(null)
const resumeImportHint = ref<string | null>(null)
const recommendedRunes = ref<string[]>([])
const profileSavedNotice = ref('')

const structuredResumeProfile = computed(() => {
  const raw = resumeKeywords.value.trim()
  const stackRegex = /(Python|Java|Go|Golang|C\+\+|C11|Rust|Redis|MySQL|Kafka|Docker|Kubernetes|Linux|PyTorch|RAG|Agent|LLM|Spring|STM32|FreeRTOS|RTOS|eBPF|CUDA|SQL)/gi
  const matched = Array.from(new Set((raw.match(stackRegex) ?? []).map((s) => s.trim()))).slice(0, 8)
  const defaultGaps: Record<S3JobKey, string[]> = {
    software: ['高并发缓存击穿边界与异常清理', 'InnoDB 死锁与最左前缀覆盖索引', '分布式限流与消费组 Rebalance'],
    ai: ['Structured Output 契约自愈', 'ReAct 规划循环熔断与防注入', 'Hybrid RAG RRF 融合与 Eval 评测'],
    embedded: ['SPSC 无锁 RingBuffer 零拷贝', 'RTOS 优先级继承防反转', 'ISR 顶底半部硬实时延迟治理'],
  }
  const defaultPriorities: Record<S3JobKey, string[]> = {
    software: ['SW1', 'SW2', 'SW5'],
    ai: ['AI3', 'AI4', 'AI5'],
    embedded: ['EM3', 'EM4', 'EM5'],
  }
  return {
    skills: matched.length ? matched : ['等待导入简历或填入技术关键词'],
    gaps: defaultGaps[targetJob.value],
    priorityRunes: recommendedRunes.value.length ? recommendedRunes.value : defaultPriorities[targetJob.value],
  }
})

const visibleQuestions = computed(() => {
  const baseCount = quizMode.value === 6 ? 2 : 4
  const trackCount = quizMode.value === 6 ? 4 : 8
  return [...CS_BASE_QUIZ.slice(0, baseCount), ...JOB_SPECIFIC_QUIZ[targetJob.value].slice(0, trackCount)]
})

watch(targetJob, () => {
  answers.value = {}
  diagnosed.value = false
})

const proficiencyBars = computed(() => {
  const act1Lit = s3.honestyStatus !== 'unverified'
  const csLit = ['CS1', 'CS2', 'CS3', 'CS4', 'CS5'].some((id) => s3.verifiedRunes.includes(id))
  if (targetJob.value === 'ai') {
    return [
      {
        name: '计算机通识底盘（数据结构 / 体系结构 / OS 网络）',
        score: csLit ? 86 : Math.max(40, diagnosisScore.value),
        badge: csLit ? '已实测验证' : '测评推断',
      },
      {
        name: '大模型内核与解码（Attention / KV-Cache / 采样）',
        score: Math.max(35, diagnosisScore.value - 4),
        badge: '测评推断',
      },
      {
        name: 'Agent 规划、RAG 检索与后训练 Eval',
        score: s3.verifiedRunes.includes('AI3') ? 88 : Math.max(32, diagnosisScore.value - 8),
        badge: s3.verifiedRunes.includes('AI3') ? '已实测点亮' : '测评推断',
      },
    ]
  }
  if (targetJob.value === 'embedded') {
    return [
      {
        name: '计算机通识底盘（数据结构 / 体系结构 / OS 网络）',
        score: csLit ? 86 : Math.max(40, diagnosisScore.value),
        badge: csLit ? '已实测验证' : '测评推断',
      },
      {
        name: 'C 底层位操作、外设 FSM 与无锁 RingBuffer',
        score: s3.verifiedRunes.includes('EM3') ? 88 : Math.max(35, diagnosisScore.value - 5),
        badge: s3.verifiedRunes.includes('EM3') ? '已实测点亮' : '测评推断',
      },
      {
        name: 'RTOS 硬实时调度、静态内存池与端侧量化',
        score: Math.max(30, diagnosisScore.value - 10),
        badge: '测评推断',
      },
    ]
  }
  return [
    {
      name: '计算机通识底盘（数据结构 / 体系结构 / OS 网络）',
      score: csLit ? 86 : Math.max(40, diagnosisScore.value),
      badge: csLit ? '已实测验证' : '测评推断',
    },
    {
      name: '高并发缓存与存储事务（Singleflight / MySQL / Redis）',
      score: act1Lit ? 88 : Math.max(35, diagnosisScore.value - 4),
      badge: act1Lit ? '第一幕已实测点亮' : '待实测验证',
    },
    {
      name: '分布式消息、性能剖析与一致性架构',
      score: Math.max(30, diagnosisScore.value - 10),
      badge: '测评推断',
    },
  ]
})

function loadSampleResume() {
  if (targetJob.value === 'ai') {
    resumeKeywords.value = '熟悉 Python / PyTorch，做过 RAG 与 Function Calling，希望冲刺 Agent 算法工程师岗位'
  } else if (targetJob.value === 'embedded') {
    resumeKeywords.value = '熟悉 C/C++、STM32 外设与 FreeRTOS，希望冲刺硬实时嵌入式/边缘系统工程师岗位'
  } else {
    resumeKeywords.value = '熟悉 Python / Go / Node.js，用过 Redis、MySQL 与 Kafka，希望冲刺高并发后端架构师岗位'
  }
}

async function handleQuickResumeImport(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = input.files?.[0] ?? null
  if (!selected) return
  const lower = selected.name.toLowerCase()
  const isMd = lower.endsWith('.md') || lower.endsWith('.markdown')
  const isPdf = lower.endsWith('.pdf')
  if (!isMd && !isPdf) {
    resumeImportHint.value = '仅支持导入 .md / .markdown 或 .pdf 格式简历'
    return
  }
  pendingResumeFile.value = selected
  if (isMd) {
    try {
      const raw = (await selected.text()).replace(/^---[\s\S]*?---\s*/, '').replace(/[#*`>-]/g, ' ').replace(/\s+/g, ' ').trim()
      resumeKeywords.value = raw.slice(0, 2000)
      resumeImportHint.value = `✓ 已读取 Markdown 简历《${selected.name}》（${raw.length} 字），开启深度规划时将自动附带上传`
    } catch {
      resumeImportHint.value = `✓ 已选中《${selected.name}》，开启深度规划时将自动上传`
    }
  } else {
    resumeImportHint.value = `✓ 已选中 PDF 简历《${selected.name}》，点击「开启深度 AI 规划」将自动上传并解析`
  }
}

async function submitQuiz() {
  s3.setActiveJob(targetJob.value)
  let correct = 0
  const wrongRunes: string[] = []
  visibleQuestions.value.forEach((item, idx) => {
    if (answers.value[idx] === item.ans) {
      correct += 1
    } else if (!wrongRunes.includes(item.runeId)) {
      wrongRunes.push(item.runeId)
    }
  })
  diagnosisScore.value = Math.round((correct / visibleQuestions.value.length) * 100)
  const fallbackList =
    targetJob.value === 'ai'
      ? ['AI3', 'AI4', 'AI5']
      : targetJob.value === 'embedded'
        ? ['EM3', 'EM4', 'EM5']
        : ['SW1', 'SW2', 'SW5']
  const prioritized = Array.from(new Set([...wrongRunes, ...fallbackList])).slice(0, 3)
  recommendedRunes.value = prioritized
  const recommended = prioritized[0] ?? DEFAULT_JOB_RUNE[targetJob.value]
  s3.setRecommendedRune(recommended)
  diagnosed.value = true
  streamLog.value = `[Planning Agent] 测评得分 ${correct}/${visibleQuestions.value.length} (${diagnosisScore.value}%)\n[Job Target] 已锁定转职流派：${JOB_LABELS[targetJob.value].title}\n[Recommended Runes] 推荐优先攻克：${prioritized.map((r) => RUNE_NAME_MAP[r] ?? r).join(' → ')}\n[Skill Tree] 5 颗计算机通识基石已自动共享，个人觉醒计划已同步保存到云端档案！`
  try {
    await saveMyHubProfile({
      targetRole: targetJob.value,
      resumeText: resumeKeywords.value.trim() || null,
      resumeSummary: {
        skills: structuredResumeProfile.value.skills,
        gaps: structuredResumeProfile.value.gaps,
      },
      assessmentResult: {
        score: diagnosisScore.value,
        correct,
        total: visibleQuestions.value.length,
        quizMode: quizMode.value,
      },
      recommendedRunes: prioritized,
    })
    profileSavedNotice.value = '✓ 个人学习计划已保存至账号档案'
    void s3.hydrateFromHub()
  } catch {
    profileSavedNotice.value = '已保存在本地技能树进度'
  }
}

function launchRecommendedRune(runeId: string) {
  const scenarioId = RUNE_TO_SCENARIO_ID[runeId]
  s3.setRecommendedRune(runeId)
  if (scenarioId) {
    s3.selectScenarioAndEnterWorkbench(scenarioId)
    void router.push({ name: 'overview' })
  } else {
    void router.push({ name: 'roadmap' })
  }
}

async function launchDeepPlanningAgent() {
  if (launchingAgent.value) return
  launchingAgent.value = true
  try {
    const goalText = resumeKeywords.value.trim()
      ? `${JOB_LABELS[targetJob.value].goal}（背景：${resumeKeywords.value.trim()}）`
      : JOB_LABELS[targetJob.value].goal
    const session = await planning.start(goalText)
    if (session) {
      if (pendingResumeFile.value) {
        try {
          await uploadPlanningResume(session.id, pendingResumeFile.value)
        } catch {
          // non-blocking; user can also re-upload inside PlanningView
        }
      }
      await router.push({ name: 'planning', params: { sessionId: session.id } })
    }
  } finally {
    launchingAgent.value = false
  }
}

onMounted(() => {
  void planning.loadState(true)
  void s3.hydrateFromHub().then(() => {
    const prof = s3.hubData?.profile
    if (!prof) return
    if (prof.resumeText && !resumeKeywords.value) resumeKeywords.value = prof.resumeText
    if (prof.recommendedRunes?.length) recommendedRunes.value = prof.recommendedRunes
  })
})
</script>

<template>
  <div class="s3-main-wrap">
    <div class="s3-section-banner">
      <div>
        <span class="s3-preset-chip active eyebrow-chip">STAGE 02 · 水平测评与路线规划</span>
        <h1 class="banner-h1">工程能力测评与职业路线规划</h1>
      </div>
      <div class="banner-controls">
        <input
          ref="resumeFileInputRef"
          type="file"
          accept=".md,.markdown,.pdf,text/markdown,application/pdf"
          class="sr-only-input"
          @change="handleQuickResumeImport"
        />
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="resumeFileInputRef?.click()">
          📄 导入 MD / PDF 简历
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="loadSampleResume">一键填入示例背景</button>
        <button type="button" class="s3-preset-chip" :class="{ active: quizMode === 6 }" @click="quizMode = 6">
          6 题快速测评
        </button>
        <button type="button" class="s3-preset-chip" :class="{ active: quizMode === 12 }" @click="quizMode = 12">
          12 题深度诊断
        </button>
        <button
          type="button"
          class="s3-btn s3-btn-zhihu s3-btn-sm s3-btn-pill"
          :disabled="launchingAgent"
          @click="launchDeepPlanningAgent"
        >
          {{ launchingAgent ? '正在拉起 AI 规划师…' : '🤖 启动深度 AI 规划对话 →' }}
        </button>
      </div>
    </div>

    <div v-if="planning.state?.session" class="resume-strip">
      <span>检测到你有一段进行中的真实 AI 规划对话，可随时继续：</span>
      <button
        type="button"
        class="s3-btn s3-btn-sm s3-btn-pill"
        @click="router.push({ name: 'planning', params: { sessionId: planning.state!.session!.id } })"
      >
        继续我的 AI 规划对话 →
      </button>
    </div>

    <div class="plan-grid">
      <GlowFrame tone="indigo" :radius="20" :thickness="2" class="plan-core-frame">
        <section class="plan-core-card">
        <h2 class="card-h2">1. 目标转职方向与自适应工程测评</h2>
        <div class="form-row">
          <div>
            <label for="plan-goal" class="field-label">期望转职职业</label>
            <select id="plan-goal" v-model="targetJob" class="field-control">
              <option value="software">⚔️ 软件工程师（高并发与分布式架构）</option>
              <option value="ai">🤖 Agent 算法工程师（大模型与智能体算法）</option>
              <option value="embedded">🔧 嵌入式工程师（硬实时 RTOS 与系统内核）</option>
            </select>
          </div>
          <div>
            <label for="plan-resume" class="field-label">当前背景关键词</label>
            <input
              id="plan-resume"
              v-model="resumeKeywords"
              type="text"
              class="field-control"
              placeholder="可点右上角导入 MD/PDF 简历或填入示例背景"
            />
            <div v-if="resumeImportHint" class="resume-import-hint">{{ resumeImportHint }}</div>
          </div>
        </div>

        <!-- Structured 3-Column Resume Profile Card -->
        <div class="resume-profile-grid">
          <div class="rp-col">
            <div class="rp-label">已识别工程技术栈</div>
            <div class="rp-tags">
              <span v-for="sk in structuredResumeProfile.skills" :key="sk" class="rp-tag">{{ sk }}</span>
            </div>
          </div>
          <div class="rp-col">
            <div class="rp-label">重点排查短板方向</div>
            <ul class="rp-list">
              <li v-for="gap in structuredResumeProfile.gaps" :key="gap">{{ gap }}</li>
            </ul>
          </div>
          <div class="rp-col">
            <div class="rp-label">推荐优先点亮符文</div>
            <div class="rp-tags">
              <button
                v-for="rid in structuredResumeProfile.priorityRunes"
                :key="rid"
                type="button"
                class="rp-rune-btn"
                @click="launchRecommendedRune(rid)"
              >
                ⚡ {{ RUNE_NAME_MAP[rid] ?? rid }}
              </button>
            </div>
          </div>
        </div>

        <div class="quiz-list">
          <div v-for="(item, idx) in visibleQuestions" :key="idx" class="quiz-item">
            <div class="quiz-q">{{ idx + 1 }}. {{ item.q }}</div>
            <div class="quiz-opts">
              <label v-for="(opt, oi) in item.opts" :key="oi" class="quiz-opt">
                <input v-model="answers[idx]" type="radio" :name="`q-${idx}`" :value="oi" />
                <span>{{ opt }}</span>
              </label>
            </div>
          </div>
        </div>

        <div class="submit-row">
          <button type="button" class="s3-btn s3-btn-primary s3-btn-pill" @click="submitQuiz">
            提交测评并解锁职业觉醒技能树 →
          </button>
        </div>
        </section>
      </GlowFrame>

      <GlowFrame tone="violet" :radius="20" :thickness="2" class="plan-core-frame">
        <section class="plan-core-card">
        <div class="card-top-row">
          <h2 class="card-h2">2. 能力分布与转职建议</h2>
          <span class="s3-preset-chip" :class="{ active: diagnosed }">
            {{ diagnosed ? `已完成 ${quizMode} 题诊断` : '尚未测评' }}
          </span>
        </div>

        <div v-if="!diagnosed" class="placeholder-box">
          提交左侧测评后，Planning Agent 将结合第一幕实测结果，为你生成能力诊断并直接解锁对应的职业觉醒技能树。
        </div>
        <div v-else class="proficiency-area">
          <div v-for="bar in proficiencyBars" :key="bar.name" class="bar-row">
            <div class="bar-head">
              <strong>{{ bar.name }}</strong>
              <span class="bar-meta">{{ bar.score }}% · {{ bar.badge }}</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" :style="{ width: `${bar.score}%` }" />
            </div>
          </div>

          <div v-if="s3.recommendedRuneId" class="recommend-rune-card">
            <div>
              <strong>🎯 推荐优先攻克：{{ RUNE_NAME_MAP[s3.recommendedRuneId] ?? s3.recommendedRuneId }}</strong>
              <p v-if="profileSavedNotice" class="saved-profile-note">{{ profileSavedNotice }}</p>
            </div>
          </div>

          <div class="jump-actions">
            <button
              type="button"
              class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill"
              @click="router.push({ name: 'roadmap' })"
            >
              ⚔️ 前往技能树点亮推荐符文 →
            </button>
            <button
              type="button"
              class="s3-btn s3-btn-sm s3-btn-pill"
              :disabled="launchingAgent"
              @click="launchDeepPlanningAgent"
            >
              用当前结果开启深度 AI 规划
            </button>
          </div>
        </div>

        <div class="log-title">Planning Agent 编排日志</div>
        <pre class="terminal-log">{{ streamLog }}</pre>
        </section>
      </GlowFrame>
    </div>
  </div>
</template>

<style scoped>
.eyebrow-chip { display: inline-block; margin-bottom: 6px; }
.banner-h1 { margin: 0; font-family: var(--display); font-size: 21px; font-weight: 800; letter-spacing: -0.015em; color: var(--ink); }
.banner-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

.resume-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 17px;
  margin-bottom: 16px;
  border-radius: 15px;
  background: linear-gradient(180deg, #ffffff 0%, #eef4ff 100%);
  border: 1px solid rgba(99, 102, 241, 0.26);
  border-top-color: rgba(255, 255, 255, 0.96);
  box-shadow: 0 10px 24px -8px rgba(79, 70, 229, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.96);
  font-size: 13px;
  font-weight: 500;
  color: var(--indigo-deep);
}
:root[data-theme="dark"] .resume-strip {
  background: linear-gradient(135deg, rgba(28, 38, 72, 0.94) 0%, rgba(18, 25, 52, 0.96) 100%);
  border-color: rgba(129, 140, 248, 0.34);
  border-top-color: rgba(165, 180, 252, 0.44);
  color: #e0e7ff;
  box-shadow: 0 14px 28px -6px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.plan-grid {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 18px;
  align-items: start;
}

.plan-core-frame {
  min-width: 0;
}

.plan-core-card {
  padding: 20px;
}

@media (max-width: 1000px) {
  .plan-grid {
    grid-template-columns: 1fr;
  }
}

.card-h2 {
  margin: 0 0 13px;
  font-family: var(--display);
  font-size: 15.5px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.card-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 13px;
}

.card-top-row .card-h2 {
  margin: 0;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 11px;
  margin-bottom: 14px;
}

@media (max-width: 640px) {
  .form-row {
    grid-template-columns: 1fr;
  }
}

.field-label {
  display: block;
  font-size: 12.2px;
  font-weight: 700;
  color: var(--muted);
  margin-bottom: 5px;
}

.field-control {
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--border-strong);
  border-radius: 11px;
  background: var(--card-solid);
  color: var(--ink);
  font-size: 13px;
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.05);
}

:root[data-theme="dark"] .field-control {
  background: rgba(15, 22, 44, 0.9);
  border-color: rgba(148, 163, 184, 0.28);
  color: #f1f5f9;
}

.quiz-item {
  background: linear-gradient(180deg, #ffffff 0%, #f6f9ff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 14px;
  padding: 13px 15px;
  margin-bottom: 11px;
  box-shadow:
    0 9px 20px -8px rgba(15, 23, 42, 0.1),
    0 2px 5px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

:root[data-theme="dark"] .quiz-item {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.3);
  box-shadow: 0 12px 24px -6px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

.quiz-q {
  font-weight: 700;
  font-size: 13.4px;
  margin-bottom: 8px;
  color: var(--ink);
  line-height: 1.5;
}

.quiz-opts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.quiz-opt {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.8px;
  cursor: pointer;
  color: var(--ink-soft);
}

.submit-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.placeholder-box {
  font-size: 13px;
  color: var(--ink-soft);
  padding: 15px 16px;
  background: linear-gradient(180deg, #ffffff 0%, #f5f8ff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 14px;
  margin-bottom: 15px;
  line-height: 1.6;
  box-shadow: 0 9px 20px -8px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

:root[data-theme="dark"] .placeholder-box {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.9) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.28);
  box-shadow: 0 12px 24px -6px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.11);
}

.proficiency-area {
  margin-bottom: 16px;
}

.bar-row {
  margin-bottom: 11px;
}

.bar-head {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  margin-bottom: 5px;
}

.bar-meta {
  font-size: 11px;
  color: var(--muted);
}

.bar-track {
  height: 10px;
  background: var(--canvas);
  border-radius: 999px;
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--indigo), var(--violet));
  border-radius: 999px;
  transition: width 0.35s ease;
}

.jump-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.log-title {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--muted);
  margin-bottom: 6px;
}

.terminal-log {
  margin: 0;
  background: var(--ide-bg);
  color: #dbe4ff;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.55;
  border-radius: 10px;
  padding: 10px 12px;
  max-height: 190px;
  overflow-y: auto;
  white-space: pre-wrap;
}
.recommend-rune-card {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--amber-soft);
  border: 1px solid rgba(245, 158, 11, 0.42);
  color: var(--ink);
  margin-bottom: 12px;
  font-size: 12.5px;
}
.recommend-rune-card p {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: var(--ink-soft);
}
.sr-only-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.resume-import-hint {
  margin-top: 5px;
  font-size: 11px;
  color: var(--emerald-deep);
  font-weight: 600;
}
.resume-profile-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
  padding: 14px;
  border-radius: 15px;
  background: linear-gradient(180deg, #ffffff 0%, #f5f8ff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.96);
  box-shadow: 0 10px 22px -8px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}
:root[data-theme="dark"] .resume-profile-grid {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.28);
  box-shadow: 0 12px 24px -6px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.11);
}
@media (max-width: 780px) {
  .resume-profile-grid { grid-template-columns: 1fr; }
}
.rp-col { display: flex; flex-direction: column; gap: 6px; }
.rp-label { font-size: 11.5px; font-weight: 700; color: var(--muted); }
.rp-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.rp-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--card-solid);
  border: 1px solid var(--border-soft);
  color: var(--ink-soft);
}
.rp-list { margin: 0; padding-left: 16px; font-size: 11.5px; color: var(--ink-soft); line-height: 1.5; }
.rp-rune-btn {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--indigo-soft);
  border: 1px solid rgba(0, 96, 229, 0.3);
  color: var(--indigo);
}
.rp-rune-btn:hover { background: var(--indigo); color: #fff; }
.saved-profile-note { color: var(--emerald-deep) !important; font-weight: 700; }
</style>
