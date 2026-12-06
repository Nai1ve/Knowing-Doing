import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  RUNE_TO_SCENARIO_ID,
  RUNE_XP_MAP,
  SCENARIO_TO_RUNE_ID,
  SYNERGY_PARTNER_MAP,
  type S3JobKey,
} from '@/data/s3SkillTreeConfig'

export { RUNE_TO_SCENARIO_ID, RUNE_XP_MAP, SCENARIO_TO_RUNE_ID, SYNERGY_PARTNER_MAP, type S3JobKey }
export type S3HonestyStatus = 'unverified' | 'independent_verified' | 'guided_completed'
export type S3LabStage = 'intro' | 'workbench'

export interface S3AssertionItem {
  label: string
  pass: boolean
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

const STORAGE_KEY = 'zhixing.s3.journey.v2'

interface PersistedS3State {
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
}

function loadPersisted(): Partial<PersistedS3State> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Partial<PersistedS3State>
  } catch {
    return {}
  }
}

export const useS3JourneyStore = defineStore('s3Journey', () => {
  const initial = loadPersisted()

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

  function persist() {
    if (typeof window === 'undefined') return
    try {
      const snapshot: PersistedS3State = {
        activeScenarioId: activeScenarioId.value,
        labStage: labStage.value,
        honestyStatus: honestyStatus.value,
        usedReferenceSolution: usedReferenceSolution.value,
        runs: runs.value.slice(-20),
        lastPracticeRunId: lastPracticeRunId.value,
        lastWorkspaceRunId: lastWorkspaceRunId.value,
        activeJob: activeJob.value,
        recommendedRuneId: recommendedRuneId.value,
        verifiedRunes: verifiedRunes.value,
        guidedRunes: guidedRunes.value,
        mockLitRunes: mockLitRunes.value,
        scenarioRuneOverrides: scenarioRuneOverrides.value,
        reflections: reflections.value.slice(-15),
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
    } catch {
      // ignore storage quota failures
    }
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

  function setActiveJob(job: S3JobKey) {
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
      const guided = usedReferenceSolution.value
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
    persist()
  }

  return {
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
    totalEarnedExp,
    honestyLabel,
    setActiveScenario,
    setLabStage,
    selectScenarioAndEnterWorkbench,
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
