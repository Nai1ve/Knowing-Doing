// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import DnfSkillTreePanel from './DnfSkillTreePanel.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'

describe('DnfSkillTreePanel', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  it('switches job classes and inherits verified Base Class rune B2 across all 3 jobs', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const s3 = useS3JourneyStore()
    s3.recordRun({
      scenarioId: 'scenario-a-singleflight',
      scenarioTitle: 'Singleflight',
      passedAll: true,
      metricBeforeLabel: 'DB',
      metricBeforeValue: '50',
      metricAfterValue: '1',
      latencyBefore: '840ms',
      latencyAfter: '34ms',
      assertions: [],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-1',
      practiceRunId: 'pr-1',
      zhihuSourceTitle: 'Zhihu',
      zhihuSourceUrl: 'https://www.zhihu.com',
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/roadmap', name: 'roadmap', component: DnfSkillTreePanel },
        { path: '/overview', name: 'overview', component: { template: '<div>overview</div>' } },
      ],
    })
    await router.push('/roadmap')

    const host = document.createElement('div')
    const app = createApp(DnfSkillTreePanel).use(pinia).use(router)
    app.mount(host)
    await nextTick()

    expect(host.querySelector('[data-rune-id="B2"]')?.classList.contains('state-verified')).toBe(true)
    expect(host.textContent).toContain('软件工程师')

    // Switch to AI Engineer
    const aiBtn = host.querySelector<HTMLButtonElement>('[data-job="ai"]')
    expect(aiBtn).not.toBeNull()
    aiBtn?.click()
    await nextTick()

    expect(host.textContent).toContain('Structured Output 契约')
    expect(host.querySelector('[data-rune-id="B2"]')?.classList.contains('state-verified')).toBe(true)

    // Switch to Embedded Engineer
    const embeddedBtn = host.querySelector<HTMLButtonElement>('[data-job="embedded"]')
    embeddedBtn?.click()
    await nextTick()

    expect(host.textContent).toContain('零拷贝 RingBuffer')
    expect(host.querySelector('[data-rune-id="B2"]')?.classList.contains('state-verified')).toBe(true)

    app.unmount()
  })
})
