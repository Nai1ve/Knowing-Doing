import { isOfflineDemoMode } from './offlineDemo'
export { isOfflineDemoMode } from './offlineDemo'
import { apiClient, ApiError } from '@/api/client'
import { ACCOUNTING_SUBJECTS, LEGAL_CLAUSES, taxBasis, laborBasis } from '@/data/pathwayConfig'

export interface Entry {
  dir: 'dr' | 'cr' | ''
  subject: string
  amount: number | null
}
export interface Check {
  id?: string
  label: string
  hint?: string
  ok: boolean
}
export interface TrialResult {
  attemptId?: string
  environment?: string
  checks: Check[]
  consequence: string
  hint: string
  postIndex: number
  detourSummary?: string
  lawBasis?: string
  passedAll?: boolean
  practiceRunId?: string
}
export type DomainInput =
  | { scenarioId: 'scenario-acc-vat-transfer'; mode?: 'review' | 'entry'; summary: string; entries: Entry[] }
  | { scenarioId: 'scenario-leg-labor-audit'; picks: Record<string, string>; notes?: Record<string, string> }

export function initialEntries(): Entry[] {
  return [
    { dir: 'dr', subject: ACCOUNTING_SUBJECTS[0], amount: 113000 },
    { dir: 'cr', subject: ACCOUNTING_SUBJECTS[2], amount: 100000 },
    { dir: 'cr', subject: ACCOUNTING_SUBJECTS[4], amount: 13000 },
  ]
}

export function total(entries: Entry[], dir: Entry['dir']) {
  return totalCents(entries, dir) / 100
}
export function totalCents(entries: Entry[], dir: Entry['dir']) {
  return entries.reduce((sum, row) => sum + (row.dir === dir ? Math.round(Number(row.amount) * 100) : 0), 0)
}

function normalizeSubject(text: string) {
  return text.normalize('NFKC').replace(/[\s—–-]/g, '')
}

function verifyAccounting(input: Extract<DomainInput, { entries: Entry[] }>) {
  const rows = input.entries
  let dr = 0
  let cr = 0
  const valid = rows.every(({ dir, amount }) => {
    if (!dir || amount === null || !Number.isFinite(amount) || amount <= 0 || amount > 999999999) return false
    const cents = Math.round(amount * 100)
    if (cents / 100 !== amount) return false
    if (dir === 'dr') dr += cents
    else cr += cents
    return true
  })
  const has = (dir: 'dr' | 'cr', subject: string, amount: number, aliases: string[] = []) =>
    rows.some(
      (row) =>
        row.dir === dir &&
        [subject, ...aliases].some((candidate) => normalizeSubject(row.subject) === normalizeSubject(candidate)) &&
        row.amount === amount,
    )
  const outputTax = rows.some((row) => normalizeSubject(row.subject).includes('销项税额'))
  const checks = [
    {
      id: 'balance',
      label: '金额有效且借贷平衡',
      ok: rows.length === 3 && valid && dr === cr,
      hint: '按分重算三行借贷合计，检查方向、正数金额及小数位。',
    },
    ...(typeof input.summary === 'string'
      ? [
          {
            id: 'summary',
            label: '凭证摘要已填写',
            ok: !!input.summary.trim(),
            hint: '这批货物从哪里来，领用后用途如何变化？',
          },
        ]
      : []),
    {
      id: 'benefit',
      label: '福利发放金额及借贷方向',
      ok: has('dr', ACCOUNTING_SUBJECTS[0], 113000),
      hint: '核对职工实际领用的含税福利成本。',
    },
    {
      id: 'stock',
      label: '库存出库金额及借贷方向',
      ok: has('cr', ACCOUNTING_SUBJECTS[2], 100000, ['库存商品']),
      hint: '对照领用数量与发票不含税单价，库存应当增加还是减少？',
    },
    {
      id: 'tax',
      label: '增值税明细科目及金额',
      ok: !outputTax && has('cr', ACCOUNTING_SUBJECTS[5], 13000),
      hint: '外购商品改用于内部集体福利不视同销售；抵扣台账中此前已抵扣的进项应如何处理？',
    },
  ]
  const errors = checks.filter((check) => !check.ok)
  const hint = outputTax
    ? '没有对外销售不一定就没有销项税额（自产货物发福利属于视同应税交易）。请核对 FP-026：礼盒是外购还是自产？改发内部福利时，DK-026 里已抵扣的进项还能继续留着吗？'
    : (errors[0]?.hint ?? '')
  const consequence = outputTax
    ? (valid && dr === cr ? '借贷虽平，但' : '') +
      '这 ¥13,000 会被错误归入销项税额，而抵扣台账中此前已抵扣的 ¥13,000 进项未转出。注意：并非“没销售就无销项”（自产发福利或外购对外赠送仍视同应税交易），本题关键在于「外购商品 + 改用于内部员工福利」，应按不得抵扣做进项税额转出。'
    : errors.length
      ? '凭证复核未通过：' + errors.map((e) => e.label).join('、') + '。'
      : ''
  return {
    environment: '本地规则核验',
    passedAll: !errors.length,
    checks,
    hint,
    consequence,
    detourSummary: [...errors.map((e) => e.label), ...(outputTax ? ['将进项转出误作销项税额'] : [])].join(
      '、',
    ),
    postIndex: outputTax ? 2 : errors[0]?.id === 'benefit' ? 1 : 0,
    lawBasis: taxBasis,
  }
}

const legalRules = [
  {
    pick: 'fix',
    hint: '招聘费用与有凭据的专项培训支出有什么区别？',
    risk: '普通离职违约金缺乏法定依据，不能据此向员工追偿。',
    post: 2,
  },
  {
    pick: 'fix',
    hint: '末位排名能证明不能胜任吗？培训或调岗后的表现有记录吗？',
    risk: '仅凭末位直接辞退可能构成违法解除，若不继续履行合同，面临经济补偿标准二倍（2N）的赔偿金。',
    post: 0,
  },
  {
    pick: 'fix',
    hint: '岗位实际接触哪些秘密，离职后按月补偿的基数是什么？',
    risk: '对未涉密员工限制择业可能不生效，符合条件且已履约的员工可主张离职后补偿。',
    post: 2,
  },
  {
    pick: 'keep',
    hint: '限制泄露秘密和限制去竞争企业任职，分别约束什么行为？',
    risk: '误删合法商业秘密保密义务会削弱合同保护，未做到零误杀。',
    post: 2,
  },
] as const

const clauseNumber = (key: string) =>
  key.normalize('NFKC').replace(/\s/g, '').replace(/^第/, '').replace(/条$/, '')
function verifyLegal(input: Extract<DomainInput, { picks: Record<string, string> }>) {
  const picks = Object.entries(input.picks).map(([key, value]) => [clauseNumber(key), value])
  const checks = LEGAL_CLAUSES.map((clause, i) => {
    const matches = picks.filter(([key]) => key === clauseNumber(clause.id))
    return {
      id: clause.id,
      label: clause.id + ' · ' + ['第三条', '第六条', '第八条', '第十一条'][i] + ' ' + clause.title,
      ok: matches.length > 0 && matches.every(([, value]) => value === legalRules[i].pick),
      hint: legalRules[i].hint,
    }
  })
  const failed = checks.flatMap((c, i) => (c.ok ? [] : [i]))
  const first = legalRules[failed[0]]
  return {
    environment: '本地规则核验',
    passedAll: !failed.length,
    checks,
    consequence: failed.map((i) => legalRules[i].risk).join(''),
    hint: first?.hint ?? '',
    detourSummary: failed.map((i) => checks[i].label).join('、'),
    postIndex: first?.post ?? 0,
    lawBasis: laborBasis,
  }
}

export function verifyLocal(input: DomainInput): TrialResult {
  return input.scenarioId === 'scenario-acc-vat-transfer' ? verifyAccounting(input) : verifyLegal(input)
}
export async function verifyDomain(input: DomainInput): Promise<TrialResult> {
  if (isOfflineDemoMode()) return verifyLocal(input)
  try {
    const result = await apiClient.request<TrialResult>('/product/zhihu/domain-verify', {
      method: 'POST',
      headers: { 'X-Learner-Id': localStorage.getItem('zhixing.learner.id') || 'anonymous' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(2500),
    })
    if (
      result?.checks?.length === (input.scenarioId === 'scenario-acc-vat-transfer' ? 5 : 4) &&
      result.checks.every((c) => typeof c?.ok === 'boolean' && typeof c.label === 'string') &&
      typeof result.consequence === 'string' &&
      typeof result.hint === 'string' &&
      [0, 1, 2].includes(result.postIndex)
    ) {
      const local = verifyLocal(input)
      return {
        ...result,
        environment: result.environment ?? '在线规则核验',
        checks: result.checks.map((check, i) => ({ ...check, id: check.id ?? local.checks[i].id })),
      }
    }
  } catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) throw error
  }
  return verifyLocal(input)
}
