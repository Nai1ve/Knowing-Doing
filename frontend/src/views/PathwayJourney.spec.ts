// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/api/client'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { ACCOUNTING_SUBJECTS, LEGAL_CLAUSES } from '@/data/pathwayConfig'
import { hasSeenCover } from '@/utils/onboarding'
import CoverView from './CoverView.vue'
import RouteView from './RouteView.vue'
import OverviewView from './OverviewView.vue'
import WritingView from './WritingView.vue'
import AppTopNav from '@/components/layout/AppTopNav.vue'

let app: App
let host: HTMLElement
beforeEach(() => {
  localStorage.clear()
  host = document.createElement('div')
})
afterEach(() => {
  app?.unmount()
  vi.restoreAllMocks()
})
async function mountJourney() {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(apiClient, 'request').mockRejectedValue(new TypeError('offline'))
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'cover', component: CoverView },
      { path: '/roadmap', name: 'roadmap', component: RouteView },
      { path: '/overview', name: 'overview', component: OverviewView },
      { path: '/writing', name: 'writing', component: WritingView },
    ],
  })
  await router.push('/')
  app = createApp({
    render: () => h('div', [router.currentRoute.value.name !== 'cover' ? h(AppTopNav) : null, h(RouterView)]),
  })
    .use(pinia)
    .use(router)
  app.mount(host)
  return { router, s3: useS3JourneyStore(pinia) }
}
async function click(text: string) {
  const el = Array.from(host.querySelectorAll('button,a')).find((el) =>
    el.textContent?.includes(text),
  ) as HTMLElement
  expect(el, text).toBeTruthy()
  el.click()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}
describe('职业途径闭环', () => {
  it('starts from the minimal cover, records the first detour and unlocks sequence 7', async () => {
    const { router, s3 } = await mountJourney()
    expect(host.querySelector('h1')?.textContent).toBe('知其然问 AI，知其所以然靠知行')
    expect(host.querySelectorAll('.track-card')).toHaveLength(3)
    await click('司账途径')
    expect(hasSeenCover()).toBe(true)
    expect(router.currentRoute.value.name).toBe('roadmap')
    expect(host.querySelectorAll('.seq-node')).toHaveLength(5)
    expect(host.querySelectorAll('.nav-tab')).toHaveLength(3)
    await click('途径箴言')
    expect(host.textContent).toContain('防失控守则')
    await click('进入序列 8')
    const entriesBefore = Array.from(
      host.querySelectorAll<HTMLSelectElement>('.voucher-table select'),
      (el) => el.value,
    )
    await click('查看参考方案')
    expect(host.querySelector('dialog')?.textContent).toContain('仅作核对，不会自动回填')
    await click('我回去自行动手改')
    expect(
      Array.from(host.querySelectorAll<HTMLSelectElement>('.voucher-table select'), (el) => el.value),
    ).toEqual(entriesBefore)
    expect(s3.accountingSummary).toBe('')
    const summary = host.querySelector<HTMLInputElement>('.field-label input')!
    summary.value = '外购礼盒发福利，原已抵扣进项转出'
    summary.dispatchEvent(new Event('input'))
    await click('运行核验')
    expect(s3.digestionByTrack.accounting).toBe(45)
    const detour = s3.detourByTrack.accounting
    expect(detour).toContain('销项税额')
    expect(host.querySelector('a[target="_blank"]')?.getAttribute('href')).toMatch(/zhihu\.com/)
    await click('知乎原帖 (3)')
    expect(host.querySelectorAll('.post-card')).toHaveLength(3)
    const select = host.querySelector<HTMLSelectElement>('[aria-label="第3行科目"]')!
    select.value = ACCOUNTING_SUBJECTS[5]
    select.dispatchEvent(new Event('change'))
    await click('运行核验')
    expect(s3.digestionByTrack.accounting).toBe(100)
    await click('沉淀复盘')
    expect(host.querySelector('.detour-box.before')?.textContent).toContain(detour)
    expect(host.textContent).toContain('✦ 本次试炼 · 参考解法引导完成')
    await click('查看已核验记账凭证')
    expect(host.querySelector('dialog')?.textContent).toContain('外购礼盒发福利')
    await click('关闭')
    await click('复制 Markdown')
    const markdown = host.querySelector<HTMLTextAreaElement>('[aria-label="复盘 Markdown"]')!.value
    expect(markdown).toContain('参考解法引导完成')
    expect(markdown).toContain('## 我的业务摘要')
    expect(markdown).toContain('](https://')
    expect(host.querySelector('.nav-meta')?.textContent).toBe('1')
    await click('返回成长地图')
    expect(host.textContent).toContain('已解锁')
    host.querySelector('summary')!.click()
    await click('法务 / HR 合规')
    expect(s3.digestionByTrack.legal).toBe(0)
    expect(s3.spoilerBlockedByTrack.legal).toBe(false)
    const restored = useS3JourneyStore(createPinia())
    expect(restored.accountingAttempts).toBe(2)
    expect(restored.accountingSummary).toBe(summary.value)
    expect(restored.activeTrack).toBe('legal')
    expect(restored.detourByTrack.accounting).toBe(detour)
    expect(restored.spoilerBlockedByTrack.accounting).toBe(true)
  })
  it('opens source documents, changes tabs and starts with three empty rows in entry mode', async () => {
    const { s3 } = await mountJourney()
    await click('司账途径')
    await click('进入序列 8')
    await click('采购专票 FP-026')
    const dialog = host.querySelector('dialog')!
    expect(dialog.textContent).toContain('禾木食品')
    const tabs = dialog.querySelectorAll<HTMLButtonElement>('nav button')
    tabs[1].click()
    await nextTick()
    expect(dialog.textContent).toContain('已抵扣')
    dialog.querySelector<HTMLButtonElement>('[aria-label="放大"]')!.click()
    await nextTick()
    expect(dialog.querySelector('output')?.textContent).toBe('125%')
    await click('关闭')
    await click('从单据空白制单')
    expect(s3.draftsByTrack.accounting?.entries).toEqual(
      Array(3).fill({ dir: '', subject: '', amount: null }),
    )
    await click('运行核验')
    expect(s3.evidenceByTrack.accounting?.checks.every((check) => !check.ok)).toBe(true)
  })
  it('reviews all four clauses, strikes only revised text, and resets the current trial', async () => {
    const { s3 } = await mountJourney()
    await click('律令途径')
    await click('进入序列 8')
    await click('运行核验')
    expect(LEGAL_CLAUSES.map((c) => c.title)).toEqual(['试用期约定', '绩效与解除', '离职后限制', '保密义务'])
    await click('HR 拟录用说明单')
    expect(host.querySelector('dialog')?.textContent).toMatch(
      /普通运营专员.*非高管.*未签专项出资培训协议.*12,000/,
    )
    await click('关闭')
    await click(LEGAL_CLAUSES[0].id)
    const note = host.querySelector<HTMLInputElement>('.field-label input')!
    note.value = '猎头费属于招聘成本，未签专项培训协议'
    note.dispatchEvent(new Event('input'))
    for (const clause of LEGAL_CLAUSES) {
      expect(host.querySelector('.side-body strong')?.textContent).toContain(clause.id)
      await click(clause.options.find((o) => o.key === clause.correct)!.label)
    }
    await click('运行核验')
    expect(s3.digestionByTrack.legal).toBe(100)
    expect(host.querySelectorAll('del')).toHaveLength(3)
    expect(useS3JourneyStore(createPinia()).legalNotes['第 3.2 条']).toContain('招聘成本')
    await click('重置')
    expect(s3.digestionByTrack.legal).toBe(0)
    expect(host.querySelectorAll('del')).toHaveLength(0)
  })
  it('keeps the software trial usable when the Python sandbox is offline', async () => {
    const { s3 } = await mountJourney()
    await click('通识者途径')
    await click('进入序列 8')
    await click('切换真实沙箱')
    expect(host.textContent).toContain('沙箱连接失败')
    await click('运行核验')
    expect(s3.detourByTrack.software).toContain('100 次重复回源')
    await click('Singleflight')
    await click('运行核验')
    expect(s3.digestionByTrack.software).toBe(100)
    expect(s3.runs).toHaveLength(0)
    await click('沉淀复盘')
    expect(host.textContent).toContain('本地策略演练')
  })

  it('uses the Python workspace entry file and its verifier when connected', async () => {
    const { s3 } = await mountJourney()
    await click('通识者途径')
    await click('进入序列 8')
    const ws = {
      workspace: { id: 'ws-8' },
      practice: { id: 'practice-8' },
      files: [{ path: 'src/cache_gateway.py', content: 'pass', revision: 1 }],
      case: { spec: { verification: { commands: ['pytest -q'] } } },
    }
    const request = vi.mocked(apiClient.request)
    request.mockResolvedValueOnce({ workspaceRunId: 'ws-8' }).mockResolvedValueOnce(ws)
    await click('切换真实沙箱')
    await vi.waitFor(() => expect(host.querySelector('textarea')).not.toBeNull())
    const editor = host.querySelector('textarea')!
    editor.value = 'updated code'
    editor.dispatchEvent(new Event('input'))
    request.mockResolvedValueOnce(ws).mockResolvedValueOnce({
      execution: { status: 'failed', stdout: 'FAILED test_hot_key', stderr: '' },
      workspace: ws,
    })
    await click('运行核验')
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('/files/'),
      expect.objectContaining({ method: 'PATCH' }),
    )
    expect(s3.detourByTrack.software).toContain('FAILED test_hot_key')
    request.mockResolvedValueOnce(ws).mockResolvedValueOnce({
      execution: { status: 'succeeded', stdout: '4 passed', stderr: '' },
      workspace: ws,
    })
    await click('运行核验')
    expect(s3.runs.at(-1)?.stdout).toBe('4 passed')
    await click('沉淀复盘')
    expect(host.textContent).toContain('Python 沙箱')
  })
})
