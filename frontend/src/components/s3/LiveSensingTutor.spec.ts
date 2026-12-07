// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiveSensingTutor from './LiveSensingTutor.vue'

type TutorApi = InstanceType<typeof LiveSensingTutor>

function mountTutor() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const tutor = ref<TutorApi | null>(null)
  const attention = vi.fn()
  const pending = vi.fn()
  const app = createApp({
    render: () =>
      h(LiveSensingTutor, {
        ref: tutor,
        scenarioId: 'scenario-a-singleflight',
        filePath: 'src/cache_gateway.py',
        practiceRunId: null,
        codeContent: '',
        onAttention: attention,
        onPendingHints: pending,
      }),
  })
  app.mount(container)
  return { container, tutor, attention, pending, app }
}

const bubbles = (root: HTMLElement) => root.querySelectorAll('.bubble-ai').length

describe('LiveSensingTutor quiet mode', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('parks typing-triggered hints instead of interrupting, and opens them on demand', async () => {
    const { container, tutor, pending } = mountTutor()
    await nextTick()
    const before = bubbles(container)

    tutor.value!.onCodeEdited('_inflight = {}')
    vi.advanceTimersByTime(1300)
    await nextTick()

    expect(bubbles(container)).toBe(before)
    expect(pending).toHaveBeenLastCalledWith(1)
    const pill = container.querySelector<HTMLButtonElement>('.hint-pill')
    expect(pill?.textContent).toContain('1 条思路提示')

    pill!.click()
    await nextTick()

    expect(bubbles(container)).toBe(before + 1)
    expect(container.querySelector('.hint-pill')).toBeNull()
    expect(pending).toHaveBeenLastCalledWith(0)
  })

  it('surfaces run results immediately and asks the parent for attention', async () => {
    const { container, tutor, attention } = mountTutor()
    await nextTick()
    const before = bubbles(container)

    tutor.value!.notifyRunResult({ runNumber: 1, passedAll: false, summaryText: '1 项未通过。', usedReference: false })
    await nextTick()

    expect(attention).toHaveBeenCalledTimes(1)
    expect(bubbles(container)).toBe(before + 1)
  })
})
