import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { expect, it, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { FixtureCaseBuilder } from '../src/case-builder.js'
import { CaseWorkspaceService } from '../src/case-workspace-service.js'
import { loadConfig } from '../src/config.js'
import { IdentityService } from '../src/identity-service.js'
import { applyProductMigrations } from '../src/product-migrate.js'
import { ProductRepository } from '../src/product-repository.js'
import { HttpWorkspaceRunnerClient } from '../src/workspace-runner-client.js'

const runnerUrl = process.env.ZHIXING_TEST_DOCKER_RUNNER_URL

it.skipIf(!runnerUrl)('streams a real Python shell and saves command, diff and verifier evidence', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'zhixing-terminal-'))
  const dbPath = path.join(directory, 'product.db')
  applyProductMigrations(dbPath)
  const repository = new ProductRepository(dbPath)
  const identityService = new IdentityService(repository)
  const runner = new HttpWorkspaceRunnerClient(runnerUrl!, loadConfig().workspaceRunnerToken)
  const service = new CaseWorkspaceService(repository, new FixtureCaseBuilder(), runner)
  const origin = 'http://127.0.0.1:4175'
  const { app, scheduler } = buildApp({
    config: { ...loadConfig(), identityMode: 'client', signedDeviceSessionEnabled: true, corsOrigin: origin },
    identityService,
    caseWorkspaceServiceFactory: () => service,
  })
  let terminal: WebSocket | undefined
  let workspaceId: string | undefined
  let learnerId: string | undefined
  try {
    const api = await app.listen({ host: '127.0.0.1', port: 0 })
    const session = await app.inject({ method: 'POST', url: '/api/auth/session' })
    expect(session.statusCode).toBe(201)
    learnerId = session.json().learnerId as string
    const cookie = String(session.headers['set-cookie']).split(';')[0]
    const now = new Date().toISOString()
    repository.db.prepare(`INSERT INTO learning_roadmaps
      (id, learner_id, template_key, goal, status, revision, input_snapshot_json, created_at, updated_at)
      VALUES ('terminal-roadmap', ?, 'agent-roadmap-v2', '学习 Python 测试', 'active', 1, '{}', ?, ?)`).run(learnerId, now, now)
    repository.db.prepare(`INSERT INTO roadmap_nodes
      (id, roadmap_id, node_key, node_type, title, summary, knowledge_card_json, completion_standard, estimated_minutes, priority, position, learning_mode, capability_key, created_at)
      VALUES ('terminal-node', 'terminal-roadmap', 'python-testing', 'lab', 'Python 测试', '修复边界条件', '{}', '测试通过', 30, 1, 1, 'workspace', 'python.testing', ?)`).run(now)
    const created = service.createCaseRequest(learnerId, {
      roadmapNodeId: 'terminal-node', input: { kind: 'brief', brief: '学习如何修复订单边界条件' }, clientRequestId: 'terminal-case',
    })
    await vi.waitFor(() => expect(service.getCaseGenerationJob(learnerId!, created.job.id).job.status).toBe('succeeded'), { timeout: 12_000 })
    const workspace = await service.startPractice(learnerId, created.case.id)
    workspaceId = workspace.workspace.id
    const terminalPath = `/api/product/workspaces/${workspaceId}/terminal`
    const forbidden = await app.inject({ method: 'GET', url: terminalPath, headers: { cookie, origin: 'http://example.com' } })
    expect(forbidden.statusCode).toBe(403)
    const missingSession = await app.inject({ method: 'GET', url: terminalPath, headers: { origin } })
    expect(missingSession.statusCode).toBe(401)
    const secondSession = await app.inject({ method: 'POST', url: '/api/auth/session' })
    const anotherCookie = String(secondSession.headers['set-cookie']).split(';')[0]
    expect((await app.inject({ method: 'GET', url: terminalPath, headers: { cookie: anotherCookie, origin } })).statusCode).toBe(404)

    const socket = new WebSocket(api.replace('http:', 'ws:') + terminalPath, { headers: { cookie, origin } })
    terminal = socket
    const frames: Array<{ type: string; status?: string; command?: string; exitCode?: number; data?: string }> = []
    socket.on('message', (raw) => frames.push(JSON.parse(raw.toString())))
    await once(socket, 'open')
    await vi.waitFor(() => expect(frames).toContainEqual({ type: 'status', status: 'connected' }))
    socket.send(JSON.stringify({ type: 'resize', cols: 90, rows: 25 }))
    socket.send(JSON.stringify({ type: 'input', data: 'ls\rid -u\rpython -m pytest -q\r' }))
    await vi.waitFor(() => expect(frames.filter((frame) => frame.type === 'command_recorded').map((frame) => [frame.command, frame.exitCode]))
      .toEqual([['ls', 0], ['id -u', 0], ['python -m pytest -q', 1]]), { timeout: 8_000 })
    expect(frames.filter((frame) => frame.type === 'output').map((frame) => frame.data).join('')).toContain('README.md')
    socket.send(JSON.stringify({ type: 'input', data: 'stty size\r' }))
    await vi.waitFor(() => expect(frames.some((frame) => frame.type === 'command_recorded' && frame.command === 'stty size')).toBe(true))

    const file = workspace.files.find((candidate) => candidate.path === 'src/order_summary.py')!
    const fixed = file.content.replace("order.get('status') == 'PAID'", "order.get('status') == 'PAID' and order.get('amount') is not None")
    const headers = { cookie, origin, 'x-csrf-token': session.json().csrfToken as string }
    const workspacePath = `/api/product/workspace-runs/${workspaceId}`
    const saved = await app.inject({ method: 'PATCH', url: `${workspacePath}/files/${encodeURIComponent(file.path)}`, headers, payload: { content: fixed, expectedRevision: file.revision } })
    expect(saved.statusCode).toBe(200)
    expect(saved.json().files.find((candidate: { path: string }) => candidate.path === file.path).content).toBe(fixed)
    const verified = await app.inject({ method: 'POST', url: `${workspacePath}/executions`, headers, payload: { command: 'pytest -q', clientRequestId: 'terminal-verify' } })
    expect(verified.statusCode).toBe(200)
    expect(verified.json().execution.stdout).toContain('2 passed')
    const artifacts = repository.listArtifacts(workspace.practice.id)
    expect(artifacts.find((item) => item.kind === 'terminal_command' && item.content === 'id -u')?.metadata).toMatchObject({ stdoutTail: '10001\n', cwd: '/workspace', exitCode: 0 })
    expect(artifacts.find((item) => item.kind === 'terminal_command' && item.content === 'stty size')?.metadata).toMatchObject({ stdoutTail: '25 90\n' })
    expect(artifacts.find((item) => item.kind === 'file_diff')?.metadata).toMatchObject({ path: file.path, linesAdded: 1, linesRemoved: 1 })
    expect(artifacts.find((item) => item.kind === 'verifier_result')?.metadata).toMatchObject({ passed: true })
  } finally {
    terminal?.terminate()
    if (workspaceId && learnerId) await service.end(learnerId, workspaceId)
    await app.close()
    await scheduler.shutdown()
    repository.close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 30_000)
