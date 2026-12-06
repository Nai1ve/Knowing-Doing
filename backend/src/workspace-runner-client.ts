import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { CaseSpec, WorkspaceFile, WorkspaceRun } from './product-types.js'
import { WebSocket, WebSocketServer } from 'ws'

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

const SENSITIVE_ENV_KEYS = [
  'MODEL_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENAI_API_KEY',
  'ZHIHU_ACCESS_SECRET',
  'ZHIHU_APP_SECRET',
  'ZHIHU_OAUTH_CLIENT_SECRET',
  'OAUTH_TOKEN_ENCRYPTION_KEY',
  'SESSION_SIGNING_SECRET',
  'WORKSPACE_RUNNER_TOKEN',
  'CASE_BUILDER_TOKEN',
  'ENVIRONMENT_RUNTIME_SIGNING_KEY',
  'LAB_ADMIN_PASSWORD',
] as const

export function buildSafeLearnerEnv(workspaceDir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of SENSITIVE_ENV_KEYS) {
    delete env[key]
  }
  const pyBin = resolveLocalPythonBin()
  const venvBinDir = pyBin !== 'python3' ? dirname(pyBin) : ''
  const currentPath = env.PATH ?? '/usr/local/bin:/usr/bin:/bin'
  return {
    ...env,
    PATH: venvBinDir ? `${venvBinDir}:${currentPath}` : currentPath,
    PYTHONPATH: workspaceDir,
    PYTHONDONTWRITEBYTECODE: '1',
    TERM: 'xterm-256color',
    HOME: workspaceDir,
    ...extra,
  }
}

export function isBlockedHostDestructiveCommand(cmd: string): boolean {
  const normalized = cmd.trim().toLowerCase()
  if (!normalized) return true
  const patterns: RegExp[] = [
    /\brm\s+-[^\n]*r[^\n]*f[^\n]*\s+\/(\s|$|\*)/,
    /\brm\s+-[^\n]*f[^\n]*r[^\n]*\s+\/(\s|$|\*)/,
    /\bmkfs(\.\w+)?\b/,
    /\b(shutdown|reboot|poweroff|halt)\b/,
    /:\(\)\s*\{/,
    /\bkill\s+-9\s+-1\b/,
    /\bdd\s+if=/,
    /\.\.\/\.\.\//,
  ]
  return patterns.some((pattern) => pattern.test(normalized))
}

const LOCAL_TERMINAL_RC = String.raw`
HISTFILE=/dev/null
HISTCONTROL=
HISTIGNORE=
PS1='zhixing:\W\$ '
__zx_ready=0
__zx_cmd=""
__zx_preexec() {
  [ "$__zx_ready" = "1" ] || return
  case "$BASH_COMMAND" in
    __zx_finish*) return ;;
  esac
  __zx_ready=0
  __zx_cmd="$BASH_COMMAND"
  printf '\033]777;%s;start;%s;%s\007' "$ZHIXING_TERMINAL_MARKER" \
    "$(printf '%s' "$PWD" | base64 | tr -d '\r\n')" \
    "$(printf '%s' "$__zx_cmd" | base64 | tr -d '\r\n')"
}
__zx_finish() {
  local rc=$1
  if [ -n "$__zx_cmd" ]; then
    printf '\033]777;%s;end;%s\007' "$ZHIXING_TERMINAL_MARKER" "$rc"
    __zx_cmd=""
  fi
  __zx_ready=1
}
PROMPT_COMMAND='__zx_finish $?'
trap '__zx_preexec' DEBUG
`

const LOCAL_PTY_BRIDGE_PY = String.raw`
import fcntl, os, pty, select, signal, struct, subprocess, sys, termios

rc_path = sys.argv[1]
master_fd, slave_fd = pty.openpty()

def set_size(cols, rows):
    try:
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
    except Exception:
        pass

set_size(100, 28)

def preexec():
    os.setsid()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    except Exception:
        pass

proc = subprocess.Popen(
    ['bash', '--noprofile', '--rcfile', rc_path, '-i'],
    stdin=slave_fd,
    stdout=slave_fd,
    stderr=slave_fd,
    preexec_fn=preexec,
    close_fds=True,
)
os.close(slave_fd)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
resize_prefix = b'\x1b]778;resize;'
buf = b''

try:
    while True:
        rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.25)
        if master_fd in rlist:
            try:
                data = os.read(master_fd, 4096)
            except OSError:
                break
            if not data:
                break
            os.write(stdout_fd, data)
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 4096)
            if not chunk:
                break
            buf += chunk
            while True:
                idx = buf.find(resize_prefix)
                if idx < 0:
                    if buf:
                        os.write(master_fd, buf)
                        buf = b''
                    break
                if idx > 0:
                    os.write(master_fd, buf[:idx])
                    buf = buf[idx:]
                end = buf.find(b'\x07', len(resize_prefix))
                if end < 0:
                    break
                payload = buf[len(resize_prefix):end].decode('utf-8', 'ignore')
                buf = buf[end + 1:]
                parts = payload.split(';')
                if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                    set_size(int(parts[0]), int(parts[1]))
        if proc.poll() is not None:
            try:
                while True:
                    r2, _, _ = select.select([master_fd], [], [], 0.05)
                    if not r2:
                        break
                    tail = os.read(master_fd, 4096)
                    if not tail:
                        break
                    os.write(stdout_fd, tail)
            except OSError:
                pass
            break
finally:
    try:
        os.close(master_fd)
    except OSError:
        pass
    if proc.poll() is None:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
`

export class LocalSubprocessWorkspaceRunnerClient implements WorkspaceRunnerClient {
  private readonly runs = new Map<
    string,
    { dir: string; files: Map<string, number>; commands: Set<string>; ended: boolean; leaseExpiresAt: string }
  >()
  private readonly activeTerminals = new Map<string, Set<{ ws: WebSocket; child: ChildProcess; idleTimer: NodeJS.Timeout }>>()
  private terminalHttpServer: HttpServer | null = null
  private terminalWss: WebSocketServer | null = null
  private terminalPort: number | null = null
  private readonly maxConcurrentTerminals = 8
  private readonly terminalIdleTimeoutMs = 15 * 60_000

  constructor(private readonly execTimeoutMs = 15_000) {}

  private totalActiveTerminals(): number {
    let total = 0
    for (const set of this.activeTerminals.values()) total += set.size
    return total
  }

  private async ensureTerminalServerAsync(): Promise<number> {
    if (this.terminalPort != null && this.terminalHttpServer && this.terminalWss) {
      return this.terminalPort
    }
    const server = createServer((_req, res) => {
      res.writeHead(404)
      res.end()
    })
    const wss = new WebSocketServer({ server })
    wss.on('connection', (socket, req) => {
      const urlPath = req.url ?? ''
      const match = urlPath.match(/^\/local-terminal\/([^/?]+)/)
      const runnerRunId = match ? decodeURIComponent(match[1]) : ''
      const run = this.runs.get(runnerRunId)
      if (!run || run.ended) {
        socket.close(4001, 'workspace_run_missing')
        return
      }
      if (this.totalActiveTerminals() >= this.maxConcurrentTerminals) {
        socket.send(JSON.stringify({ type: 'status', status: 'closed', reason: '终端并发会话数已达上限，请关闭闲置终端后重试' }))
        socket.close(1013, 'terminal_capacity_reached')
        return
      }
      this.attachLocalPty(runnerRunId, run.dir, socket)
    })
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', rejectListen)
        resolveListen()
      })
    })
    server.unref()
    const address = server.address() as AddressInfo | null
    if (!address || typeof address === 'string') {
      throw new WorkspaceRunnerError('terminal_init_failed', '本地交互终端初始化失败', true)
    }
    this.terminalHttpServer = server
    this.terminalWss = wss
    this.terminalPort = address.port
    return address.port
  }

  private attachLocalPty(runnerRunId: string, workspaceDir: string, socket: WebSocket): void {
    const marker = randomBytes(10).toString('hex')
    const prefix = `\x1b]777;${marker};`
    const terminator = '\x07'
    const maxTailBytes = 4096
    const rcPath = join(workspaceDir, `.zhixing_rc_${marker}`)
    writeFileSync(rcPath, LOCAL_TERMINAL_RC, 'utf-8')

    const child = spawn(resolveLocalPythonBin(), ['-u', '-c', LOCAL_PTY_BRIDGE_PY, rcPath], {
      cwd: workspaceDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSafeLearnerEnv(workspaceDir, { ZHIXING_TERMINAL_MARKER: marker }),
    })

    const send = (message: object) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message))
      }
    }

    const sessionSet = this.activeTerminals.get(runnerRunId) ?? new Set()
    this.activeTerminals.set(runnerRunId, sessionSet)

    const cleanup = () => {
      clearTimeout(entry.idleTimer)
      sessionSet.delete(entry)
      if (sessionSet.size === 0) this.activeTerminals.delete(runnerRunId)
      try {
        rmSync(rcPath, { force: true })
      } catch {
        // ignore cleanup error
      }
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGKILL')
      }
    }

    const resetIdleTimer = () => {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = setTimeout(() => {
        send({ type: 'status', status: 'expired', reason: '终端空闲超时已回收' })
        socket.close(4001)
      }, this.terminalIdleTimeoutMs)
      entry.idleTimer.unref()
    }

    const entry = {
      ws: socket,
      child,
      idleTimer: setTimeout(() => {
        send({ type: 'status', status: 'expired', reason: '终端空闲超时已回收' })
        socket.close(4001)
      }, this.terminalIdleTimeoutMs),
    }
    entry.idleTimer.unref()
    sessionSet.add(entry)

    const decoder = new StringDecoder('utf8')
    let pending = ''
    let tail: Buffer = Buffer.alloc(0)
    let activeCommand: { command: string; cwd: string; started: number } | undefined

    const emitOutput = (data: string) => {
      if (!data) return
      if (activeCommand) {
        tail = Buffer.concat([tail, Buffer.from(data)]).subarray(-maxTailBytes)
      }
      send({ type: 'output', data })
    }

    const handleFrame = (data: string) => {
      const [action, first, second] = data.split(';')
      if (action === 'start' && first && second) {
        const line = Buffer.from(second, 'base64').toString('utf-8').trim()
        if (!line) return
        activeCommand = {
          command: line.slice(0, 4096),
          cwd: Buffer.from(first, 'base64').toString('utf-8').slice(0, 4096),
          started: Date.now(),
        }
        tail = Buffer.alloc(0)
      }
      if (action === 'end' && activeCommand && /^\d+$/.test(first ?? '')) {
        send({
          type: 'command',
          command: activeCommand.command,
          cwd: activeCommand.cwd,
          exitCode: Number(first),
          stdoutTail: tail.toString('utf-8').replace(/\r\n/g, '\n'),
          stderrTail: '',
          durationMs: Date.now() - activeCommand.started,
        })
        activeCommand = undefined
      }
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      pending += decoder.write(chunk)
      for (;;) {
        const start = pending.indexOf(prefix)
        if (start < 0) {
          let keep = Math.min(prefix.length - 1, pending.length)
          while (keep > 0 && !prefix.startsWith(pending.slice(-keep))) keep--
          emitOutput(pending.slice(0, pending.length - keep))
          pending = keep ? pending.slice(-keep) : ''
          return
        }
        emitOutput(pending.slice(0, start))
        pending = pending.slice(start)
        const end = pending.indexOf(terminator, prefix.length)
        if (end < 0) {
          if (pending.length > 16_384) {
            emitOutput(pending)
            pending = ''
          }
          return
        }
        handleFrame(pending.slice(prefix.length, end))
        pending = pending.slice(end + 1)
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      emitOutput(chunk.toString('utf-8'))
    })

    child.once('close', () => {
      cleanup()
      if (socket.readyState === WebSocket.OPEN) socket.close()
    })
    child.once('error', () => {
      cleanup()
      if (socket.readyState === WebSocket.OPEN) socket.close(1011, 'local_pty_error')
    })

    socket.on('message', (raw) => {
      resetIdleTimer()
      try {
        const message = JSON.parse(raw.toString()) as { type?: string; data?: string; cols?: number; rows?: number }
        if (message.type === 'input' && typeof message.data === 'string' && child.stdin?.writable) {
          child.stdin.write(message.data)
        }
        if (
          message.type === 'resize' &&
          Number.isInteger(message.cols) &&
          Number.isInteger(message.rows) &&
          child.stdin?.writable
        ) {
          child.stdin.write(`\x1b]778;resize;${message.cols};${message.rows}\x07`)
        }
      } catch {
        socket.close(1003, 'invalid_terminal_message')
      }
    })

    socket.once('close', cleanup)
    socket.once('error', cleanup)
    send({ type: 'status', status: 'connected' })
  }

  openTerminal(runnerRunId: string): WebSocket {
    const run = this.runs.get(runnerRunId)
    if (!run || run.ended) {
      throw new WorkspaceRunnerError('runner_run_not_found', 'Runner 工作区不存在', false)
    }
    if (this.terminalPort == null) {
      throw new WorkspaceRunnerError('terminal_init_failed', '本地交互终端尚未就绪，请重试', true)
    }
    return new WebSocket(`ws://127.0.0.1:${this.terminalPort}/local-terminal/${encodeURIComponent(runnerRunId)}`)
  }

  closeAllTerminals(): void {
    for (const set of this.activeTerminals.values()) {
      for (const entry of set) {
        clearTimeout(entry.idleTimer)
        if (!entry.child.killed && entry.child.exitCode === null) entry.child.kill('SIGKILL')
        if (entry.ws.readyState === WebSocket.OPEN) entry.ws.close()
      }
    }
    this.activeTerminals.clear()
    this.terminalWss?.close()
    this.terminalHttpServer?.close()
    this.terminalWss = null
    this.terminalHttpServer = null
    this.terminalPort = null
  }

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
    await this.ensureTerminalServerAsync()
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
    if (isBlockedHostDestructiveCommand(trimmed)) {
      return {
        runnerExecutionId: `local-exec-${randomUUID()}`,
        status: 'rejected',
        stdout: '',
        stderr: `演示沙箱已拦截破坏宿主机的危险命令: ${trimmed}`,
        exitCode: 126,
        durationMs: 0,
      }
    }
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
      bin = 'bash'
      args = ['-lc', trimmed]
    }

    const started = Date.now()
    return new Promise<RunnerExecutionResult>((resolveResult) => {
      const child = spawn(bin, args, {
        cwd: run.dir,
        shell: false,
        env: buildSafeLearnerEnv(run.dir),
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
    const sessions = this.activeTerminals.get(runnerRunId)
    if (sessions) {
      for (const entry of sessions) {
        clearTimeout(entry.idleTimer)
        if (!entry.child.killed && entry.child.exitCode === null) entry.child.kill('SIGKILL')
        if (entry.ws.readyState === WebSocket.OPEN) entry.ws.close()
      }
      this.activeTerminals.delete(runnerRunId)
    }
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
    if (runnerRunId.startsWith('local-') && this.fallback.openTerminal) {
      return this.fallback.openTerminal(runnerRunId)
    }
    if (!runnerRunId.startsWith('local-') && this.primary.openTerminal) {
      return this.primary.openTerminal(runnerRunId)
    }
    throw new WorkspaceRunnerError('terminal_not_available', '当前运行模式暂不支持交互终端', false)
  }
}
