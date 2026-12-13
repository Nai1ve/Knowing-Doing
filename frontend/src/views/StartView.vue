<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { uploadPlanningResume } from '@/api/planningService'
import { saveMyHubProfile } from '@/api/zhihuService'
import { RUNE_NAME_MAP, RUNE_TO_SCENARIO_ID } from '@/data/s3SkillTreeConfig'
import { usePlanningAgentStore } from '@/stores/planningAgent'
import { useS3JourneyStore, type S3JobKey } from '@/stores/s3Journey'

interface QuizQuestion {
  q: string
  opts: string[]
  ans: number
  runeId: string
}

const router = useRouter()
const planning = usePlanningAgentStore()
const s3 = useS3JourneyStore()

const JOB_ROLES: Array<{ key: S3JobKey; title: string; sub: string; goal: string }> = [
  {
    key: 'software',
    title: '软件工程',
    sub: '高并发与分布式架构',
    goal: '成为高并发与分布式架构师，夯实 CS 底层并攻克缓存击穿 Singleflight、MySQL 覆盖索引、InnoDB 死锁、Kafka Rebalance 与性能剖析',
  },
  {
    key: 'ai',
    title: 'Agent 算法',
    sub: '大模型与智能体工程',
    goal: '成为 Agent 算法工程师，夯实 CS 底层并攻克 Attention/KV-Cache、Structured Output 工具契约、ReAct 规划状态机、Agentic RAG、记忆压缩与 GRPO 后训练评测',
  },
  {
    key: 'embedded',
    title: '嵌入式系统',
    sub: '硬实时 RTOS 与内核',
    goal: '成为硬实时嵌入式内核专家，夯实 CS 底层并攻克位运算对齐、外设总线 FSM、零拷贝 RingBuffer、RTOS 优先级继承、ISR 调优与端侧量化',
  },
]

const CS_BASE_QUIZ: QuizQuestion[] = [
  { q: '在 5 万条记录中高频判断元素是否存在，list 线性查找退化为 O(N²) 的最优解法是？', opts: ['改用哈希表 / dict 将均摊复杂度降至 O(1)', '多开几个 for 循环拆分查找', '改用递归遍历列表'], ans: 0, runeId: 'CS1' },
  { q: '为什么按行主序顺序遍历二维连续数组比跨步列访问快数倍？', opts: ['充分利用 CPU Cache Line 空间局部性减少 Cache Miss', '编译器自动跳过了循环体', '因为行主序不需要栈内存'], ans: 0, runeId: 'CS2' },
  { q: 'Linux 排查进程真实物理内存占用时，为什么不能只看 VIRT？', opts: ['VIRT 包含未分配物理页的映射，需看 RSS 与 MemAvailable', 'VIRT 单位是字节而非 KB', 'Linux 不支持虚拟内存'], ans: 0, runeId: 'CS4' },
  { q: 'TCP 通信出现粘包 / 半包问题的本质原因是什么？', opts: ['TCP 是面向字节流的无边界协议，需在应用层做长度或分隔符定界', '网卡丢弃了全部 ACK 包', 'HTTP 不允许发送 JSON'], ans: 0, runeId: 'CS5' },
]

const JOB_SPECIFIC_QUIZ: Record<S3JobKey, QuizQuestion[]> = {
  software: [
    { q: '高并发下热点 key 刚过期时，普通 get/set 缓存为何依然击穿 DB？', opts: ['并发协程在 await 窗口同时判定未命中并穿透回源', 'Redis 内存回收慢', 'TCP 连接数不够'], ans: 0, runeId: 'SW1' },
    { q: 'MySQL 联合索引 (a, b, c) 查询 WHERE a=1 AND c=3，通常用到哪几列？', opts: ['仅用到 a（最左前缀中断）', '用到 a 和 c', '全部失效'], ans: 0, runeId: 'SW2' },
    { q: '单线程 Redis 下删除千万级字段大 Hash，为什么应改用 HSCAN + UNLINK？', opts: ['同步 DEL 会阻塞主线程导致全实例 P99 飙升', 'UNLINK 可以跳过鉴权', 'DEL 不能删除 Hash 类型'], ans: 0, runeId: 'SW3' },
    { q: 'InnoDB 在 RR 隔离级别下高并发交叉更新易触发 1213 死锁，治本方法是？', opts: ['统一资源加锁顺序并采用原子条件扣减', '彻底关闭事务日志', '把隔离级别改为 Serializable'], ans: 0, runeId: 'SW4' },
    { q: '相比固定时间窗口限流，令牌桶算法的核心优势是什么？', opts: ['消除跨秒边界 2 倍突发毛刺并允许可控平滑突发', '无需记录时间戳', '自动扩容数据库'], ans: 0, runeId: 'SW5' },
    { q: 'Kafka Consumer 单批处理耗时超过 max.poll.interval.ms 会引发什么？', opts: ['消费者被踢出组触发反复 Rebalance 与重复消费', 'Broker 自动增加分区', '消息永久加密'], ans: 0, runeId: 'SW6' },
    { q: 'ss -tan 出现大量 CLOSE-WAIT 连接通常说明什么？', opts: ['本端应用未正确关闭连接（句柄泄漏）', 'DNS 解析超时', '磁盘空间不足'], ans: 0, runeId: 'SW7' },
    { q: '为避免主库写入成功但搜索引擎/MQ 双写失败导致脏索引，推荐使用？', opts: ['本地消息表（Outbox 模式）+ 幂等异步投递', '去掉数据库事务', '仅依赖前端重试'], ans: 0, runeId: 'SW8' },
  ],
  ai: [
    { q: '计算 Softmax 时为何必须先减去 max(logits)？', opts: ['防止大数值 exp(x) 上溢产生 NaN/Inf', '减少词表长度', '跳过反向传播'], ans: 0, runeId: 'AI1' },
    { q: '大模型自回归解码阶段引入 KV-Cache 的核心收益是什么？', opts: ['缓存历史 Key/Value 避免重复计算，将单步生成复杂度降至 O(L)', '彻底消除位置编码', '不再需要注意力掩码'], ans: 0, runeId: 'AI2' },
    { q: 'Agent 生产接口为何要做 JSON Schema Structured Output 校验与自愈重试？', opts: ['拦截格式漂移与幻觉字段，保障工具入参可执行', '减少显卡风扇转速', '替代系统提示词'], ans: 0, runeId: 'AI3' },
    { q: 'ReAct 规划循环中工具持续返回相同报错时，最关键的防御机制是？', opts: ['重复动作检测与最大步数有界熔断降级', '无限放大 Temperature 重试', '清空系统提示词继续跑'], ans: 0, runeId: 'AI4' },
    { q: 'Agentic RAG 引入 BM25 + 向量 RRF 融合与 Rerank 解决了什么痛点？', opts: ['弥补纯向量对精确代码符号与专有名词召回弱的短板', '不需要文本切块', '取消上下文长度限制'], ans: 0, runeId: 'AI5' },
    { q: '长程多轮 Agent 任务中出现上下文腐化，应如何治理？', opts: ['对工具长输出折叠摘要并分层编译工作记忆', '把原始日志原封不动拼进 Prompt', '只保留最后 1 个字符'], ans: 0, runeId: 'AI6' },
    { q: '在 GRPO 可验证奖励后训练 Agent 时，最需防范哪类风险？', opts: ['奖励函数漏洞引发 Reward Hacking', '验证集样本太干净', 'Python 缩进为 4 个空格'], ans: 0, runeId: 'AI7' },
    { q: '上线 Agent 迭代前，为何必须建立轨迹级 Pass@k 离线 Eval 与护栏？', opts: ['防止提示词微调导致回归退化并拦截间接注入', '只为了画图表', '因为大模型不需要测试'], ans: 0, runeId: 'AI8' },
  ],
  embedded: [
    { q: '在 C 语言中访问硬件状态寄存器时为何必须声明 volatile？', opts: ['防止编译器将轮询读取优化缓存到寄存器导致死循环', '增大栈空间容量', '自动开启 DMA 通道'], ans: 0, runeId: 'EM1' },
    { q: 'MCU 串口接收变长二进制帧时，为何推荐非阻塞状态机 + CRC 校验？', opts: ['遇到单字节噪声错位可快速重同步，不阻塞其他实时任务', '可以省去波特率配置', '不需要帧头标志'], ans: 0, runeId: 'EM2' },
    { q: 'SPSC 无锁 RingBuffer 要求容量为 2 的幂次，核心工程意图是？', opts: ['用位掩码 & (cap-1) 替代取模除法，实现零 malloc 无锁读写', '多占用一倍 SRAM', '方便在中断里调用 malloc'], ans: 0, runeId: 'EM3' },
    { q: 'RTOS 中根治优先级反转的标准机制是？', opts: ['支持优先级继承的互斥量 Mutex', '全程关闭所有硬件中断', '无限增大低优先级任务栈'], ans: 0, runeId: 'EM4' },
    { q: '为什么要将硬件中断拆分为极短的顶半部与延迟处理的底半部？', opts: ['把关中断时间压缩到微秒级，保障全系统硬实时截止期', '让 ISR 里可以安全打印长日志', '减少 Flash 占用'], ans: 0, runeId: 'EM5' },
    { q: '工业控制器为何倾向用 O(1) 固定块静态内存池替代 malloc/free？', opts: ['根除长期运行的堆外部碎片并保证分配耗时确定性', '标准库不支持指针', '提高动态分配随机性'], ans: 0, runeId: 'EM6' },
    { q: '在边缘网关上定位潜伏 72 小时的慢内存泄漏，最佳手段是？', opts: ['结合 MemAvailable、cgroup 水位与低开销 eBPF 追踪分配栈', '每小时定时硬重启设备', '盲目关闭 Swap 分区'], ans: 0, runeId: 'EM7' },
    { q: '边缘 MCU 部署 INT8 量化算子时，乘累加阶段为何使用 INT32 累加器？', opts: ['防止多个 INT8 乘积连续累加溢出导致精度崩坏', 'INT32 比 INT8 占用更少内存', 'MCU 不支持 8 位加法'], ans: 0, runeId: 'EM8' },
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
  const defaultPriorities: Record<S3JobKey, string[]> = {
    software: ['SW1', 'SW2', 'SW5'],
    ai: ['AI3', 'AI4', 'AI5'],
    embedded: ['EM3', 'EM4', 'EM5'],
  }
  return {
    skills: matched,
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
  const baseScore = diagnosed.value ? diagnosisScore.value : 55
  if (targetJob.value === 'ai') {
    return [
      { name: '计算机通识底盘', score: csLit ? 86 : Math.max(40, baseScore), tone: 'green' },
      { name: '大模型内核与解码', score: Math.max(35, baseScore - 4), tone: 'blue' },
      { name: 'Agent 规划与 Eval', score: s3.verifiedRunes.includes('AI3') ? 88 : Math.max(32, baseScore - 8), tone: 'amber' },
    ]
  }
  if (targetJob.value === 'embedded') {
    return [
      { name: '计算机通识底盘', score: csLit ? 86 : Math.max(40, baseScore), tone: 'green' },
      { name: '底层位操作与无锁队列', score: s3.verifiedRunes.includes('EM3') ? 88 : Math.max(35, baseScore - 5), tone: 'blue' },
      { name: 'RTOS 硬实时与端侧量化', score: Math.max(30, baseScore - 10), tone: 'amber' },
    ]
  }
  return [
    { name: '计算机通识底盘', score: csLit ? 86 : Math.max(40, baseScore), tone: 'green' },
    { name: '高并发缓存与存储', score: act1Lit ? 88 : Math.max(35, baseScore - 4), tone: 'blue' },
    { name: '分布式消息与一致性', score: Math.max(30, baseScore - 10), tone: 'amber' },
  ]
})

function loadSampleResume() {
  if (targetJob.value === 'ai') {
    resumeKeywords.value = '熟悉 Python / PyTorch，做过 RAG 与 Function Calling，目标 Agent 算法工程'
  } else if (targetJob.value === 'embedded') {
    resumeKeywords.value = '熟悉 C/C++、STM32 外设与 FreeRTOS，目标硬实时嵌入式与内核开发'
  } else {
    resumeKeywords.value = '熟悉 Python / Go，用过 Redis、MySQL 与 Kafka，目标高并发后端架构'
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
    resumeImportHint.value = '仅支持导入 .md 或 .pdf 格式简历'
    return
  }
  pendingResumeFile.value = selected
  if (isMd) {
    try {
      const raw = (await selected.text()).replace(/^---[\s\S]*?---\s*/, '').replace(/[#*`>-]/g, ' ').replace(/\s+/g, ' ').trim()
      resumeKeywords.value = raw.slice(0, 2000)
      resumeImportHint.value = `已读取《${selected.name}》`
    } catch {
      resumeImportHint.value = `已选中《${selected.name}》`
    }
  } else {
    resumeImportHint.value = `已选中《${selected.name}》，开启深度规划时将自动解析`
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
  try {
    await saveMyHubProfile({
      targetRole: targetJob.value,
      resumeText: resumeKeywords.value.trim() || null,
      resumeSummary: {
        skills: structuredResumeProfile.value.skills,
        gaps: [],
      },
      assessmentResult: {
        score: diagnosisScore.value,
        correct,
        total: visibleQuestions.value.length,
        quizMode: quizMode.value,
      },
      recommendedRunes: prioritized,
    })
    profileSavedNotice.value = '已同步至个人档案'
    void s3.hydrateFromHub()
  } catch {
    profileSavedNotice.value = '已保存至本地'
  }
}

function launchRecommendedRune(runeId: string) {
  const scenarioId = RUNE_TO_SCENARIO_ID[runeId]
  s3.setRecommendedRune(runeId)
  if (scenarioId) {
    s3.selectScenarioAndEnterWorkbench(scenarioId)
    void router.push({ name: 'overview', query: { sandbox: 'legacy' } })
  } else {
    void router.push({ name: 'roadmap' })
  }
}

async function launchDeepPlanningAgent() {
  if (launchingAgent.value) return
  launchingAgent.value = true
  try {
    const activeRole = JOB_ROLES.find((r) => r.key === targetJob.value) ?? JOB_ROLES[0]
    const goalText = resumeKeywords.value.trim()
      ? `${activeRole.goal}（背景：${resumeKeywords.value.trim()}）`
      : activeRole.goal
    const session = await planning.start(goalText)
    if (session) {
      if (pendingResumeFile.value) {
        try {
          await uploadPlanningResume(session.id, pendingResumeFile.value)
        } catch {
          // non-blocking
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
  <div class="plan-wrap">
    <div class="plan-bar">
      <h1>能力测评与路线规划</h1>
      <div class="plan-bar-actions">
        <input
          ref="resumeFileInputRef"
          type="file"
          accept=".md,.markdown,.pdf,text/markdown,application/pdf"
          class="sr-only"
          @change="handleQuickResumeImport"
        />
        <button type="button" class="s3-btn s3-btn-sm" @click="resumeFileInputRef?.click()">导入简历</button>
        <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="loadSampleResume">填入示例</button>
        <div class="apple-seg" role="tablist">
          <button type="button" class="apple-seg-item" :class="{ active: quizMode === 6 }" @click="quizMode = 6">6 题快测</button>
          <button type="button" class="apple-seg-item" :class="{ active: quizMode === 12 }" @click="quizMode = 12">12 题深测</button>
        </div>
        <button type="button" class="s3-btn s3-btn-zhihu s3-btn-sm" :disabled="launchingAgent" @click="launchDeepPlanningAgent">
          {{ launchingAgent ? '启动中…' : 'AI 深度规划对话 →' }}
        </button>
      </div>
    </div>

    <div v-if="planning.state?.session" class="resume-banner">
      <span>有一段进行中的 AI 规划对话</span>
      <button
        type="button"
        class="s3-btn s3-btn-sm"
        @click="router.push({ name: 'planning', params: { sessionId: planning.state!.session!.id } })"
      >
        继续对话 →
      </button>
    </div>

    <div class="plan-grid">
      <!-- Left: Role Selection + Quiz -->
      <section class="s3-glass-card plan-card">
        <div>
          <div class="section-label">目标方向</div>
          <div class="role-cards">
            <button
              v-for="role in JOB_ROLES"
              :key="role.key"
              type="button"
              class="role-btn"
              :class="{ active: targetJob === role.key }"
              @click="targetJob = role.key"
            >
              <strong>{{ role.title }}</strong>
              <span>{{ role.sub }}</span>
            </button>
          </div>
        </div>

        <div class="bg-box">
          <div class="apple-input-bar bg-input">
            <input
              v-model="resumeKeywords"
              type="text"
              placeholder="输入熟悉的技术栈，或点右上角导入简历…"
            />
          </div>
          <div v-if="resumeImportHint" class="import-hint">{{ resumeImportHint }}</div>
          <div v-if="structuredResumeProfile.skills.length" class="skill-pills">
            <span v-for="sk in structuredResumeProfile.skills" :key="sk" class="apple-pill blue">{{ sk }}</span>
          </div>
        </div>

        <div class="quiz-list">
          <div v-for="(item, idx) in visibleQuestions" :key="idx" class="quiz-block">
            <div class="quiz-title">{{ idx + 1 }}. {{ item.q }}</div>
            <button
              v-for="(opt, oi) in item.opts"
              :key="oi"
              type="button"
              class="opt-card"
              :class="{ selected: answers[idx] === oi }"
              @click="answers[idx] = oi"
            >
              <span class="radio-dot" aria-hidden="true" />
              <span>{{ opt }}</span>
            </button>
          </div>
        </div>

        <div class="submit-row">
          <button type="button" class="s3-btn s3-btn-primary s3-btn-lg" @click="submitQuiz">
            提交并更新技能树 →
          </button>
        </div>
      </section>

      <!-- Right: Proficiency Bars + Structured Recommendations -->
      <section class="s3-glass-card plan-card">
        <div class="card-top">
          <strong class="card-heading">能力画像与优先路线</strong>
          <span class="apple-pill" :class="diagnosed ? 'green' : 'blue'">
            {{ diagnosed ? `已完成 ${quizMode} 题测评` : '待测评' }}
          </span>
        </div>

        <div class="bars-wrap">
          <div v-for="bar in proficiencyBars" :key="bar.name" class="prog-row">
            <div class="prog-head">
              <span>{{ bar.name }}</span>
              <span class="mono" :class="`tone-${bar.tone}`">{{ bar.score }}%</span>
            </div>
            <div class="prog-track">
              <div class="prog-fill" :class="`fill-${bar.tone}`" :style="{ width: `${bar.score}%` }" />
            </div>
          </div>
        </div>

        <div class="divider" />

        <div class="rec-head">
          <span class="section-label" style="margin: 0;">推荐攻克顺序</span>
          <span v-if="profileSavedNotice" class="apple-pill green">{{ profileSavedNotice }}</span>
        </div>

        <div class="rec-list">
          <div v-for="rid in structuredResumeProfile.priorityRunes" :key="rid" class="rec-item">
            <div>
              <strong class="rec-title">{{ RUNE_NAME_MAP[rid] ?? rid }}</strong>
              <div class="rec-sub mono">{{ rid }}</div>
            </div>
            <span v-if="s3.verifiedRunes.includes(rid)" class="apple-pill green">已点亮</span>
            <button v-else type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="launchRecommendedRune(rid)">
              开始实测
            </button>
          </div>
        </div>

        <div class="right-footer">
          <button type="button" class="s3-btn s3-btn-sm" @click="router.push({ name: 'roadmap' })">
            查看完整技能树 →
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.plan-wrap {
  max-width: 1280px;
  margin: 0 auto;
  padding: 20px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.plan-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.plan-bar h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.plan-bar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.resume-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-radius: 12px;
  background: var(--indigo-soft);
  color: var(--indigo);
  font-size: 13px;
  font-weight: 550;
}

.plan-grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 18px;
  align-items: start;
}

@media (max-width: 960px) {
  .plan-grid {
    grid-template-columns: 1fr;
  }
}

.plan-card {
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.section-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  margin-bottom: 8px;
}

.role-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 640px) {
  .role-cards {
    grid-template-columns: 1fr;
  }
}

.role-btn {
  padding: 12px 14px;
  border-radius: 12px;
  border: 1.5px solid var(--border-soft);
  background: var(--card-tint);
  color: var(--ink);
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.role-btn.active {
  border-color: var(--indigo);
  background: var(--indigo-soft);
}

.role-btn strong {
  display: block;
  font-size: 13.5px;
  font-weight: 650;
  margin-bottom: 2px;
}

.role-btn span {
  font-size: 11.5px;
  color: var(--ink-soft);
}

.bg-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bg-input {
  border-radius: 11px;
}

.import-hint {
  font-size: 12px;
  color: var(--emerald-deep);
}

.skill-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quiz-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.quiz-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.quiz-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
}

.opt-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border-radius: 11px;
  border: 1.5px solid var(--border-soft);
  background: var(--card-tint);
  color: var(--ink-soft);
  font-size: 13px;
  text-align: left;
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease;
}

.opt-card:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}

.opt-card.selected {
  border-color: var(--indigo);
  background: var(--indigo-soft);
  color: var(--ink);
  font-weight: 550;
}

.radio-dot {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong);
  flex-shrink: 0;
}

.opt-card.selected .radio-dot {
  border-color: var(--indigo);
  background: var(--indigo);
  box-shadow: inset 0 0 0 3px var(--card-solid);
}

.submit-row {
  padding-top: 4px;
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.card-heading {
  font-size: 15.5px;
  font-weight: 650;
}

.bars-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.prog-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.prog-head {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 550;
}

.tone-green { color: var(--emerald-deep); }
.tone-blue { color: var(--indigo); }
.tone-amber { color: var(--amber-deep); }

.prog-track {
  height: 7px;
  border-radius: 980px;
  background: var(--card-tint);
  overflow: hidden;
}

.prog-fill {
  height: 100%;
  border-radius: 980px;
  transition: width 0.3s ease;
}

.fill-green { background: var(--emerald); }
.fill-blue { background: var(--indigo); }
.fill-amber { background: var(--amber); }

.divider {
  height: 1px;
  background: var(--border-soft);
}

.rec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.rec-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.rec-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--card-tint);
}

.rec-title {
  font-size: 13px;
  color: var(--ink);
}

.rec-sub {
  font-size: 11px;
  color: var(--muted);
  margin-top: 2px;
}

.right-footer {
  display: flex;
  justify-content: flex-end;
}
</style>
