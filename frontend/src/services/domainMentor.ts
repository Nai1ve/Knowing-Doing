import type { CareerTrackKey as Track } from '@/data/pathwayConfig'
import { apiClient } from '@/api/client'
import { isOfflineDemoMode } from './offlineDemo'

export interface MentorInput {
  track: Track
  question?: string
  summaryOrNote?: string
  failedChecks?: string[]
  hasAttempted: boolean
  askedDirectAnswer?: boolean
  history?: Array<{ role: 'user' | 'mentor'; text: string }>
  contextHint?: string
}
export interface MentorMessage {
  id: string
  role: 'user' | 'mentor'
  kind: 'diagnosis' | 'qa'
  consequence?: string
  text: string
  noteFeedback?: string
  attemptId?: string
  postIndex?: number
  status: 'sending' | 'done' | 'error'
  request?: Omit<MentorInput, 'history'>
}
export interface MentorReply {
  retryable?: boolean
  reply: string
  noteFeedback?: string
  recommendedPostIndex: number
  antiSpoilerTriggered: boolean
  fallbackUsed: boolean
}

export function evaluateSummaryOrNote(track: Track, note?: string) {
  if (note === undefined) return undefined
  if (track === 'accounting') {
    const missing = [
      [/外购|购入|采购/, '外购来源'],
      [/福利/, '集体福利用途'],
      [/进项(?:税额|税)?(?:已|需|应)?转出|转出.{0,6}进项/, '此前抵扣记录的变化'],
    ] as const
    const gaps = missing.filter(([pattern]) => !pattern.test(note)).map(([, element]) => element)
    return gaps.length
      ? '请根据三张单据在摘要中补明' + gaps.join('、') + '。'
      : '来源、用途和进项处理已写清，可附领用单号方便追溯。'
  }
  if (track === 'legal') {
    if (/猎头|培训|违约金/.test(note))
      return /未签|未约定|不属于|招聘成本|无专项/.test(note)
        ? '已指出费用性质或服务期依据，请再标出支持该判断的附件事实。'
        : '请注明猎头费的收款人，并核对专项培训支出与服务期约定。'
    if (/保密|竞业|秘密/.test(note)) return '请写清实际接密范围，并区分保守秘密与离职后限制择业的条件。'
    if (/绩效|末位|不胜任/.test(note)) return '请对照培训或调岗后的胜任记录，说明单凭排名解除的法律后果。'
    return '请用一句话把条款、附件事实与违法原因或合法边界连起来。'
  }
  return /finally|异常|超时/i.test(note)
    ? '补记失败后同键请求能否重试的观测结果。'
    : '请记录同键并发时的回源次数和异常后等待者的状态。'
}

function contextualHint(input: MentorInput): [string, 0 | 1 | 2] {
  const { track, question = '', contextHint = '', history = [] } = input
  if (track === 'accounting' && /平了|已平|借贷平|平衡/.test(question))
    return ['借贷平衡只核对两边合计。对照 LY-008 和 DK-026，金额相同就能证明税务明细与用途一致吗？', 2]
  const topics = {
    accounting: /所得税|汇算|自产|外购|销项|成本|金额|抵扣|进项|领用|发票|[A-Z]{2}-\d+/,
    legal: /猎头|培训费|违约金|保密|竞业|解除|末位|赔偿|2N|\d+\.\d+/,
    software: /finally|异常|清理|超时|并发|回源|不同键/i,
  }
  const recent = history.slice(-8).reverse()
  const previous = recent.find((turn) => topics[track].test(turn.text))?.text
  // Pointing refers to the visible document. Other follow-ups keep the last topic.
  const pointing = /这[一笔张条份个]|这里|当前/.test(question)
  const text = topics[track].test(question)
    ? question
    : (pointing && contextHint) || previous || contextHint || input.failedChecks?.join(' ') || ''
  if (track === 'accounting') {
    if (/DK-026|抵扣|进项/.test(text) && !/销项|所得税/.test(text))
      return ['看 DK-026 的已抵扣记录，再对照 LY-008。用途改变后，这笔税款还能照原样留在台账里吗？', 2]
    if (/LY-008|领用/.test(text))
      return ['LY-008 上的领用人和原计划购买者相同吗？哪张单据能证明这批礼盒的来源？', 0]
    if (/FP-026|发票/.test(text))
      return ['FP-026 显示这是外购商品（而非自产）。注意：没对外销售不代表没销项（自产发福利属于视同销售），本题关键是「外购 + 内部集体福利」如何处理已抵扣进项？', 0]
  }
  return localHint(track, text)
}

function localHint(track: Track, text: string): [string, 0 | 1 | 2] {
  if (track === 'accounting') {
    if (/所得税|汇算/.test(text))
      return [
        '礼盒发给员工后所有权转给了谁？企业所得税汇算时要单独判断视同销售收入和对应成本，你会从哪张单据确定数量？',
        2,
      ]
    if (/自产|外购|销项/.test(text))
      return ['FP-026 上谁是销售方？如果礼盒是自产或委托加工，增值税法第五条对福利领用的判断会怎样变化？', 2]
    if (/平衡|金额|成本/.test(text))
      return ['用领用数量乘以不含税单价，再查 DK-026：哪一笔原已抵扣的税款也要由福利承担？', 1]
    return ['从 FP-026 到 LY-008，哪张单据记录了用途变化？再看 DK-026，这次变化影响哪一期的进项？', 0]
  }
  if (track === 'legal') {
    if (/猎头|培训费|违约金|3\.2/.test(text))
      return [
        '猎头费付给招聘机构，附件里有为员工支付专项培训费用的凭据和服务期协议吗？普通试用期离职可以据什么约定违约金？',
        2,
      ]
    if (/保密|竞业|8\.4|11\.3/.test(text))
      return [
        '禁止泄密与限制下一份工作的范围一样吗？先核对运营专员实际接触的秘密，再看限制择业期间谁按月承担补偿。',
        2,
      ]
    if (/2N|赔偿/i.test(text))
      return ['先核对解除事由和履行程序：在什么情况下，员工可以请求继续履行合同或主张违法解除赔偿金？', 0]
    return ['两次排名末位能单独证明不能胜任吗？如果 HR 拟立即解除，培训或调岗后的考核记录在哪里？', 1]
  }
  if (/finally|异常|清理|超时/i.test(text))
    return [
      '设想首次回源抛错，同键的等待者会收到什么？沿 finally 检查 inflight 的清理时机，再观察下一次请求能否重新回源。',
      1,
    ]
  return ['让两个同键请求同时错过缓存，你预期发生几次回源？换成两个不同的键，等待关系应该怎样变化？', 0]
}

export async function askDomainMentor(input: MentorInput): Promise<MentorReply> {
  const online = !isOfflineDemoMode()
  if (online) {
    try {
      const answer = await apiClient.request<MentorReply>('/product/zhihu/domain-mentor', {
        method: 'POST',
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(17000),
      })
      if (
        typeof answer?.reply === 'string' &&
        answer.reply.trim() &&
        [0, 1, 2].includes(answer.recommendedPostIndex) &&
        typeof answer.antiSpoilerTriggered === 'boolean' &&
        typeof answer.fallbackUsed === 'boolean' &&
        (answer.noteFeedback === undefined || typeof answer.noteFeedback === 'string')
      )
        return answer
    } catch {
      /* Use the case-specific reading prompt below. */
    }
  }
  const { track, question = '', summaryOrNote } = input
  const noteFeedback = evaluateSummaryOrNote(track, summaryOrNote)
  const [hint, recommendedPostIndex] = contextualHint(input)
  const antiSpoilerTriggered =
    input.askedDirectAnswer === true || /直接.{0,8}(答案|分录|选项|代码)|标准答案|帮我填/.test(question)
  const fallback = {
    ...(online && !antiSpoilerTriggered ? { retryable: true } : {}),
    reply: antiSpoilerTriggered && !input.hasAttempted ? '请先亲手提交一次核验。' + hint : hint,
    ...(noteFeedback ? { noteFeedback } : {}),
    recommendedPostIndex,
    antiSpoilerTriggered,
    fallbackUsed: true,
  }
  return fallback
}

export const principles = {
  accounting: [
    {
      question: '外购发福利为何不是视同销售？',
      note: '没有对外销售不一定就没有销项（自产/委外货物发福利属于视同应税交易）。本题关键在于“外购商品 + 改用于内部员工集体福利”，按 2026《增值税法》第 22 条属于不得抵扣进项，应把 DK-026 已抵扣的 13,000 元转出。',
      post: 2,
    },
    {
      question: '用途变更为什么要看抵扣台账？',
      note: '发票记录税额，台账记录是否已抵扣。把 FP-026 与 DK-026 对上，再用 LY-008 确定用途改变的时间，才能判断此前的抵扣需要怎样调整。',
      post: 0,
    },
  ],
  legal: [
    {
      question: '猎头费算专项培训费吗？',
      note: '猎头费支付给招聘机构。审阅服务期约定时，另查为劳动者提供专项技术培训的费用凭据和服务期协议。',
      post: 2,
    },
    {
      question: '竞业限制与保密义务的区别？',
      note: '保密义务约束对秘密的使用和披露。竞业限制还影响离职后的择业，应核实接密事实、范围、期限及离职后的按月补偿。',
      post: 2,
    },
  ],
  software: [
    {
      question: 'Singleflight 如何避免异常死锁？',
      note: '让等待者共享任务的结果或异常。负责回源的任务在 finally 中清理自己的登记，下一次请求才有机会重试。',
      post: 1,
    },
    {
      question: '全局锁和按 key 合并有什么区别？',
      note: '全局锁会让无关请求一起排队。按键登记进行中的任务，同键共享，不同键仍能并行加载。',
      post: 0,
    },
  ],
}
export function offlinePrinciple(track: Track, question: string) {
  const pair = principles[track]
  const exact = pair.find((p) => p.question === question)
  if (exact) return exact
  const second = { accounting: /用途|抵扣|台账/, legal: /保密|竞业|涉密/, software: /全局|不同|并行|锁和/ }
  return pair[second[track].test(question) ? 1 : 0]
}
