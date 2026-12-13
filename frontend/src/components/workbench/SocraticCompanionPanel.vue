<script setup lang="ts">
import { useS3JourneyStore } from '@/stores/s3Journey'
import { LEGAL_CLAUSES } from '@/data/pathwayConfig'
import type { TrialResult } from '@/services/domainVerifier'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { askDomainMentor, type MentorReply } from '@/services/domainMentor'
import ReferenceAnswerModal from './ReferenceAnswerModal.vue'
import PostCards from './PostCards.vue'
const s3 = useS3JourneyStore()
const tab = defineModel<string>({ required: true })
const props = defineProps<{
  result: TrialResult | null
  active: number
  picks: Record<string, string>
  passed: boolean
}>()
defineEmits<{ pick: [value: string] }>()
const referenceOpen = ref(false)
const question = ref('')
const answer = ref<MentorReply>()
const postIndex = computed(() => answer.value?.recommendedPostIndex ?? props.result?.postIndex ?? 0)
const pending = ref(false)
let sequence = 0
onBeforeUnmount(() => sequence++)
async function ask(text = '') {
  const id = ++sequence
  pending.value = true
  const track = s3.activeTrack
  const response = await askDomainMentor({
    track,
    question: text,
    hasAttempted: !!s3.evidenceByTrack[track],
    failedChecks: text
      ? undefined
      : props.result?.checks.filter((check) => !check.ok).map((check) => check.label),
    summaryOrNote:
      track === 'accounting'
        ? s3.accountingSummary
        : track === 'legal'
          ? s3.legalNotes[LEGAL_CLAUSES[props.active].id] ||
            Object.entries(s3.legalNotes)
              .filter(([, note]) => note.trim())
              .map(([clause, note]) => clause + ' ' + note)
              .join('；')
              .slice(0, 4000) ||
            undefined
          : undefined,
  })
  if (id !== sequence) return
  answer.value = response
  pending.value = false
}
watch(
  () => props.result,
  (result) => {
    sequence++
    pending.value = false
    answer.value = undefined
    if (result?.consequence) void ask()
  },
  { immediate: true },
)
function send() {
  const text = question.value.trim()
  if (!text) return
  question.value = ''
  void ask(text)
}
function openReference() {
  s3.blockSpoiler()
  referenceOpen.value = true
}
</script>
<template>
  <aside class="side-sheet">
    <div class="side-tabs">
      <button v-if="s3.activeTrack === 'legal'" :class="{ active: tab === 'clause' }" @click="tab = 'clause'">
        法务审阅
      </button>
      <button :class="{ active: tab === 'mentor' }" @click="tab = 'mentor'">导师启发</button
      ><button :class="{ active: tab === 'posts' }" @click="tab = 'posts'">知乎原帖 (3)</button>
    </div>
    <div class="side-body">
      <PostCards v-if="tab === 'posts'" excerpt :highlighted="postIndex" />
      <template v-else-if="tab === 'clause'"
        ><div class="tutor-card">
          <strong>{{ LEGAL_CLAUSES[active].id }} · {{ LEGAL_CLAUSES[active].title }}</strong>
        </div>
        <button
          v-for="option in LEGAL_CLAUSES[active].options"
          :key="option.key"
          class="clause-opt"
          :class="{ picked: picks[LEGAL_CLAUSES[active].id] === option.key }"
          @click="$emit('pick', option.key)"
        >
          {{ option.label }}
        </button>
        <label class="field-label"
          >法务审阅批注<input
            v-model="s3.legalNotes[LEGAL_CLAUSES[active].id]"
            maxlength="4000"
            placeholder="条款依据或附件事实（选填）"
        /></label>
      </template>
      <template v-else>
        <div v-if="passed" class="tutor-card ok">✓ 核验通过，序列 8 已消化。</div>
        <template v-else-if="result?.consequence"
          ><div class="tutor-card warn">
            <div class="tutor-card-title">真实职场后果</div>
            {{ result.consequence }}
          </div>
          <div class="tutor-card">
            <div class="tutor-card-title">苏格拉底启发</div>
            {{ answer?.reply ?? result.hint }}
            <p v-if="answer?.noteFeedback">{{ answer.noteFeedback }}</p>
          </div>
        </template>
        <div v-else class="tutor-card">
          <div class="tutor-card-title">先做你的独立判断</div>
          修改左侧草案，运行核验。
        </div>
        <div v-if="answer && !result?.consequence" class="tutor-card" aria-live="polite">
          <p>{{ answer.reply }}</p>
          <p v-if="answer.noteFeedback">{{ answer.noteFeedback }}</p>
        </div>
        <template v-if="answer || result?.consequence">
          <button v-if="isOfflineDemoMode()" class="btn-secondary" @click="tab = 'posts'">
            阅读推荐原帖摘记
          </button>
          <a
            v-else
            class="btn-secondary"
            :href="s3.pathway.posts[postIndex].url"
            target="_blank"
            rel="noopener noreferrer"
            >对照知乎前辈高赞原帖 ↗</a
          >
        </template>
        <p v-if="s3.spoilerBlockedByTrack[s3.activeTrack]" class="tutor-card mystic">
          已查阅参考方案（不自动回填，请亲手修改验证；复盘将如实标记）
        </p>
        <button v-if="!passed" class="no-spoiler-btn" @click="openReference">
          ✦ 查看参考方案（将记入复盘）
        </button>
        <ReferenceAnswerModal v-if="referenceOpen" :track="s3.activeTrack" @close="referenceOpen = false" />
        <form class="mentor-form" @submit.prevent="send">
          <input
            v-model="question"
            aria-label="自由追问"
            maxlength="4000"
            :placeholder="
              s3.activeTrack === 'legal' ? '追问原理，如：猎头费算专项培训吗？' : '向导师追问原理…'
            "
          /><button class="btn-secondary" :disabled="pending || !question.trim()">
            {{ pending ? '思考中…' : '发送' }}
          </button>
        </form>
      </template>
    </div>
  </aside>
</template>
