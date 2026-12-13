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
}
export interface MentorReply {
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
      [/进项(?:税额|税)?(?:已|需|应)?转出|转出.{0,6}进项/, '已抵扣进项转出'],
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
  if (!isOfflineDemoMode()) {
    try {
      const answer = await apiClient.request<MentorReply>('/product/zhihu/domain-mentor', {
        method: 'POST',
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(3500),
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
  const [hint, recommendedPostIndex] = localHint(track, question.trim() || input.failedChecks?.join(' ') || '')
  const antiSpoilerTriggered =
    !input.hasAttempted &&
    (input.askedDirectAnswer === true || /直接.{0,8}(答案|分录|选项)|标准答案|帮我填/.test(question))
  const fallback = {
    reply: antiSpoilerTriggered ? '请先亲手提交一次核验。' + hint : hint,
    ...(noteFeedback ? { noteFeedback } : {}),
    recommendedPostIndex,
    antiSpoilerTriggered,
    fallbackUsed: true,
  }
  return fallback
}
