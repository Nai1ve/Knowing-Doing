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
  label: string
  hint?: string
  ok: boolean
}
export interface TrialResult {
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
  return entries.reduce((sum, entry) => sum + (entry.dir === dir ? Number(entry.amount) : 0), 0)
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
  const has = (dir: 'dr' | 'cr', subject: string, amount: number) =>
    rows.some(
      (row) =>
        row.dir === dir &&
        normalizeSubject(row.subject) === normalizeSubject(subject) &&
        row.amount === amount,
    )
  const outputTax = rows.some((row) => normalizeSubject(row.subject).includes('销项税额'))
  const checks = [
    {
      label: '金额有效且借贷平衡',
      ok: rows.length === 3 && valid && dr === cr,
      hint: '按分重算三行借贷合计，检查方向、正数金额及小数位。',
    },
    ...(typeof input.summary === 'string'
      ? [
          {
            label: '凭证摘要已填写',
            ok: !!input.summary.trim(),
            hint: '这批货物从哪里来，领用后用途如何变化？',
          },
        ]
      : []),
    {
      label: '福利发放金额及借贷方向',
      ok: has('dr', ACCOUNTING_SUBJECTS[0], 113000),
      hint: '核对职工实际领用的含税福利成本。',
    },
    {
      label: '库存出库金额及借贷方向',
      ok: has('cr', ACCOUNTING_SUBJECTS[2], 100000),
      hint: '对照领用数量与发票不含税单价，库存应当增加还是减少？',
    },
    {
      label: '增值税明细科目及金额',
      ok: !outputTax && has('cr', ACCOUNTING_SUBJECTS[5], 13000),
      hint: '抵扣台账中哪一笔进项随用途改变需要调整？',
    },
  ]
  const errors = checks.filter((check) => !check.ok)
  const hint = outputTax ? '发票显示礼盒由谁生产？领用单上有对外销售记录吗？' : (errors[0]?.hint ?? '')
  const consequence = outputTax
    ? (valid && dr === cr ? '借贷虽平，但' : '') +
      '将外购福利误记为销项税额会导致当期申报表虚增收入 ¥100,000，触发金税四期比对预警！'
    : errors.length
      ? '凭证复核未通过：' + errors.map((e) => e.label).join('、') + '。'
      : ''
  return {
    passedAll: !errors.length,
    checks,
    hint,
    consequence,
    detourSummary: [...errors.map((e) => e.label), ...(outputTax ? ['将进项转出误作销项税额'] : [])].join(
      '、',
    ),
    postIndex: outputTax ? 2 : errors[0]?.label.startsWith('福利') ? 1 : 0,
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
      label: clause.id + ' · ' + ['第三条', '第六条', '第八条', '第十一条'][i] + ' ' + clause.title,
      ok: matches.length > 0 && matches.every(([, value]) => value === legalRules[i].pick),
      hint: legalRules[i].hint,
    }
  })
  const failed = checks.flatMap((c, i) => (c.ok ? [] : [i]))
  const first = legalRules[failed[0]]
  return {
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
      result?.checks?.length >= 4 &&
      result.checks.every((c) => typeof c?.ok === 'boolean' && typeof c.label === 'string') &&
      typeof result.consequence === 'string' &&
      typeof result.hint === 'string' &&
      [0, 1, 2].includes(result.postIndex)
    )
      return result
  } catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) throw error
  }
  return verifyLocal(input)
}
