<script setup lang="ts">
import { computed, nextTick, ref, onBeforeUnmount, watch } from 'vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { LEGAL_CLAUSES, PRACTICAL_GUIDES } from '@/data/pathwayConfig'
import { streamZhidaAnswer } from '@/api/zhihuService'
import { createClientId } from '@/utils/client-id'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import {
  askDomainMentor,
  principles,
  offlinePrinciple,
  type MentorMessage,
  type MentorInput,
} from '@/services/domainMentor'
import type { TrialResult } from '@/services/domainVerifier'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import WorkbenchDialog from './WorkbenchDialog.vue'
import ReferenceAnswerModal from './ReferenceAnswerModal.vue'

const props = defineProps<{
  result: TrialResult | null
  contextHint?: string
  passed: boolean
  visible: boolean
}>()
const tab = defineModel<string>({ required: true })
const s3 = useS3JourneyStore()
// TrialWorkbench remounts on learner/track changes. Keep the captured thread for pending replies.
const track = s3.activeTrack
const learner = s3.currentLearnerId
const messages = s3.messagesByTrack[track]
const thread = ref<HTMLElement>()
const question = ref('')
const reference = ref(false)
const reading = ref<number | null>(null)
const selected = computed(() => (reading.value === null ? null : s3.pathway.posts[reading.value]))
const pending = computed(() => messages.some((m) => m.status === 'sending' && m.kind === 'qa'))
function bottom() {
  void nextTick(() => {
    const el = thread.value
    if (el)
      el.scrollTo?.({
        top: el.scrollHeight,
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      })
  })
}
watch([tab, () => props.visible], bottom, { immediate: true })
function request(text: string): Omit<MentorInput, 'history'> {
  const note =
    track === 'accounting'
      ? s3.accountingSummary
      : track === 'legal'
        ? (s3.legalNotes[props.contextHint ?? ''] ??
          Object.entries(s3.legalNotes)
            .filter(([, text]) => text.trim())
            .map(([id, note]) => id + ' ' + note)
            .join('；')
            .slice(0, 4000))
        : undefined
  return {
    track,
    question: text,
    contextHint: props.contextHint,
    summaryOrNote: note,
    hasAttempted: !!s3.evidenceByTrack[track],
    failedChecks:
      props.result?.checks
        .filter((c) => !c.ok)
        .map((c) => c.label.slice(0, 200))
        .slice(0, 20) ?? [],
  }
}
async function reply(message: MentorMessage) {
  const input = message.request
  if (!input) return
  const until = messages.indexOf(message) - (message.kind === 'qa' ? 1 : 0)
  const history = messages
    .slice(0, until)
    .filter((m) => m.status !== 'sending')
    .slice(-8)
    .map((m) => ({
      role: m.role,
      text: [m.consequence, m.text, m.noteFeedback].filter(Boolean).join(' ').slice(0, 1500),
    }))
  message.status = 'sending'
  s3.persist()
  bottom()
  try {
    const answer = await askDomainMentor({ ...input, history })
    Object.assign(message, {
      text: answer.reply,
      noteFeedback: answer.noteFeedback,
      postIndex: answer.recommendedPostIndex,
      status: answer.retryable ? 'error' : 'done',
    })
  } catch {
    message.status = 'error'
    message.text = '回复中断'
  }
  if (s3.currentLearnerId === learner && s3.messagesByTrack[track] === messages) {
    s3.persist()
    bottom()
  }
}
function enqueue(text: string, attemptId?: string) {
  if (text) messages.push({ id: createClientId(), role: 'user', text, status: 'done', kind: 'qa' })
  messages.push({
    id: createClientId(),
    role: 'mentor',
    text: '',
    status: 'sending',
    kind: attemptId ? 'diagnosis' : 'qa',
    attemptId,
    consequence: attemptId ? props.result?.consequence : undefined,
    request: request(text),
  })
  void reply(messages[messages.length - 1])
}
function openReference() {
  s3.blockSpoiler()
  reference.value = true
}
function send() {
  const text = question.value.trim()
  if (!text || pending.value) return
  question.value = ''
  enqueue(text)
}
watch(
  () => props.result?.attemptId,
  (id) => {
    const result = props.result
    if (!id || !result?.consequence || messages.some((m) => m.attemptId === id)) return
    enqueue('', id)
  },
  { immediate: true },
)

const query = ref('')
const answer = ref('')
const loading = ref(false)
const source = ref<number | null>(null)
let search: AbortController | undefined
onBeforeUnmount(() => search?.abort())
async function askZhida(text: string) {
  const q = text.trim()
  if (!q) return
  search?.abort()
  const controller = new AbortController()
  search = controller
  const current = () => search === controller && !controller.signal.aborted
  const fallback = () => {
    const item = offlinePrinciple(track, q)
    answer.value = item.note
    source.value = item.post
  }
  source.value = null
  answer.value = ''
  query.value = q
  if (isOfflineDemoMode()) {
    loading.value = false
    fallback()
    return
  }
  loading.value = true
  try {
    const context = [s3.pathway.intro, props.contextHint, '仅解释原理，不代写答案。']
      .filter(Boolean)
      .join(' ')
    const full = await streamZhidaAnswer(
      q,
      context,
      (delta) => {
        if (current()) answer.value += delta
      },
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
    if (!current()) return
    if (full.trim()) answer.value = full
    if (!answer.value.trim()) fallback()
  } catch {
    if (current()) fallback()
  } finally {
    if (current()) loading.value = false
  }
}
</script>
<template>
  <aside class="side-sheet companion">
    <div class="side-tabs">
      <button
        v-for="(label, key) in {
          mentor: '带教导师',
          guide: track === 'legal' ? '实务怎么做' : track === 'accounting' ? '税法速查' : '大白话速查',
          zhida: '✦ 知乎直答',
        }"
        :key="key"
        :class="{ active: tab === key }"
        :aria-pressed="tab === key"
        @click="tab = key"
      >
        {{ label }}
      </button>
    </div>
    <div class="side-body" v-show="tab === 'mentor'">
      <div ref="thread" role="log" class="mentor-thread" aria-label="导师对话">
        <article v-for="m in messages" :key="m.id" class="bubble" :class="[m.role, m.kind]">
          <template v-if="m.consequence"
            ><strong>真实职场后果</strong>
            <p>{{ m.consequence }}</p></template
          >
          <p>{{ m.status === 'sending' ? '思考中…' : m.text }}</p>
          <p v-if="m.noteFeedback">{{ m.noteFeedback }}</p>
          <button v-if="m.postIndex !== undefined" @click="reading = m.postIndex">
            知乎原帖 · {{ s3.pathway.posts[m.postIndex].author }} ›
          </button>
          <button v-if="m.status === 'error'" @click="reply(m)">重试</button>
        </article>
        <div v-if="passed" class="tutor-card ok">✓ 核验通过</div>
      </div>
      <button v-if="!passed" class="no-spoiler-btn" @click="openReference">
        ✦ 查看参考方案（将记入复盘）
      </button>
      <ReferenceAnswerModal v-if="reference" :track="track" @close="reference = false" />
      <form class="mentor-form" @submit.prevent="send">
        <input v-model="question" maxlength="4000" aria-label="自由追问" placeholder="向导师追问…" />
        <button class="btn-secondary" :disabled="pending || !question.trim()">发送</button>
      </form>
    </div>
    <div v-show="tab === 'guide'" class="side-body action-guide-panel">
      <template v-if="track === 'legal'">
        <div class="guide-lead">
          <strong>不止判断对错，更要掌握法院真认的实操要件</strong>
          <p>标准合同模板挡不住业务私加条款，更替不了仲裁时的证据链。以下按条款拆解「HR 怎么举证」与「员工怎么避坑」：</p>
        </div>
        <article
          v-for="item in LEGAL_CLAUSES"
          :key="item.id"
          class="guide-card"
          :class="{ active: contextHint === item.id }"
        >
          <header>
            <strong>{{ item.id }} · {{ item.title }}</strong>
          </header>
          <div class="guide-block hr">
            <span class="guide-role">HR / 法务怎么落地（法院采信要件）</span>
            <ul>
              <li v-for="(s, idx) in item.actionGuide.hrSteps" :key="idx">{{ s }}</li>
            </ul>
          </div>
          <div class="guide-block emp">
            <span class="guide-role">求职者 / 员工怎么避坑</span>
            <ul>
              <li v-for="(t, idx) in item.actionGuide.employeeTips" :key="idx">{{ t }}</li>
            </ul>
          </div>
        </article>
      </template>
      <template v-else>
        <div class="guide-lead">
          <strong>{{ PRACTICAL_GUIDES[track].title }}</strong>
          <p>{{ PRACTICAL_GUIDES[track].lead }}</p>
        </div>
        <div class="guide-card" v-for="row in PRACTICAL_GUIDES[track].rows" :key="row.case">
          <strong>{{ row.case }}</strong>
          <p>{{ row.tax }}</p>
        </div>
        <p class="guide-note">{{ PRACTICAL_GUIDES[track].note }}</p>
      </template>
    </div>
    <div v-show="tab === 'zhida'" class="side-body">
      <div class="principles">
        <button v-for="p in principles[track]" :key="p.question" @click="askZhida(p.question)">
          {{ p.question }}
        </button>
      </div>
      <form class="mentor-form" @submit.prevent="askZhida(query)">
        <input v-model="query" maxlength="1500" aria-label="知乎直答提问" placeholder="查询原理…" />
        <button class="btn-secondary" :disabled="loading || !query.trim()">提问</button>
      </form>
      <article v-if="loading || answer" class="zhida-answer">
        <strong>{{ source === null ? '知乎直答' : '离线原理摘记' }}</strong>
        <MarkdownContent :content="answer || '检索中…'" />
        <button v-if="source !== null" @click="reading = source">
          知乎原帖 · {{ s3.pathway.posts[source].author }} ›
        </button>
      </article>
    </div>
    <WorkbenchDialog v-if="selected" title="知行摘记" @close="reading = null">
      <strong>{{ selected.title }}</strong>
      <p>{{ selected.excerpt }}</p>
      <a class="btn-secondary" target="_blank" rel="noopener noreferrer" :href="selected.url">在知乎阅读 ↗</a>
    </WorkbenchDialog>
  </aside>
</template>
