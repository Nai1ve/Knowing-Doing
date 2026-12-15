import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import { loadConfig } from '../config.js'
import { accountingId, legalId, subjects, legalCase, clauses } from './cases.js'
import { generateCrossDomainMentorReply as mentor, MENTOR_TIMEOUT_MS } from './mentor.js'
import { verifyAccounting, verifyLegal } from './verifiers.js'

function voucher(): Parameters<typeof verifyAccounting>[0] {
  return { scenarioId: accountingId, summary: '外购中秋礼盒改发福利，已抵扣进项转出', entries: [
    { dir: 'dr', subject: subjects.benefits, amount: 113000 },
    { dir: 'cr', subject: subjects.inventory, amount: 100000 },
    { dir: 'cr', subject: subjects.transfer, amount: 13000 },
  ] }
}
const picks = { '第 3.2 条': 'fix', '6.1': 'fix', '第8.4条': 'fix', '11.3': 'keep' }
describe('凭证复核', () => {
  it('accepts a complete voucher and the legacy three-row request', () => {
    const input = voucher()
    expect(verifyAccounting(input)).toMatchObject({ passedAll: true, checks: Array(5).fill({ ok: true }) })
    expect(verifyAccounting(input).checks.map(c => c.id)).toEqual(['balance','summary','benefit','stock','tax'])
    delete input.summary
    expect(verifyAccounting(input).checks.map(c => c.id)).toEqual(['balance','benefit','stock','tax'])
    expect(verifyAccounting(input)).toMatchObject({ passedAll: true, checks: Array(4).fill({ ok: true }) })
  })
  it('identifies a balanced output-tax mistake', () => {
    const input = voucher()
    input.entries[2].subject = '应交税费 — 应交增值税（销项税额）'
    const result = verifyAccounting(input)
    expect(result.checks.map(c => c.ok)).toEqual([true, true, true, true, false])
    expect(result.consequence).toContain('借贷虽平，但这 ¥13,000 会被错误归入销项税额，而抵扣台账中此前已抵扣的 ¥13,000 进项未转出')
    expect(result.lawBasis).toMatch(/2026.*增值税法.*5 条.*22 条.*实施条例.*24 条/)
  })
  it.each([1, 0, -1, null, Infinity, 1e9, 113000.001])('rejects invalid or unbalanced amount %s', amount => {
    const input = voucher()
    input.entries[0].amount = amount
    expect(verifyAccounting(input).checks[0].ok).toBe(false)
  })
  it('checks decimal precision even when both sides balance', () => {
    const input = voucher()
    input.entries[0].amount = 113000.001
    input.entries[1].amount = 100000.001
    expect(verifyAccounting(input).checks[0].ok).toBe(false)
    input.entries[0].amount = 113000.01
    input.entries[1].amount = 100000.01
    expect(verifyAccounting(input).checks[0].ok).toBe(true)
  })
  it('rejects blank provided summary', () => {
    expect(verifyAccounting({ ...voucher(), summary: '  ' }).checks.map(c => c.ok)).toEqual([true, false, true, true, true])
  })
})

describe('合同审阅', () => {
  it('links the original clauses to the full document and stable checks', () => {
    const { header, sections } = legalCase.contract.fullDocument
    expect(header).toMatchObject({ partyB: '林致远', position: '用户运营专员', monthlySalary: 12000, termYears: 3, probationMonths: 3 })
    expect(sections.map(s => s.number)).toEqual([1,2,3,4,5,6,7,8,9,10,11])
    const reviews = sections.flatMap(s => s.paragraphs).filter(p => p.reviewKey)
    expect(reviews.map(p => [p.id,p.reviewKey,p.text])).toEqual(clauses.map(c => [c.id,c.id,c.text]))
    expect(reviews.filter(p => p.replacementText && p.rationale)).toHaveLength(3)
    expect(verifyLegal({ scenarioId: legalId, picks }).checks.map(c => c.id)).toEqual(clauses.map(c => c.id))
  })
  it('recognizes the four decisions with mixed clause key formats', () => {
    expect(verifyLegal({ scenarioId: legalId, picks })).toMatchObject({ passedAll: true, checks: Array(4).fill({ ok: true }) })
  })
  it('reports each retained illegal clause and the conditional 2N risk', () => {
    const result = verifyLegal({ scenarioId: legalId, picks: { ...picks, '第 3.2 条': 'keep', '6.1': 'keep' } })
    expect(result.detourSummary).toMatch(/3\.2.*试用期.*6\.1.*绩效/)
    expect(result.consequence).toContain('2N')
    expect(result.checks.map(c => c.ok)).toEqual([false, false, true, true])
  })
  it('protects lawful confidentiality terms', () => {
    const result = verifyLegal({ scenarioId: legalId, picks: { ...picks, '11.3': 'delete' } })
    expect(result.detourSummary).toContain('第 11.3 条')
    expect(result.consequence).toContain('误删合法')
  })
})

const config = { modelBaseUrl: 'https://mentor.invalid', modelName: 'fixture', modelApiKey: 'fixture' }
describe('带教导师', () => {
  it('grounds follow-ups without supplying answers', async () => {
    const history = [{ role: 'user' as const, text: '第 8.4 条' }]
    expect((await mentor({ track: 'legal', history, question: '那这一笔呢？' })).reply).toContain('限制')
    expect((await mentor({ track: 'accounting', contextHint: 'DK-026', question: '那这一笔呢？' })).reply).toContain('已抵扣')
    expect((await mentor({ track: 'accounting', question: '已经平了为什么还会错？' })).reply).toContain('合计')
    const fetcher = vi.fn(async () => Response.json({ choices: [{ message: { content: '{"reply":"改成进项税额转出"}' } }] }))
    expect((await mentor({ track: 'accounting', hasAttempted: true }, config, fetcher)).fallbackUsed).toBe(true)
  })
  it('intercepts direct answer requests before verification', async () => {
    const fetcher = vi.fn()
    const reply = await mentor({ track: 'accounting', askedDirectAnswer: true }, config, fetcher)
    expect(reply).toMatchObject({ antiSpoilerTriggered: true, reply: expect.stringContaining('核验') })
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('identifies audit details missing from short summaries', async () => {
    expect((await mentor({ track: 'accounting', summaryOrNote: '发礼盒' })).noteFeedback).toMatch(/外购.*福利.*抵扣/)
  })
  it('distinguishes recruiting costs from training expenses', async () => {
    expect(await mentor({ track: 'legal', question: '猎头费可以约定违约金吗？' })).toMatchObject({
      reply: expect.stringContaining('专项培训'), recommendedPostIndex: 2, fallbackUsed: true,
    })
  })
  it('uses the gateway response with grounded context', async () => {
    const fetcher: typeof fetch = async (_, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body.messages[1].content).toMatch(/FP-026.*奥迪特饼干/)
      expect(body.messages[1].content).toMatch(/上次提问.*LY-008/)
      return Response.json({ choices: [{ message: { content: JSON.stringify({ reply: '哪张单据记录了用途变化？', noteFeedback: '补上领用单号。' }) } }] })
    }
    expect(await mentor({ track: 'accounting', summaryOrNote: '礼盒', history: [{role:'user', text:'上次提问'}], contextHint:'LY-008' }, config, fetcher)).toMatchObject({ fallbackUsed: false, noteFeedback: '补上领用单号。' })
  })
  it('falls back after a gateway failure', async () => {
    expect(await mentor({ track: 'software', question: 'finally?' }, config, async () => { throw Error('offline') })).toMatchObject({ fallbackUsed: true, reply: expect.stringContaining('inflight') })
  })
  it('aborts pending request at MENTOR_TIMEOUT_MS', async () => {
    const controller = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), 20)
      return controller.signal
    })
    try {
      const fetcher: typeof fetch = (_, init) => new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(Error('aborted')), { once: true })
      })
      expect(await mentor({ track: 'legal' }, config, fetcher)).toMatchObject({ fallbackUsed: true })
      expect(timeout).toHaveBeenCalledWith(MENTOR_TIMEOUT_MS)
    } finally { timeout.mockRestore() }
  })
})

it('serves case materials, verifies both tracks, mentors and persists isolated progress across restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cross-domain-'))
  const open = () => buildApp({ config: { ...loadConfig(), productDbPath: join(dir, 'product.db'), identityMode: 'client', signedDeviceSessionEnabled: false, legacyHeaderLearnerId: true } }).app
  let app = open()
  const url = '/api/product/cross-domain/state'
  const headers = { 'x-learner-id': 'alice' }
  try {
    const list = (await app.inject('/api/product/cross-domain/cases')).json()
    expect(list.cases.map((c: {posts: unknown[]}) => c.posts.length)).toEqual([3, 3])
    expect(list.cases[0].documents).toHaveLength(3)
    expect(list.cases[1].contract.clauses).toHaveLength(4)
    expect(list.cases[1].contract.fullDocument.sections).toHaveLength(11)
    for (const history of [Array(9).fill({role:'mentor',text:'x'}), [{role:'user',text:'a'.repeat(1501)}], [{role:'system',text:'x'}]]) {
      expect((await app.inject({method:'POST',url:'/api/product/zhihu/domain-mentor',payload:{track:'legal',history}})).statusCode).toBe(400)
    }
    for (const payload of [voucher(), { scenarioId: legalId, picks }]) {
      expect((await app.inject({ method: 'POST', url: '/api/product/zhihu/domain-verify', payload })).json().passedAll).toBe(true)
    }
    expect((await app.inject({ method: 'POST', url: '/api/product/zhihu/domain-verify', payload: { ...voucher(), summary: null } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/product/zhihu/domain-mentor', payload: { track: 'legal' } })).json().fallbackUsed).toBe(true)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
    const progress = { activeTrack: 'legal', digestionByTrack: { accounting: 45 }, detourByTrack: { accounting: '销项' }, spoilerUsedByTrack: { legal: true }, accountingSummary: '外购', legalNotes: { '3.2': '无专项培训' } }
    expect((await app.inject({ method: 'PUT', url, headers, payload: progress })).json()).toMatchObject(progress)
    await app.close()
    app = open()
    expect((await app.inject({ method: 'GET', url, headers })).json()).toMatchObject(progress)
    expect((await app.inject({ method: 'GET', url, headers: { 'x-learner-id': 'bob' } })).json().legalNotes).toEqual({})
    expect((await app.inject({ method: 'PUT', url, headers, payload: { digestionByTrack: { legal: 100 } } })).json().digestionByTrack).toMatchObject({ accounting: 45, legal: 100 })
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
