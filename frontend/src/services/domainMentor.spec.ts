// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '@/api/client'
import { askDomainMentor } from './domainMentor'
import { isOfflineDemoMode, verifyDomain, initialEntries } from './domainVerifier'

afterEach(() => {
  sessionStorage.clear()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

it('keeps the entire offline verification and tutoring path local until explicitly switched online', async () => {
  const request = vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('connection lost'))
  history.replaceState(null, '', '/?demo=offline')
  expect(isOfflineDemoMode()).toBe(true)
  history.replaceState(null, '', '/overview')
  expect(isOfflineDemoMode()).toBe(true)
  await verifyDomain({ scenarioId: 'scenario-acc-vat-transfer', entries: initialEntries(), summary: '' })
  const answer = await askDomainMentor({
    track: 'accounting',
    hasAttempted: false,
    summaryOrNote: '发礼盒',
    question: '直接给答案',
  })
  expect(answer).toMatchObject({
    fallbackUsed: true,
    antiSpoilerTriggered: true,
    noteFeedback: expect.stringMatching(/外购.*福利.*抵扣/),
  })
  expect(request).not.toHaveBeenCalled()
  history.replaceState(null, '', '/?demo=online')
  expect(isOfflineDemoMode()).toBe(false)
  const legal = await askDomainMentor({
    track: 'legal',
    question: '猎头费算培训吗？',
    hasAttempted: true,
    summaryOrNote: '未签专项培训协议',
  })
  expect(legal).toMatchObject({
    reply: expect.stringContaining('招聘机构'),
    noteFeedback: expect.stringContaining('附件'),
    recommendedPostIndex: 2,
    fallbackUsed: true,
  })
  expect(request).toHaveBeenCalledWith(
    '/product/zhihu/domain-mentor',
    expect.objectContaining({ method: 'POST' }),
  )
})

it('returns live mentor feedback and the recommended post', async () => {
  const response = {
    reply: '这张领用单记录了什么？',
    noteFeedback: '请补充用途。',
    recommendedPostIndex: 1,
    fallbackUsed: false,
    antiSpoilerTriggered: false,
  }
  vi.spyOn(apiClient, 'request').mockResolvedValue(response)
  expect(
    await askDomainMentor({ track: 'accounting', hasAttempted: true, summaryOrNote: '外购礼盒' }),
  ).toEqual(response)
})

it('resolves a follow-up against the selected ledger and the prior topic offline', async () => {
  history.replaceState(null, '', '/?demo=offline')
  const input = {
    track: 'accounting' as const,
    hasAttempted: true,
    history: [{ role: 'user' as const, text: '外购商品怎么核对' }],
  }
  expect(
    (await askDomainMentor({ ...input, contextHint: 'DK-026', question: '那这一笔呢？' })).reply,
  ).toContain('DK-026')
  expect((await askDomainMentor({ ...input, question: '已经平了为什么还会错？' })).reply).toContain('合计')
})
