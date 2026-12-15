import { z } from 'zod'
import { accountingId, clauses, laborBasis, legalId, subjects, taxBasis } from './cases.js'

const entrySchema = z.object({
  dir: z.enum(['dr', 'cr', '']), subject: z.string().max(200), amount: z.number().nullable(),
})
const accountingSchema = z.object({
  scenarioId: z.literal(accountingId), mode: z.enum(['review', 'entry']).optional(),
  summary: z.string().max(4000).optional(), entries: z.array(entrySchema).max(100),
})
const legalSchema = z.object({
  scenarioId: z.literal(legalId), picks: z.record(z.string(), z.string().max(64)),
  notes: z.record(z.string(), z.string().max(4000)).optional(),
})
export const verifySchema = z.discriminatedUnion('scenarioId', [accountingSchema, legalSchema])

function normalizeSubject(text: string) {
  return text.normalize('NFKC').replace(/[\s—–-]/g, '')
}

export function verifyAccounting(input: z.infer<typeof accountingSchema>) {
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
    rows.some(row => row.dir === dir && [subject, ...aliases].some(c => normalizeSubject(row.subject) === normalizeSubject(c)) && row.amount === amount)
  const outputTax = rows.some(row => normalizeSubject(row.subject).includes('销项税额'))
  const checks = [
    { id: 'balance', label: '金额有效且借贷平衡', ok: rows.length === 3 && valid && dr === cr, hint: '按分重算三行借贷合计，检查方向、正数金额及小数位。' },
    ...(typeof input.summary === 'string' ? [{ id: 'summary', label: '凭证摘要已填写', ok: !!input.summary.trim(), hint: '这批货物从哪里来，领用后用途如何变化？' }] : []),
    { id: 'benefit', label: '福利发放金额及借贷方向', ok: has('dr', subjects.benefits, 113000), hint: '核对职工实际领用的含税福利成本。' },
    { id: 'stock', label: '库存出库金额及借贷方向', ok: has('cr', subjects.inventory, 100000, ['库存商品']), hint: '对照领用数量与发票不含税单价，库存应当增加还是减少？' },
    { id: 'tax', label: '增值税明细科目及金额', ok: !outputTax && has('cr', subjects.transfer, 13000), hint: '外购商品改用于内部集体福利不视同销售；抵扣台账中此前已抵扣的进项应如何处理？' },
  ]
  const errors = checks.filter(check => !check.ok)
  const hint = outputTax ? '没有对外销售不一定就没有销项税额（自产货物发福利属于视同应税交易）。请核对 FP-026：礼盒是外购还是自产？改发内部福利时，DK-026 里已抵扣的进项还能继续留着吗？' : errors[0]?.hint ?? ''
  const consequence = outputTax
    ? (valid && dr === cr ? '借贷虽平，但' : '') + '这 ¥13,000 会被错误归入销项税额，而抵扣台账中此前已抵扣的 ¥13,000 进项未转出。注意：并非“没销售就无销项”（自产发福利或外购对外赠送仍视同应税交易），本题关键在于「外购商品 + 改用于内部员工福利」，应按不得抵扣做进项税额转出。'
    : errors.length ? '凭证复核未通过：' + errors.map(e => e.label).join('、') + '。' : ''
  return { passedAll: !errors.length, checks, hint, consequence,
    detourSummary: [...errors.map(e => e.label), ...(outputTax ? ['将进项转出误作销项税额'] : [])].join('、'),
    postIndex: outputTax ? 2 : errors[0]?.id === 'benefit' ? 1 : 0, lawBasis: taxBasis }
}

const legalRules = [
  { pick: 'fix', hint: '招聘费用与有凭据的专项培训支出有什么区别？', risk: '普通离职违约金缺乏法定依据，不能据此向员工追偿。', post: 2 },
  { pick: 'fix', hint: '末位排名能证明不能胜任吗？培训或调岗后的表现有记录吗？', risk: '仅凭末位直接辞退可能构成违法解除，若不继续履行合同，面临经济补偿标准二倍（2N）的赔偿金。', post: 0 },
  { pick: 'fix', hint: '岗位实际接触哪些秘密，离职后按月补偿的基数是什么？', risk: '对未涉密员工限制择业可能不生效，符合条件且已履约的员工可主张离职后补偿。', post: 2 },
  { pick: 'keep', hint: '限制泄露秘密和限制去竞争企业任职，分别约束什么行为？', risk: '误删合法商业秘密保密义务会削弱合同保护，未做到零误杀。', post: 2 },
] as const

const clauseNumber = (key: string) => key.normalize('NFKC').replace(/\s/g, '').replace(/^第/, '').replace(/条$/, '')
export function verifyLegal(input: z.infer<typeof legalSchema>) {
  const picks = Object.entries(input.picks).map(([key, value]) => [clauseNumber(key), value])
  const checks = clauses.map((clause, i) => {
    const matches = picks.filter(([key]) => key === clauseNumber(clause.id))
    return { id: clause.id, label: clause.id + ' · ' + clause.title, ok: matches.length > 0 && matches.every(([, value]) => value === legalRules[i].pick), hint: legalRules[i].hint }
  })
  const failed = checks.flatMap((c, i) => c.ok ? [] : [i])
  const first = legalRules[failed[0]]
  return { passedAll: !failed.length, checks, consequence: failed.map(i => legalRules[i].risk).join(''),
    hint: first?.hint ?? '', detourSummary: failed.map(i => checks[i].label).join('、'), postIndex: first?.post ?? 0, lawBasis: laborBasis }
}
