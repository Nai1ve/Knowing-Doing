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

  it('shares 5 universal CS Base runes across all 3 jobs, isolates track-specific skills, and activates cross-class synergy', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const s3 = useS3JourneyStore()

    // Light up CS1 (universal base) via dynamic sandbox + SW7 (Linux Flame Graph) in software
    s3.registerScenarioRune('case-dyn-cs1', 'CS1')
    s3.recordRun({
      scenarioId: 'case-dyn-cs1',
      scenarioTitle: 'CS1 Hash Table',
      passedAll: true,
      metricBeforeLabel: '复杂度',
      metricBeforeValue: 'O(N^2)',
      metricAfterValue: 'O(1)',
      latencyBefore: '680ms',
      latencyAfter: '2.4ms',
      assertions: [],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-cs1',
      practiceRunId: 'pr-cs1',
      zhihuSourceTitle: '数据结构',
      zhihuSourceUrl: 'https://www.zhihu.com',
    })
    s3.recordRun({
      scenarioId: 'case-linux-perf',
      scenarioTitle: 'Linux Perf',
      passedAll: true,
      metricBeforeLabel: 'CLOSE-WAIT',
      metricBeforeValue: '120',
      metricAfterValue: '0',
      latencyBefore: '高负载',
      latencyAfter: '稳态',
      assertions: [],
      stdout: '2 passed',
      stderr: '',
      workspaceRunId: 'ws-perf',
      practiceRunId: 'pr-perf',
      zhihuSourceTitle: 'Linux 排障',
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

    // Software track: CS1..CS5 shared base + SW7 verified
    expect(host.querySelector('[data-rune-id="CS1"]')?.classList.contains('state-verified')).toBe(true)
    expect(host.querySelector('[data-rune-id="CS5"]')).not.toBeNull()
    expect(host.querySelector('[data-rune-id="SW7"]')?.classList.contains('state-verified')).toBe(true)
    expect(host.textContent).toContain('软件工程师')

    // Switch to Agent Algorithm Engineer: inherits CS1, has Agent skills, does NOT force Flame Graph (SW7)
    const aiBtn = host.querySelector<HTMLButtonElement>('[data-job="ai"]')
    expect(aiBtn).not.toBeNull()
    aiBtn?.click()
    await nextTick()

    expect(host.textContent).toContain('Agent 算法工程师')
    expect(host.textContent).toContain('ReAct 规划与 Multi-Agent 状态机')
    expect(host.textContent).toContain('Agent 后训练对齐（SFT/DPO/GRPO）')
    expect(host.querySelector('[data-rune-id="CS1"]')?.classList.contains('state-verified')).toBe(true)
    expect(host.querySelector('[data-rune-id="SW7"]')).toBeNull()

    // Switch to Embedded Engineer: inherits CS1 AND activates cross-class synergy on EM7 via SW7
    const embeddedBtn = host.querySelector<HTMLButtonElement>('[data-job="embedded"]')
    embeddedBtn?.click()
    await nextTick()

    expect(host.textContent).toContain('DMA 与 SPSC 零拷贝 RingBuffer')
    expect(host.querySelector('[data-rune-id="CS1"]')?.classList.contains('state-verified')).toBe(true)
    expect(host.querySelector('[data-rune-id="EM7"]')?.classList.contains('state-synergy')).toBe(true)

    // Switch to Panorama Matrix view
    const panoBtn = host.querySelector<HTMLButtonElement>('[data-view-mode="panorama"]')
    panoBtn?.click()
    await nextTick()

    const matrix = host.querySelector('[data-testid="panorama-matrix"]')
    expect(matrix).not.toBeNull()
    expect(matrix?.textContent).toContain('计算机通识底盘（五大通识底盘 · 100% 共享）')
    expect(matrix?.textContent).toContain('Agent 算法工程师')

    app.unmount()
  })
})
