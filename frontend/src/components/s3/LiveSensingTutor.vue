<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { streamProductTutor } from '@/api/productService'
import { createClientId } from '@/utils/client-id'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import MascotCompanionStrip, { type MascotMood } from '@/components/s3/MascotCompanionStrip.vue'
import type { ZhihuShowcaseCodeSenseHint } from '@/api/zhihuService'

export interface TutorChip {
  label: string
  action: string
  warn?: boolean
}

export interface TimelineItem {
  id: string
  kind: 'trace' | 'nudge' | 'tutor' | 'user'
  tone?: 'neutral' | 'fail' | 'pass'
  title?: string
  text: string
  codeBlock?: string
  chips?: TutorChip[]
}

const props = defineProps<{
  scenarioId: string
  filePath: string
  practiceRunId: string | null
  codeContent: string
  referenceCode?: string
  skeletonCode?: string
  codeSenseHint?: ZhihuShowcaseCodeSenseHint
  active?: boolean
}>()

const emit = defineEmits<{
  (e: 'run-now'): void
  (e: 'open-zhida'): void
  (e: 'apply-code', payload: { code: string; isReference: boolean }): void
  (e: 'focus-editor'): void
  (e: 'go-writing'): void
  (e: 'go-roadmap'): void
  /** A message the learner should see now (run results); parent surfaces it when the dock is hidden. */
  (e: 'attention'): void
  /** Number of quiet hints waiting to be opened. */
  (e: 'pending-hints', count: number): void
}>()

const messagesRef = ref<HTMLElement | null>(null)
const items = ref<TimelineItem[]>([])
const stageBadge = ref('就绪')
const sensorMode = ref<'ok' | 'editing' | 'warn'>('ok')
const passedCelebration = ref(false)
const typingPulse = ref(0)
const sensorText = ref('等待运行验证或提问')
const inputText = ref('')
const streaming = ref(false)
const failedCount = ref(0)
/**
 * Quiet mode: hints derived from typing or idling are parked here instead of
 * interrupting the timeline. The learner opens them on demand.
 */
const pendingHints = ref<Array<Omit<TimelineItem, 'id'>>>([])

const mascotMood = computed<MascotMood>(() => {
  if (passedCelebration.value) return 'pass'
  if (streaming.value) return 'editing'
  return sensorMode.value
})

let editTimer: ReturnType<typeof setTimeout> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let nudgedInflight = false
let nudgedIdle = false

function scrollToBottom() {
  void nextTick(() => {
    if (messagesRef.value) messagesRef.value.scrollTop = messagesRef.value.scrollHeight
  })
}

function pushItem(item: Omit<TimelineItem, 'id'>) {
  items.value = [...items.value, { ...item, id: createClientId() }]
  scrollToBottom()
}

function queueHint(item: Omit<TimelineItem, 'id'>) {
  pendingHints.value = [...pendingHints.value, item]
}

function openPendingHints() {
  const queued = pendingHints.value
  pendingHints.value = []
  queued.forEach(pushItem)
}

watch(() => pendingHints.value.length, (count) => emit('pending-hints', count))

function initWelcome() {
  clearTimers()
  failedCount.value = 0
  passedCelebration.value = false
  nudgedInflight = false
  nudgedIdle = false
  pendingHints.value = []
  stageBadge.value = '就绪'
  sensorMode.value = 'ok'
  sensorText.value = props.filePath || '已就绪'
  items.value = [
    {
      id: createClientId(),
      kind: 'tutor',
      text: '先点击上方「运行验证」观察故障复现，再按报错线索修改代码。遇到卡点可直接向我提问。',
      chips: [
        { label: '运行一次验证', action: 'run_now' },
        { label: '查看知乎直答', action: 'open_zhida' },
      ],
    },
  ]
  scrollToBottom()
}

function clearTimers() {
  if (editTimer) {
    clearTimeout(editTimer)
    editTimer = null
  }
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

const IDLE_NUDGE_MS = 210_000

function scheduleIdleStallCheck() {
  if (idleTimer) clearTimeout(idleTimer)
  if (nudgedIdle) return
  idleTimer = setTimeout(() => {
    if (!nudgedIdle) {
      triggerStallNudge()
    }
  }, IDLE_NUDGE_MS)
}

function triggerStallNudge() {
  nudgedIdle = true
  sensorMode.value = 'warn'
  sensorText.value = '需要思路提示吗？'
  const chips: TutorChip[] = [{ label: '拆解 3 步修复思路', action: 'ask_llm_guide' }]
  if (props.skeletonCode) chips.unshift({ label: '插入代码骨架', action: 'insert_skeleton' })
  if (props.referenceCode) chips.push({ label: '查看参考解法', action: 'reveal_l3', warn: true })
  queueHint({
    kind: 'nudge',
    title: '停顿提示',
    text: '如果对并发窗口期或边界清理拿不准，可以先插入留空骨架，或让我拆解 3 步修复思路。',
    chips,
  })
}

function onCodeEdited(code: string) {
  typingPulse.value += 1
  sensorMode.value = 'editing'
  sensorText.value = '正在编辑'
  if (editTimer) clearTimeout(editTimer)
  editTimer = setTimeout(() => {
    const hint = props.codeSenseHint
    const mainPattern = hint?.pattern ? new RegExp(hint.pattern, 'i') : /_?inflight/
    const missingPattern = hint?.missingPattern ? new RegExp(hint.missingPattern, 'i') : null
    const matchedMain = mainPattern.test(code)
    const missingBoundary = missingPattern ? !missingPattern.test(code) : false
    if (matchedMain && !nudgedInflight) {
      nudgedInflight = true
      if (missingBoundary || !missingPattern) {
        sensorMode.value = missingBoundary ? 'warn' : 'ok'
        sensorText.value = missingBoundary ? '有一条思路提示' : '结构已就绪'
        queueHint({
          kind: 'nudge',
          title: hint?.nudgeTitle || '边界提醒',
          text:
            hint?.nudgeBody ||
            '方向正确，但尚未看到 try / finally 清理槽位。若首次回源抛错不清理，后续请求会复用失败任务。',
          chips: [
            { label: '继续修改代码', action: 'ack_focus' },
            { label: '核对知乎直答', action: 'open_zhida' },
          ],
        })
      } else {
        sensorMode.value = 'ok'
        sensorText.value = '结构完整，可运行验证'
      }
    } else {
      sensorMode.value = 'editing'
      sensorText.value = '改完可运行验证'
    }
    scheduleIdleStallCheck()
  }, 1200)
}

function notifyRunResult(res: { runNumber: number; passedAll: boolean; summaryText: string; usedReference: boolean }) {
  emit('attention')
  if (res.passedAll) {
    clearTimers()
    pendingHints.value = []
    passedCelebration.value = true
    sensorMode.value = 'ok'
    sensorText.value = '验证已通过'
    stageBadge.value = res.usedReference ? '引导完成' : '独立验证'
    pushItem({
      kind: 'tutor',
      text: res.usedReference
        ? '验证已全部通过（引导完成），对应技能树节点已点亮。'
        : `${res.summaryText} 本次记为独立验证通关，技能树节点已同步点亮。`,
      chips: [
        { label: '查看技能树', action: 'go_roadmap' },
        { label: '生成实测复盘', action: 'go_writing' },
      ],
    })
    return
  }

  failedCount.value += 1
  passedCelebration.value = false
  sensorMode.value = 'warn'
  sensorText.value = `第 ${failedCount.value} 次未通过`
  scheduleIdleStallCheck()

  if (failedCount.value >= 2) {
    stageBadge.value = '结构提示'
    const chips: TutorChip[] = [{ label: '分析报错原因', action: 'ask_llm_guide' }]
    if (props.skeletonCode) chips.unshift({ label: '插入代码骨架', action: 'insert_skeleton' })
    if (props.referenceCode) chips.push({ label: '查看参考解法', action: 'reveal_l3', warn: true })
    pushItem({
      kind: 'nudge',
      title: `连续 ${failedCount.value} 次未通过`,
      text: `${res.summaryText} 可先插入 TODO 骨架，或让我结合最新报错定位原因。`,
      chips,
    })
  } else {
    stageBadge.value = '观察提示'
    pushItem({
      kind: 'tutor',
      text: `${res.summaryText} 观察一下报错位置：为什么并发请求在同一窗口期都打向了底层？`,
      chips: [
        { label: '分析报错原因', action: 'ask_llm_guide' },
        { label: '查看知乎直答', action: 'open_zhida' },
      ],
    })
  }
}

async function askRealTutor(question: string) {
  const q = question.trim()
  if (!q || streaming.value) return
  pushItem({ kind: 'user', text: q })

  if (!props.practiceRunId) {
    pushItem({
      kind: 'tutor',
      text: `结合 \`${props.filePath}\` 围绕「${q}」：先确认并发共享占位已在首次 await 前同步登记，并在 try/finally 中安全清理。`,
      chips: props.skeletonCode
        ? [{ label: '插入代码骨架', action: 'insert_skeleton' }]
        : [{ label: '查看知乎直答', action: 'open_zhida' }],
    })
    return
  }

  streaming.value = true
  sensorMode.value = 'editing'
  sensorText.value = '正在结合当前代码分析…'
  const streamId = `stream-${createClientId()}`
  items.value = [...items.value, { id: streamId, kind: 'tutor', text: '' }]
  scrollToBottom()

  try {
    await streamProductTutor(
      props.practiceRunId,
      q,
      createClientId(),
      (event) => {
        const target = items.value.find((m) => m.id === streamId)
        if (!target) return
        if (event.type === 'answer_delta') {
          target.text += event.delta
          scrollToBottom()
        } else if (event.type === 'completed') {
          if (!target.text && event.tutor?.response) target.text = event.tutor.response
          if (event.tutor?.nextQuestion) {
            target.chips = [{ label: '回去修改代码', action: 'ack_focus' }]
          }
          scrollToBottom()
        } else if (event.type === 'failed') {
          if (!target.text) target.text = `助教暂时繁忙（${event.message}），可稍后重试或切到知乎直答。`
        }
      },
      props.filePath ? { path: props.filePath, content: props.codeContent } : undefined,
    )
    sensorMode.value = 'ok'
    sensorText.value = '已返回引导'
    emit('attention')
  } catch (err) {
    const target = items.value.find((m) => m.id === streamId)
    if (target && !target.text) {
      target.text = `结合当前代码：建议先聚焦并发回源合并与 finally 清理边界（${err instanceof Error ? err.message : '网络波动'}）。`
    }
    sensorMode.value = 'warn'
    sensorText.value = '已切换本地引导'
    emit('attention')
  } finally {
    streaming.value = false
  }
}

function handleChipAction(action: string) {
  if (action === 'run_now') return emit('run-now')
  if (action === 'open_zhida') return emit('open-zhida')
  if (action === 'ack_focus') return emit('focus-editor')
  if (action === 'go_writing') return emit('go-writing')
  if (action === 'go_roadmap') return emit('go-roadmap')
  if (action === 'ask_llm_guide') {
    void askRealTutor('结合我当前的代码和最新测试输出，给我 3 步以内的修复思路提示，不要直接给完整答案。')
    return
  }
  if (action === 'insert_skeleton' && props.skeletonCode) {
    stageBadge.value = '骨架引导'
    sensorMode.value = 'editing'
    sensorText.value = '已插入留空骨架'
    emit('apply-code', { code: props.skeletonCode, isReference: false })
    pushItem({
      kind: 'tutor',
      text: '已在左侧标好 TODO 留空位置，补全核心逻辑并验证通过仍计为独立验证。',
      chips: props.referenceCode
        ? [{ label: '查看参考解法', action: 'reveal_l3', warn: true }]
        : [],
    })
    return
  }
  if (action === 'reveal_l3' && props.referenceCode) {
    stageBadge.value = '参考解法'
    sensorMode.value = 'warn'
    sensorText.value = '已展开参考解法'
    pushItem({ kind: 'user', text: '展开参考解法对照一下' })
    pushItem({
      kind: 'tutor',
      text: '完整参考实现如下（使用参考解法通关将记为引导完成）：',
      codeBlock: props.referenceCode,
      chips: [
        { label: '填入编辑器并验证', action: 'apply_l3', warn: true },
        { label: '我自己手敲', action: 'ack_focus' },
      ],
    })
    return
  }
  if (action === 'apply_l3' && props.referenceCode) {
    emit('apply-code', { code: props.referenceCode, isReference: true })
    emit('run-now')
  }
}

function submitInput() {
  const q = inputText.value.trim()
  if (!q) return
  inputText.value = ''
  void askRealTutor(q)
}

watch(
  () => props.scenarioId,
  () => {
    initWelcome()
  },
  { immediate: true },
)

onBeforeUnmount(() => clearTimers())

defineExpose({ onCodeEdited, notifyRunResult, initWelcome, openPendingHints })
</script>

<template>
  <aside class="coach-root" aria-label="实验助教">
    <MascotCompanionStrip
      :mood="mascotMood"
      :speaking="streaming"
      :stage-badge="stageBadge"
      :sensor-text="sensorText"
      :typing-pulse="typingPulse"
      :active="active !== false"
    />

    <div ref="messagesRef" class="tutor-messages">
      <template v-for="item in items" :key="item.id">
        <div v-if="item.kind === 'trace'" class="trace-event">{{ item.text }}</div>

        <div v-else-if="item.kind === 'nudge'" class="bubble-ai nudge">
          <div v-if="item.title" class="nudge-title">{{ item.title }}</div>
          <MarkdownContent :content="item.text" />
          <div v-if="item.chips?.length" class="msg-chips">
            <button
              v-for="chip in item.chips"
              :key="chip.label"
              type="button"
              class="s3-btn s3-btn-sm"
              :class="{ 'warn-btn': chip.warn }"
              @click="handleChipAction(chip.action)"
            >
              {{ chip.label }}
            </button>
          </div>
        </div>

        <div v-else-if="item.kind === 'user'" class="bubble-user">{{ item.text }}</div>

        <div v-else class="bubble-ai">
          <MarkdownContent :content="item.text || '正在结合代码分析…'" />
          <pre v-if="item.codeBlock" class="l3-code-pre">{{ item.codeBlock }}</pre>
          <div v-if="item.chips?.length" class="msg-chips">
            <button
              v-for="chip in item.chips"
              :key="chip.label"
              type="button"
              class="s3-btn s3-btn-sm"
              :class="{ 'warn-btn': chip.warn }"
              @click="handleChipAction(chip.action)"
            >
              {{ chip.label }}
            </button>
          </div>
        </div>
      </template>

      <button v-if="pendingHints.length" type="button" class="hint-pill" @click="openPendingHints">
        <span class="hint-dot" aria-hidden="true" />
        有 {{ pendingHints.length }} 条思路提示，需要时点开
      </button>

      <div v-if="streaming" class="typing-row">
        <span>分析中</span>
        <span class="typing-dot" />
        <span class="typing-dot" />
        <span class="typing-dot" />
      </div>
    </div>

    <form class="apple-input-bar" @submit.prevent="submitInput">
      <input
        v-model="inputText"
        type="text"
        placeholder="结合当前代码继续提问…"
        :disabled="streaming"
      />
      <button
        type="submit"
        class="s3-btn s3-btn-primary s3-btn-sm"
        :disabled="streaming || !inputText.trim()"
      >
        发送
      </button>
    </form>
  </aside>
</template>

<style scoped>
.coach-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
}

.coach-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}

.coach-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tutor-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 2px;
}

.trace-event {
  font-size: 11.5px;
  color: var(--muted);
  text-align: center;
}

.bubble-user {
  align-self: flex-end;
  background: var(--indigo);
  color: #ffffff;
  padding: 9px 13px;
  border-radius: 14px 14px 4px 14px;
  font-size: 12.5px;
  max-width: 88%;
  line-height: 1.55;
}

.bubble-ai {
  background: var(--card-tint);
  color: var(--ink);
  padding: 12px 14px;
  border-radius: 14px 14px 14px 4px;
  font-size: 12.5px;
  line-height: 1.65;
}

.bubble-ai.nudge {
  background: var(--amber-soft);
}

.nudge-title {
  font-size: 12px;
  font-weight: 650;
  color: var(--amber-deep);
  margin-bottom: 4px;
}

.l3-code-pre {
  margin: 8px 0 0;
  background: var(--ide-bg);
  color: #e5e7eb;
  padding: 10px 12px;
  border-radius: 10px;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.5;
  overflow-x: auto;
}

.msg-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.warn-btn {
  color: var(--amber-deep);
  border-color: transparent;
  background: var(--amber-soft);
}

.hint-pill {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: 980px;
  background: transparent;
  color: var(--ink-soft);
  font-size: 12px;
  cursor: pointer;
}

.hint-pill:hover {
  border-color: var(--amber);
  color: var(--amber-deep);
}

.hint-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--amber);
}

.typing-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}

.typing-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--indigo);
  animation: typingBlink 1.2s infinite;
}
.typing-dot:nth-child(3) { animation-delay: 0.2s; }
.typing-dot:nth-child(4) { animation-delay: 0.4s; }
</style>
