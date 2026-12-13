import type { ProductWorkspaceExecution, ProductWorkspaceCompletion } from '@/types/product'
import type { Check, TrialResult } from './domainVerifier'
type Execution = Pick<ProductWorkspaceExecution, 'id' | 'status' | 'exitCode' | 'stdout' | 'stderr'> & {
  truncated?: boolean
}
type Completion = Pick<ProductWorkspaceCompletion, 'status' | 'executionId'>
export interface PytestResult extends TrialResult {
  passedAll: boolean
  passed: number
  failed: number
  errors: number
  kind: 'passed' | 'assertion' | 'execution'
  stdout: string
  stderr: string
}
function clean(log: string) {
  return log
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n?/g, '\n')
}
const impacts = [
  [
    /different_keys?|distinct_keys?|cross_key|unrelated|independent_keys?|global_lock/,
    '不同键并行加载',
    '全局锁导致无关 key 排队等待，整体延迟飙升。',
  ],
  [
    /retry|recover|failure|exception|cleanup|cleaned|clears|error|timeout/,
    '异常后恢复',
    '首次回源异常后，后续同 key 请求无法恢复重试。',
  ],
  [/hot_read|cache_hit|warm|cached|second_read/, '热读命中', '已缓存的热点数据仍重复回源。'],
  [
    /same_key|hot_key|concurrent_cache_miss|coalesc|single_db|singleflight|dedup/,
    '同键并发合并',
    '同一热点键的并发请求会同时击穿缓存打向数据库。',
  ],
] as const
function describe(node: string, reason: string) {
  const suffix = node.match(/\[.*\]$/)?.[0] ?? ''
  const name = node
    .slice(0, node.length - suffix.length)
    .replace(/^.*[\\/]/, '')
    .split('::')
    .at(-1)!
    .replace(/\.py$/, '')
  const impact = impacts.find(([pattern]) => pattern.test(name.toLowerCase()))
  const label = (impact?.[1] ?? name.slice(0, 120)) + suffix
  const detail = reason
    .replace(/^AssertionError:\s*/, '')
    .replace(/\b(?:FAILED|ERROR)\s+\S+/g, '')
    .trim()
    .slice(0, 140)
  return { label, consequence: impact?.[2] ?? label + ' 未通过' + (detail ? ' · ' + detail : '') }
}
export function parsePytestExecution(execution: Execution, completion?: Completion | null): PytestResult {
  const stdout = clean(execution.stdout),
    stderr = clean(execution.stderr)
  const log = stdout + '\n' + stderr
  const lines = log.split('\n').map((l) => l.trim())
  const summary =
    lines
      .filter((line) =>
        /^(?:=+\s*)?\d+\s+(?:passed|failed|errors?|skipped|xfailed|xpassed|deselected|warnings?)\b/i.test(
          line,
        ),
      )
      .at(-1) ?? ''
  const count = (key: string) => Number(summary.match(new RegExp('(\\d+)\\s+' + key + '\\b', 'i'))?.[1] ?? 0)
  const passed = count('passed'),
    failed = count('failed'),
    errors = count('errors?')
  const nodes = new Map<string, { status: string; reason: string }>()
  for (const line of lines) {
    const short = line.match(/^(FAILED|ERROR|PASSED)\s+([^\[]+?(?:\[.*?\])?)(?:\s+-\s+(.+))?$/)
    const verbose = line.match(/^(.+?\.py::.+?)\s+(PASSED|FAILED|ERROR)(?:\s+\[\s*\d+%\])?$/)
    const node = short?.[2] ?? verbose?.[1],
      status = short?.[1] ?? verbose?.[2]
    if (!node || !status) continue
    if (!nodes.has(node) || status !== 'PASSED')
      nodes.set(node, { status, reason: short?.[3] || nodes.get(node)?.reason || '' })
  }
  const checks: Check[] = []
  const consequences = new Set<string>()
  let bad = 0,
    good = 0
  for (const [id, { status, reason }] of nodes) {
    const info = describe(id, reason)
    const ok = status === 'PASSED'
    if (ok) good++
    else {
      bad++
      consequences.add(status === 'ERROR' ? info.label + ' 执行异常' : info.consequence)
    }
    checks.push({ id, label: info.label, ok })
  }
  const base = {
    environment: 'Python 真实沙箱',
    passed,
    failed,
    errors,
    stdout,
    stderr,
    checks,
    postIndex: 1,
  }
  const invalid = (label: string) => {
    checks.push({ id: 'execution', label, ok: false })
    return {
      ...base,
      kind: 'execution' as const,
      passedAll: false,
      consequence: label,
      hint: '展开 PyTest 实测日志，检查执行环境和完成状态。',
    }
  }
  if (execution.status === 'timed_out') return invalid('沙箱执行超时')
  if (execution.status === 'rejected') return invalid('沙箱拒绝执行')
  if (!['succeeded', 'failed'].includes(execution.status)) return invalid('沙箱尚未执行完毕')
  if (execution.truncated || /\[(?:output )?truncated.*?\]|日志已?截断|output (?:was )?truncated/i.test(log))
    return invalid('实测日志被截断')
  if (/ERROR collecting|errors? during collection|collection failed/i.test(log))
    return invalid('PyTest 收集用例失败')
  if (execution.exitCode === 5 || /no tests ran|collected 0 items/i.test(log))
    return invalid('未发现测试用例')
  if (errors || [...nodes.values()].some((n) => n.status === 'ERROR')) return invalid('PyTest 用例执行异常')
  if (execution.exitCode !== 0 && execution.exitCode !== 1) return invalid('沙箱退出异常')
  if (!summary) return invalid('实测日志缺少最终汇总')
  if (bad > failed || good > passed) return invalid('测试明细与汇总不一致')
  // Quiet output omits successful node ids. Never infer names from the current case.
  const unnamed = passed - good
  if (unnamed > 0 && unnamed <= 100) {
    for (let i = 0; i < unnamed; i++)
      checks.push({ id: 'passed-' + i, label: '通过用例 ' + (good + i + 1), ok: true })
  } else if (unnamed > 100) checks.push({ id: 'passed', label: unnamed + ' 项测试通过', ok: true })
  if (failed) {
    if (execution.status !== 'failed' || execution.exitCode !== 1) return invalid('执行状态与失败汇总不一致')
    if (failed > bad) {
      checks.push({ id: 'failed', label: failed - bad + ' 项失败未列出用例', ok: false })
      consequences.add('部分测试未通过，请核对断言日志。')
    }
    return {
      ...base,
      kind: 'assertion',
      passedAll: false,
      consequence: [...consequences].join(' '),
      hint: '对照失败用例，检查并发读取与异常清理。',
    }
  }
  if (!passed) return invalid('没有已通过的测试')
  if (execution.status !== 'succeeded' || execution.exitCode !== 0) return invalid('执行状态与通过汇总不一致')
  if (!execution.id || completion?.executionId !== execution.id || completion.status !== 'verified')
    return invalid('本次执行尚未获得核验确认')
  return { ...base, kind: 'passed', passedAll: true, consequence: '', hint: '' }
}
