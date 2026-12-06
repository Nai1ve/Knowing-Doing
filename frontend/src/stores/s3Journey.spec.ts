// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useS3JourneyStore } from './s3Journey'

describe('useS3JourneyStore', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  it('lights up shared base rune B2 upon passing scenario-a-singleflight and preserves honesty status', () => {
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
    expect(store.verifiedRunes).toContain('B2')
    expect(store.totalEarnedExp).toBe(150)
    expect(store.lastPracticeRunId).toBe('pr-1')
  })

  it('records guided_completed when reference solution was used and resets cleanly', () => {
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
    expect(store.guidedRunes).toContain('SW2')

    store.resetJourney()
    expect(store.honestyStatus).toBe('unverified')
    expect(store.runs).toEqual([])
    expect(store.verifiedRunes).toEqual([])
    expect(store.guidedRunes).toEqual([])
  })
})
