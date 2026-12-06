<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { uploadPlanningResume } from '@/api/planningService'
import { usePlanningAgentStore } from '@/stores/planningAgent'
import { useS3JourneyStore, type S3JobKey } from '@/stores/s3Journey'

const router = useRouter()
const planning = usePlanningAgentStore()
const s3 = useS3JourneyStore()

const JOB_LABELS: Record<S3JobKey, { title: string; goal: string }> = {
  software: {
    title: '⚔️ 软件工程师（高并发后端架构）',
    goal: '成为高并发后端架构师，攻克缓存击穿、MySQL 覆盖索引与 InnoDB 死锁、Kafka Rebalance',
  },
  ai: {
    title: '🤖 AI 工程师（大模型与智能体系统）',
    goal: '成为生产级 AI 系统与智能体架构师，攻克 Structured Output、混合 RAG、Multi-Agent 状态机与 SSE 网关',
  },
  embedded: {
    title: '🔧 嵌入式工程师（RTOS 与系统内核）',
    goal: '成为硬实时嵌入式内核专家，攻克零拷贝 RingBuffer、RTOS 优先级反转、中断下半部与 eBPF 内存追踪',
  },
}

const QUIZ_BANK = [
  { q: '高并发下热点 key 刚过期时，普通 get/set 缓存为何依然击穿 DB？', opts: ['并发协程同时判定 cache miss', 'Redis 内存回收慢', 'TCP 连接数不够'], ans: 0, runeId: 'B2' },
  { q: 'Singleflight 合并回源时，为什么必须在 finally 中删除 inflight key？', opts: ['防止异常后阻塞后续所有请求', '降低 GC 压力', '为了支持热更新'], ans: 0, runeId: 'B2' },
  { q: 'MySQL 联合索引 (a, b, c) 查询 WHERE a=1 AND c=3，通常用到哪几列？', opts: ['仅用到 a', '用到 a 和 c', '全部失效'], ans: 0, runeId: 'SW1' },
  { q: 'Kafka Consumer Group 中消费者数多于 Partition 数时会发生什么？', opts: ['多余消费者空闲无分区可消费', '吞吐量翻倍', '自动扩容 Partition'], ans: 0, runeId: 'SW4' },
  { q: 'Linux 容器频繁 OOMKill，最直接的排查指标是？', opts: ['cgroup 限制与 MemAvailable/RSS', '只看宿主机 free -m', '重启 Docker'], ans: 0, runeId: 'B3' },
  { q: 'P99 延迟陡增但平均延迟正常，优先排查哪类问题？', opts: ['尾部排队、连接池打满或 GC STW', 'CPU 利用率过低', '磁盘空间充足'], ans: 0, runeId: 'SW2' },
  { q: '逻辑过期缓存方案的核心代价是什么？', opts: ['允许短暂返回旧数据（弱一致）', '无法使用 Redis', '必然死锁'], ans: 0, runeId: 'B2' },
  { q: 'InnoDB 聚簇索引叶子节点存的是什么？', opts: ['完整行数据', '仅主键指针', 'Binlog 偏移量'], ans: 0, runeId: 'SW3' },
  { q: 'Kafka 生产者防丢消息的关键组合参数是？', opts: ['acks=all 与 min.insync.replicas >= 2', 'acks=0', '关闭重试'], ans: 0, runeId: 'SW4' },
  { q: 'ss -tan 出现大量 CLOSE-WAIT 通常说明什么？', opts: ['本端应用未正确关闭连接（句柄泄漏）', 'DNS 超时', '磁盘坏道'], ans: 0, runeId: 'B3' },
  { q: '大模型生产接口为什么要做 Structured Output 校验与重试？', opts: ['防止自由文本格式漂移导致下游解析崩溃', '减少显卡功耗', '不需要提示词'], ans: 0, runeId: 'AI1' },
  { q: 'RTOS 中解决优先级反转的标准机制是？', opts: ['优先级继承互斥量 (Priority Inheritance)', '关闭所有中断', '加大栈空间'], ans: 0, runeId: 'EM1' },
]

const RUNE_NAME_MAP: Record<string, string> = {
  B2: '[B2] 异步并发与时序 (Singleflight)',
  B3: '[B3] OS 进程与网络栈 (MemAvailable / CLOSE-WAIT)',
  SW1: '[SW1] B+树覆盖索引斩',
  SW2: '[SW2] Redis UNLINK 卸压',
  SW3: '[SW3] InnoDB 间隙锁破局',
  SW4: '[SW4] Kafka Rebalance 稳态',
  AI1: '[AI1] Structured Output 契约',
  EM1: '[EM1] 零拷贝 RingBuffer',
}

const DEFAULT_JOB_RUNE: Record<S3JobKey, string> = {
  software: 'SW1',
  ai: 'AI1',
  embedded: 'EM1',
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

const visibleQuestions = computed(() => QUIZ_BANK.slice(0, quizMode.value))

const proficiencyBars = computed(() => {
  const act1Lit = s3.honestyStatus !== 'unverified'
  return [
    {
      name: '计算机基石：异步并发与时序',
      score: act1Lit ? 88 : Math.max(36, diagnosisScore.value),
      badge: act1Lit ? '第一幕已实测点亮' : '待实测验证',
    },
    {
      name: '存储索引与系统性能',
      score: Math.max(35, diagnosisScore.value - 5),
      badge: '测评推断',
    },
    {
      name: 'OS 内核与线上排障诊断',
      score: Math.max(30, diagnosisScore.value - 10),
      badge: '测评推断',
    },
  ]
})

function loadSampleResume() {
  resumeKeywords.value = '熟悉 Python / Node.js，用过 Redis 与 MySQL，希望冲刺高并发后端或 AI 系统岗位'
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

function submitQuiz() {
  s3.setActiveJob(targetJob.value)
  let correct = 0
  let firstWrongRune: string | null = null
  visibleQuestions.value.forEach((item, idx) => {
    if (answers.value[idx] === item.ans) {
      correct += 1
    } else if (!firstWrongRune) {
      firstWrongRune = item.runeId
    }
  })
  diagnosisScore.value = Math.round((correct / visibleQuestions.value.length) * 100)
  const recommended =
    targetJob.value === 'software'
      ? firstWrongRune ?? DEFAULT_JOB_RUNE.software
      : DEFAULT_JOB_RUNE[targetJob.value]
  s3.setRecommendedRune(recommended)
  diagnosed.value = true
  streamLog.value = `[Planning Agent] 测评得分 ${correct}/${visibleQuestions.value.length} (${diagnosisScore.value}%)\n[Job Target] 已锁定转职流派：${JOB_LABELS[targetJob.value].title}\n[Recommended Rune] 推荐优先觉醒符文：${RUNE_NAME_MAP[recommended] ?? recommended}\n[Skill Tree] 底层计算机基石已自动继承，技能树已为推荐符文亮起金色引导环！`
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
})
</script>

<template>
  <div class="s3-main-wrap">
    <div class="s3-section-banner">
      <div>
        <span class="s3-preset-chip active eyebrow-chip">🧭 第二幕 · 水平测评与转职推荐</span>
        <h1 class="banner-h1">测出你的底层能力分布，推荐最适合的职业觉醒路线</h1>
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
      <section class="s3-glass-card">
        <h2 class="card-h2">1. 目标转职方向与自适应工程测评</h2>
        <div class="form-row">
          <div>
            <label for="plan-goal" class="field-label">期望转职职业</label>
            <select id="plan-goal" v-model="targetJob" class="field-control">
              <option value="software">⚔️ 软件工程师（高并发后端架构）</option>
              <option value="ai">🤖 AI 工程师（大模型与智能体系统）</option>
              <option value="embedded">🔧 嵌入式工程师（RTOS 与系统内核）</option>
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

      <section class="s3-glass-card">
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
              <strong>🎯 测评推荐优先攻克符文：{{ RUNE_NAME_MAP[s3.recommendedRuneId] ?? s3.recommendedRuneId }}</strong>
              <p>前往技能树后该节点将自动点亮金色脉冲引导环，并支持一键进入对应实战沙箱。</p>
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
    </div>
  </div>
</template>

<style scoped>
.eyebrow-chip { display: inline-block; margin-bottom: 6px; }
.banner-h1 { margin: 0; font-size: 20px; color: var(--ink); }
.banner-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

.resume-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  margin-bottom: 16px;
  border-radius: 14px;
  background: var(--indigo-soft);
  border: 1px solid #c5ceff;
  font-size: 12.5px;
  color: var(--indigo-deep);
}

.plan-grid {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 18px;
  align-items: start;
}

@media (max-width: 1000px) {
  .plan-grid {
    grid-template-columns: 1fr;
  }
}

.card-h2 {
  margin: 0 0 12px;
  font-size: 15px;
  color: var(--ink);
}

.card-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.card-top-row .card-h2 {
  margin: 0;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 14px;
}

@media (max-width: 640px) {
  .form-row {
    grid-template-columns: 1fr;
  }
}

.field-label {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 4px;
}

.field-control {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: #fff;
  color: var(--ink);
}

.quiz-item {
  background: #fff;
  border: 1px solid var(--border-soft);
  border-radius: 13px;
  padding: 12px 14px;
  margin-bottom: 10px;
}

.quiz-q {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 7px;
  color: var(--ink);
}

.quiz-opts {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.quiz-opt {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  cursor: pointer;
  color: var(--ink-soft);
}

.submit-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.placeholder-box {
  font-size: 12.5px;
  color: var(--muted);
  padding: 14px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  margin-bottom: 14px;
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
  background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
  border: 1px solid #fbbf24;
  color: #92400e;
  margin-bottom: 12px;
  font-size: 12.5px;
}
.recommend-rune-card p {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: #b45309;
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
</style>
