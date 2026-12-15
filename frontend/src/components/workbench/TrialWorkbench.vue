<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createClientId } from '@/utils/client-id'
import { useRouter } from 'vue-router'
import { useS3JourneyStore, type TrialDraft, type VoucherMode, type VoucherAttempt } from '@/stores/s3Journey'
import { LEGAL_CLAUSES, TRACKS, accountingDocuments } from '@/data/pathwayConfig'
import {
  total,
  initialEntries,
  verifyDomain,
  verifyLocal,
  type DomainInput,
  type TrialResult,
} from '@/services/domainVerifier'
import type { Strategy } from '@/services/singleflightTrial'
import DocumentTicketReader from './DocumentTicketReader.vue'
import PostCards from './PostCards.vue'
import AccountingVoucherSheet from './AccountingVoucherSheet.vue'
import LegalContractSheet from './LegalContractSheet.vue'
import SoftwareSandboxSheet from './SoftwareSandboxSheet.vue'
import SocraticCompanionPanel from './SocraticCompanionPanel.vue'
import FloatingActionDock from './FloatingActionDock.vue'

const s3 = useS3JourneyStore()
const router = useRouter()
const track = s3.activeTrack
const learner = s3.currentLearnerId
const saved = s3.draftsByTrack[track]
const defaultPicks = () => Object.fromEntries(LEGAL_CLAUSES.map((c) => [c.id, '']))
const mode = ref(saved?.mode ?? 'review')
const entries = ref(saved?.entries ?? initialEntries())
const picks = ref(saved?.picks ?? defaultPicks())
const strategy = ref<Strategy>(saved?.strategy ?? 'naive')
// A fresh strategy editor has no live Python workspace. Keep its previous
// sandbox evidence in the review, without marking the new draft as verified.
const accounting = track === 'accounting'
const lastAttempt = ref<VoucherAttempt | undefined>(saved?.lastAttempt)
const evidence = accounting ? lastAttempt.value?.result : s3.evidenceByTrack[track]
const reader = ref<InstanceType<typeof DocumentTicketReader>>()
const ticket = ref(2)
const drawer = ref(!accounting)
const unread = ref(false)
const drawerClose = ref<HTMLButtonElement>()
function toggleMentor() {
  drawer.value = !drawer.value
  unread.value = false
  void nextTick(() => {
    if (drawer.value) drawerClose.value?.focus()
    else document.querySelector<HTMLButtonElement>('[aria-controls="mentor-drawer"]')?.focus()
  })
}
const recommended = ref(evidence?.postIndex ?? 0)
let restoring = false
const result = ref<TrialResult | null>(saved?.checked && !evidence?.practiceRunId ? (evidence ?? null) : null)
const active = ref('')
const contract = ref<InstanceType<typeof LegalContractSheet>>()
const marks = ref<Record<string, string>>(saved?.marks ?? {})
const tab = ref('mentor')
const sandbox = ref<InstanceType<typeof SoftwareSandboxSheet>>()
const revision = ref(0)
const busy = ref(false)
const connecting = ref(false)
const error = ref('')
let alive = true
onBeforeUnmount(() => {
  alive = false
})
const input = computed<DomainInput>(() =>
  track === 'legal'
    ? {
        scenarioId: 'scenario-leg-labor-audit',
        picks: picks.value,
        notes: Object.fromEntries(LEGAL_CLAUSES.map((c) => [c.id, s3.legalNotes[c.id] ?? ''])),
      }
    : {
        scenarioId: 'scenario-acc-vat-transfer',
        entries: entries.value,
        summary: s3.accountingSummary,
        mode: mode.value,
      },
)
const checks = computed(
  () => result.value?.checks ?? (track === 'software' ? [] : verifyLocal(input.value).checks),
)
const passed = computed(() =>
  Boolean(
    result.value?.checks.length && result.value.passedAll !== false && result.value.checks.every((c) => c.ok),
  ),
)
const readyToWrite = computed(
  () => passed.value && !!s3.verifiedAttempt && (!accounting || s3.verifiedAttempt.mode === mode.value),
)
const dockStatus = computed(() => {
  if (error.value) return error.value
  if (passed.value && !readyToWrite.value) return '上次已通过 · 待重新核验'
  if (result.value) {
    const count = checks.value.filter((check) => check.ok).length
    return count + ' / ' + checks.value.length + (passed.value ? ' 核验全绿 · 本序列已消化' : ' 核验通过')
  }
  if (accounting) {
    if (lastAttempt.value) return '已改待验'
    return (
      '借 ¥' +
      total(entries.value, 'dr').toLocaleString() +
      ' · 贷 ¥' +
      total(entries.value, 'cr').toLocaleString()
    )
  }
  return track === 'legal' ? '点击逐条审阅后运行核验' : '先独立判断，再运行核验'
})
function snapshot(checked: boolean): TrialDraft {
  return {
    mode: mode.value,
    entries: entries.value,
    picks: picks.value,
    strategy: strategy.value,
    checked,
    marks: marks.value,
    lastAttempt: lastAttempt.value,
  }
}
function invalidate() {
  if (restoring || learner !== s3.currentLearnerId || track !== s3.activeTrack) return
  result.value = null
  error.value = ''
  s3.saveDraft(track, snapshot(false))
}
watch([entries, marks, picks, strategy, mode, () => s3.accountingSummary, () => s3.legalNotes], invalidate, {
  deep: true,
  flush: 'sync',
})
function switchMode(next: VoucherMode) {
  if (mode.value === next) return
  s3.saveDraft(track, snapshot(!!result.value))
  const draft = s3.accountingDrafts[next]
  tab.value = 'mentor'
  restoring = true
  mode.value = next
  entries.value =
    draft?.entries ??
    (next === 'review'
      ? initialEntries()
      : Array.from({ length: 3 }, () => ({ dir: '', subject: '', amount: null })))
  s3.accountingSummary = draft?.summary ?? ''
  lastAttempt.value = draft?.lastAttempt
  result.value = draft?.checked ? (lastAttempt.value?.result ?? null) : null
  recommended.value = lastAttempt.value?.result.postIndex ?? 0
  unread.value = false
  error.value = ''
  restoring = false
  s3.saveDraft(track, snapshot(!!result.value))
}
async function run() {
  if (readyToWrite.value) {
    await router.push({ name: 'writing' })
    return
  }
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const outcome = track === 'software' ? await sandbox.value!.verify() : await verifyDomain(input.value)
    if (!alive || learner !== s3.currentLearnerId || track !== s3.activeTrack) return
    result.value = { ...outcome, attemptId: createClientId() }
    s3.recordTrial(track, result.value, snapshot(true))
    if (accounting) lastAttempt.value = s3.accountingDrafts[mode.value]?.lastAttempt
    if (!passed.value) {
      recommended.value = outcome.postIndex
      unread.value = !drawer.value
    } else unread.value = false
    if (track === 'legal' && !passed.value) {
      const failedId = outcome.checks.find((c) => !c.ok)?.id
      if (failedId) contract.value?.open(failedId)
    }
    tab.value = 'mentor'
  } catch {
    error.value = '核验暂未完成，请重试。'
  } finally {
    busy.value = false
  }
}
function reset() {
  restoring = true
  s3.resetTrial()
  lastAttempt.value = undefined
  recommended.value = 0
  unread.value = false
  drawer.value = !accounting
  ticket.value = 2
  mode.value = 'review'
  entries.value = initialEntries()
  picks.value = defaultPicks()
  strategy.value = 'naive'
  active.value = ''
  marks.value = {}
  tab.value = 'mentor'
  revision.value++
  restoring = false
  invalidate()
}
</script>
<template>
  <section class="gallery">
    <div class="container trial-container">
      <header class="practice-bar">
        <div class="practice-left">
          <button class="back-link" @click="router.push({ name: 'roadmap' })">‹ 成长地图</button>
          <span class="seq-pill">序列 8 · {{ s3.pathway.sequences[1].name }}</span>
          <h2 class="practice-title">{{ s3.pathway.trialTitle }}</h2>
        </div>
        <button class="btn-secondary" :disabled="busy || connecting" @click="reset">重置</button>
      </header>
      <div class="task-intro exam-brief" role="region" aria-label="实操任务">
        <div class="exam-brief-head">
          <span class="task-badge">实操题目</span>
          <p class="exam-lead">{{ accounting && mode === 'entry' ? TRACKS.accounting.entryIntro : s3.pathway.intro }}</p>
        </div>
        <div v-if="s3.pathway.examBrief" class="exam-brief-grid">
          <div class="exam-brief-item">
            <strong>背景前情</strong>
            <span>{{ s3.pathway.examBrief.background }}</span>
          </div>
          <div class="exam-brief-item">
            <strong>你要做什么</strong>
            <span>{{ s3.pathway.examBrief.task }}</span>
          </div>
          <div class="exam-brief-item">
            <strong>操作步骤</strong>
            <span>{{ s3.pathway.examBrief.steps }}</span>
          </div>
        </div>
      </div>
      <div
        class="workbench-grid"
        :class="{ 'accounting-grid': accounting, 'mentor-hidden': !accounting && !drawer }"
        :inert="busy"
      >
        <DocumentTicketReader
          v-if="accounting"
          ref="reader"
          :key="revision"
          mode="inline"
          :documents="accountingDocuments"
          :initial="2"
          @change="ticket = $event"
        />
        <section class="main-sheet">
          <header v-if="track === 'software'" class="sheet-head">
            <h3>{{ s3.pathway.sheetTitle }}</h3>
          </header>
          <div class="sheet-body">
            <AccountingVoucherSheet
              v-if="track === 'accounting'"
              v-model="entries"
              :key="mode + revision"
              :mode="mode"
              :last-attempt="lastAttempt"
              :passed="readyToWrite"
              @switch="switchMode"
              @locate="(i, field) => reader?.locate(i, field)"
            />
            <LegalContractSheet
              v-else-if="track === 'legal'"
              ref="contract"
              :key="revision"
              :marks="marks"
              @pick="(id, value) => (picks[id] = value)"
              @mark="(id, value) => (marks[id] = value)"
              :picks="picks"
              :result="result"
              @select="active = $event"
            />
            <SoftwareSandboxSheet
              v-else
              ref="sandbox"
              :key="revision"
              v-model="strategy"
              @change="invalidate"
              @connecting="connecting = $event"
            />
            <div v-if="track === 'software'" class="assertion-grid">
              <div
                v-for="check in checks"
                :key="check.id ?? check.label"
                class="assert-item"
                :class="result ? (check.ok ? 'pass' : 'fail') : ''"
              >
                <span class="assert-dot">{{ result ? (check.ok ? '✓' : '!') : '•' }}</span
                >{{ check.label }}
              </div>
            </div>
          </div>
        </section>
        <div
          id="mentor-drawer"
          :class="accounting ? 'mentor-drawer' : 'panel-wrap'"
          v-show="drawer"
          @keydown.esc="drawer && toggleMentor()"
        >
          <button
            ref="drawerClose"
            class="btn-secondary drawer-close"
            @click="toggleMentor"
          >
            收起
          </button>
          <SocraticCompanionPanel
            :key="revision"
            :context-hint="
              accounting ? accountingDocuments[ticket].title : track === 'legal' ? active : '热点缓存过期'
            "
            :visible="drawer"
            v-model="tab"
            :result="result ?? (accounting ? lastAttempt?.result : s3.evidenceByTrack[track]) ?? null"
            :passed="readyToWrite"
          />
        </div>
      </div>
      <div class="post-footer-wrap">
        <PostCards strip excerpt :highlighted="recommended" />
      </div>
    </div>
    <FloatingActionDock
      :busy="busy || connecting"
      :passed="readyToWrite"
      :status="dockStatus"
      @run="run"
      :accounting="accounting"
      :retry="!!lastAttempt"
      :unread="unread"
      :open="drawer"
      @mentor="toggleMentor"
    />
  </section>
</template>
