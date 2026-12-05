import { apiClient, emitApiAuthRedirect } from './client'
import { createClientId } from '@/utils/client-id'

const learnerKey = 'zhixing.learner.id'
function learnerId(): string {
  if (typeof window === 'undefined') return 'anonymous-web'
  const current = localStorage.getItem(learnerKey)
  if (current) return current
  const value = createClientId()
  localStorage.setItem(learnerKey, value)
  return value
}

function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('X-Learner-Id', learnerId())
  return apiClient.request<T>(path, { ...init, headers })
}

export interface ZhihuStatusResponse {
  configured: boolean
  capabilities: string[]
}

export interface ZhihuSearchItem {
  id: string
  provider: string
  externalId: string
  title: string
  author: string | null
  url: string
  excerpt: string
  retrievedAt: string
}

export interface ZhihuSearchResponse {
  query: string
  mode: 'zhihu' | 'global'
  count: number
  items: ZhihuSearchItem[]
}

export interface ZhihuQuestionsResponse {
  query: string | null
  recommendations: Array<{ title: string; url: string }>
  questionUrl: string | null
  answers: Array<{ contentToken: string; url: string; summary: string }>
}

export interface ZhihuShowcaseArticle {
  id?: string
  provider: string
  externalId: string
  contentType: string
  title: string
  author: string
  url: string
  excerpt: string
  voteUpCount: number
  authorityLevel: string
  rankingScore: number
  query: string
  rank: number
  retrievedAt: string
}

export interface ZhihuShowcaseScenario {
  scenarioId: string
  act: string
  domain: string
  domainKey: 'redis' | 'mysql' | 'kafka' | 'linux_shell'
  featured: boolean
  labTitle: string
  baguEssence: string
  verifierTarget: string
  zhidaPrompt: string
  planningGoal: string
  environmentKey: string
  starterFilePath: string
  starterPreview: string
  articles: ZhihuShowcaseArticle[]
}

export interface ZhihuShowcaseResponse {
  count: number
  zhihuConfigured: boolean
  workspaceEnabled: boolean
  scenarios: ZhihuShowcaseScenario[]
}

export interface ZhihuShowcaseLaunchResponse {
  scenarioId: string
  caseId: string
  workspaceRunId: string
}

export function getZhihuStatus(): Promise<ZhihuStatusResponse> {
  return request<ZhihuStatusResponse>('/product/zhihu/status')
}

export function getZhihuShowcase(): Promise<ZhihuShowcaseResponse> {
  return request<ZhihuShowcaseResponse>('/product/zhihu/showcase')
}

export function launchZhihuShowcaseCase(scenarioId: string): Promise<ZhihuShowcaseLaunchResponse> {
  return request<ZhihuShowcaseLaunchResponse>(`/product/zhihu/showcase/${encodeURIComponent(scenarioId)}/launch`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function searchZhihuSources(q: string, mode: 'zhihu' | 'global' = 'zhihu', count = 5): Promise<ZhihuSearchResponse> {
  const params = new URLSearchParams({ q, mode, count: String(count) })
  return request<ZhihuSearchResponse>(`/product/zhihu/search?${params.toString()}`)
}

export function fetchZhihuQuestions(q?: string, questionUrl?: string, count = 5): Promise<ZhihuQuestionsResponse> {
  const params = new URLSearchParams({ count: String(count) })
  if (q?.trim()) params.set('q', q.trim())
  if (questionUrl?.trim()) params.set('questionUrl', questionUrl.trim())
  return request<ZhihuQuestionsResponse>(`/product/zhihu/questions?${params.toString()}`)
}

export async function streamZhidaAnswer(
  query: string,
  context: string | undefined,
  onDelta: (delta: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const csrfToken = typeof localStorage === 'undefined' ? null : localStorage.getItem('zhixing.csrf-token')
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
    'X-Learner-Id': learnerId(),
  }
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken

  const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? '/api'}/product/zhihu/zhida/stream`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ query, ...(context ? { context } : {}) }),
    signal,
  })
  if (!response.ok) {
    const text = await response.text()
    let payload: unknown
    try { payload = JSON.parse(text) } catch { payload = text }
    emitApiAuthRedirect(payload)
    throw new Error(`知乎直答请求失败：${response.status}`)
  }
  if (!response.body) throw new Error('知乎直答没有返回事件流')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''

  const consume = (chunk: string) => {
    buffer += chunk
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const data = part.split(/\r?\n/).find((line) => line.startsWith('data:'))?.slice(5).trim()
      if (!data) continue
      const parsed = JSON.parse(data) as { event?: string; payload?: Record<string, unknown> }
      if (parsed.event === 'delta' && typeof parsed.payload?.text === 'string') {
        full += parsed.payload.text
        onDelta(parsed.payload.text)
      } else if (parsed.event === 'completed' && typeof parsed.payload?.content === 'string') {
        if (!full) {
          full = parsed.payload.content
          onDelta(full)
        }
      } else if (parsed.event === 'failed') {
        throw new Error(typeof parsed.payload?.message === 'string' ? parsed.payload.message : '知乎直答调用失败')
      }
    }
  }

  while (true) {
    const result = await reader.read()
    if (result.done) break
    consume(decoder.decode(result.value, { stream: true }))
  }
  if (buffer.trim()) consume('\n\n')
  return full
}
