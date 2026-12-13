import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiClient } from '@/api/client'
import { ACCOUNTING_SUBJECTS, LEGAL_CLAUSES } from '@/data/pathwayConfig'
import { initialEntries, verifyDomain, verifyLocal, type DomainInput } from './domainVerifier'
import { runStrategy } from './singleflightTrial'

afterEach(() => vi.restoreAllMocks())
describe('序列 8 核验', () => {
  it('rejects output tax even when totals balance, and verifies the corrected entry', () => {
    const entries = initialEntries()
    const input: DomainInput = { scenarioId: 'scenario-acc-vat-transfer', summary: '福利', entries }
    expect(verifyLocal(input).checks.map((c) => c.ok)).toEqual([true, true, true, true, false])
    entries[2].subject = ACCOUNTING_SUBJECTS[5]
    expect(verifyLocal(input).checks.every((c) => c.ok)).toBe(true)
    entries[0].amount = 100000
    expect(verifyLocal(input).checks.map((c) => c.ok)).toEqual([false, true, false, true, true])
    expect(verifyLocal(input).lawBasis).toMatch(/2026.*第 5 条.*第 22 条.*实施条例.*第 24 条/)
    input.summary = ' '
    entries[0].amount = 113000.001
    expect(
      verifyLocal(input)
        .checks.slice(0, 2)
        .every((check) => !check.ok),
    ).toBe(true)
  })
  it('requires exactly the three revisions and preserves the lawful control', () => {
    const picks = Object.fromEntries(LEGAL_CLAUSES.map((c) => [c.id, c.correct]))
    const input: DomainInput = { scenarioId: 'scenario-leg-labor-audit', picks }
    expect(verifyLocal(input).checks.every((c) => c.ok)).toBe(true)
    for (const [i, clause] of LEGAL_CLAUSES.entries()) {
      picks[clause.id] = clause.options.find((o) => o.key !== clause.correct)!.key
      expect(verifyLocal(input).checks.filter((c) => !c.ok)).toMatchObject([
        { label: expect.stringContaining(clause.title), hint: expect.any(String) },
      ])
      expect(verifyLocal(input).detourSummary).toContain(LEGAL_CLAUSES[i].id)
      picks[clause.id] = clause.correct
    }
  })
  it.each([new ApiError(404, 'missing'), new TypeError('offline')])(
    'falls back on unavailable endpoints',
    async (error) => {
      vi.spyOn(apiClient, 'request').mockRejectedValue(error)
      const input: DomainInput = {
        scenarioId: 'scenario-acc-vat-transfer',
        summary: '福利',
        entries: initialEntries(),
      }
      expect(await verifyDomain(input)).toEqual(verifyLocal(input))
    },
  )
  it('uses the remote diagnostic when the endpoint is available', async () => {
    const input: DomainInput = {
      scenarioId: 'scenario-acc-vat-transfer',
      summary: '福利',
      entries: initialEntries(),
    }
    const result = { ...verifyLocal(input), hint: '远程诊断' }
    vi.spyOn(apiClient, 'request').mockResolvedValue(result)
    expect(await verifyDomain(input)).toEqual(result)
  })
  it('runs overlapping promises and distinguishes cross-key queuing', async () => {
    expect((await runStrategy('naive')).checks[0].label).toContain('100 次')
    expect((await runStrategy('lock')).checks.map((c) => c.ok)).toEqual([true, false, true, true])
    expect((await runStrategy('singleflight')).checks.every((c) => c.ok)).toBe(true)
  })
})
