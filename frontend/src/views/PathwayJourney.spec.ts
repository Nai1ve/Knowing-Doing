// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as mentor from '@/services/domainMentor'
import { fullDocument } from '@/data/pathwayConfig'
import * as zhihu from '@/api/zhihuService'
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
  host.remove()
  sessionStorage.clear()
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
  it('keeps focus on the selected ticket, dismisses the pathway switcher, and supports keyboard subjects', async () => {
    document.body.append(host)
    const { s3 } = await mountJourney()
    await click('司账途径')
    await click('进入序列 8')
    const menu = host.querySelector<HTMLDetailsElement>('.brand-group details')!
    const trigger = menu.querySelector('summary')!
    expect(host.querySelector('.brand')?.getAttribute('href')).toContain('?stay=1')
    expect(menu.querySelectorAll('button')).toHaveLength(3)
    expect(menu.querySelector('[aria-current=true]')?.textContent).toContain('✓')
    trigger.click()
    const item = menu.querySelector('button')!
    item.focus()
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(menu.open).toBe(false)
    expect(document.activeElement).toBe(trigger)
    host.querySelector<HTMLButtonElement>('.inline-reader nav button')!.focus()
    await nextTick()
    expect(host.querySelector('.inline-reader .paper')?.textContent).toContain('LY-008')
    const field = host.querySelector<HTMLInputElement>('[aria-label="第3行科目"]')!
    const key = async (key: string) => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key }))
      await nextTick()
    }
    field.click()
    await key('ArrowDown')
    expect(host.querySelector('[role=option][aria-selected=true] strong')?.textContent).toBe('职工福利费')
    await key('Escape')
    expect(field.value).toBe('销项税额')
    field.click()
    await key('ArrowUp')
    await key('Enter')
    expect(ACCOUNTING_SUBJECTS.length).toBeGreaterThanOrEqual(30)
    expect(s3.accountingDrafts.review?.entries[2].subject).toBe(ACCOUNTING_SUBJECTS.at(-1))
  })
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
      host.querySelectorAll<HTMLInputElement>('.voucher-table input'),
      (el) => el.value,
    )
    await click('问导师')
    await click('查看参考方案')
    expect(host.querySelector('dialog')?.textContent).toContain('仅作核对，不会自动回填')
    await click('我回去自行动手改')
    await click('收起')
    expect(
      Array.from(host.querySelectorAll<HTMLInputElement>('.voucher-table input'), (el) => el.value),
    ).toEqual(entriesBefore)
    expect(s3.accountingSummary).toBe('')
    const summary = host.querySelector<HTMLInputElement>('.field-label input')!
    summary.value = '外购礼盒发福利，原已抵扣进项转出'
    summary.dispatchEvent(new Event('input'))
    await click('核验凭证')
    expect(s3.digestionByTrack.accounting).toBe(45)
    const detour = s3.detourByTrack.accounting
    expect(detour).toContain('销项税额')
    expect(host.querySelector('.recommended')?.textContent).toContain('lyl')
    await click('lyl')
    expect(host.querySelector('dialog')?.textContent).toContain('知行摘记')
    expect(host.querySelector('a[target="_blank"]')?.getAttribute('href')).toMatch(/zhihu\.com/)
    await click('关闭')
    await click('全部 3 篇')
    expect(host.querySelectorAll('.post-card')).toHaveLength(3)
    await click('看抵扣台账')
    expect(host.querySelector('.ticket-focus')?.textContent).toContain('13,000')
    const select = host.querySelector<HTMLInputElement>('[aria-label="第3行科目"]')!
    select.value = '进项'
    select.dispatchEvent(new Event('input'))
    await nextTick()
    expect(host.querySelector('[role=option] strong')?.textContent).toBe('进项税额转出')
    select.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await nextTick()
    expect(host.querySelector('.row-feedback')?.textContent).toContain('已改待验')
    expect(s3.draftsByTrack.accounting?.entries[2].subject).toBe(ACCOUNTING_SUBJECTS[5])
    await click('重新核验')
    expect(host.textContent).toContain('销项税额 → 进项税额转出')
    expect(s3.digestionByTrack.accounting).toBe(100)
    await click('沉淀复盘')
    expect(host.textContent).toContain(detour)
    expect(host.textContent).toContain('诚实度声明 · 参考解法引导完成')
    await click('查看已核验记账凭证')
    expect(host.querySelector('dialog')?.textContent).toContain('外购礼盒发福利')
    await click('关闭')
    await click('生成知乎实证复盘草稿')
    expect(host.querySelector('.markdown-content h1')).toBeTruthy()
    expect(s3.canExport).toBe(false)
    await click('确认此版')
    expect(s3.canExport).toBe(true)
    await click('复制回答 Markdown')
    const markdown = host.querySelector<HTMLTextAreaElement>('[aria-label="复盘 Markdown"]')!.value
    expect(markdown).toContain('参考解法引导完成')
    expect(markdown).toContain('## 我的业务摘要')
    expect(markdown).toContain('](https://')
    expect(host.querySelector('.nav-meta')?.textContent).toBe('1')
    await click('编辑正文')
    const body = host.querySelector<HTMLTextAreaElement>('[aria-label="编辑正文"]')!
    body.value += '字'
    body.dispatchEvent(new Event('input'))
    expect(s3.canExport).toBe(false)
    expect(useS3JourneyStore(createPinia()).reviewDoc?.markdown).toBe(body.value)
    await click('成长地图')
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
    expect(host.querySelector('.inline-reader .paper')?.textContent).toContain('LY-008')
    expect(host.querySelector('dialog')).toBeNull()
    await click('FP-026')
    await click('放大原件')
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
    await click('空白制单')
    expect(s3.draftsByTrack.accounting?.entries).toEqual(
      Array(3).fill({ dir: '', subject: '', amount: null }),
    )
    await click('核验凭证')
    expect(s3.evidenceByTrack.accounting?.checks.every((check) => !check.ok)).toBe(true)
  })
  it('locks writing before verification and restores the two independent voucher drafts', async () => {
    const { s3 } = await mountJourney()
    await click('司账途径')
    await click('实证复盘')
    expect(host.textContent).not.toMatch(/复制回答|生成知乎|去知乎/)
    s3.saveReview('无证稿')
    expect(s3.reviewDoc).toBeNull()
    await click('前往真题实操')
    await click('核验凭证')
    expect(host.textContent).toContain('待填写')
    await click('空白制单')
    const fill = (label: string, value: string) => {
      const el = host.querySelector<HTMLInputElement>('[aria-label="' + label + '"]')!
      el.value = value
      el.dispatchEvent(new Event('input'))
    }
    fill('凭证摘要', '空白摘要')
    fill('第1行借方金额', '110.11')
    fill('第1行贷方金额', '1234.55')
    await nextTick()
    expect(host.querySelector<HTMLInputElement>('[aria-label="第1行借方金额"]')?.value).toBe('')
    expect(host.querySelector<HTMLInputElement>('[aria-label="第1行贷方金额"]')?.value).toBe('1,234.55')
    await click('复核错稿')
    expect(host.textContent).toContain('看抵扣台账')
    expect(s3.accountingSummary).toBe('')
    await click('空白制单')
    expect(s3.accountingSummary).toBe('空白摘要')
    expect(useS3JourneyStore(createPinia()).accountingDrafts.entry?.entries[0]).toMatchObject({
      dir: 'cr',
      amount: 1234.55,
    })
  })
  it('reviews all four clauses, strikes only revised text, and resets the current trial', async () => {
    const { s3 } = await mountJourney()
    await click('律令途径')
    await click('进入序列 8')
    expect(host.querySelectorAll('.contract-paper h4')).toHaveLength(11)
    expect(host.querySelectorAll('.contract-paragraph')).toHaveLength(
      fullDocument.sections.flatMap((s) => s.paragraphs).length,
    )
    expect(host.querySelector('.risk-flag,del,ins,.paragraph-review')).toBeNull()
    await click('第 1.1 条')
    await click('疑似风险')
    expect(host.textContent).toContain('常规标准约定')
    await click('常规标准条款')
    await click('签发前复核')
    await click('第 8.4 条')
    expect(host.querySelector('.paragraph-review strong')?.textContent).toBe('第 8.4 条')
    await click('运行核验')
    expect(LEGAL_CLAUSES.map((c) => c.title)).toEqual(['试用期约定', '绩效与解除', '离职后限制', '保密义务'])
    await click('HR 拟录用说明单')
    expect(host.querySelector('dialog')?.textContent).toMatch(
      /用户运营专员.*非高管.*未签专项出资培训协议.*12,000/,
    )
    await click('关闭')
    expect(host.querySelector('.paragraph-review strong')?.textContent).toBe('第 3.2 条')
    const note = host.querySelector<HTMLInputElement>('.field-label input')!
    note.value = '猎头费属于招聘成本，未签专项培训协议'
    note.dispatchEvent(new Event('input'))
    for (const clause of LEGAL_CLAUSES) {
      expect(host.querySelector('.paragraph-review strong')?.textContent).toContain(clause.id)
      await click(clause.options.find((o) => o.key === clause.correct)!.label)
      expect(host.querySelector('.paragraph-review strong')?.textContent).toBe(clause.id)
      if (clause !== LEGAL_CLAUSES.at(-1)) await click('下一待审')
    }
    await click('运行核验')
    expect(s3.digestionByTrack.legal).toBe(100)
    expect(host.querySelectorAll('del')).toHaveLength(3)
    expect(Array.from(host.querySelectorAll('ins'), (el) => el.textContent)).toEqual(
      LEGAL_CLAUSES.slice(0, 3).map((c) => c.fixedText),
    )
    expect(host.querySelector('.contract-paragraph[aria-expanded=true] .retained')?.textContent).toContain(
      '保留',
    )
    expect(useS3JourneyStore(createPinia()).legalNotes['第 3.2 条']).toContain('招聘成本')
    await click('重置')
    expect(s3.digestionByTrack.legal).toBe(0)
    expect(host.querySelectorAll('del')).toHaveLength(0)
  })
  it('produces a complete local draft with frozen annotations and citations offline', async () => {
    sessionStorage.setItem('zhixing.demo.offline', '1')
    const { s3 } = await mountJourney()
    await click('律令途径')
    // Cover entry bootstraps the existing auth session. Measure the trial and writing flow from here.
    vi.mocked(apiClient.request).mockClear()
    await click('进入序列 8')
    await click(LEGAL_CLAUSES[0].id)
    s3.legalNotes[LEGAL_CLAUSES[0].id] = '首次记录'
    for (const clause of LEGAL_CLAUSES) {
      await click(clause.id)
      await click(clause.options.find((o) => o.key === clause.correct)!.label)
    }
    await click('运行核验')
    await click('沉淀复盘')
    s3.legalNotes[LEGAL_CLAUSES[0].id] = '改后记录'
    await click('生成知乎实证复盘草稿')
    expect(host.querySelector('.markdown-content')?.textContent).toContain('首次记录')
    expect(host.querySelectorAll('.markdown-content a')).toHaveLength(3)
    expect(host.textContent).not.toContain('AI 润色建议')
    expect(apiClient.request).not.toHaveBeenCalled()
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

  it('keeps reviewed text on failed polish, and requires review after accepting a change', async () => {
    const { s3 } = await mountJourney()
    await click('通识者途径')
    await click('进入序列 8')
    await click('Singleflight')
    await click('运行核验')
    await click('沉淀复盘')
    await click('生成知乎实证复盘草稿')
    const original = s3.reviewDoc!.markdown
    const polish = vi
      .spyOn(zhihu, 'streamZhidaAnswer')
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValue(original + '新段落')
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await click('去知乎写文章')
    expect(open).not.toHaveBeenCalled()
    await click('确认此版')
    await click('AI 润色建议')
    expect(s3.reviewDoc!.markdown).toBe(original)
    expect(host.textContent).toContain('已保留原稿')
    await click('AI 润色建议')
    await click('保留原稿')
    expect(s3.canExport).toBe(true)
    await click('AI 润色建议')
    await click('采用润色')
    expect(polish).toHaveBeenCalledTimes(3)
    expect(s3.canExport).toBe(false)
    expect(s3.reviewDoc!.revision).toBe(2)
    expect(s3.reviewDoc!.markdown).toBe(original + '新段落')
    await click('确认此版')
    await click('去知乎写文章')
    expect(open).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('打开失败')
  })

  it('targets the failed review key regardless of check order', async () => {
    await mountJourney()
    await click('律令途径')
    await click('进入序列 8')
    vi.mocked(apiClient.request).mockResolvedValueOnce({
      checks: [...LEGAL_CLAUSES]
        .reverse()
        .map((c) => ({ id: c.id, label: c.title, ok: c.id !== '第 8.4 条' })),
      hint: '核对接密范围',
      consequence: '限制择业',
      postIndex: 2,
      passedAll: false,
    })
    await click('运行核验')
    expect(host.querySelector('.paragraph-review strong')?.textContent).toBe('第 8.4 条')
    expect(host.querySelector('.contract-paragraph[aria-expanded=true]')?.textContent).toContain('竞品企业')
  })
  it('keeps a single diagnosis, preserves turns through edits and retries one failed reply', async () => {
    const { s3 } = await mountJourney()
    await click('司账途径')
    await click('进入序列 8')
    const response = {
      reply: '看看抵扣记录',
      recommendedPostIndex: 0,
      antiSpoilerTriggered: false,
      fallbackUsed: false,
    }
    const ask = vi.spyOn(mentor, 'askDomainMentor').mockResolvedValue(response)
    await click('核验凭证')
    await click('问导师')
    expect(host.querySelectorAll('.diagnosis')).toHaveLength(1)
    const summary = host.querySelector<HTMLInputElement>('[aria-label="凭证摘要"]')!
    summary.value = '购进礼盒'
    summary.dispatchEvent(new Event('input'))
    await click('看抵扣台账')
    const send = async (text: string) => {
      const input = host.querySelector<HTMLInputElement>('[aria-label=自由追问]')!
      input.value = text
      input.dispatchEvent(new Event('input'))
      await nextTick()
      input.form!.dispatchEvent(new Event('submit'))
      await nextTick()
    }
    let resolve!: (value: typeof response) => void
    ask.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    await send('那这笔呢')
    expect(host.querySelector('.bubble.user')?.textContent).toContain('那这笔呢')
    expect(ask.mock.calls.at(-1)?.[0]).toMatchObject({
      summaryOrNote: '购进礼盒',
      contextHint: expect.stringContaining('DK-026'),
      failedChecks: expect.arrayContaining(['增值税明细科目及金额']),
    })
    resolve(response)
    await nextTick()
    ask.mockRejectedValueOnce(Error('offline'))
    await send('已平为什么还错')
    await nextTick()
    expect(ask.mock.calls.at(-1)?.[0].history?.some((m) => m.text === '那这笔呢')).toBe(true)
    await click('重试')
    expect(host.querySelectorAll('.bubble.user')).toHaveLength(2)
    await click('空白制单')
    await click('复核错稿')
    expect(host.querySelectorAll('.diagnosis')).toHaveLength(1)
    expect(s3.messagesByTrack.legal).toHaveLength(0)
    const id = s3.currentLearnerId
    s3.switchLearner('new-learner')
    await nextTick()
    expect(host.querySelector('.bubble')).toBeNull()
    s3.switchLearner(id)
    await nextTick()
    expect(host.querySelectorAll('.bubble.user')).toHaveLength(2)
    await click('重置')
    expect(s3.messagesByTrack.accounting).toHaveLength(0)
  })
  it('streams safe Markdown, falls back on failure and aborts on track switch', async () => {
    await mountJourney()
    await click('律令途径')
    await click('进入序列 8')
    const stream = vi.spyOn(zhihu, 'streamZhidaAnswer').mockImplementation(async (_, __, delta) => {
      delta('**专项培训**')
      return new Promise(() => {})
    })
    await click('✦ 知乎直答')
    await click('猎头费算专项培训费吗')
    expect(host.querySelector('.zhida-answer .markdown-content strong')?.textContent).toBe('专项培训')
    const signal = stream.mock.calls[0][3]!
    stream.mockRejectedValueOnce(Error('offline'))
    await click('竞业限制与保密义务的区别')
    expect(signal.aborted).toBe(true)
    expect(host.querySelector('.zhida-answer')?.textContent).toContain('离线原理摘记')
    await click('猎头费算专项培训费吗')
    await click('软件工程')
    expect(stream.mock.calls.at(-1)?.[3]?.aborted).toBe(true)
    expect(host.querySelector('.zhida-answer')).toBeNull()
    sessionStorage.setItem('zhixing.demo.offline', '1')
    await click('✦ 知乎直答')
    await click('全局锁和按 key 合并有什么区别')
    expect(host.querySelector('.zhida-answer')?.textContent).toContain('知乎原帖')
    expect(stream).toHaveBeenCalledTimes(3)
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
      execution: {
        id: 'a',
        exitCode: 1,
        durationMs: 24,
        status: 'failed',
        stdout: 'FAILED tests/test_cache.py::test_hot_key\n1 failed in 0.02s',
        stderr: '',
      },
      workspace: ws,
    })
    await click('运行核验')
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('/files/'),
      expect.objectContaining({ method: 'PATCH' }),
    )
    expect(s3.detourByTrack.software).toContain('击穿缓存')
    expect(host.querySelector<HTMLDetailsElement>('.sandbox-terminal')?.open).toBe(false)
    expect(host.querySelector('.sandbox-terminal summary')?.textContent).toContain('24 ms')
    expect(s3.runs.at(-1)?.assertions).toEqual([{ label: '同键并发合并', pass: false }])
    request.mockResolvedValueOnce(ws).mockResolvedValueOnce({
      execution: { id: 'b', exitCode: 0, status: 'succeeded', stdout: '4 passed', stderr: '' },
      workspace: { ...ws, completion: { executionId: 'b', status: 'verified' } },
    })
    await click('运行核验')
    expect(s3.runs.at(-1)?.stdout).toBe('4 passed')
    await click('沉淀复盘')
    expect(host.textContent).toContain('Python 真实沙箱')
  })
})
