import { ApiError, apiClient, emitApiAuthRedirect } from './client'
import type { ProductCaseGenerationJob, ProductCaseInput, ProductLearningCase, ProductWorkspaceCompletion, ProductWorkspaceSummary, ProductWorkspaceTutorHistory } from '@/types/product'
import { createClientId } from '@/utils/client-id'

const learnerKey = 'zhixing.learner.id'
function learnerId(): string {
  if (typeof window === 'undefined') return 'anonymous-web'
  const existing = window.localStorage.getItem(learnerKey); if (existing) return existing
  const value = createClientId(); window.localStorage.setItem(learnerKey, value); return value
}
function request<T>(path: string, init: RequestInit = {}): Promise<T> { const headers = new Headers(init.headers); headers.set('X-Learner-Id', learnerId()); return apiClient.request<T>(path, { ...init, headers }) }

export function createCaseRequest(nodeId: string, input: ProductCaseInput, options: { desiredOutcome?: string; difficulty?: 'introductory' | 'applied' | 'advanced'; clientRequestId?: string } = {}): Promise<{ case: ProductLearningCase; job: ProductCaseGenerationJob }> {
  return request(`/product/roadmap-nodes/${encodeURIComponent(nodeId)}/case-requests`, { method: 'POST', body: JSON.stringify({ input, desiredOutcome: options.desiredOutcome, difficulty: options.difficulty, clientRequestId: options.clientRequestId ?? createClientId() }) })
}
export function getCaseGenerationJob(jobId: string): Promise<{ case: ProductLearningCase; job: ProductCaseGenerationJob }> { return request(`/product/case-generation-jobs/${encodeURIComponent(jobId)}`) }
export function retryCaseGeneration(jobId: string): Promise<{ case: ProductLearningCase; job: ProductCaseGenerationJob }> { return request(`/product/case-generation-jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }) }
export function getLearningCase(caseId: string): Promise<ProductLearningCase> { return request(`/product/learning-cases/${encodeURIComponent(caseId)}`) }
export function startCasePractice(caseId: string): Promise<ProductWorkspaceSummary> { return request(`/product/learning-cases/${encodeURIComponent(caseId)}/practice`, { method: 'POST' }) }
export function getWorkspaceRun(workspaceRunId: string): Promise<ProductWorkspaceSummary> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}`) }
export function getWorkspaceCompletion(workspaceRunId: string): Promise<ProductWorkspaceCompletion | null> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/completion`) }
export function recheckWorkspaceCompletion(workspaceRunId: string): Promise<ProductWorkspaceCompletion | null> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/completion/recheck`, { method: 'POST' }) }
export function getWorkspaceTutorHistory(workspaceRunId: string): Promise<ProductWorkspaceTutorHistory> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/tutor-history`) }
export function saveWorkspaceFile(workspaceRunId: string, path: string, content: string, expectedRevision: number): Promise<ProductWorkspaceSummary> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/files/${encodeURIComponent(path)}`, { method: 'PATCH', body: JSON.stringify({ content, expectedRevision }) }) }
export async function executeWorkspace(workspaceRunId: string, command: string, clientRequestId = createClientId()): Promise<{ execution: ProductWorkspaceSummary['executions'][number]; workspace: ProductWorkspaceSummary }> {
  try {
    return await request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/executions`, { method: 'POST', body: JSON.stringify({ command, clientRequestId }) })
  } catch (error) {
    if (error instanceof ApiError && [422, 504].includes(error.status) && error.payload && typeof error.payload === 'object' && 'execution' in error.payload && 'workspace' in error.payload) return error.payload as { execution: ProductWorkspaceSummary['executions'][number]; workspace: ProductWorkspaceSummary }
    throw error
  }
}
export function resetWorkspace(workspaceRunId: string): Promise<ProductWorkspaceSummary> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/reset`, { method: 'POST' }) }
export function endWorkspace(workspaceRunId: string): Promise<ProductWorkspaceSummary> { return request(`/product/workspace-runs/${encodeURIComponent(workspaceRunId)}/end`, { method: 'POST' }) }

export interface EnvBuildCreateInput {
  planUnitId?: string
  experimentIntent?: { nodeId: string; title: string; objective: string; suggestedRuntime?: string }
  customSource?: { kind: 'pasted_markdown'; title?: string; content: string }
}

export function createEnvBuild(input: EnvBuildCreateInput): Promise<{ buildJobId: string; cacheHit: boolean }> {
  return request('/product/env-builds', { method: 'POST', body: JSON.stringify(input) })
}

export async function streamEnvBuild(
  buildJobId: string,
  onEvent: (envelope: { event: string; payload: Record<string, unknown> }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? '/api'}/product/env-builds/${encodeURIComponent(buildJobId)}/stream`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'text/event-stream', 'X-Learner-Id': learnerId() },
    signal,
  })
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '')
    let payload: unknown
    try { payload = JSON.parse(text) } catch { payload = text }
    emitApiAuthRedirect(payload)
    throw new Error(`环境构建进度连接失败：${response.status}`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const consume = (chunk: string) => {
    buffer += chunk
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const data = part.split(/\r?\n/).find((line) => line.startsWith('data:'))?.slice(5).trim()
      if (!data) continue
      try {
        const parsed = JSON.parse(data) as { event?: string; payload?: Record<string, unknown> }
        if (parsed.event && parsed.payload) onEvent({ event: parsed.event, payload: parsed.payload })
      } catch {
        // ignore keepalive frames
      }
    }
  }
  while (true) {
    const result = await reader.read()
    if (result.done) break
    consume(decoder.decode(result.value, { stream: true }))
  }
  if (buffer.trim()) consume('\n\n')
}
