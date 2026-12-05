// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ZhihuCaseShowcase from './ZhihuCaseShowcase.vue'

const pushMock = vi.fn(async () => {})
const startPlanningMock = vi.fn(async () => ({ id: 'plan-sess-1' }))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock }),
}))

vi.mock('@/stores/planningAgent', () => ({
  usePlanningAgentStore: () => ({ start: startPlanningMock }),
}))

const getZhihuShowcaseMock = vi.fn()
const launchZhihuShowcaseCaseMock = vi.fn()
const streamZhidaAnswerMock = vi.fn()

vi.mock('@/api/zhihuService', () => ({
  getZhihuShowcase: (...args: unknown[]) => getZhihuShowcaseMock(...args),
  launchZhihuShowcaseCase: (...args: unknown[]) => launchZhihuShowcaseCaseMock(...args),
  streamZhidaAnswer: (...args: unknown[]) => streamZhidaAnswerMock(...args),
}))

async function flush() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('ZhihuCaseShowcase', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    pushMock.mockClear()
    startPlanningMock.mockClear()
    getZhihuShowcaseMock.mockResolvedValue({
      count: 1,
      zhihuConfigured: true,
      workspaceEnabled: true,
      scenarios: [
        {
          scenarioId: 'scenario-a-singleflight',
          act: '第一幕首屏核心案例',
          domain: '高并发缓存 · Singleflight',
          domainKey: 'redis',
          featured: true,
          labTitle: '缓存击穿与并发请求合并（Singleflight）',
          baguEssence: '用进程内 inflight Promise 合并同 key 回源并在 finally 清理。',
          verifierTarget: '50 并发回源 50 -> 1',
          zhidaPrompt: 'Singleflight 原理',
          planningGoal: '系统攻克高并发缓存击穿',
          environmentKey: 'python-pytest-v1',
          starterFilePath: 'src/cache_gateway.py',
          starterPreview: 'class CacheGateway: ...',
          articles: [
            {
              id: 'src-1',
              provider: 'zhihu',
              externalId: 'ext-1',
              contentType: 'Article',
              title: '高并发读:本地缓存 - 知乎',
              author: 'H.念拾忆',
              url: 'https://zhuanlan.zhihu.com/p/2049436855276409721',
              excerpt: '缓存击穿与 SingleFlight 实战摘录',
              voteUpCount: 10,
              authorityLevel: '4',
              rankingScore: 1.5,
              query: 'singleflight',
              rank: 1,
              retrievedAt: '2026-12-05T15:20:16.205Z',
            },
          ],
        },
      ],
    })
    launchZhihuShowcaseCaseMock.mockResolvedValue({
      scenarioId: 'scenario-a-singleflight',
      caseId: 'case-1',
      workspaceRunId: 'ws-run-1',
    })
  })

  afterEach(() => {
    host.remove()
  })

  it('renders real Zhihu articles and launches workspace or planning on click', async () => {
    const app = createApp(ZhihuCaseShowcase)
    app.mount(host)
    await flush()

    expect(host.textContent).toContain('缓存击穿与并发请求合并（Singleflight）')
    const link = host.querySelector<HTMLAnchorElement>('a.article-link')
    expect(link?.href).toBe('https://zhuanlan.zhihu.com/p/2049436855276409721')

    const launchBtn = host.querySelector<HTMLButtonElement>('button.primary-cta')
    expect(launchBtn).not.toBeNull()
    launchBtn!.click()
    await flush()

    expect(launchZhihuShowcaseCaseMock).toHaveBeenCalledWith('scenario-a-singleflight')
    expect(pushMock).toHaveBeenCalledWith({
      name: 'code-workspace',
      params: { workspaceRunId: 'ws-run-1' },
      query: { from: 'showcase' },
    })

    const planBtn = host.querySelector<HTMLButtonElement>('button.secondary-cta')
    planBtn!.click()
    await flush()

    expect(startPlanningMock).toHaveBeenCalledWith('系统攻克高并发缓存击穿')
    expect(pushMock).toHaveBeenCalledWith({
      name: 'planning',
      params: { sessionId: 'plan-sess-1' },
    })

    app.unmount()
  })
})
