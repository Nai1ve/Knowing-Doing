// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import CodeHighlightEditor from './CodeHighlightEditor.vue'
import MascotCompanionStrip from './MascotCompanionStrip.vue'

describe('PR #2 highlights integration', () => {
  let container: HTMLDivElement

  beforeEach(() => {
    window.localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    container.remove()
    document.body.innerHTML = ''
  })

  it('CodeHighlightEditor toggles fullscreen via Teleport and exits on Escape', async () => {
    const app = createApp({
      render: () =>
        h(CodeHighlightEditor, {
          modelValue: 'print("hello")',
          filename: 'src/cache_gateway.py',
        }),
    })
    app.mount(container)
    await nextTick()

    const fsBtn = container.querySelector<HTMLButtonElement>('.cm-fs-btn')
    expect(fsBtn).not.toBeNull()
    expect(fsBtn?.textContent).toContain('全屏')

    fsBtn?.click()
    await nextTick()

    expect(document.body.querySelector('.cm-fs-backdrop')).not.toBeNull()
    expect(document.body.querySelector('.cm-editor-shell.fullscreen')).not.toBeNull()
    expect(container.querySelector('.cm-fs-placeholder')?.textContent).toContain('src/cache_gateway.py')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()

    expect(document.body.querySelector('.cm-fs-backdrop')).toBeNull()
    expect(document.body.querySelector('.cm-editor-shell.fullscreen')).toBeNull()

    app.unmount()
  })

  it('MascotCompanionStrip renders 小知, collapses with localStorage persistence, and expands back', async () => {
    const app = createApp({
      render: () =>
        h(MascotCompanionStrip, {
          mood: 'ok',
          speaking: false,
          stageBadge: '就绪',
          sensorText: '等待运行验证或提问',
        }),
    })
    app.mount(container)
    await nextTick()

    expect(container.textContent).toContain('小知')
    const collapseBtn = container.querySelector<HTMLButtonElement>('.mascot-toggle-btn')
    expect(collapseBtn?.textContent).toContain('收起')

    collapseBtn?.click()
    await nextTick()

    expect(window.localStorage.getItem('zhixing-mascot-collapsed')).toBe('1')
    expect(container.querySelector('.mascot-collapsed-bar')).not.toBeNull()
    const expandBtn = container.querySelector<HTMLButtonElement>('.mascot-toggle-btn')
    expect(expandBtn?.textContent).toContain('展开小知')

    expandBtn?.click()
    await nextTick()

    expect(window.localStorage.getItem('zhixing-mascot-collapsed')).toBe('0')
    expect(container.querySelector('.mascot-strip')).not.toBeNull()

    app.unmount()
  })
})
