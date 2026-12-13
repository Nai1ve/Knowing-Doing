import { it, expect } from 'vitest'
import { parsePytestExecution } from './pytestResult'
const ok = { id: 'run-2', status: 'succeeded' as const, exitCode: 0, stdout: '2 passed in 0.23s', stderr: '' }
const verified = { executionId: 'run-2', status: 'verified' as const }
it('requires an exact verified completion and nonempty success evidence', () => {
  expect(parsePytestExecution(ok, verified)).toMatchObject({ passedAll: true, passed: 2, failed: 0 })
  for (const c of [
    null,
    undefined,
    { ...verified, executionId: 'run-1' },
    { ...verified, status: 'pending' as const },
    { ...verified, status: 'not_matched' as const },
  ]) {
    const r = parsePytestExecution(ok, c)
    expect(r.passedAll).toBe(false)
    expect(r.checks.some((c) => !c.ok)).toBe(true)
  }
})
it('preserves parameterized node ids, strips colors and deduplicates verbose and short failures', () => {
  const a = 'tests/test_cache.py::TestCache::test_same_key[a-1]'
  const b = a.replace('[a-1]', '[b - 2]')
  const result = parsePytestExecution({
    ...ok,
    status: 'failed',
    exitCode: 1,
    stdout:
      a +
      ' FAILED [ 30%]\r\n\x1b[31mFAILED ' +
      a +
      ' - assert 3 == 1\x1b[0m\r\nFAILED ' +
      b +
      '\r\n=== 2 failed, 1 passed in 0.8s ===',
  })
  expect(result).toMatchObject({ passedAll: false, kind: 'assertion', failed: 2, passed: 1 })
  expect(result.stdout).not.toMatch(/[\x1b\r]/)
  expect(result.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual([a, b])
  expect(result.consequence).toContain('击穿缓存')
})
it.each([
  ['test_concurrent_cache_miss_coalesces_to_single_db_query', '击穿缓存'],
  ['test_different_keys', '全局锁'],
  ['test_inflight_slot_is_cleaned_up_after_loader_failure', '重试'],
  ['test_hot_read', '重复回源'],
  ['test_special', 'test_special 未通过 · assert 1 == 2'],
])('reports %s without raw paths', (name, impact) => {
  const r = parsePytestExecution(
    {
      ...ok,
      status: 'failed',
      exitCode: 1,
      stdout: 'FAILED tests/test_singleflight.py::' + name + ' - assert 1 == 2\n1 failed in 0.04s',
    },
    verified,
  )
  expect(r.consequence).toContain(impact)
  expect(r.consequence).not.toContain('FAILED')
  expect(r.passedAll).toBe(false)
})
it.each(['rejected', 'timed_out', 'running', 'queued', 'failed'] as const)(
  'rejects %s despite a successful stdout',
  (status) => {
    expect(parsePytestExecution({ ...ok, status }, verified)).toMatchObject({
      kind: 'execution',
      passedAll: false,
    })
  },
)
it.each([
  '',
  '[truncated]\n2 passed',
  'no tests ran',
  'ERROR collecting tests/test_one.py',
  'ERROR tests/a.py::test_a[x]\n1 error in 0.2s',
])('does not fabricate success from %s', (stdout) => {
  expect(parsePytestExecution({ ...ok, stdout }, verified)).toMatchObject({
    kind: 'execution',
    passedAll: false,
  })
})
