import type { MentorMessage } from '@/services/domainMentor'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import type { Strategy } from '@/services/singleflightTrial'
import { verifyLocal, type Entry, type TrialResult } from '@/services/domainVerifier'
import { LEGAL_CLAUSES, TRACKS, type CareerTrackKey } from '@/data/pathwayConfig'
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  RUNE_TO_SCENARIO_ID,
  RUNE_XP_MAP,
  SCENARIO_TO_RUNE_ID,
  SYNERGY_PARTNER_MAP,
  type S3JobKey,
} from '@/data/s3SkillTreeConfig'
import { getMyLearningHub, type S3LearningHubResponse } from '@/api/zhihuService'

export { RUNE_TO_SCENARIO_ID, RUNE_XP_MAP, SCENARIO_TO_RUNE_ID, SYNERGY_PARTNER_MAP, type S3JobKey }
export type S3HonestyStatus = 'unverified' | 'independent_verified' | 'guided_completed'
export type S3LabStage = 'intro' | 'warmup' | 'workbench'

export interface S3AssertionItem {
  label: string
  pass: boolean
}

export interface S3ZhidaWarmupTurn {
  question: string
  answer: string
  saved?: boolean
  timestamp?: string
}

export interface S3ExecutionEvidence {
  runNumber: number
  scenarioId: string
  scenarioTitle: string
  passedAll: boolean
  metricBeforeLabel: string
  metricBeforeValue: string
  metricAfterValue: string
  latencyBefore: string
  latencyAfter: string
  assertions: S3AssertionItem[]
  stdout: string
  stderr: string
  timestamp: string
  workspaceRunId: string | null
  practiceRunId: string | null
  zhihuSourceTitle: string
  zhihuSourceUrl: string
}

const STORAGE_PREFIX = 'zhixing.s3.journey.v3.'

type TrackMap<T> = Record<CareerTrackKey, T>
type Digestion = 0 | 45 | 100

function trackMap<T>(initial: T): TrackMap<T> {
  return { accounting: initial, legal: initial, software: initial }
}

export type VoucherMode = 'review' | 'entry'
export interface VoucherAttempt {
  summary: string
  entries: Entry[]
  result: TrialResult
  correction?: string
}
export interface VerifiedAttempt {
  evidenceId: string
  track: CareerTrackKey
  mode: string
  environment: string
  checks: TrialResult['checks']
  firstError: string
  honestyStatus: Exclude<S3HonestyStatus, 'unverified'>
  practiceRunId?: string
  voucher?: { summary: string; entries: Entry[]; attempts: number }
  clauses?: Array<{ id: string; decision: string; text: string; note: string }>
}
export interface ReviewDoc {
  evidenceId: string
  markdown: string
  revision: number
  reviewedRevision: number | null
}

function freezeEvidence<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeEvidence(child)
    Object.freeze(value)
  }
  return value
}

export interface TrialDraft {
  marks?: Record<string, string>
  summary?: string
  lastAttempt?: VoucherAttempt
  mode?: VoucherMode
  entries: Entry[]
  picks: Record<string, string>
  strategy: Strategy
  checked: boolean
}

function conversations(saved?: TrackMap<MentorMessage[]>): TrackMap<MentorMessage[]> {
  const result: TrackMap<MentorMessage[]> = { accounting: [], legal: [], software: [] }
  for (const key of Object.keys(result) as CareerTrackKey[]) {
    if (Array.isArray(saved?.[key]))
      result[key] = saved[key].map((m) =>
        m.status === 'sending' ? { ...m, status: 'error', text: '回复中断' } : m,
      )
  }
  return result
}
interface PersistedS3State {
  messagesByTrack: TrackMap<MentorMessage[]>
  accountingDrafts: Partial<Record<VoucherMode, TrialDraft>>
  verifiedAttemptByTrack: TrackMap<VerifiedAttempt | null>
  reviewDocByTrack: TrackMap<ReviewDoc | null>
  verifiedVoucher: { summary: string; entries: Entry[] } | null
  legalNotes: Record<string, string>
  accountingAttempts: number
  accountingSummary: string
  draftsByTrack: TrackMap<TrialDraft | null>
  evidenceByTrack: TrackMap<TrialResult | null>
  activeTrack: CareerTrackKey
  digestionByTrack: TrackMap<Digestion>
  spoilerBlockedByTrack: TrackMap<boolean>
  detourByTrack: TrackMap<string>

  activeScenarioId: string
  labStage: S3LabStage
  honestyStatus: S3HonestyStatus
  usedReferenceSolution: boolean
  runs: S3ExecutionEvidence[]
  lastPracticeRunId: string | null
  lastWorkspaceRunId: string | null
  activeJob: S3JobKey
  recommendedRuneId: string | null
  verifiedRunes: string[]
  guidedRunes: string[]
  mockLitRunes: string[]
  scenarioRuneOverrides: Record<string, string>
  reflections: Array<{ scenarioId: string; content: string; timestamp: string }>
  zhidaWarmupTurns: S3ZhidaWarmupTurn[]
}

function storageKeyFor(learnerId: string): string {
  return `${STORAGE_PREFIX}${learnerId || 'anonymous'}`
}

function loadPersisted(learnerId: string): Partial<PersistedS3State> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(storageKeyFor(learnerId))
    if (!raw) return {}
    const data = JSON.parse(raw) as Partial<PersistedS3State>
    // Upgrade earlier Singleflight runs using their recorded verifier output.
    if (data && !data.digestionByTrack && Array.isArray(data.runs)) {
      const history = data.runs.filter((run) => run.scenarioId === TRACKS.software.scenarioId)
      const last = history.at(-1)
      if (last) {
        const firstFailure = history.find((run) => !run.passedAll)
        const failure = firstFailure?.assertions.find((item) => !item.pass)?.label
        data.detourByTrack = { ...trackMap(''), software: failure ?? '' }
        data.digestionByTrack = { ...trackMap<Digestion>(0), software: last.passedAll ? 100 : 45 }
        data.evidenceByTrack = {
          ...trackMap<TrialResult | null>(null),
          software: {
            checks: last.assertions.map((item) => ({ label: item.label, ok: item.pass })),
            consequence: last.passedAll ? '' : (failure ?? '沙箱核验未通过'),
            practiceRunId: last.practiceRunId ?? undefined,
            hint: '',
            postIndex: 0,
          },
        }
      }
    }
    // Older versions recorded a refused spoiler request, before the reference reader existed.
    if (data && data.accountingAttempts === undefined) {
      data.spoilerBlockedByTrack = { ...trackMap(false), software: data.honestyStatus === 'guided_completed' }
    }
    if (data?.evidenceByTrack?.accounting?.checks.length === 4) {
      data.evidenceByTrack.accounting = null
      if (data.digestionByTrack) data.digestionByTrack.accounting = 0
      if (data.draftsByTrack?.accounting) data.draftsByTrack.accounting.checked = false
    }
    const legacy = data?.draftsByTrack?.accounting
    if (legacy && !data.accountingDrafts) {
      const mode = legacy.mode ?? 'review'
      legacy.summary = data.accountingSummary ?? ''
      const result = data.evidenceByTrack?.accounting
      if (legacy.checked && result) {
        const ids = ['balance', 'summary', 'benefit', 'stock', 'tax']
        result.checks.forEach((c, i) => (c.id ??= ids[i]))
        legacy.lastAttempt = {
          summary: legacy.summary,
          entries: legacy.entries.map((row) => ({ ...row })),
          result,
        }
      }
      data.accountingDrafts = { [mode]: legacy }
    }
    for (const snapshot of Object.values(data?.verifiedAttemptByTrack ?? {})) freezeEvidence(snapshot)
    return data ?? {}
  } catch {
    return {}
  }
}

export const useS3JourneyStore = defineStore('s3Journey', () => {
  const currentLearnerId = ref<string>(
    typeof window !== 'undefined'
      ? window.localStorage.getItem('zhixing.learner.id') || 'anonymous'
      : 'anonymous',
  )
  const initial = loadPersisted(currentLearnerId.value)

  const messagesByTrack = ref(conversations(initial.messagesByTrack))
  const accountingDrafts = ref<PersistedS3State['accountingDrafts']>(initial.accountingDrafts ?? {})
  const verifiedAttemptByTrack = ref({
    ...trackMap<VerifiedAttempt | null>(null),
    ...initial.verifiedAttemptByTrack,
  })
  const reviewDocByTrack = ref({ ...trackMap<ReviewDoc | null>(null), ...initial.reviewDocByTrack })
  const accountingSummary = ref<string>(initial.accountingSummary ?? '')
  const accountingAttempts = ref<number>(initial.accountingAttempts ?? 0)
  const legalNotes = ref<Record<string, string>>(initial.legalNotes ?? {})
  const verifiedVoucher = ref<{ summary: string; entries: Entry[] } | null>(initial.verifiedVoucher ?? null)
  const draftsByTrack = ref({ ...trackMap<TrialDraft | null>(null), ...initial.draftsByTrack })
  const evidenceByTrack = ref({ ...trackMap<TrialResult | null>(null), ...initial.evidenceByTrack })
  const activeTrack = ref<CareerTrackKey>(initial.activeTrack ?? 'software')
  const pathway = computed(() => TRACKS[activeTrack.value])
  const digestionByTrack = ref({ ...trackMap<Digestion>(0), ...initial.digestionByTrack })
  const spoilerBlockedByTrack = ref({ ...trackMap(false), ...initial.spoilerBlockedByTrack })
  const detourByTrack = ref({ ...trackMap(''), ...initial.detourByTrack })

  function selectTrack(track: CareerTrackKey) {
    activeTrack.value = track
    if (track === 'software') activeJob.value = 'software'
    persist()
  }

  const verifiedAttempt = computed(() => {
    const track = activeTrack.value
    const item = verifiedAttemptByTrack.value[track]
    if (
      !item?.evidenceId ||
      item.track !== track ||
      !item.mode ||
      !item.environment ||
      !['independent_verified', 'guided_completed'].includes(item.honestyStatus) ||
      !Array.isArray(item.checks) ||
      !item.checks.length ||
      !item.checks.every((c) => c?.ok === true)
    )
      return null
    if (
      track === 'accounting' &&
      (!['entry', 'review'].includes(item.mode) ||
        typeof item.voucher?.summary !== 'string' ||
        !item.voucher.summary.trim() ||
        item.checks.length !== 5 ||
        !Array.isArray(item.voucher.entries) ||
        !item.voucher.entries.every((row) => typeof row?.subject === 'string') ||
        !verifyLocal({ scenarioId: 'scenario-acc-vat-transfer', ...item.voucher }).passedAll)
    )
      return null
    if (
      track === 'legal' &&
      (!Array.isArray(item.clauses) ||
        item.checks.length !== 4 ||
        !LEGAL_CLAUSES.every(
          (c, i) => item.clauses?.[i]?.id === c.id && item.clauses[i].decision === c.correct,
        ))
    )
      return null
    if (
      track === 'software' &&
      !item.practiceRunId &&
      (item.mode !== 'singleflight' || item.checks.length !== 4)
    )
      return null
    return item
  })
  const reviewDoc = computed(() => {
    const doc = reviewDocByTrack.value[activeTrack.value]
    return doc && verifiedAttempt.value && doc.evidenceId === verifiedAttempt.value.evidenceId ? doc : null
  })
  const canExport = computed(() => {
    const doc = reviewDoc.value
    return (
      typeof doc?.markdown === 'string' &&
      !!doc.markdown.trim() &&
      doc.revision > 0 &&
      doc.reviewedRevision === doc.revision
    )
  })
  function saveReview(markdown: string) {
    const item = verifiedAttempt.value
    if (!item || markdown === reviewDoc.value?.markdown) return
    reviewDocByTrack.value[item.track] = {
      evidenceId: item.evidenceId,
      markdown,
      revision: (reviewDoc.value?.revision ?? 0) + 1,
      reviewedRevision: null,
    }
    persist()
  }
  function confirmReview() {
    const doc = reviewDoc.value
    if (!doc?.markdown.trim()) return
    doc.reviewedRevision = doc.revision
    persist()
  }

  function setDraft(track: CareerTrackKey, draft: TrialDraft) {
    if (track === 'accounting') {
      draft.summary = accountingSummary.value
      accountingDrafts.value[draft.mode ?? 'review'] = draft
    }
    draftsByTrack.value[track] = draft
  }
  function saveDraft(track: CareerTrackKey, draft: TrialDraft) {
    setDraft(track, draft)
    persist()
  }

  function recordTrial(track: CareerTrackKey, evidence: TrialResult, draft: TrialDraft) {
    const passed =
      evidence.passedAll !== false && evidence.checks.length > 0 && evidence.checks.every((check) => check.ok)
    if (track === 'accounting') {
      accountingAttempts.value++
      const voucher = { summary: accountingSummary.value, entries: draft.entries.map((row) => ({ ...row })) }
      const prior = accountingDrafts.value[draft.mode ?? 'review']?.lastAttempt
      const changedTax = prior?.entries.some((row) => row.subject.includes('销项税额'))
      draft.lastAttempt = {
        ...voucher,
        result: evidence,
        correction: passed && changedTax ? '销项税额 → 进项税额转出' : undefined,
      }
      verifiedVoucher.value = passed ? voucher : null
    }
    setDraft(track, draft)
    evidenceByTrack.value[track] = evidence
    digestionByTrack.value[track] = passed ? 100 : 45
    if (!passed && !detourByTrack.value[track])
      detourByTrack.value[track] = evidence.detourSummary || evidence.consequence
    const doc = reviewDocByTrack.value[track]
    if (doc) doc.reviewedRevision = null
    verifiedAttemptByTrack.value[track] = passed
      ? freezeEvidence<VerifiedAttempt>({
          evidenceId:
            crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
          track,
          mode:
            track === 'accounting'
              ? (draft.mode ?? 'review')
              : track === 'legal'
                ? 'audit'
                : evidence.practiceRunId
                  ? 'python'
                  : draft.strategy,
          environment:
            evidence.environment ??
            (evidence.practiceRunId ? 'Python 沙箱' : track === 'software' ? '本地策略演练' : '规则核验'),
          practiceRunId: evidence.practiceRunId,
          checks: evidence.checks.map((c) => ({ ...c })),
          firstError: detourByTrack.value[track],
          honestyStatus:
            spoilerBlockedByTrack.value[track] || (track === 'software' && usedReferenceSolution.value)
              ? 'guided_completed'
              : 'independent_verified',
          voucher:
            track === 'accounting'
              ? {
                  summary: accountingSummary.value,
                  entries: draft.entries.map((row) => ({ ...row })),
                  attempts: accountingAttempts.value,
                }
              : undefined,
          clauses:
            track === 'legal'
              ? LEGAL_CLAUSES.map((c) => ({
                  id: c.id,
                  decision: draft.picks[c.id],
                  text: draft.picks[c.id] === 'keep' ? c.original : c.fixedText,
                  note: legalNotes.value[c.id] ?? '',
                }))
              : undefined,
        })
      : null
    persist()
  }

  function blockSpoiler() {
    spoilerBlockedByTrack.value[activeTrack.value] = true
    persist()
  }

  function resetTrial() {
    messagesByTrack.value[activeTrack.value] = []
    verifiedAttemptByTrack.value[activeTrack.value] = null
    reviewDocByTrack.value[activeTrack.value] = null
    if (activeTrack.value === 'accounting') accountingDrafts.value = {}
    if (activeTrack.value === 'accounting') {
      accountingSummary.value = ''
      accountingAttempts.value = 0
      verifiedVoucher.value = null
    }
    if (activeTrack.value === 'legal') legalNotes.value = {}
    draftsByTrack.value[activeTrack.value] = null
    evidenceByTrack.value[activeTrack.value] = null
    digestionByTrack.value[activeTrack.value] = 0
    detourByTrack.value[activeTrack.value] = ''
    spoilerBlockedByTrack.value[activeTrack.value] = false
    persist()
  }

  const activeScenarioId = ref<string>(initial.activeScenarioId ?? 'scenario-a-singleflight')
  const labStage = ref<S3LabStage>(initial.labStage ?? 'intro')
  const honestyStatus = ref<S3HonestyStatus>(initial.honestyStatus ?? 'unverified')
  const usedReferenceSolution = ref<boolean>(initial.usedReferenceSolution ?? false)
  const runs = ref<S3ExecutionEvidence[]>(Array.isArray(initial.runs) ? initial.runs : [])
  const lastPracticeRunId = ref<string | null>(initial.lastPracticeRunId ?? null)
  const lastWorkspaceRunId = ref<string | null>(initial.lastWorkspaceRunId ?? null)
  const activeJob = ref<S3JobKey>(initial.activeJob ?? 'software')
  const recommendedRuneId = ref<string | null>(initial.recommendedRuneId ?? null)
  const verifiedRunes = ref<string[]>(Array.isArray(initial.verifiedRunes) ? initial.verifiedRunes : [])
  const guidedRunes = ref<string[]>(Array.isArray(initial.guidedRunes) ? initial.guidedRunes : [])
  const mockLitRunes = ref<string[]>(Array.isArray(initial.mockLitRunes) ? initial.mockLitRunes : [])
  const scenarioRuneOverrides = ref<Record<string, string>>(
    initial.scenarioRuneOverrides && typeof initial.scenarioRuneOverrides === 'object'
      ? initial.scenarioRuneOverrides
      : {},
  )
  const reflections = ref<Array<{ scenarioId: string; content: string; timestamp: string }>>(
    Array.isArray(initial.reflections) ? initial.reflections : [],
  )
  const zhidaWarmupTurns = ref<S3ZhidaWarmupTurn[]>(
    Array.isArray(initial.zhidaWarmupTurns) ? initial.zhidaWarmupTurns : [],
  )
  const hubData = ref<S3LearningHubResponse | null>(null)
  const hubLoading = ref(false)

  function applyPersisted(data: Partial<PersistedS3State>) {
    messagesByTrack.value = conversations(data.messagesByTrack)
    accountingDrafts.value = data.accountingDrafts ?? {}
    verifiedAttemptByTrack.value = {
      ...trackMap<VerifiedAttempt | null>(null),
      ...data.verifiedAttemptByTrack,
    }
    reviewDocByTrack.value = { ...trackMap<ReviewDoc | null>(null), ...data.reviewDocByTrack }
    accountingSummary.value = data.accountingSummary ?? ''
    accountingAttempts.value = data.accountingAttempts ?? 0
    legalNotes.value = data.legalNotes ?? {}
    verifiedVoucher.value = data.verifiedVoucher ?? null
    draftsByTrack.value = { ...trackMap<TrialDraft | null>(null), ...data.draftsByTrack }
    evidenceByTrack.value = { ...trackMap<TrialResult | null>(null), ...data.evidenceByTrack }
    activeTrack.value = data.activeTrack ?? 'software'
    digestionByTrack.value = { ...trackMap<Digestion>(0), ...data.digestionByTrack }
    spoilerBlockedByTrack.value = { ...trackMap(false), ...data.spoilerBlockedByTrack }
    detourByTrack.value = { ...trackMap(''), ...data.detourByTrack }
    activeScenarioId.value = data.activeScenarioId ?? 'scenario-a-singleflight'
    labStage.value = data.labStage ?? 'intro'
    honestyStatus.value = data.honestyStatus ?? 'unverified'
    usedReferenceSolution.value = data.usedReferenceSolution ?? false
    runs.value = Array.isArray(data.runs) ? data.runs : []
    lastPracticeRunId.value = data.lastPracticeRunId ?? null
    lastWorkspaceRunId.value = data.lastWorkspaceRunId ?? null
    activeJob.value = data.activeJob ?? 'software'
    recommendedRuneId.value = data.recommendedRuneId ?? null
    verifiedRunes.value = Array.isArray(data.verifiedRunes) ? data.verifiedRunes : []
    guidedRunes.value = Array.isArray(data.guidedRunes) ? data.guidedRunes : []
    mockLitRunes.value = Array.isArray(data.mockLitRunes) ? data.mockLitRunes : []
    scenarioRuneOverrides.value =
      data.scenarioRuneOverrides && typeof data.scenarioRuneOverrides === 'object'
        ? data.scenarioRuneOverrides
        : {}
    reflections.value = Array.isArray(data.reflections) ? data.reflections : []
    zhidaWarmupTurns.value = Array.isArray(data.zhidaWarmupTurns) ? data.zhidaWarmupTurns : []
  }

  function persist() {
    if (typeof window === 'undefined') return
    try {
      const snapshot: PersistedS3State = {
        messagesByTrack: messagesByTrack.value,
        accountingDrafts: accountingDrafts.value,
        verifiedAttemptByTrack: verifiedAttemptByTrack.value,
        reviewDocByTrack: reviewDocByTrack.value,
        accountingSummary: accountingSummary.value,
        accountingAttempts: accountingAttempts.value,
        legalNotes: legalNotes.value,
        verifiedVoucher: verifiedVoucher.value,
        activeScenarioId: activeScenarioId.value,
        labStage: labStage.value,
        honestyStatus: honestyStatus.value,
        usedReferenceSolution: usedReferenceSolution.value,
        runs: runs.value.slice(-20),
        lastPracticeRunId: lastPracticeRunId.value,
        lastWorkspaceRunId: lastWorkspaceRunId.value,
        activeJob: activeJob.value,
        draftsByTrack: draftsByTrack.value,
        evidenceByTrack: evidenceByTrack.value,
        activeTrack: activeTrack.value,
        digestionByTrack: digestionByTrack.value,
        spoilerBlockedByTrack: spoilerBlockedByTrack.value,
        detourByTrack: detourByTrack.value,
        recommendedRuneId: recommendedRuneId.value,
        verifiedRunes: verifiedRunes.value,
        guidedRunes: guidedRunes.value,
        mockLitRunes: mockLitRunes.value,
        scenarioRuneOverrides: scenarioRuneOverrides.value,
        reflections: reflections.value.slice(-15),
        zhidaWarmupTurns: zhidaWarmupTurns.value.slice(-12),
      }
      window.localStorage.setItem(storageKeyFor(currentLearnerId.value), JSON.stringify(snapshot))
    } catch {
      // ignore storage quota failures
    }
  }

  async function hydrateFromHub() {
    if (isOfflineDemoMode()) return
    const learner = currentLearnerId.value
    hubLoading.value = true
    try {
      const data = await getMyLearningHub()
      if (currentLearnerId.value !== learner) return
      hubData.value = data
      if (data.profile) {
        const role = data.profile.targetRole
        if (role === 'software' || role === 'ai' || role === 'embedded') {
          activeJob.value = role
        }
        if (data.profile.recommendedRunes?.length && !recommendedRuneId.value) {
          recommendedRuneId.value = data.profile.recommendedRunes[0] ?? null
        }
        persist()
      }
    } catch {
      // non-fatal when offline or unauthenticated
    } finally {
      hubLoading.value = false
    }
  }

  function switchLearner(nextLearnerId: string) {
    if (!nextLearnerId) return
    const changed = currentLearnerId.value !== nextLearnerId
    currentLearnerId.value = nextLearnerId
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('zhixing.learner.id', nextLearnerId)
      } catch {
        // ignore
      }
    }
    if (changed) {
      hubData.value = null
      applyPersisted(loadPersisted(nextLearnerId))
    }
    void hydrateFromHub()
  }

  const totalEarnedExp = computed(() => {
    const lit = new Set<string>([...verifiedRunes.value, ...guidedRunes.value, ...mockLitRunes.value])
    let sum = 0
    for (const id of lit) sum += RUNE_XP_MAP[id] ?? 120
    return sum
  })

  const honestyLabel = computed(() => {
    if (honestyStatus.value === 'independent_verified') return '状态：独立验证通关 ✓'
    if (honestyStatus.value === 'guided_completed') return '状态：引导完成通关'
    return '状态：尚未验证'
  })

  function setActiveScenario(scenarioId: string) {
    activeScenarioId.value = scenarioId
    persist()
  }

  function setLabStage(stage: S3LabStage) {
    labStage.value = stage
    persist()
  }

  function selectScenarioAndEnterWorkbench(scenarioId: string) {
    activeScenarioId.value = scenarioId
    labStage.value = 'workbench'
    persist()
  }

  function addZhidaWarmupTurn(turn: S3ZhidaWarmupTurn) {
    zhidaWarmupTurns.value = [
      ...zhidaWarmupTurns.value,
      {
        ...turn,
        timestamp: turn.timestamp ?? new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      },
    ].slice(-12)
    persist()
  }

  function markZhidaWarmupTurnSaved(index: number) {
    const next = [...zhidaWarmupTurns.value]
    if (next[index]) {
      next[index] = { ...next[index], saved: true }
      zhidaWarmupTurns.value = next
      persist()
    }
  }

  function clearZhidaWarmupTurns() {
    zhidaWarmupTurns.value = []
    persist()
  }

  function setActiveJob(job: S3JobKey) {
    activeTrack.value = 'software'
    activeJob.value = job
    persist()
  }

  function setRecommendedRune(runeId: string | null) {
    recommendedRuneId.value = runeId
    persist()
  }

  function registerScenarioRune(scenarioId: string, runeId: string) {
    if (!scenarioId || !runeId) return
    scenarioRuneOverrides.value = {
      ...scenarioRuneOverrides.value,
      [scenarioId]: runeId,
    }
    persist()
  }

  function markUsedReferenceSolution() {
    usedReferenceSolution.value = true
    persist()
  }

  function resolveScenarioRuneId(scenarioId: string): string | undefined {
    if (scenarioRuneOverrides.value[scenarioId]) {
      return scenarioRuneOverrides.value[scenarioId]
    }
    if (scenarioId === 'case-linux-perf') {
      return activeJob.value === 'embedded' ? 'EM7' : 'SW7'
    }
    return SCENARIO_TO_RUNE_ID[scenarioId]
  }

  function recordRun(input: Omit<S3ExecutionEvidence, 'runNumber' | 'timestamp'> & { timestamp?: string }) {
    const entry: S3ExecutionEvidence = {
      ...input,
      runNumber: runs.value.length + 1,
      timestamp: input.timestamp ?? new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    }
    runs.value = [...runs.value, entry]
    if (input.practiceRunId) {
      lastPracticeRunId.value = input.practiceRunId
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('zhixing.active.practice.id', input.practiceRunId)
          window.localStorage.setItem('zhixing.last.practice.id', input.practiceRunId)
        } catch {
          // ignore
        }
      }
    }
    if (input.workspaceRunId) lastWorkspaceRunId.value = input.workspaceRunId

    if (input.passedAll) {
      const guided =
        usedReferenceSolution.value ||
        (input.scenarioId === TRACKS.software.scenarioId && spoilerBlockedByTrack.value.software)
      honestyStatus.value = guided ? 'guided_completed' : 'independent_verified'
      const runeId = resolveScenarioRuneId(input.scenarioId)
      if (runeId) {
        if (guided) {
          if (!verifiedRunes.value.includes(runeId) && !guidedRunes.value.includes(runeId)) {
            guidedRunes.value = [...guidedRunes.value, runeId]
          }
        } else {
          if (!verifiedRunes.value.includes(runeId)) {
            verifiedRunes.value = [...verifiedRunes.value, runeId]
          }
          guidedRunes.value = guidedRunes.value.filter((id) => id !== runeId)
        }
      }
    }
    persist()
    return entry
  }

  function toggleMockRune(runeId: string) {
    if (mockLitRunes.value.includes(runeId)) {
      mockLitRunes.value = mockLitRunes.value.filter((id) => id !== runeId)
    } else {
      mockLitRunes.value = [...mockLitRunes.value, runeId]
    }
    persist()
  }

  function addReflection(scenarioId: string, content: string) {
    const trimmed = content.trim()
    if (!trimmed) return
    reflections.value = [
      ...reflections.value,
      { scenarioId, content: trimmed, timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }) },
    ]
    persist()
  }

  function resetJourney() {
    messagesByTrack.value = conversations()
    accountingDrafts.value = {}
    verifiedAttemptByTrack.value = trackMap<VerifiedAttempt | null>(null)
    reviewDocByTrack.value = trackMap<ReviewDoc | null>(null)
    verifiedVoucher.value = null
    legalNotes.value = {}
    accountingAttempts.value = 0
    accountingSummary.value = ''
    draftsByTrack.value = trackMap<TrialDraft | null>(null)
    evidenceByTrack.value = trackMap<TrialResult | null>(null)
    digestionByTrack.value = trackMap<Digestion>(0)
    spoilerBlockedByTrack.value = trackMap(false)
    detourByTrack.value = trackMap('')
    activeScenarioId.value = 'scenario-a-singleflight'
    labStage.value = 'intro'
    honestyStatus.value = 'unverified'
    usedReferenceSolution.value = false
    runs.value = []
    lastPracticeRunId.value = null
    lastWorkspaceRunId.value = null
    verifiedRunes.value = []
    guidedRunes.value = []
    mockLitRunes.value = []
    scenarioRuneOverrides.value = {}
    recommendedRuneId.value = null
    reflections.value = []
    zhidaWarmupTurns.value = []
    persist()
  }

  return {
    messagesByTrack,
    persist,
    accountingDrafts,
    verifiedAttemptByTrack,
    reviewDocByTrack,
    verifiedAttempt,
    reviewDoc,
    saveReview,
    confirmReview,
    canExport,
    accountingSummary,
    accountingAttempts,
    legalNotes,
    verifiedVoucher,
    draftsByTrack,
    saveDraft,
    evidenceByTrack,
    pathway,
    activeTrack,
    digestionByTrack,
    spoilerBlockedByTrack,
    detourByTrack,
    selectTrack,
    recordTrial,
    blockSpoiler,
    resetTrial,
    currentLearnerId,
    activeScenarioId,
    labStage,
    honestyStatus,
    usedReferenceSolution,
    runs,
    lastPracticeRunId,
    lastWorkspaceRunId,
    activeJob,
    recommendedRuneId,
    verifiedRunes,
    guidedRunes,
    mockLitRunes,
    scenarioRuneOverrides,
    reflections,
    zhidaWarmupTurns,
    hubData,
    hubLoading,
    totalEarnedExp,
    honestyLabel,
    switchLearner,
    hydrateFromHub,
    setActiveScenario,
    setLabStage,
    selectScenarioAndEnterWorkbench,
    addZhidaWarmupTurn,
    markZhidaWarmupTurnSaved,
    clearZhidaWarmupTurns,
    setActiveJob,
    setRecommendedRune,
    registerScenarioRune,
    markUsedReferenceSolution,
    recordRun,
    toggleMockRune,
    addReflection,
    resetJourney,
  }
})
