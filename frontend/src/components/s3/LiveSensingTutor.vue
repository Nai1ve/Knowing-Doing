<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { streamProductTutor } from '@/api/productService'
import { createClientId } from '@/utils/client-id'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import MascotDigitalHuman, { type MascotMood } from '@/components/s3/MascotDigitalHuman.vue'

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

import type { ZhihuShowcaseCodeSenseHint } from '@/api/zhihuService'

const props = defineProps<{
  scenarioId: string
  filePath: string
  practiceRunId: string | null
  codeContent: string
  referenceCode?: string
  skeletonCode?: string
  codeSenseHint?: ZhihuShowcaseCodeSenseHint
}>()

const emit = defineEmits<{
  (e: 'run-now'): void
  (e: 'open-zhida'): void
  (e: 'apply-code', payload: { code: string; isReference: boolean }): void
  (e: 'focus-editor'): void
  (e: 'go-writing'): void
  (e: 'go-roadmap'): void
}>()

const messagesRef = ref<HTMLElement | null>(null)
const items = ref<TimelineItem[]>([])
const stageBadge = ref('感知观察')
const sensorMode = ref<'ok' | 'editing' | 'warn'>('ok')
const passedCelebration = ref(false)
const typingPulse = ref(0)
const sensorText = ref('实时感知中 · 等待你在左侧运行压测或编辑代码')
const inputText = ref('')
const streaming = ref(false)
const failedCount = ref(0)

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

function initWelcome() {
  clearTimers()
  failedCount.value = 0
  passedCelebration.value = false
  nudgedInflight = false
  nudgedIdle = false
  stageBadge.value = '感知观察'
  sensorMode.value = 'ok'
  sensorText.value = `实时感知中 · 已挂载 ${props.filePath || '工作区传感器'}`
  items.value = [
    {
      id: createClientId(),
      kind: 'trace',
      tone: 'neutral',
      text: `⚡ 已挂载实时传感器 · ${props.filePath || 'src/cache_gateway.py'}`,
    },
    {
      id: createClientId(),
      kind: 'tutor',
      text: '欢迎进入故障现场！我会实时关注你的编码改动与真实 pytest 压测结果。建议先点左侧「▶ 运行实测验证」，亲眼看看故障是怎么复现的。',
      chips: [
        { label: '▶ 帮我先跑一次看故障现象', action: 'run_now' },
        { label: '💡 打开知乎直答查原理', action: 'open_zhida' },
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

const IDLE_NUDGE_MS = 210_000 // 3.5 分钟无操作触发一次温和提醒，后续无操作不再重复触发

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
  sensorText.value = '感知到停顿卡点 · 已发送温和引导提醒'
  stageBadge.value = '主动关怀 · L2'
  const chips: TutorChip[] = [{ label: '📐 让 AI 导师拆解 3 步修复思路', action: 'ask_llm_guide' }]
  if (props.skeletonCode) chips.unshift({ label: '🧩 插入 TODO 留空骨架，我自己填', action: 'insert_skeleton' })
  if (props.referenceCode) chips.push({ label: '🔓 展开参考解法（记为引导完成）', action: 'reveal_l3', warn: true })
  pushItem({
    kind: 'nudge',
    title: '卡点主动提醒（检测到你在代码中停顿）',
    text: '如果对并发窗口期或边界清理拿不准，我可以先给你留出 TODO 骨架，或者拆解 3 步实现要点，核心代码依然由你亲手完成。',
    chips,
  })
}

function onCodeEdited(code: string) {
  typingPulse.value += 1
  sensorMode.value = 'editing'
  sensorText.value = '本地轻量感知中（不消耗 AI Token）· 自动保存已就绪'
  if (editTimer) clearTimeout(editTimer)
  editTimer = setTimeout(() => {
    const hint = props.codeSenseHint
    const mainPattern = hint?.pattern ? new RegExp(hint.pattern, 'i') : /_?inflight/
    const missingPattern = hint?.missingPattern ? new RegExp(hint.missingPattern, 'i') : null
    const matchedMain = mainPattern.test(code)
    const missingBoundary = missingPattern ? !missingPattern.test(code) : false
    if (matchedMain && !nudgedInflight) {
      nudgedInflight = true
      pushItem({
        kind: 'trace',
        tone: 'neutral',
        text: `✏️ 本地感知编辑 · 检测到关键优化结构改动 (${props.filePath})`,
      })
      if (missingBoundary || !missingPattern) {
        sensorMode.value = missingBoundary ? 'warn' : 'ok'
        sensorText.value = missingBoundary
          ? `感知到核心改动 · 提醒检查关键边界`
          : `感知到核心修复结构 · 随时可运行验证`
        pushItem({
          kind: 'nudge',
          title: hint?.nudgeTitle || '编码实时提醒 · 注意异常清理边界',
          text:
            hint?.nudgeBody ||
            '方向对了！但还没看到 try / finally 清理 inflight 槽位。若首次回源抛错不清理，后续请求会拿到残留的失败 Task 导致雪崩。',
          chips: [
            { label: '👌 明白，我改完立刻运行验证', action: 'ack_focus' },
            { label: '💡 切换知乎直答核对原理', action: 'open_zhida' },
          ],
        })
      } else {
        sensorMode.value = 'ok'
        sensorText.value = '感知到完整边界结构 · 随时可运行验证'
      }
    } else {
      sensorMode.value = 'editing'
      sensorText.value = '本地感知编辑中 · 改完点击「运行实测验证」'
    }
    scheduleIdleStallCheck()
  }, 1200)
}

function notifyRunResult(res: { runNumber: number; passedAll: boolean; summaryText: string; usedReference: boolean }) {
  if (res.passedAll) {
    clearTimers()
    passedCelebration.value = true
    sensorMode.value = 'ok'
    sensorText.value = '实测验收通过 · 技能树符文与经验值已同步点亮'
    stageBadge.value = res.usedReference ? '引导通关' : '独立验证 ✓'
    pushItem({
      kind: 'trace',
      tone: 'pass',
      text: `✓ 捕获第 #${res.runNumber} 次真实沙箱验证 · PASS`,
    })
    pushItem({
      kind: 'tutor',
      text: res.usedReference
        ? `验证全部通过！因展开了 L3 参考解法，本次诚实记为引导完成（guided_completed），已同步点亮对应职业技能树节点。`
        : `漂亮！${res.summaryText} 本次已诚实记为「独立验证通关」，底层计算机基石技能已在三大转职树中同步点亮！`,
      chips: [
        { label: '⚔️ 去职业觉醒技能树看点亮特效 →', action: 'go_roadmap' },
        { label: '✍ 去生成实测复盘回馈知乎 →', action: 'go_writing' },
      ],
    })
    return
  }

  failedCount.value += 1
  passedCelebration.value = false
  sensorMode.value = 'warn'
  sensorText.value = `感知到实测未通过（第 ${failedCount.value} 次）· 等待优化或引导`
  pushItem({
    kind: 'trace',
    tone: 'fail',
    text: `⚡ 捕获第 #${res.runNumber} 次真实沙箱验证 · FAIL`,
  })
  scheduleIdleStallCheck()

  if (failedCount.value >= 2) {
    stageBadge.value = 'L2 结构聚焦'
    const chips: TutorChip[] = [{ label: '📐 让 AI 导师分析报错原因', action: 'ask_llm_guide' }]
    if (props.skeletonCode) chips.unshift({ label: '🧩 插入 TODO 留空骨架', action: 'insert_skeleton' })
    if (props.referenceCode) chips.push({ label: '🔓 展开参考解法（引导完成）', action: 'reveal_l3', warn: true })
    pushItem({
      kind: 'nudge',
      title: `连续 ${failedCount.value} 次未通过 · 需要递个脚手架吗？`,
      text: `${res.summaryText} 我们可以先让 AI 导师结合最新报错拆解 3 步思路，或直接插入 TODO 留空骨架由你补全。`,
      chips,
    })
  } else {
    stageBadge.value = 'L1 观察启发'
    pushItem({
      kind: 'tutor',
      text: `${res.summaryText} 观察一下报错日志：为什么并发请求在同一窗口期全部打向底层了？`,
      chips: [
        { label: '📐 让 AI 导师给 L1 思路提示', action: 'ask_llm_guide' },
        { label: '💡 打开知乎直答查原理', action: 'open_zhida' },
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
      text: `结合当前文件 ${props.filePath}：围绕「${q}」，建议先确认两点：① 并发共享占位必须在首次 await / 阻塞前同步登记；② 务必在 try/finally 中清理占位防止异常污染。`,
      chips: props.skeletonCode
        ? [{ label: '🧩 插入 TODO 留空骨架', action: 'insert_skeleton' }]
        : [{ label: '💡 打开知乎直答查原理', action: 'open_zhida' }],
    })
    return
  }

  streaming.value = true
  sensorMode.value = 'editing'
  sensorText.value = 'DeepSeek Tutor 正在结合你的真实代码与日志分析…'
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
            target.chips = [{ label: '👌 明白，我去改代码再测一次', action: 'ack_focus' }]
          }
          scrollToBottom()
        } else if (event.type === 'failed') {
          if (!target.text) target.text = `AI 导师暂时繁忙（${event.message}），建议先查看上方报错日志或切换到知乎直答查原理。`
        }
      },
      props.filePath ? { path: props.filePath, content: props.codeContent } : undefined,
    )
    sensorMode.value = 'ok'
    sensorText.value = '实时感知中 · 已返回 AI 导师引导'
  } catch (err) {
    const target = items.value.find((m) => m.id === streamId)
    if (target && !target.text) {
      target.text = `结合当前代码：建议先聚焦并发回源合并与 finally 清理边界（实时流暂不可用：${err instanceof Error ? err.message : '网络异常'}）。`
    }
    sensorMode.value = 'warn'
    sensorText.value = '已降级为本地规则感知引导'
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
    void askRealTutor('结合我当前的代码和最新 pytest 输出，给我 3 步以内的修复思路提示，不要直接给完整答案。')
    return
  }
  if (action === 'insert_skeleton' && props.skeletonCode) {
    stageBadge.value = 'L2.5 骨架引导'
    sensorMode.value = 'editing'
    sensorText.value = '已注入 TODO 留空骨架 · 亲手补全仍算独立验证'
    emit('apply-code', { code: props.skeletonCode, isReference: false })
    pushItem({ kind: 'trace', tone: 'neutral', text: '🧩 Tutor 已将 TODO 留空脚手架写入编辑器' })
    pushItem({
      kind: 'tutor',
      text: '已在左侧标好 TODO 留空位置。补全核心逻辑后运行 pytest，依然诚实计为独立验证通关！',
      chips: props.referenceCode
        ? [{ label: '🔓 还是卡住了，看参考解法', action: 'reveal_l3', warn: true }]
        : [],
    })
    return
  }
  if (action === 'reveal_l3' && props.referenceCode) {
    stageBadge.value = 'L3 参考兜底'
    sensorMode.value = 'warn'
    sensorText.value = '已展开 L3 参考解法 · 通关将诚实记为引导完成'
    pushItem({ kind: 'user', text: '我卡住了，展开参考解法对照一下' })
    pushItem({
      kind: 'tutor',
      text: '完整参考实现如下（展开后通关将诚实标注为 guided_completed）：',
      codeBlock: props.referenceCode,
      chips: [
        { label: '⚡ 一键填入编辑器并运行验收', action: 'apply_l3', warn: true },
        { label: '✍ 我自己照着敲一遍', action: 'ack_focus' },
      ],
    })
    return
  }
  if (action === 'apply_l3' && props.referenceCode) {
    emit('apply-code', { code: props.referenceCode, isReference: true })
    pushItem({ kind: 'trace', tone: 'neutral', text: '⚡ 已填入 L3 参考解法并触发真实沙箱验收' })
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

defineExpose({ onCodeEdited, notifyRunResult, initWelcome })
</script>

<template>
  <aside class="s3-glass-card coach-card" aria-label="小知 3D 实验助教">
    <MascotDigitalHuman
      :mood="mascotMood"
      :speaking="streaming"
      :stage-badge="stageBadge"
      :sensor-text="sensorText"
      :typing-pulse="typingPulse"
    />

    <div ref="messagesRef" class="tutor-messages">
      <template v-for="item in items" :key="item.id">
        <div v-if="item.kind === 'trace'" class="trace-event" :class="item.tone">{{ item.text }}</div>

        <div v-else-if="item.kind === 'nudge'" class="nudge-card">
          <div class="nudge-head">
            <span>🔔 {{ item.title }}</span>
            <span>实时感知</span>
          </div>
          <div class="nudge-body"><MarkdownContent :content="item.text" /></div>
          <div v-if="item.chips?.length" class="msg-chips">
            <button
              v-for="chip in item.chips"
              :key="chip.label"
              type="button"
              class="reply-chip"
              :class="{ 'warn-chip': chip.warn }"
              @click="handleChipAction(chip.action)"
            >
              {{ chip.label }}
            </button>
          </div>
        </div>

        <div v-else-if="item.kind === 'user'" class="msg user">{{ item.text }}</div>

        <div v-else class="msg tutor">
          <div class="msg-text"><MarkdownContent :content="item.text || 'Tutor 正在结合你的代码与日志分析…'" /></div>
          <pre v-if="item.codeBlock" class="l3-code-pre">{{ item.codeBlock }}</pre>
          <div v-if="item.chips?.length" class="msg-chips">
            <button
              v-for="chip in item.chips"
              :key="chip.label"
              type="button"
              class="reply-chip"
              :class="{ 'warn-chip': chip.warn }"
              @click="handleChipAction(chip.action)"
            >
              {{ chip.label }}
            </button>
          </div>
        </div>
      </template>

      <div v-if="streaming" class="typing-row">
        <span>DeepSeek Tutor 分析中</span>
        <span class="typing-dot" />
        <span class="typing-dot" />
        <span class="typing-dot" />
      </div>
    </div>

    <form class="coach-input-wrap" @submit.prevent="submitInput">
      <input
        v-model="inputText"
        type="text"
        placeholder="✨ 向 Tutor 描述你的思路、疑问或报错…"
        :disabled="streaming"
      />
      <button
        type="submit"
        class="s3-btn s3-btn-primary send-square"
        aria-label="发送给 Tutor"
        :disabled="streaming || !inputText.trim()"
      >
        ➤
      </button>
    </form>
  </aside>
</template>

<style scoped>
.coach-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: calc(100vh - 104px);
  min-height: 600px;
  max-height: 800px;
  position: sticky;
  top: 76px;
  padding: 14px;
}

:root[data-theme="dark"] .coach-card {
  background: linear-gradient(180deg, rgba(20, 28, 52, 0.96) 0%, rgba(13, 19, 38, 0.98) 100%);
  border-color: rgba(129, 140, 248, 0.24);
  box-shadow:
    0 18px 40px -8px rgba(0, 0, 0, 0.6),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

@media (max-width: 1180px) {
  .coach-card {
    height: 600px;
    position: static;
  }
}

.coach-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-soft);
}

.coach-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.coach-avatar {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--indigo-soft);
  border: 1px solid var(--border-strong);
  display: grid;
  place-items: center;
  flex: none;
}

.coach-title {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  color: var(--ink);
}

.coach-sub {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}

.stage-pill {
  font-family: var(--mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--indigo-soft);
  color: var(--indigo-deep);
  border: 1px solid #cbd3ff;
  white-space: nowrap;
  flex: none;
}

.sensor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 11px;
  border-radius: 11px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  font-size: 11.8px;
  color: var(--ink-soft);
}

.sensor-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.sensor-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--emerald);
  animation: radarPulse 1.8s infinite;
  flex: none;
}

.sensor-dot.warn {
  background: var(--amber);
}

.sensor-dot.editing {
  background: var(--indigo);
}

.sensor-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.sensor-sim-btn {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid var(--border-soft);
  color: var(--indigo-deep);
  white-space: nowrap;
  flex: none;
}

.tutor-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 4px 4px 0;
}

.trace-event {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  color: var(--muted);
  font-family: var(--mono);
  font-size: 10.8px;
  max-width: 100%;
}

.trace-event.fail {
  background: var(--coral-soft);
  border-color: rgba(239, 68, 68, 0.35);
  color: var(--coral);
}

.trace-event.pass {
  background: var(--emerald-soft);
  border-color: rgba(16, 185, 129, 0.35);
  color: var(--emerald-deep);
}

.nudge-card {
  background: var(--amber-soft);
  border: 1px solid rgba(245, 158, 11, 0.38);
  border-left: 3.5px solid var(--amber);
  border-radius: 13px;
  padding: 10px 12px;
  font-size: 12.3px;
  color: var(--ink);
}

.nudge-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 700;
  color: var(--amber);
  margin-bottom: 4px;
}

.msg {
  padding: 10px 12px;
  border-radius: 14px;
  font-size: 12.6px;
  line-height: 1.58;
}

.msg.tutor {
  background: linear-gradient(180deg, #ffffff 0%, #f7faff 100%);
  border: 1px solid var(--border-soft);
  border-top-color: rgba(255, 255, 255, 0.96);
  color: var(--ink-soft);
  box-shadow:
    0 10px 22px -8px rgba(15, 23, 42, 0.1),
    0 2px 6px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
  border-top-left-radius: 5px;
}

:root[data-theme="dark"] .msg.tutor {
  background: linear-gradient(180deg, rgba(28, 37, 68, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(129, 140, 248, 0.24);
  border-top-color: rgba(165, 180, 252, 0.34);
  color: #e2e8f0;
  box-shadow:
    0 12px 26px -6px rgba(0, 0, 0, 0.5),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

.msg.user {
  background: linear-gradient(135deg, #4f46e5 0%, #6d28d9 100%);
  color: #fff;
  align-self: flex-end;
  max-width: 86%;
  border-bottom-right-radius: 5px;
  box-shadow: 0 8px 18px -4px rgba(79, 70, 229, 0.42);
}

.msg-text {
  min-width: 0;
}

.msg-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px dashed var(--border-soft);
}

.reply-chip {
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 11.8px;
  font-weight: 600;
  background: var(--card-tint);
  border: 1px solid #cbd5ff;
  color: var(--indigo-deep);
  transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease;
}

.reply-chip:hover {
  background: var(--indigo-soft);
  border-color: var(--indigo);
  transform: translateY(-1px);
}

:root[data-theme="dark"] .reply-chip {
  background: rgba(99, 102, 241, 0.16);
  border-color: rgba(129, 140, 248, 0.38);
  color: #c7d2fe;
}

:root[data-theme="dark"] .reply-chip:hover {
  background: rgba(99, 102, 241, 0.28);
  border-color: rgba(165, 180, 252, 0.65);
  color: #ffffff;
}

.reply-chip.warn-chip {
  background: var(--amber-soft);
  border-color: #fcd34d;
  color: #92400e;
}

:root[data-theme="dark"] .reply-chip.warn-chip {
  background: rgba(245, 158, 11, 0.18);
  border-color: rgba(251, 191, 36, 0.48);
  color: #fde68a;
}

.l3-code-pre {
  background: var(--ide-bg);
  color: #e6ecff;
  font-family: var(--mono);
  font-size: 11px;
  padding: 9px 10px;
  border-radius: 9px;
  overflow-x: auto;
  margin: 8px 0;
  white-space: pre;
}

.typing-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 11px;
  border-radius: 12px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  font-size: 11.5px;
  color: var(--muted);
  align-self: flex-start;
}

.typing-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--indigo);
  display: inline-block;
  animation: typingBlink 1.1s infinite;
}

.typing-dot:nth-child(2) {
  animation-delay: 0.18s;
}

.typing-dot:nth-child(3) {
  animation-delay: 0.36s;
}

.coach-input-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--card-solid);
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  padding: 5px 6px 5px 12px;
  flex: none;
}

.coach-input-wrap input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  font-size: 12.8px;
  color: var(--ink);
  min-width: 0;
}

.send-square {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  padding: 0;
  display: grid;
  place-items: center;
  flex: none;
}
</style>
