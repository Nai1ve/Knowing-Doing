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

export interface ZhihuShowcaseTelemetrySpec {
  card1Label: string
  failBefore: string
  failAfter: string
  passAfter: string
  failSub: string
  passSub: string
  card2Label: string
  latBefore: string
  latFail: string
  latPass: string
}

export interface ZhihuShowcaseCodeSenseHint {
  pattern: string
  missingPattern?: string
  nudgeTitle: string
  nudgeBody: string
}

export interface ZhihuShowcaseScenario {
  scenarioId: string
  act: string
  domain: string
  domainKey: 'redis' | 'mysql' | 'kafka' | 'linux_shell' | 'ai' | 'embedded'
  jobTrack?: 'base' | 'software' | 'ai' | 'embedded'
  runeId?: string
  featured: boolean
  labTitle: string
  baguEssence: string
  verifierTarget: string
  zhidaPrompt: string
  planningGoal: string
  environmentKey: string
  language?: 'python' | 'cpp' | 'c' | 'java'
  starterFilePath: string
  starterPreview: string
  skeletonCode?: string
  referenceCode?: string
  codeSenseHint?: ZhihuShowcaseCodeSenseHint
  telemetrySpec?: ZhihuShowcaseTelemetrySpec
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

export interface S3JourneyArtifactResponse {
  practiceRunId: string
  fileDiffs: Array<{ id: string; path: string; diff: string; linesAdded: number; linesRemoved: number; createdAt: string }>
  terminalCommands?: Array<{ id: string; command: string; exitCode: number; outputTail: string; createdAt: string }>
  verifications: Array<{ id: string; passed: boolean; content: string; createdAt: string }>
  reflections: Array<{ id: string; content: string; createdAt: string }>
  zhidaNotes?: Array<{ id: string; question: string; answer: string; createdAt: string }>
  judgmentShifts?: Array<{ id: string; content: string; createdAt: string }>
  knowledgeCards?: Array<{ id: string; bookTitle: string; chapterPath: string; title: string; summary: string }>
  tutorTurnsCount: number
}

export interface S3HubWorkspaceItem {
  workspaceRunId: string
  practiceRunId: string
  caseId: string
  title: string
  status: string
  language: string
  updatedAt: string
  files: Record<string, string>
}

export interface S3LearnerHubProfile {
  targetRole: string | null
  resumeText: string | null
  resumeSummary: Record<string, unknown> | null
  assessmentResult: Record<string, unknown> | null
  recommendedRunes: string[]
  updatedAt: string | null
}

export interface S3LearningHubResponse {
  learnerId: string
  isReturningUser: boolean
  unfinishedWorkspaces: S3HubWorkspaceItem[]
  profile: S3LearnerHubProfile | null
}

export function getMyLearningHub(): Promise<S3LearningHubResponse> {
  return request<S3LearningHubResponse>('/product/me/hub')
}

export function saveMyHubProfile(payload: {
  targetRole?: string | null
  resumeText?: string | null
  resumeSummary?: Record<string, unknown> | null
  assessmentResult?: Record<string, unknown> | null
  recommendedRunes?: string[]
}): Promise<{ ok: boolean; profile: S3LearnerHubProfile }> {
  return request('/product/me/hub/profile', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function saveS3ZhidaNote(
  runId: string,
  question: string,
  answer: string,
): Promise<{ id: string; question: string; answer: string; createdAt: string }> {
  return request(`/product/practice-runs/${encodeURIComponent(runId)}/s3-zhida-note`, {
    method: 'POST',
    body: JSON.stringify({ question, answer }),
  })
}

export function getS3PracticeJourney(runId: string, scenarioTitle?: string): Promise<S3JourneyArtifactResponse> {
  const qs = scenarioTitle ? `?scenarioTitle=${encodeURIComponent(scenarioTitle)}` : ''
  return request<S3JourneyArtifactResponse>(`/product/practice-runs/${encodeURIComponent(runId)}/s3-journey${qs}`)
}

export function saveS3Reflection(
  runId: string,
  content: string,
  honestyStatus?: string,
): Promise<{ id: string; content: string; createdAt: string }> {
  return request(`/product/practice-runs/${encodeURIComponent(runId)}/s3-reflection`, {
    method: 'POST',
    body: JSON.stringify({ content, ...(honestyStatus ? { honestyStatus } : {}) }),
  })
}

export type S3WritingRewriteMode = 'block' | 'humanize' | 'deepen_principle' | 'add_evidence' | 'concise'

export function rewriteS3WritingContent(
  runId: string,
  content: string,
  mode: S3WritingRewriteMode = 'block',
  extra?: { scenarioTitle?: string; selectedEvidenceIds?: string[] },
): Promise<{ rewritten: string; provider: string }> {
  return request(`/product/practice-runs/${encodeURIComponent(runId)}/s3-writing/rewrite`, {
    method: 'POST',
    body: JSON.stringify({ content, mode, ...(extra ?? {}) }),
  })
}

export interface DynamicSandboxLaunchResult {
  track: 'archetype_instant' | 'dynamic_generated' | 'dynamic_cached' | 'fallback_archetype'
  scenario: ZhihuShowcaseScenario
  caseId: string
  workspaceRunId: string
  workspace: import('@/types/product').ProductWorkspaceSummary
  preflightMs?: number | null
}

export async function streamLaunchZhihuDynamicSandbox(
  payload: {
    query: string
    articles?: Array<{ id?: string; title: string; author?: string | null; url: string; excerpt: string; voteUpCount?: number }>
    forceDynamic?: boolean
    language?: 'auto' | 'python' | 'cpp' | 'c' | 'java'
    jobTrack?: 'base' | 'software' | 'ai' | 'embedded'
    runeId?: string
  },
  handlers: {
    onPhase?: (phase: { phase: string; label: string; progress: number }) => void
  } = {},
  signal?: AbortSignal,
): Promise<DynamicSandboxLaunchResult> {
  const csrfToken = typeof localStorage === 'undefined' ? null : localStorage.getItem('zhixing.csrf-token')
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
    'X-Learner-Id': learnerId(),
  }
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken

  const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? '/api'}/product/zhihu/sandbox/launch-stream`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
    signal,
  })
  if (!response.ok || !response.body) {
    throw new Error(`动态沙箱拉起失败：${response.status}`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let completedResult: DynamicSandboxLaunchResult | null = null

  const consume = (chunk: string) => {
    buffer += chunk
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const data = part.split(/\r?\n/).find((line) => line.startsWith('data:'))?.slice(5).trim()
      if (!data) continue
      const parsed = JSON.parse(data) as { event?: string; payload?: Record<string, unknown> }
      if (parsed.event === 'phase' && parsed.payload) {
        handlers.onPhase?.({
          phase: String(parsed.payload.phase ?? ''),
          label: String(parsed.payload.label ?? ''),
          progress: Number(parsed.payload.progress ?? 0.5),
        })
      } else if (parsed.event === 'completed' && parsed.payload) {
        completedResult = parsed.payload as unknown as DynamicSandboxLaunchResult
      } else if (parsed.event === 'failed') {
        throw new Error(typeof parsed.payload?.message === 'string' ? parsed.payload.message : '动态沙箱构建失败')
      }
    }
  }

  while (true) {
    const result = await reader.read()
    if (result.done) break
    consume(decoder.decode(result.value, { stream: true }))
  }
  if (buffer.trim()) consume('\n\n')
  if (!completedResult) throw new Error('动态沙箱流式响应未返回完成结果')
  return completedResult
}

export type S3WritingArticleStyle = 'incident_postmortem' | 'principle_deepdive' | 'interview_counter'

export async function streamS3WritingReview(
  runId: string,
  payload: {
    scenarioTitle: string
    zhihuSourceTitle: string
    zhihuSourceUrl: string
    honestyStatus: string
    runsSummary: string
    articleStyle?: S3WritingArticleStyle
    selectedEvidenceIds?: string[]
  },
  onEvent: (event: { event: string; payload: Record<string, unknown> }) => void,
  signal?: AbortSignal,
): Promise<string> {
  const csrfToken = typeof localStorage === 'undefined' ? null : localStorage.getItem('zhixing.csrf-token')
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
    'X-Learner-Id': learnerId(),
  }
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken

  const response = await fetch(
    `${import.meta.env.VITE_API_BASE_URL ?? '/api'}/product/practice-runs/${encodeURIComponent(runId)}/s3-writing/stream`,
    {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(payload),
      signal,
    },
  )
  if (!response.ok || !response.body) {
    throw new Error(`写作流式生成失败：${response.status}`)
  }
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
      if (parsed.event && parsed.payload) {
        if (parsed.event === 'delta' && typeof parsed.payload.text === 'string') {
          full += parsed.payload.text
        } else if (parsed.event === 'completed' && typeof parsed.payload.markdown === 'string' && !full) {
          full = parsed.payload.markdown
        }
        onEvent({ event: parsed.event, payload: parsed.payload })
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
