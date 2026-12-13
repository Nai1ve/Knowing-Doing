// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { initialEntries, verifyLocal } from '@/services/domainVerifier'
import { ACCOUNTING_SUBJECTS } from '@/data/pathwayConfig'
import { useS3JourneyStore } from './s3Journey'

describe('useS3JourneyStore', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  it('migrates v3 voucher entries and attaches ids without fabricating a verified attempt', () => {
    const entries = initialEntries()
    const result = verifyLocal({ scenarioId: 'scenario-acc-vat-transfer', entries, summary: '旧摘要' })
    result.checks.forEach((c) => delete c.id)
    localStorage.setItem(
      'zhixing.s3.journey.v3.anonymous',
      JSON.stringify({
        activeTrack: 'accounting',
        accountingSummary: '旧摘要',
        draftsByTrack: { accounting: { entries, mode: 'entry', checked: true } },
        evidenceByTrack: { accounting: result },
      }),
    )
    const s = useS3JourneyStore()
    expect(s.accountingDrafts.entry?.summary).toBe('旧摘要')
    expect(s.accountingDrafts.entry?.lastAttempt?.result.checks.map((c) => c.id)).toEqual([
      'balance',
      'summary',
      'benefit',
      'stock',
      'tax',
    ])
    expect(s.verifiedAttempt).toBeNull()
    expect(s.canExport).toBe(false)
  })

  it('binds the reviewed revision to frozen evidence across edits, tracks and a new verification', () => {
    const s = useS3JourneyStore()
    s.selectTrack('accounting')
    s.accountingSummary = '原始摘要'
    const entries = initialEntries()
    entries[2].subject = ACCOUNTING_SUBJECTS[5]
    const run = () =>
      s.recordTrial(
        'accounting',
        verifyLocal({ scenarioId: 'scenario-acc-vat-transfer', entries, summary: s.accountingSummary }),
        {
          mode: 'review',
          entries,
          checked: true,
          picks: {},
          strategy: 'naive',
        },
      )
    run()
    const id = s.verifiedAttempt?.evidenceId
    s.saveReview('正文')
    s.confirmReview()
    expect(s.canExport).toBe(true)
    s.accountingSummary = '另一次摘要'
    entries[0].amount = 1
    expect(s.verifiedAttempt?.voucher?.summary).toBe('原始摘要')
    expect(s.verifiedAttempt?.voucher?.entries[0].amount).toBe(113000)
    const restored = useS3JourneyStore(createPinia())
    expect(restored.canExport).toBe(true)
    expect(Object.isFrozen(restored.verifiedAttempt?.voucher?.entries[0])).toBe(true)
    s.selectTrack('legal')
    expect(s.canExport).toBe(false)
    s.selectTrack('accounting')
    entries[0].amount = 113000
    run()
    expect(s.verifiedAttempt?.evidenceId).not.toBe(id)
    expect(s.reviewDocByTrack.accounting?.reviewedRevision).toBeNull()
    expect(s.canExport).toBe(false)
    s.saveReview('新稿')
    s.confirmReview()
    entries[0].amount = 2
    run()
    expect(s.canExport).toBe(false)
    expect(s.verifiedAttempt).toBeNull()
  })

  it('lights up Software specialization rune SW1 upon passing scenario-a-singleflight and preserves honesty status', () => {
    const store = useS3JourneyStore()
    expect(store.honestyStatus).toBe('unverified')
    expect(store.verifiedRunes).toEqual([])

    store.recordRun({
      scenarioId: 'scenario-a-singleflight',
      scenarioTitle: 'Singleflight',
      passedAll: true,
      metricBeforeLabel: 'DB 并发回源',
      metricBeforeValue: '50 次',
      metricAfterValue: '1 次',
      latencyBefore: '840ms',
      latencyAfter: '34ms',
      assertions: [{ label: 'pass', pass: true }],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-1',
      practiceRunId: 'pr-1',
      zhihuSourceTitle: '高并发读:本地缓存',
      zhihuSourceUrl: 'https://zhuanlan.zhihu.com/p/2049436855276409721',
    })

    expect(store.honestyStatus).toBe('independent_verified')
    expect(store.verifiedRunes).toContain('SW1')
    expect(store.totalEarnedExp).toBe(150)
    expect(store.lastPracticeRunId).toBe('pr-1')
  })

  it('registers custom dynamic sandbox rune mappings and lights them up upon verification', () => {
    const store = useS3JourneyStore()
    store.registerScenarioRune('case-dyn-react-loop', 'AI4')
    store.recordRun({
      scenarioId: 'case-dyn-react-loop',
      scenarioTitle: 'ReAct Loop Guard',
      passedAll: true,
      metricBeforeLabel: '循环熔断',
      metricBeforeValue: 'FAIL',
      metricAfterValue: 'PASS',
      latencyBefore: '超时',
      latencyAfter: '稳态',
      assertions: [],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-dyn',
      practiceRunId: 'pr-dyn',
      zhihuSourceTitle: 'ReAct Agent 规划',
      zhihuSourceUrl: 'https://www.zhihu.com',
    })

    expect(store.verifiedRunes).toContain('AI4')
    expect(store.totalEarnedExp).toBe(210)
  })

  it('records guided_completed on SW3 when reference solution was used and resets cleanly', () => {
    const store = useS3JourneyStore()
    store.markUsedReferenceSolution()
    store.recordRun({
      scenarioId: 'case-redis-bigkey',
      scenarioTitle: 'Redis BigKey',
      passedAll: true,
      metricBeforeLabel: '阻塞',
      metricBeforeValue: '162ms',
      metricAfterValue: '0.2ms',
      latencyBefore: '185ms',
      latencyAfter: '4ms',
      assertions: [],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-2',
      practiceRunId: 'pr-2',
      zhihuSourceTitle: 'Redis 大key',
      zhihuSourceUrl: 'https://zhuanlan.zhihu.com/p/2104512324254037349',
    })

    expect(store.honestyStatus).toBe('guided_completed')
    expect(store.guidedRunes).toContain('SW3')

    store.resetJourney()
    expect(store.honestyStatus).toBe('unverified')
    expect(store.runs).toEqual([])
    expect(store.verifiedRunes).toEqual([])
    expect(store.guidedRunes).toEqual([])
    expect(store.scenarioRuneOverrides).toEqual({})
  })
})
