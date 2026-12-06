import { describe, expect, it } from 'vitest'
import { matchShowcaseArchetype, runDualStagePreflight } from '../src/zhihu-dynamic-sandbox.js'

describe('zhihu-dynamic-sandbox (dual-track routing & host preflight)', () => {
  it('matches known engineering archetypes cleanly and returns null for unseen long-tail topics', () => {
    const sf = matchShowcaseArchetype('缓存击穿 Singleflight 合并请求', [])
    expect(sf?.scenarioId).toBe('scenario-a-singleflight')

    const ai = matchShowcaseArchetype('大模型 Structured Output JSON Schema 校验', [])
    expect(ai?.scenarioId).toBe('case-ai-structured-output')

    const em = matchShowcaseArchetype('嵌入式 SPSC 无锁 RingBuffer 环形缓冲区', [])
    expect(em?.scenarioId).toBe('case-embedded-ringbuffer')

    const unseen = matchShowcaseArchetype('令牌桶限流算法防止突发流量打垮下游', [])
    expect(unseen).toBeNull()
  })

  it('verifies dual-stage host preflight (starter fails, reference passes)', async () => {
    const okResult = await runDualStagePreflight({
      starterFilePath: 'src/solution.py',
      starterCode: 'class TokenBucket:\n    def allow(self, cost=1):\n        return True  # bug: never throttles\n',
      referenceCode:
        'class TokenBucket:\n    def __init__(self, cap=2):\n        self.tokens = cap\n    def allow(self, cost=1):\n        if self.tokens >= cost:\n            self.tokens -= cost\n            return True\n        return False\n',
      testFilePath: 'tests/test_case.py',
      testCode:
        'from src.solution import TokenBucket\n\ndef test_burst_throttled():\n    b = TokenBucket()\n    results = [b.allow() for _ in range(5)]\n    assert results.count(True) == 2\n    assert results.count(False) == 3\n',
    })
    expect(okResult.ok).toBe(true)
    expect(okResult.durationMs).toBeLessThan(8_000)

    const badStarterResult = await runDualStagePreflight({
      starterFilePath: 'src/solution.py',
      starterCode: 'def answer():\n    return 42\n',
      referenceCode: 'def answer():\n    return 42\n',
      testFilePath: 'tests/test_case.py',
      testCode: 'from src.solution import answer\n\ndef test_answer():\n    assert answer() == 42\n',
    })
    expect(badStarterResult.ok).toBe(false)
    expect(badStarterResult.errorSummary).toContain('意外通过')
  })
})
