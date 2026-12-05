export const AGENT_ROLES = ['planner', 'builder', 'tutor', 'writing'] as const

export type AgentRole = (typeof AGENT_ROLES)[number]

export interface ModelEndpointOverride {
  baseUrl?: string
  apiKey?: string
  model?: string
  timeoutMs?: number
}

export interface RoleModelConfig {
  role: AgentRole
  baseUrl: string
  apiKey: string
  model: string
  timeoutMs: number
}

export interface ModelGatewayConfig {
  default: {
    baseUrl: string
    apiKey: string
    model: string
    timeoutMs: number
  }
  roles?: Partial<Record<AgentRole, ModelEndpointOverride>>
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com'
const DEFAULT_MODEL_NAME = 'deepseek-chat'
const DEFAULT_TIMEOUT_MS = 120_000

const ROLE_ENV_PREFIX: Record<AgentRole, string> = {
  planner: 'PLANNER',
  builder: 'BUILDER',
  tutor: 'TUTOR',
  writing: 'WRITING',
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parsePositiveIntEnv(env: Record<string, string | undefined>, name: string): number | undefined {
  const raw = nonEmpty(env[name])
  if (raw === undefined) return undefined
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number`)
  }
  return Math.floor(parsed)
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function chatCompletionsUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl)
  if (!normalized) return ''
  if (/\/chat\/completions$/i.test(normalized)) return normalized
  return `${normalized}/chat/completions`
}

export function isDeepSeekEndpoint(baseUrl: string): boolean {
  const normalized = normalizeBaseUrl(baseUrl)
  if (!normalized) return false
  try {
    const { hostname } = new URL(normalized)
    const lower = hostname.toLowerCase()
    return lower === 'api.deepseek.com' || lower === 'deepseek.com' || lower.endsWith('.deepseek.com')
  } catch {
    return /(?:^|\/\/|\.)deepseek\.com(?:[:/]|$)/i.test(normalized)
  }
}

export function supportsDeepSeekThinkingControl(baseUrl: string, model: string): boolean {
  return isDeepSeekEndpoint(baseUrl) || /deepseek/i.test(model)
}

/**
 * Loads unified v2 model configuration from environment variables.
 * Resolution priority:
 * 1. Role override: `{PLANNER|BUILDER|TUTOR|WRITING}_MODEL_*`
 * 2. v2 global default: `MODEL_*`
 * 3. Legacy fallback: `ZHIXING_MODEL_*` (keeps existing .env & tests compatible)
 */
export function loadModelGatewayConfig(env: Record<string, string | undefined> = process.env): ModelGatewayConfig {
  const defaultBaseUrl = normalizeBaseUrl(
    nonEmpty(env.MODEL_BASE_URL) ?? nonEmpty(env.ZHIXING_MODEL_BASE_URL) ?? DEFAULT_BASE_URL,
  )
  const defaultApiKey = nonEmpty(env.MODEL_API_KEY) ?? nonEmpty(env.ZHIXING_MODEL_API_KEY) ?? ''
  const defaultModel = nonEmpty(env.MODEL_NAME) ?? nonEmpty(env.ZHIXING_MODEL_NAME) ?? DEFAULT_MODEL_NAME
  const defaultTimeoutMs =
    parsePositiveIntEnv(env, 'MODEL_TIMEOUT_MS') ??
    parsePositiveIntEnv(env, 'ZHIXING_MODEL_TIMEOUT_MS') ??
    DEFAULT_TIMEOUT_MS

  const roles: Partial<Record<AgentRole, ModelEndpointOverride>> = {}
  for (const role of AGENT_ROLES) {
    const prefix = ROLE_ENV_PREFIX[role]
    const baseUrl = nonEmpty(env[`${prefix}_MODEL_BASE_URL`])
    const apiKey = nonEmpty(env[`${prefix}_MODEL_API_KEY`])
    const model = nonEmpty(env[`${prefix}_MODEL_NAME`])
    const timeoutMs = parsePositiveIntEnv(env, `${prefix}_MODEL_TIMEOUT_MS`)

    if (baseUrl !== undefined || apiKey !== undefined || model !== undefined || timeoutMs !== undefined) {
      roles[role] = {
        ...(baseUrl !== undefined ? { baseUrl: normalizeBaseUrl(baseUrl) } : {}),
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      }
    }
  }

  return {
    default: {
      baseUrl: defaultBaseUrl,
      apiKey: defaultApiKey,
      model: defaultModel,
      timeoutMs: defaultTimeoutMs,
    },
    ...(Object.keys(roles).length > 0 ? { roles } : {}),
  }
}

export function resolveRoleModelConfig(config: ModelGatewayConfig, role: AgentRole): RoleModelConfig {
  const override = config.roles?.[role]
  return {
    role,
    baseUrl: normalizeBaseUrl(nonEmpty(override?.baseUrl) ?? config.default.baseUrl),
    apiKey: nonEmpty(override?.apiKey) ?? config.default.apiKey,
    model: nonEmpty(override?.model) ?? config.default.model,
    timeoutMs:
      typeof override?.timeoutMs === 'number' && Number.isFinite(override.timeoutMs) && override.timeoutMs > 0
        ? Math.floor(override.timeoutMs)
        : config.default.timeoutMs,
  }
}
