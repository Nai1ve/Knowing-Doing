import type { z } from 'zod'
import {
  chatCompletionsUrl,
  supportsDeepSeekThinkingControl,
  loadModelGatewayConfig,
  resolveRoleModelConfig,
  type AgentRole,
  type ModelGatewayConfig,
  type RoleModelConfig,
} from './config.js'

export type { AgentRole } from './config.js'

export interface ChatToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ChatToolCall[]
  tool_call_id?: string
  name?: string
}

export interface ModelRequestOptions {
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  disableThinking?: boolean
  tools?: Array<Record<string, unknown>>
  signal?: AbortSignal
  retries?: number
}

export interface ModelUsage {
  promptTokens?: number
  completionTokens?: number
  latencyMs: number
  model: string
}

export interface StructuredRequestOptions {
  maxRepairRounds?: number
  repairSystemPrompt?: string
}

export interface ModelClient {
  chat(role: AgentRole, req: ModelRequestOptions): Promise<{
    content: string
    toolCalls?: ChatToolCall[]
    usage: ModelUsage
  }>

  stream(
    role: AgentRole,
    req: ModelRequestOptions,
    onDelta: (delta: string) => Promise<void> | void,
  ): Promise<{ content: string; usage: ModelUsage }>

  structured<T>(
    role: AgentRole,
    req: ModelRequestOptions,
    schema: z.ZodType<T>,
    options?: StructuredRequestOptions,
  ): Promise<{ data: T; raw: string; repaired: boolean; usage: ModelUsage }>
}

export interface ModelCallLogEntry {
  scope: 'model_client'
  operation: 'chat' | 'stream' | 'structured'
  role: AgentRole
  model: string
  latencyMs: number
  promptTokens?: number
  completionTokens?: number
  repaired: boolean
  attempts: number
  errorCode: string | null
}

export class ModelClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly statusCode?: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ModelClientError'
  }
}

export interface HttpModelClientOptions {
  config?: ModelGatewayConfig
  fetchImpl?: typeof fetch
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  logger?: (entry: ModelCallLogEntry) => void
  baseRetryDelayMs?: number
  maxRetryDelayMs?: number
}

const DEFAULT_RETRIES = 2
const DEFAULT_MAX_REPAIR_ROUNDS = 2
const DEFAULT_BASE_RETRY_DELAY_MS = 300
const DEFAULT_MAX_RETRY_DELAY_MS = 8_000

const DEFAULT_REPAIR_SYSTEM_PROMPT =
  '你之前输出的 JSON 无法通过解析或字段校验。请根据错误信息修复，并且只输出合法 JSON，不要附带任何解释文字、思维过程或 Markdown 代码围栏。'

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ModelClientError('model_aborted', '模型请求已取消', false))
      return
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      reject(new ModelClientError('model_aborted', '模型请求已取消', false))
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function defaultLogger(entry: ModelCallLogEntry): void {
  console.info(JSON.stringify(entry))
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function parseRetryAfterMs(headerValue: string | null, maxDelayMs: number): number | null {
  if (!headerValue) return null
  const seconds = Number(headerValue.trim())
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.floor(seconds * 1000), maxDelayMs)
  }
  const timestamp = Date.parse(headerValue)
  if (Number.isFinite(timestamp)) {
    const delta = timestamp - Date.now()
    if (delta > 0) return Math.min(delta, maxDelayMs)
  }
  return null
}

function normalizeMessageContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { text?: unknown } => Boolean(part) && typeof part === 'object')
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
  }
  return ''
}

function normalizeToolCalls(rawCalls: unknown): ChatToolCall[] | undefined {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined
  const calls: ChatToolCall[] = []
  for (let index = 0; index < rawCalls.length; index += 1) {
    const item = rawCalls[index]
    if (!item || typeof item !== 'object') continue
    const record = item as {
      id?: unknown
      type?: unknown
      function?: { name?: unknown; arguments?: unknown }
    }
    const name = typeof record.function?.name === 'string' ? record.function.name : ''
    if (!name) continue
    const args =
      typeof record.function?.arguments === 'string'
        ? record.function.arguments
        : record.function?.arguments !== undefined
          ? JSON.stringify(record.function.arguments)
          : '{}'
    calls.push({
      id: typeof record.id === 'string' && record.id ? record.id : `call_${index}`,
      type: 'function',
      function: { name, arguments: args },
    })
  }
  return calls.length > 0 ? calls : undefined
}

function extractUsageTokens(payload: unknown): { promptTokens?: number; completionTokens?: number } {
  if (!payload || typeof payload !== 'object') return {}
  const usage = (payload as { usage?: unknown }).usage
  if (!usage || typeof usage !== 'object') return {}
  const record = usage as { prompt_tokens?: unknown; completion_tokens?: unknown }
  return {
    ...(typeof record.prompt_tokens === 'number' ? { promptTokens: record.prompt_tokens } : {}),
    ...(typeof record.completion_tokens === 'number' ? { completionTokens: record.completion_tokens } : {}),
  }
}

export function stripThinkingAndFences(raw: string): string {
  let cleaned = raw
    .replace(/<think(?:ing)?>([\s\S]*?)<\/(?:think|thinking)>/gi, '')
    .replace(/<\|(?:thinking|reasoning)\|?>[\s\S]*?<\|end(?:thinking|reasoning)\|>/gi, '')
    .trim()

  const fencedMatch = /^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/i.exec(cleaned)
  if (fencedMatch) {
    return fencedMatch[1].trim()
  }

  const embeddedFence = /```(?:json)?\s*\n([\s\S]*?)\n\s*```/i.exec(cleaned)
  if (embeddedFence) {
    return embeddedFence[1].trim()
  }

  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  return cleaned
}

function extractBalancedJsonSpan(text: string): string | null {
  let start = -1
  let openChar: '{' | '[' | null = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '{' || ch === '[') {
      start = i
      openChar = ch
      break
    }
  }
  if (start === -1 || !openChar) return null

  const closeChar = openChar === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === openChar) {
      depth += 1
    } else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) {
        return text.slice(start, i + 1)
      }
    }
  }

  return null
}

export function parseJsonCandidate(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const cleaned = stripThinkingAndFences(raw)
  try {
    return { ok: true, value: JSON.parse(cleaned) as unknown }
  } catch (directError) {
    const span = extractBalancedJsonSpan(cleaned)
    if (span && span !== cleaned) {
      try {
        return { ok: true, value: JSON.parse(span) as unknown }
      } catch {
        // Fall through to report the original JSON syntax error
      }
    }
    return {
      ok: false,
      error: directError instanceof Error ? directError.message : 'Invalid JSON',
    }
  }
}

function formatZodIssues(issues: z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)'
      return `- ${path}: ${issue.message}`
    })
    .join('\n')
}

function mergeUsage(base: ModelUsage, next: ModelUsage): ModelUsage {
  const promptTokens =
    base.promptTokens !== undefined || next.promptTokens !== undefined
      ? (base.promptTokens ?? 0) + (next.promptTokens ?? 0)
      : undefined
  const completionTokens =
    base.completionTokens !== undefined || next.completionTokens !== undefined
      ? (base.completionTokens ?? 0) + (next.completionTokens ?? 0)
      : undefined
  return {
    model: next.model,
    latencyMs: base.latencyMs + next.latencyMs,
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
  }
}

function buildRequestBody(
  roleConfig: RoleModelConfig,
  req: ModelRequestOptions,
  stream: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: roleConfig.model,
    messages: req.messages,
    stream,
  }

  if (req.temperature !== undefined) {
    body.temperature = req.temperature
  }
  if (req.maxTokens !== undefined) {
    body.max_tokens = req.maxTokens
  }
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools
    body.tool_choice = 'auto'
  }
  if (supportsDeepSeekThinkingControl(roleConfig.baseUrl, roleConfig.model) && req.disableThinking !== false) {
    body.thinking = { type: 'disabled' }
  }

  return body
}

export class HttpModelClient implements ModelClient {
  private readonly config: ModelGatewayConfig
  private readonly fetchImpl: typeof fetch
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly logger: (entry: ModelCallLogEntry) => void
  private readonly baseRetryDelayMs: number
  private readonly maxRetryDelayMs: number

  constructor(options: HttpModelClientOptions = {}) {
    this.config = options.config ?? loadModelGatewayConfig()
    this.fetchImpl = options.fetchImpl ?? fetch
    this.sleep = options.sleep ?? defaultSleep
    this.logger = options.logger ?? defaultLogger
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS
  }

  resolveConfig(role: AgentRole): RoleModelConfig {
    return resolveRoleModelConfig(this.config, role)
  }

  private assertConfigured(roleConfig: RoleModelConfig): string {
    const url = chatCompletionsUrl(roleConfig.baseUrl)
    if (!url || !roleConfig.apiKey) {
      throw new ModelClientError(
        'model_not_configured',
        `模型服务尚未配置（role=${roleConfig.role}）`,
        false,
      )
    }
    return url
  }

  private retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
    const headerDelay = parseRetryAfterMs(retryAfterHeader, this.maxRetryDelayMs)
    if (headerDelay !== null) return headerDelay
    return Math.min(this.baseRetryDelayMs * 2 ** attempt, this.maxRetryDelayMs)
  }

  private async fetchWithTimeout(
    url: string,
    roleConfig: RoleModelConfig,
    body: Record<string, unknown>,
    callerSignal?: AbortSignal,
  ): Promise<Response> {
    if (callerSignal?.aborted) {
      throw new ModelClientError('model_aborted', '模型请求已取消', false)
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, roleConfig.timeoutMs)

    const onCallerAbort = () => {
      controller.abort()
    }
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${roleConfig.apiKey}`,
        },
        body: JSON.stringify(body),
      })
      return response
    } catch (error) {
      if (callerSignal?.aborted) {
        throw new ModelClientError('model_aborted', '模型请求已取消', false)
      }
      if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
        throw new ModelClientError(
          'model_timeout',
          `模型请求超时（${roleConfig.timeoutMs}ms）`,
          true,
          504,
        )
      }
      throw new ModelClientError(
        'model_network_error',
        error instanceof Error ? error.message : '模型网络请求失败',
        true,
      )
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
    }
  }

  private async executeChatAttempt(
    roleConfig: RoleModelConfig,
    req: ModelRequestOptions,
    onAttempt?: (attempt: number) => void,
  ): Promise<{
    content: string
    toolCalls?: ChatToolCall[]
    usage: ModelUsage
    attempts: number
  }> {
    const url = this.assertConfigured(roleConfig)
    const maxRetries = Math.max(0, Math.floor(req.retries ?? DEFAULT_RETRIES))
    const body = buildRequestBody(roleConfig, req, false)
    const startedAt = Date.now()

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      onAttempt?.(attempt + 1)
      try {
        const response = await this.fetchWithTimeout(url, roleConfig, body, req.signal)
        if (!response.ok) {
          const retryable = isRetryableStatus(response.status)
          const errText = await response.text().catch(() => '')
          const error = new ModelClientError(
            `model_http_${response.status}`,
            `模型服务返回 HTTP ${response.status}`,
            retryable,
            response.status,
            errText ? { responsePreview: errText.slice(0, 400) } : undefined,
          )
          if (retryable && attempt < maxRetries) {
            await this.sleep(this.retryDelayMs(attempt, response.headers.get('retry-after')), req.signal)
            continue
          }
          throw error
        }

        const payload = (await response.json()) as {
          model?: unknown
          choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown } }>
          usage?: unknown
        }
        const message = payload.choices?.[0]?.message
        if (!message || typeof message !== 'object') {
          throw new ModelClientError('model_empty_output', '模型响应缺少有效消息体', false)
        }
        const content = normalizeMessageContent(message.content)
        const toolCalls = normalizeToolCalls(message.tool_calls)
        if (!content && !toolCalls) {
          throw new ModelClientError('model_empty_output', '模型没有返回内容或工具调用', false)
        }
        const tokens = extractUsageTokens(payload)
        const modelName = typeof payload.model === 'string' && payload.model ? payload.model : roleConfig.model

        return {
          content,
          ...(toolCalls ? { toolCalls } : {}),
          usage: {
            ...tokens,
            latencyMs: Date.now() - startedAt,
            model: modelName,
          },
          attempts: attempt + 1,
        }
      } catch (error) {
        if (error instanceof ModelClientError) {
          if (error.retryable && !error.code.startsWith('model_http_') && attempt < maxRetries) {
            await this.sleep(this.retryDelayMs(attempt, null), req.signal)
            continue
          }
          throw error
        }
        throw new ModelClientError(
          'model_request_failed',
          error instanceof Error ? error.message : '模型请求失败',
          false,
        )
      }
    }

    throw new ModelClientError('model_request_failed', '模型请求超过最大重试次数', true)
  }

  async chat(
    role: AgentRole,
    req: ModelRequestOptions,
  ): Promise<{ content: string; toolCalls?: ChatToolCall[]; usage: ModelUsage }> {
    const roleConfig = this.resolveConfig(role)
    const startedAt = Date.now()
    let attemptsUsed = 0
    try {
      const result = await this.executeChatAttempt(roleConfig, req, (attempt) => {
        attemptsUsed = attempt
      })
      this.logger({
        scope: 'model_client',
        operation: 'chat',
        role,
        model: result.usage.model,
        latencyMs: result.usage.latencyMs,
        ...(result.usage.promptTokens !== undefined ? { promptTokens: result.usage.promptTokens } : {}),
        ...(result.usage.completionTokens !== undefined
          ? { completionTokens: result.usage.completionTokens }
          : {}),
        repaired: false,
        attempts: result.attempts,
        errorCode: null,
      })
      return {
        content: result.content,
        ...(result.toolCalls ? { toolCalls: result.toolCalls } : {}),
        usage: result.usage,
      }
    } catch (error) {
      const code = error instanceof ModelClientError ? error.code : 'model_request_failed'
      this.logger({
        scope: 'model_client',
        operation: 'chat',
        role,
        model: roleConfig.model,
        latencyMs: Date.now() - startedAt,
        repaired: false,
        attempts: attemptsUsed || 1,
        errorCode: code,
      })
      throw error
    }
  }

  async stream(
    role: AgentRole,
    req: ModelRequestOptions,
    onDelta: (delta: string) => Promise<void> | void,
  ): Promise<{ content: string; usage: ModelUsage }> {
    const roleConfig = this.resolveConfig(role)
    const url = this.assertConfigured(roleConfig)
    const maxRetries = Math.max(0, Math.floor(req.retries ?? DEFAULT_RETRIES))
    const body = buildRequestBody(roleConfig, req, true)
    const startedAt = Date.now()
    let attemptsUsed = 0

    try {
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        attemptsUsed = attempt + 1
        let emittedAnyDelta = false
        try {
          const response = await this.fetchWithTimeout(url, roleConfig, body, req.signal)
          if (!response.ok) {
            const retryable = isRetryableStatus(response.status)
            const errText = await response.text().catch(() => '')
            const error = new ModelClientError(
              `model_http_${response.status}`,
              `模型流式服务返回 HTTP ${response.status}`,
              retryable,
              response.status,
              errText ? { responsePreview: errText.slice(0, 400) } : undefined,
            )
            if (retryable && attempt < maxRetries) {
              await this.sleep(this.retryDelayMs(attempt, response.headers.get('retry-after')), req.signal)
              continue
            }
            throw error
          }

          if (!response.body) {
            throw new ModelClientError('model_empty_output', '模型流式响应没有数据流', false)
          }

          const reader = response.body.getReader()
          const decoder = new TextDecoder('utf-8')
          let buffer = ''
          let content = ''
          let modelName = roleConfig.model
          let promptTokens: number | undefined
          let completionTokens: number | undefined

          const handleLine = async (rawLine: string): Promise<boolean> => {
            const line = rawLine.trim()
            if (!line || line.startsWith(':') || !line.startsWith('data:')) return false
            const dataStr = line.slice(5).trim()
            if (!dataStr) return false
            if (dataStr === '[DONE]') return true

            let chunk: {
              model?: unknown
              choices?: Array<{ delta?: { content?: unknown } }>
              usage?: unknown
            }
            try {
              chunk = JSON.parse(dataStr) as typeof chunk
            } catch {
              return false
            }

            if (typeof chunk.model === 'string' && chunk.model) {
              modelName = chunk.model
            }
            const tokens = extractUsageTokens(chunk)
            if (tokens.promptTokens !== undefined) promptTokens = tokens.promptTokens
            if (tokens.completionTokens !== undefined) completionTokens = tokens.completionTokens

            const deltaText = normalizeMessageContent(chunk.choices?.[0]?.delta?.content)
            if (deltaText) {
              emittedAnyDelta = true
              content += deltaText
              await onDelta(deltaText)
            }
            return false
          }

          let doneSignal = false
          try {
            while (!doneSignal) {
              const { value, done } = await reader.read()
              if (done) {
                buffer += decoder.decode()
                break
              }
              buffer += decoder.decode(value, { stream: true })
              const lines = buffer.split(/\r?\n/)
              buffer = lines.pop() ?? ''
              for (const line of lines) {
                if (await handleLine(line)) {
                  doneSignal = true
                  break
                }
              }
            }
            if (!doneSignal && buffer.trim()) {
              await handleLine(buffer)
            }
          } finally {
            reader.releaseLock()
          }

          const usage: ModelUsage = {
            ...(promptTokens !== undefined ? { promptTokens } : {}),
            ...(completionTokens !== undefined ? { completionTokens } : {}),
            latencyMs: Date.now() - startedAt,
            model: modelName,
          }

          this.logger({
            scope: 'model_client',
            operation: 'stream',
            role,
            model: usage.model,
            latencyMs: usage.latencyMs,
            ...(usage.promptTokens !== undefined ? { promptTokens: usage.promptTokens } : {}),
            ...(usage.completionTokens !== undefined ? { completionTokens: usage.completionTokens } : {}),
            repaired: false,
            attempts: attemptsUsed,
            errorCode: null,
          })

          return { content, usage }
        } catch (error) {
          if (error instanceof ModelClientError) {
            if (!emittedAnyDelta && error.retryable && !error.code.startsWith('model_http_') && attempt < maxRetries) {
              await this.sleep(this.retryDelayMs(attempt, null), req.signal)
              continue
            }
            throw error
          }
          if (req.signal?.aborted) {
            throw new ModelClientError('model_aborted', '模型流式请求已取消', false)
          }
          if (!emittedAnyDelta && attempt < maxRetries) {
            await this.sleep(this.retryDelayMs(attempt, null), req.signal)
            continue
          }
          throw new ModelClientError(
            'model_stream_error',
            error instanceof Error ? error.message : '模型流式读取失败',
            !emittedAnyDelta,
          )
        }
      }

      throw new ModelClientError('model_request_failed', '模型流式请求超过最大重试次数', true)
    } catch (error) {
      const code = error instanceof ModelClientError ? error.code : 'model_stream_error'
      this.logger({
        scope: 'model_client',
        operation: 'stream',
        role,
        model: roleConfig.model,
        latencyMs: Date.now() - startedAt,
        repaired: false,
        attempts: attemptsUsed || 1,
        errorCode: code,
      })
      throw error
    }
  }

  async structured<T>(
    role: AgentRole,
    req: ModelRequestOptions,
    schema: z.ZodType<T>,
    options: StructuredRequestOptions = {},
  ): Promise<{ data: T; raw: string; repaired: boolean; usage: ModelUsage }> {
    const roleConfig = this.resolveConfig(role)
    const maxRepairRounds = Math.max(0, Math.floor(options.maxRepairRounds ?? DEFAULT_MAX_REPAIR_ROUNDS))
    const startedAt = Date.now()
    const conversation: ChatMessage[] = [...req.messages]
    let totalAttempts = 0
    let aggregatedUsage: ModelUsage = { latencyMs: 0, model: roleConfig.model }
    let lastRaw = ''
    let lastError: ModelClientError | null = null

    try {
      for (let round = 0; round <= maxRepairRounds; round += 1) {
        const result = await this.executeChatAttempt(roleConfig, {
          ...req,
          messages: conversation,
        })
        totalAttempts += result.attempts
        aggregatedUsage = mergeUsage(aggregatedUsage, result.usage)
        lastRaw = result.content

        const parsed = parseJsonCandidate(lastRaw)
        if (!parsed.ok) {
          lastError = new ModelClientError(
            'model_invalid_json',
            `模型返回内容不是合法 JSON：${parsed.error}`,
            false,
            undefined,
            { parseError: parsed.error, rawPreview: lastRaw.slice(0, 400) },
          )
          if (round < maxRepairRounds) {
            conversation.push(
              { role: 'assistant', content: lastRaw },
              {
                role: 'user',
                content: `${options.repairSystemPrompt ?? DEFAULT_REPAIR_SYSTEM_PROMPT}\n\nJSON 解析错误：${parsed.error}\n请直接重新输出完整、合法的 JSON。`,
              },
            )
            continue
          }
          throw lastError
        }

        const validated = schema.safeParse(parsed.value)
        if (validated.success) {
          const finalUsage: ModelUsage = {
            ...aggregatedUsage,
            latencyMs: Date.now() - startedAt,
          }
          const repaired = round > 0
          this.logger({
            scope: 'model_client',
            operation: 'structured',
            role,
            model: finalUsage.model,
            latencyMs: finalUsage.latencyMs,
            ...(finalUsage.promptTokens !== undefined ? { promptTokens: finalUsage.promptTokens } : {}),
            ...(finalUsage.completionTokens !== undefined
              ? { completionTokens: finalUsage.completionTokens }
              : {}),
            repaired,
            attempts: totalAttempts,
            errorCode: null,
          })
          return {
            data: validated.data,
            raw: lastRaw,
            repaired,
            usage: finalUsage,
          }
        }

        const formattedIssues = formatZodIssues(validated.error.issues)
        lastError = new ModelClientError(
          'model_schema_validation_failed',
          `模型结构化输出校验失败：\n${formattedIssues}`,
          false,
          undefined,
          {
            issues: validated.error.issues.map((issue) => ({
              path: issue.path.map(String).join('.'),
              code: issue.code,
              message: issue.message,
            })),
            rawPreview: lastRaw.slice(0, 400),
          },
        )

        if (round < maxRepairRounds) {
          conversation.push(
            { role: 'assistant', content: lastRaw },
            {
              role: 'user',
              content: `${options.repairSystemPrompt ?? DEFAULT_REPAIR_SYSTEM_PROMPT}\n\nSchema 校验错误：\n${formattedIssues}\n\n请只修复上述问题并重新输出完整合法 JSON。`,
            },
          )
          continue
        }

        throw lastError
      }

      throw lastError ?? new ModelClientError('model_schema_validation_failed', '结构化输出修复失败', false)
    } catch (error) {
      const code = error instanceof ModelClientError ? error.code : 'model_request_failed'
      this.logger({
        scope: 'model_client',
        operation: 'structured',
        role,
        model: aggregatedUsage.model,
        latencyMs: Date.now() - startedAt,
        ...(aggregatedUsage.promptTokens !== undefined ? { promptTokens: aggregatedUsage.promptTokens } : {}),
        ...(aggregatedUsage.completionTokens !== undefined
          ? { completionTokens: aggregatedUsage.completionTokens }
          : {}),
        repaired: false,
        attempts: totalAttempts || 1,
        errorCode: code,
      })
      throw error
    }
  }
}

export function createModelClient(options: HttpModelClientOptions = {}): HttpModelClient {
  return new HttpModelClient(options)
}
