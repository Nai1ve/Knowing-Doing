import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import type { CaseSpec, WorkspaceFile, WorkspaceRun } from './product-types.js'
import { WebSocket } from 'ws'

export interface RunnerFileInput { path: string; content: string }

export interface RunnerCreateResult { runnerRunId: string; leaseExpiresAt: string }
export interface RunnerExecutionResult { runnerExecutionId: string; status: 'succeeded' | 'failed' | 'timed_out' | 'rejected'; stdout: string; stderr: string; exitCode: number | null; durationMs: number }

export interface WorkspaceRunnerClient {
  create(input: { templateKey: string; files: RunnerFileInput[]; commands: string[]; environmentRef?: string }): Promise<RunnerCreateResult>
  status(runnerRunId: string): Promise<{ status: 'active' | 'ended' | 'missing'; leaseExpiresAt: string | null }>
  writeFile(runnerRunId: string, file: RunnerFileInput, expectedRevision: number): Promise<{ revision: number }>
  execute(runnerRunId: string, command: string, clientRequestId: string): Promise<RunnerExecutionResult>
  reset(runnerRunId: string, files: RunnerFileInput[]): Promise<void>
  end(runnerRunId: string): Promise<void>
  openTerminal?(runnerRunId: string): WebSocket
}

export class WorkspaceRunnerError extends Error {
  constructor(public readonly code: string, message: string, public readonly retryable = true) { super(message); this.name = 'WorkspaceRunnerError' }
}

export class HttpWorkspaceRunnerClient implements WorkspaceRunnerClient {
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly timeoutMs = 35_000) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, { ...init, signal: controller.signal, headers: { 'content-type': 'application/json', 'x-workspace-runner-token': this.token, ...(init.headers ?? {}) } })
      const body = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string } }
      if (!response.ok) throw new WorkspaceRunnerError(body.error?.code ?? `runner_http_${response.status}`, body.error?.message ?? '工作区 Runner 请求失败', response.status >= 500)
      return body as T
    } catch (error) {
      if (error instanceof WorkspaceRunnerError) throw error
      if (error instanceof Error && error.name === 'AbortError') throw new WorkspaceRunnerError('runner_timeout', '工作区 Runner 请求超时')
      throw new WorkspaceRunnerError('runner_unavailable', error instanceof Error ? error.message : '工作区 Runner 不可用')
    } finally { clearTimeout(timer) }
  }

  create(input: { templateKey: string; files: RunnerFileInput[]; commands: string[]; environmentRef?: string }): Promise<RunnerCreateResult> { return this.request('/internal/v1/workspace-runs', { method: 'POST', body: JSON.stringify(input) }) }
  status(runnerRunId: string): Promise<{ status: 'active' | 'ended' | 'missing'; leaseExpiresAt: string | null }> { return this.request(`/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}`) }
  writeFile(runnerRunId: string, file: RunnerFileInput, expectedRevision: number): Promise<{ revision: number }> { return this.request(`/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}/files/${encodeURIComponent(file.path)}`, { method: 'PUT', body: JSON.stringify({ ...file, expectedRevision }) }) }
  execute(runnerRunId: string, command: string, clientRequestId: string): Promise<RunnerExecutionResult> { return this.request(`/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}/executions`, { method: 'POST', body: JSON.stringify({ command, clientRequestId }) }) }
  reset(runnerRunId: string, files: RunnerFileInput[]): Promise<void> { return this.request(`/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}/reset`, { method: 'POST', body: JSON.stringify({ files }) }).then(() => undefined) }
  end(runnerRunId: string): Promise<void> { return this.request(`/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}/end`, { method: 'POST' }).then(() => undefined) }
  openTerminal(runnerRunId: string): WebSocket {
    const url = new URL(`${this.baseUrl.replace(/\/$/, '')}/internal/v1/workspace-runs/${encodeURIComponent(runnerRunId)}/terminal`)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    return new WebSocket(url, { headers: { 'x-workspace-runner-token': this.token }, handshakeTimeout: this.timeoutMs, maxPayload: 128 * 1024 })
  }
}

export class FakeWorkspaceRunnerClient implements WorkspaceRunnerClient {
  private readonly runs = new Map<string, { files: Map<string, { content: string; revision: number }>; commands: string[]; ended: boolean; fixtureKind: 'list' | 'order' | 'generic' }>()
  create(input: { templateKey: string; files: RunnerFileInput[]; commands: string[]; environmentRef?: string }): Promise<RunnerCreateResult> {
    const fixtureKind = input.files.some((file) => file.content.includes('zhixing-fixture: python-list-starter')) ? 'list' : input.files.some((file) => file.content.includes('zhixing-fixture: order-starter')) ? 'order' : 'generic'
    const runnerRunId = `fake-${this.runs.size + 1}`; this.runs.set(runnerRunId, { files: new Map(input.files.map((file) => [file.path, { content: file.content, revision: 1 }])), commands: input.commands, ended: false, fixtureKind })
    return Promise.resolve({ runnerRunId, leaseExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString() })
  }
  status(runnerRunId: string): Promise<{ status: 'active' | 'ended' | 'missing'; leaseExpiresAt: string | null }> { const run = this.runs.get(runnerRunId); return Promise.resolve(run ? { status: run.ended ? 'ended' : 'active', leaseExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString() } : { status: 'missing', leaseExpiresAt: null }) }
  writeFile(runnerRunId: string, file: RunnerFileInput, expectedRevision: number): Promise<{ revision: number }> { const run = this.runs.get(runnerRunId); if (!run || run.ended) return Promise.reject(new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)); const current = run.files.get(file.path); if (!current || current.revision !== expectedRevision) return Promise.reject(new WorkspaceRunnerError('file_revision_conflict', 'Runner 文件版本冲突', false)); current.content = file.content; current.revision += 1; return Promise.resolve({ revision: current.revision }) }
  execute(runnerRunId: string, command: string, _clientRequestId: string): Promise<RunnerExecutionResult> { const run = this.runs.get(runnerRunId); if (!run || run.ended) return Promise.reject(new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)); if (!run.commands.includes(command) && command !== 'pytest -q') return Promise.resolve({ runnerExecutionId: `fake-exec-${Date.now()}`, status: 'rejected', stdout: '', stderr: 'unsupported command', exitCode: 126, durationMs: 0 }); const failed = run.fixtureKind !== 'generic' && [...run.files.values()].some((file) => file.content.includes('zhixing-fixture: order-starter') || file.content.includes('zhixing-fixture: python-list-starter')) && command.includes('pytest'); const output = run.fixtureKind === 'list' ? (failed ? '2 passed, 1 failed' : '3 passed') : failed ? '1 failed, 1 passed' : '2 passed'; return Promise.resolve({ runnerExecutionId: `fake-exec-${Date.now()}`, status: failed ? 'failed' : 'succeeded', stdout: output, stderr: '', exitCode: failed ? 1 : 0, durationMs: 8 }) }
  reset(runnerRunId: string, files: RunnerFileInput[]): Promise<void> { const run = this.runs.get(runnerRunId); if (!run || run.ended) return Promise.reject(new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)); run.files = new Map(files.map((file) => [file.path, { content: file.content, revision: 1 }])); return Promise.resolve() }
  end(runnerRunId: string): Promise<void> { const run = this.runs.get(runnerRunId); if (run) run.ended = true; return Promise.resolve() }
}

function safeWorkspacePath(baseDir: string, relativePath: string): string {
  if (!relativePath || relativePath.includes('\\') || isAbsolute(relativePath)) {
    throw new WorkspaceRunnerError('invalid_workspace_path', `非法工作区路径：${relativePath}`, false)
  }
  const normalized = normalize(relativePath)
  if (normalized.startsWith('..') || normalized.includes('/../')) {
    throw new WorkspaceRunnerError('invalid_workspace_path', `非法工作区路径：${relativePath}`, false)
  }
  const full = resolve(baseDir, normalized)
  if (!full.startsWith(resolve(baseDir))) {
    throw new WorkspaceRunnerError('invalid_workspace_path', `路径越界：${relativePath}`, false)
  }
  return full
}

function resolveLocalPythonBin(): string {
  const candidates = [
    resolve(process.cwd(), '../scripts/knowledge-extract/.venv/bin/python'),
    resolve(process.cwd(), 'scripts/knowledge-extract/.venv/bin/python'),
    resolve(import.meta.dirname ?? process.cwd(), '../../scripts/knowledge-extract/.venv/bin/python'),
  ]
  return candidates.find((p) => existsSync(p)) ?? 'python3'
}

export class LocalSubprocessWorkspaceRunnerClient implements WorkspaceRunnerClient {
  private readonly runs = new Map<
    string,
    { dir: string; files: Map<string, number>; commands: Set<string>; ended: boolean; leaseExpiresAt: string }
  >()

  constructor(private readonly execTimeoutMs = 15_000) {}

  async create(input: { templateKey: string; files: RunnerFileInput[]; commands: string[]; environmentRef?: string }): Promise<RunnerCreateResult> {
    const dir = mkdtempSync(join(tmpdir(), 'zhixing-ws-'))
    const files = new Map<string, number>()
    try {
      for (const file of input.files) {
        const target = safeWorkspacePath(dir, file.path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, file.content, 'utf-8')
        files.set(file.path, 1)
      }
    } catch (error) {
      rmSync(dir, { recursive: true, force: true })
      throw error
    }
    const runnerRunId = `local-${randomUUID()}`
    const leaseExpiresAt = new Date(Date.now() + 30 * 60_000).toISOString()
    this.runs.set(runnerRunId, { dir, files, commands: new Set(input.commands), ended: false, leaseExpiresAt })
    return { runnerRunId, leaseExpiresAt }
  }

  async status(runnerRunId: string): Promise<{ status: 'active' | 'ended' | 'missing'; leaseExpiresAt: string | null }> {
    const run = this.runs.get(runnerRunId)
    if (!run) return { status: 'missing', leaseExpiresAt: null }
    return { status: run.ended ? 'ended' : 'active', leaseExpiresAt: run.leaseExpiresAt }
  }

  async writeFile(runnerRunId: string, file: RunnerFileInput, expectedRevision: number): Promise<{ revision: number }> {
    const run = this.runs.get(runnerRunId)
    if (!run || run.ended) throw new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)
    const current = run.files.get(file.path)
    if (current == null || current !== expectedRevision) {
      throw new WorkspaceRunnerError('file_revision_conflict', 'Runner 文件版本冲突', false)
    }
    const target = safeWorkspacePath(run.dir, file.path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, file.content, 'utf-8')
    const nextRevision = current + 1
    run.files.set(file.path, nextRevision)
    return { revision: nextRevision }
  }

  async execute(runnerRunId: string, command: string, _clientRequestId: string): Promise<RunnerExecutionResult> {
    const run = this.runs.get(runnerRunId)
    if (!run || run.ended) throw new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)
    const trimmed = command.trim()
    let bin: string
    let args: string[]
    if (trimmed === 'pytest -q' || trimmed === 'pytest') {
      bin = resolveLocalPythonBin()
      args = ['-m', 'pytest', ...(trimmed === 'pytest -q' ? ['-q'] : [])]
    } else if (trimmed === 'go test ./...') {
      bin = 'go'
      args = ['test', './...']
    } else if (trimmed === 'bash check.sh') {
      bin = 'bash'
      args = ['check.sh']
    } else {
      return {
        runnerExecutionId: `local-exec-${randomUUID()}`,
        status: 'rejected',
        stdout: '',
        stderr: `unsupported command: ${trimmed}`,
        exitCode: 126,
        durationMs: 0,
      }
    }

    const started = Date.now()
    return new Promise<RunnerExecutionResult>((resolveResult) => {
      const child = spawn(bin, args, {
        cwd: run.dir,
        shell: false,
        env: { ...process.env, PYTHONPATH: run.dir, PYTHONDONTWRITEBYTECODE: '1' },
      })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, this.execTimeoutMs)

      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf-8') })
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf-8') })
      child.on('error', (err) => {
        clearTimeout(timer)
        resolveResult({
          runnerExecutionId: `local-exec-${randomUUID()}`,
          status: 'failed',
          stdout,
          stderr: err.message,
          exitCode: 1,
          durationMs: Date.now() - started,
        })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        const durationMs = Date.now() - started
        if (timedOut) {
          resolveResult({
            runnerExecutionId: `local-exec-${randomUUID()}`,
            status: 'timed_out',
            stdout,
            stderr: stderr || 'command timed out',
            exitCode: null,
            durationMs,
          })
          return
        }
        resolveResult({
          runnerExecutionId: `local-exec-${randomUUID()}`,
          status: code === 0 ? 'succeeded' : 'failed',
          stdout: stdout.slice(0, 200_000),
          stderr: stderr.slice(0, 200_000),
          exitCode: code,
          durationMs,
        })
      })
    })
  }

  async reset(runnerRunId: string, files: RunnerFileInput[]): Promise<void> {
    const run = this.runs.get(runnerRunId)
    if (!run || run.ended) throw new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)
    run.files.clear()
    for (const file of files) {
      const target = safeWorkspacePath(run.dir, file.path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, file.content, 'utf-8')
      run.files.set(file.path, 1)
    }
  }

  async end(runnerRunId: string): Promise<void> {
    const run = this.runs.get(runnerRunId)
    if (!run) return
    run.ended = true
    rmSync(run.dir, { recursive: true, force: true })
  }
}

export class FallbackWorkspaceRunnerClient implements WorkspaceRunnerClient {
  constructor(
    private readonly primary: WorkspaceRunnerClient,
    private readonly fallback: WorkspaceRunnerClient,
  ) {}

  private targetFor(runnerRunId: string): WorkspaceRunnerClient {
    return runnerRunId.startsWith('local-') ? this.fallback : this.primary
  }

  async create(input: { templateKey: string; files: RunnerFileInput[]; commands: string[]; environmentRef?: string }): Promise<RunnerCreateResult> {
    try {
      return await this.primary.create(input)
    } catch (error) {
      if (error instanceof WorkspaceRunnerError && error.code === 'runner_unavailable') {
        return this.fallback.create(input)
      }
      throw error
    }
  }

  status(runnerRunId: string) { return this.targetFor(runnerRunId).status(runnerRunId) }
  writeFile(runnerRunId: string, file: RunnerFileInput, expectedRevision: number) { return this.targetFor(runnerRunId).writeFile(runnerRunId, file, expectedRevision) }
  execute(runnerRunId: string, command: string, clientRequestId: string) { return this.targetFor(runnerRunId).execute(runnerRunId, command, clientRequestId) }
  reset(runnerRunId: string, files: RunnerFileInput[]) { return this.targetFor(runnerRunId).reset(runnerRunId, files) }
  end(runnerRunId: string) { return this.targetFor(runnerRunId).end(runnerRunId) }
  openTerminal(runnerRunId: string): WebSocket {
    if (!runnerRunId.startsWith('local-') && this.primary.openTerminal) {
      return this.primary.openTerminal(runnerRunId)
    }
    throw new WorkspaceRunnerError('terminal_not_available', '本地子进程降级模式暂不支持容器 PTY，启动 Docker workspace-runner 后即可使用交互终端', false)
  }
}
