<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useS3JourneyStore, type TrialDraft } from '@/stores/s3Journey'
import { LEGAL_CLAUSES } from '@/data/pathwayConfig'
import {
  total,
  initialEntries,
  verifyDomain,
  verifyLocal,
  type DomainInput,
  type TrialResult,
} from '@/services/domainVerifier'
import type { Strategy } from '@/services/singleflightTrial'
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
const evidence = s3.evidenceByTrack[track]
const result = ref<TrialResult | null>(saved?.checked && !evidence?.practiceRunId ? evidence : null)
const active = ref(0)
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
    ? { scenarioId: 'scenario-leg-labor-audit', picks: picks.value, notes: s3.legalNotes }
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
const passed = computed(() => Boolean(result.value?.checks.length && result.value.checks.every((c) => c.ok)))
const dockStatus = computed(() => {
  if (error.value) return error.value
  if (result.value) {
    const count = checks.value.filter((check) => check.ok).length
    return count + ' / ' + checks.value.length + (passed.value ? ' 核验全绿 · 本序列已消化' : ' 核验通过')
  }
  if (track === 'accounting') {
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
  return { mode: mode.value, entries: entries.value, picks: picks.value, strategy: strategy.value, checked }
}
function invalidate() {
  if (learner !== s3.currentLearnerId || track !== s3.activeTrack) return
  result.value = null
  error.value = ''
  s3.saveDraft(track, snapshot(false))
}
watch([entries, picks, strategy, mode, () => s3.accountingSummary, () => s3.legalNotes], invalidate, {
  deep: true,
  flush: 'sync',
})
async function run() {
  if (passed.value) {
    await router.push({ name: 'writing' })
    return
  }
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const outcome = track === 'software' ? await sandbox.value!.verify() : await verifyDomain(input.value)
    if (!alive || learner !== s3.currentLearnerId || track !== s3.activeTrack) return
    result.value = outcome
    s3.recordTrial(track, outcome, snapshot(true))
    if (track === 'legal' && !passed.value) {
      active.value = outcome.checks.findIndex((check) => !check.ok)
      void nextTick(() => document.getElementById('contract-clause-' + active.value)?.focus())
    }
    tab.value = 'mentor'
  } catch {
    error.value = '核验暂未完成，请重试。'
  } finally {
    busy.value = false
  }
}
function reset() {
  s3.resetTrial()
  mode.value = 'review'
  entries.value = initialEntries()
  picks.value = defaultPicks()
  strategy.value = 'naive'
  active.value = 0
  tab.value = 'mentor'
  revision.value++
  invalidate()
}
function pickClause(value: string) {
  picks.value[LEGAL_CLAUSES[active.value].id] = value
  active.value = Math.min(active.value + 1, LEGAL_CLAUSES.length - 1)
}
function selectClause(index: number) {
  active.value = index
  tab.value = 'clause'
}
</script>
<template>
  <section class="gallery">
    <div class="container">
      <header class="practice-bar">
        <div class="practice-left">
          <button class="back-link" @click="router.push({ name: 'roadmap' })">‹ 成长地图</button>
          <span class="seq-pill">序列 8 · {{ s3.pathway.sequences[1].name }}</span>
          <h2 class="practice-title">{{ s3.pathway.trialTitle }}</h2>
        </div>
        <button class="btn-secondary" :disabled="busy || connecting" @click="reset">重置</button>
      </header>
      <div class="workbench-grid" :inert="busy">
        <section class="main-sheet">
          <header class="sheet-head">
            <h3>{{ s3.pathway.sheetTitle }}</h3>
          </header>
          <div class="sheet-body">
            <AccountingVoucherSheet
              v-if="track === 'accounting'"
              v-model="entries"
              v-model:mode="mode"
              :result="result"
            />
            <LegalContractSheet
              v-else-if="track === 'legal'"
              :active="active"
              :picks="picks"
              :result="result"
              @select="selectClause"
            />
            <SoftwareSandboxSheet
              v-else
              ref="sandbox"
              :key="revision"
              v-model="strategy"
              @change="invalidate"
              @connecting="connecting = $event"
            />
            <div class="assertion-grid">
              <div
                v-for="check in checks"
                :key="check.label"
                class="assert-item"
                :class="result ? (check.ok ? 'pass' : 'fail') : ''"
              >
                <span class="assert-dot">{{ result ? (check.ok ? '✓' : '!') : '•' }}</span
                >{{ check.label }}
              </div>
            </div>
          </div>
        </section>
        <SocraticCompanionPanel
          v-model="tab"
          :active="active"
          :picks="picks"
          :result="result"
          :passed="passed"
          @pick="pickClause"
        />
      </div>
    </div>
    <FloatingActionDock
      :busy="busy || connecting"
      :passed="passed"
      :status="dockStatus"
      @run="run"
      @posts="tab = 'posts'"
    />
  </section>
</template>
