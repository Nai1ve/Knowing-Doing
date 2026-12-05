import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  HttpModelClient,
  ModelClientError,
  chatCompletionsUrl,
  isDeepSeekEndpoint,
  loadModelGatewayConfig,
  parseJsonCandidate,
  resolveRoleModelConfig,
  stripThinkingAndFences,
  type ModelCallLogEntry,
} from '../src/llm/index.js'

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
}

describe('llm/config', () => {
  it('resolves role override > MODEL_* > legacy ZHIXING_MODEL_* > built-in defaults', () => {
    const config = loadModelGatewayConfig({
      ZHIXING_MODEL_BASE_URL: 'https://legacy.example.com/v1/',
      ZHIXING_MODEL_API_KEY: 'legacy-key',
      ZHIXING_MODEL_NAME: 'legacy-model',
      ZHIXING_MODEL_TIMEOUT_MS: '45000',
      MODEL_BASE_URL: 'https://api.deepseek.com/',
      MODEL_API_KEY: 'global-key',
      MODEL_NAME: 'deepseek-chat',
      MODEL_TIMEOUT_MS: '90000',
      PLANNER_MODEL_NAME: 'deepseek-reasoner',
      WRITING_MODEL_BASE_URL: 'https://api.openai.com/v1/',
      WRITING_MODEL_API_KEY: 'openai-key',
      WRITING_MODEL_NAME: 'gpt-4.1',
      WRITING_MODEL_TIMEOUT_MS: '60000',
    })

    expect(resolveRoleModelConfig(config, 'planner')).toEqual({
      role: 'planner',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'global-key',
      model: 'deepseek-reasoner',
      timeoutMs: 90000,
    })

    expect(resolveRoleModelConfig(config, 'tutor')).toEqual({
      role: 'tutor',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'global-key',
      model: 'deepseek-chat',
      timeoutMs: 90000,
    })

    expect(resolveRoleModelConfig(config, 'writing')).toEqual({
      role: 'writing',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'openai-key',
      model: 'gpt-4.1',
      timeoutMs: 60000,
    })
  })

  it('falls back to legacy ZHIXING_MODEL_* when MODEL_* is absent', () => {
    const config = loadModelGatewayConfig({
      ZHIXING_MODEL_BASE_URL: 'https://api.deepseek.com/',
      ZHIXING_MODEL_API_KEY: 'legacy-key',
      ZHIXING_MODEL_NAME: 'deepseek-flash',
      ZHIXING_MODEL_TIMEOUT_MS: '30000',
    })

    expect(resolveRoleModelConfig(config, 'builder')).toEqual({
      role: 'builder',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'legacy-key',
      model: 'deepseek-flash',
      timeoutMs: 30000,
    })
  })

  it('rejects non-positive timeout values and detects DeepSeek endpoints accurately', () => {
    expect(() => loadModelGatewayConfig({ MODEL_TIMEOUT_MS: '0' })).toThrow('MODEL_TIMEOUT_MS')
    expect(() => loadModelGatewayConfig({ PLANNER_MODEL_TIMEOUT_MS: '-5' })).toThrow('PLANNER_MODEL_TIMEOUT_MS')

    expect(isDeepSeekEndpoint('https://api.deepseek.com')).toBe(true)
    expect(isDeepSeekEndpoint('https://api.deepseek.com/v1')).toBe(true)
    expect(isDeepSeekEndpoint('https://api.openai.com/v1')).toBe(false)
    expect(isDeepSeekEndpoint('http://127.0.0.1:11434/v1')).toBe(false)

    expect(chatCompletionsUrl('https://api.deepseek.com/')).toBe('https://api.deepseek.com/chat/completions')
    expect(chatCompletionsUrl('https://api.deepseek.com/chat/completions')).toBe(
      'https://api.deepseek.com/chat/completions',
    )
  })
})

describe('HttpModelClient', () => {
  it('attaches thinking:{type:disabled} only on DeepSeek endpoints unless disableThinking is false', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return jsonResponse({
        model: 'test-model',
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      })
    }) as unknown as typeof fetch

    const client = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
        roles: {
          writing: {
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'oa-key',
            model: 'gpt-4o-mini',
          },
        },
      },
      fetchImpl,
      logger: () => undefined,
    })

    // 1. DeepSeek default (omitted) -> thinking disabled attached
    await client.chat('planner', { messages: [{ role: 'user', content: 'hi' }] })
    // 2. DeepSeek explicit true -> thinking disabled attached
    await client.chat('planner', { messages: [{ role: 'user', content: 'hi' }], disableThinking: true })
    // 3. DeepSeek explicit false -> thinking omitted
    await client.chat('planner', { messages: [{ role: 'user', content: 'hi' }], disableThinking: false })
    // 4. Non-DeepSeek endpoint even with disableThinking: true -> thinking NEVER attached
    await client.chat('writing', { messages: [{ role: 'user', content: 'hi' }], disableThinking: true })

    expect(bodies[0].thinking).toEqual({ type: 'disabled' })
    expect(bodies[1].thinking).toEqual({ type: 'disabled' })
    expect(bodies[2]).not.toHaveProperty('thinking')
    expect(bodies[3]).not.toHaveProperty('thinking')
  })

  it('retries 429 and 500 with backoff and succeeds, while failing immediately on 401/400/403', async () => {
    const sleepCalls: number[] = []
    const logs: ModelCallLogEntry[] = []

    let callIndex = 0
    const retryFetch = vi.fn(async () => {
      callIndex += 1
      if (callIndex === 1) return jsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '1' })
      if (callIndex === 2) return jsonResponse({ error: 'server error' }, 500)
      return jsonResponse({
        model: 'deepseek-chat',
        choices: [{ message: { content: 'recovered' } }],
        usage: { prompt_tokens: 15, completion_tokens: 5 },
      })
    }) as unknown as typeof fetch

    const client = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl: retryFetch,
      sleep: async (ms) => {
        sleepCalls.push(ms)
      },
      logger: (entry) => logs.push(entry),
      baseRetryDelayMs: 200,
    })

    const res = await client.chat('planner', { messages: [{ role: 'user', content: 'ping' }], retries: 2 })
    expect(res.content).toBe('recovered')
    expect(res.usage.promptTokens).toBe(15)
    expect(res.usage.completionTokens).toBe(5)
    expect(retryFetch).toHaveBeenCalledTimes(3)
    expect(sleepCalls).toEqual([1000, 400])
    expect(logs[0]).toMatchObject({
      role: 'planner',
      operation: 'chat',
      model: 'deepseek-chat',
      attempts: 3,
      repaired: false,
      errorCode: null,
    })

    // 401 must fail immediately without retry
    for (const status of [400, 401, 403]) {
      const noRetryFetch = vi.fn(async () => jsonResponse({ error: 'denied' }, status)) as unknown as typeof fetch
      const noRetryLogs: ModelCallLogEntry[] = []
      const strictClient = new HttpModelClient({
        config: {
          default: {
            baseUrl: 'https://api.deepseek.com',
            apiKey: 'bad-key',
            model: 'deepseek-chat',
            timeoutMs: 10_000,
          },
        },
        fetchImpl: noRetryFetch,
        sleep: async () => undefined,
        logger: (entry) => noRetryLogs.push(entry),
      })

      await expect(
        strictClient.chat('tutor', { messages: [{ role: 'user', content: 'hi' }], retries: 2 }),
      ).rejects.toMatchObject({
        name: 'ModelClientError',
        code: `model_http_${status}`,
        retryable: false,
        statusCode: status,
      })
      expect(noRetryFetch).toHaveBeenCalledTimes(1)
      expect(noRetryLogs[0]).toMatchObject({
        role: 'tutor',
        attempts: 1,
        errorCode: `model_http_${status}`,
      })
    }
  })

  it('parses tool calls in chat() even when assistant content is null', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        model: 'deepseek-chat',
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'search_evidence', arguments: '{"query":"EXPLAIN"}' },
                },
              ],
            },
          },
        ],
      }),
    ) as unknown as typeof fetch

    const client = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl,
      logger: () => undefined,
    })

    const res = await client.chat('writing', {
      messages: [{ role: 'user', content: '查证据' }],
      tools: [{ type: 'function', function: { name: 'search_evidence', parameters: { type: 'object' } } }],
    })
    expect(res.content).toBe('')
    expect(res.toolCalls).toEqual([
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'search_evidence', arguments: '{"query":"EXPLAIN"}' },
      },
    ])
  })

  it('streams incremental deltas across chunk boundaries and retries only before first delta', async () => {
    let attempt = 0
    const fetchImpl = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        return jsonResponse({ error: 'transient' }, 503)
      }
      return sseResponse([
        'data: {"model":"deepseek-chat","choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"con',
        'tent":"好，世界"}}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":8}}\n\n',
        'data: [DONE]\n\n',
      ])
    }) as unknown as typeof fetch

    const deltas: string[] = []
    const client = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl,
      sleep: async () => undefined,
      logger: () => undefined,
    })

    const res = await client.stream(
      'tutor',
      { messages: [{ role: 'user', content: '你好' }], retries: 2 },
      (delta) => {
        deltas.push(delta)
      },
    )

    expect(attempt).toBe(2)
    expect(deltas).toEqual(['你', '好，世界'])
    expect(res.content).toBe('你好，世界')
    expect(res.usage.promptTokens).toBe(20)
    expect(res.usage.completionTokens).toBe(8)
  })

  it('strips thinking tags & markdown fences and repairs broken JSON or Zod schema mismatches', async () => {
    expect(stripThinkingAndFences('<think>reasoning</think>\n```json\n{"a":1}\n```')).toBe('{"a":1}')
    expect(parseJsonCandidate('prefix text {"a": 1, "b": "x}"} trailing')).toEqual({
      ok: true,
      value: { a: 1, b: 'x}' },
    })

    const TargetSchema = z.object({
      title: z.string().min(2),
      count: z.number().int().min(1),
    })

    // Case 1: fenced + <think> valid on first attempt -> repaired: false
    const directClient = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl: vi.fn(async () =>
        jsonResponse({
          choices: [{ message: { content: '<think>draft</think>\n```json\n{"title":"索引优化","count":3}\n```' } }],
          usage: { prompt_tokens: 10, completion_tokens: 12 },
        }),
      ) as unknown as typeof fetch,
      logger: () => undefined,
    })
    const directRes = await directClient.structured(
      'planner',
      { messages: [{ role: 'user', content: 'gen' }] },
      TargetSchema,
    )
    expect(directRes.data).toEqual({ title: '索引优化', count: 3 })
    expect(directRes.repaired).toBe(false)

    // Case 2: round 0 invalid JSON -> round 1 invalid Zod -> round 2 repaired valid JSON
    const sentPayloads: Array<{ messages: Array<{ role: string; content: string }> }> = []
    const logs: ModelCallLogEntry[] = []
    let round = 0
    const repairFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      sentPayloads.push(JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> })
      round += 1
      if (round === 1) {
        return jsonResponse({
          choices: [{ message: { content: '{"title": "索引优化", "count": }' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        })
      }
      if (round === 2) {
        return jsonResponse({
          choices: [{ message: { content: '{"title": "A", "count": 0}' } }],
          usage: { prompt_tokens: 20, completion_tokens: 6 },
        })
      }
      return jsonResponse({
        choices: [{ message: { content: '{"title": "慢查询排查", "count": 2}' } }],
        usage: { prompt_tokens: 30, completion_tokens: 7 },
      })
    }) as unknown as typeof fetch

    const repairClient = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl: repairFetch,
      logger: (entry) => logs.push(entry),
    })

    const repairedRes = await repairClient.structured(
      'builder',
      { messages: [{ role: 'user', content: '输出蓝图' }] },
      TargetSchema,
      { maxRepairRounds: 2 },
    )

    expect(repairedRes.data).toEqual({ title: '慢查询排查', count: 2 })
    expect(repairedRes.repaired).toBe(true)
    expect(repairedRes.usage.promptTokens).toBe(60)
    expect(repairedRes.usage.completionTokens).toBe(18)
    // Verify round 2 repair prompt includes Zod field paths
    const lastRepairPrompt = sentPayloads[2].messages.at(-1)?.content ?? ''
    expect(lastRepairPrompt).toContain('title')
    expect(lastRepairPrompt).toContain('count')
    expect(logs[0]).toMatchObject({
      role: 'builder',
      operation: 'structured',
      repaired: true,
      attempts: 3,
      errorCode: null,
    })

    // Case 3: exhausted repair rounds throws structured ModelClientError
    const failingClient = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'ds-key',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      fetchImpl: vi.fn(async () =>
        jsonResponse({ choices: [{ message: { content: '{"title": "", "count": -1}' } }] }),
      ) as unknown as typeof fetch,
      logger: () => undefined,
    })

    await expect(
      failingClient.structured('planner', { messages: [{ role: 'user', content: 'gen' }] }, TargetSchema, {
        maxRepairRounds: 1,
      }),
    ).rejects.toBeInstanceOf(ModelClientError)
  })

  it('throws model_not_configured immediately when API key is missing', async () => {
    const client = new HttpModelClient({
      config: {
        default: {
          baseUrl: 'https://api.deepseek.com',
          apiKey: '',
          model: 'deepseek-chat',
          timeoutMs: 10_000,
        },
      },
      logger: () => undefined,
    })

    await expect(client.chat('planner', { messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'model_not_configured',
      retryable: false,
    })
  })
})
