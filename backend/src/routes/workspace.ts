import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { CaseWorkspaceService, TerminalCommandEvidence } from '../case-workspace-service.js'
import { WebSocket } from 'ws'
import { LabError } from '../errors.js'
import { TemplateBuildService } from '../env-builder/template-build-service.js'
import { createFastifySseWriter } from '../llm/sse.js'
import type { EnvironmentBuildOrchestrator } from '../gym-build-service.js'
import type { MixedGymService } from '../mixed-gym-service.js'
import {
  idempotencyKey,
  learnerId,
  numberField,
  optionalString,
  productBody,
  stringField,
  workspaceId,
} from './helpers.js'

export function registerPracticeCardRoutes(app: FastifyInstance, service: MixedGymService): void {
  app.post('/api/product/plan-units/:id/practice-card', async (request, reply) => { const body = productBody(request); reply.code(201).send(await service.createCard(learnerId(request), String((request.params as { id: string }).id), idempotencyKey(request, body))) })
  app.get('/api/product/plan-units/:id/practice-card', async (request, reply) => reply.send(service.cardForUnit(learnerId(request), String((request.params as { id: string }).id))))
  app.get('/api/product/practice-cards/:id', async (request, reply) => reply.send(service.getCard(learnerId(request), String((request.params as { id: string }).id))))
  app.post('/api/product/practice-cards/:id/retry', async (request, reply) => { const body = productBody(request); reply.code(201).send(await service.retryCard(learnerId(request), String((request.params as { id: string }).id), idempotencyKey(request, body))) })
  app.get('/api/product/practice-cards/:id/events', async (request, reply) => { const after = Number((request.query as { afterSequence?: string }).afterSequence ?? 0); if (!Number.isInteger(after) || after < 0) throw new LabError('invalid_request', 'afterSequence 必须是非负整数', 400); reply.send(service.cardEvents(learnerId(request), String((request.params as { id: string }).id), after)) })
}

export function registerMixedGymSessionRoutes(app: FastifyInstance, service: MixedGymService): void {
  app.post('/api/product/practice-cards/:id/gym-sessions', async (request, reply) => { const body = productBody(request); reply.code(201).send(service.startSession(learnerId(request), String((request.params as { id: string }).id), idempotencyKey(request, body))) })
  app.get('/api/product/gym-sessions/:id', async (request, reply) => reply.send(service.session(learnerId(request), String((request.params as { id: string }).id))))
  app.get('/api/product/gym-sessions/:id/events', async (request, reply) => { const after = Number((request.query as { afterSequence?: string }).afterSequence ?? 0); if (!Number.isInteger(after) || after < 0) throw new LabError('invalid_request', 'afterSequence 必须是非负整数', 400); reply.send(service.sessionEvents(learnerId(request), String((request.params as { id: string }).id), after)) })
  app.put('/api/product/gym-sessions/:id/activities/:activityId/answer', async (request, reply) => { const body = productBody(request); reply.send(service.draft(learnerId(request), String((request.params as { id: string }).id), String((request.params as { activityId: string }).activityId), body.answer, idempotencyKey(request, body))) })
  app.post('/api/product/gym-sessions/:id/activities/:activityId/submit', async (request, reply) => { const body = productBody(request); reply.send(service.submitActivity(learnerId(request), String((request.params as { id: string }).id), String((request.params as { activityId: string }).activityId), idempotencyKey(request, body))) })
  app.post('/api/product/gym-sessions/:id/runtime/start', async (request, reply) => { const body = productBody(request); reply.code(202).send(await service.startRuntime(learnerId(request), String((request.params as { id: string }).id), idempotencyKey(request, body))) })
  app.post('/api/product/gym-sessions/:id/complete', async (request, reply) => { const body = productBody(request); reply.send(service.complete(learnerId(request), String((request.params as { id: string }).id), body.reflection, idempotencyKey(request, body))) })
}

export function registerCaseWorkspaceRoutes(app: FastifyInstance, service: CaseWorkspaceService): void {
  const templateBuilds = new TemplateBuildService(service)
  app.post('/api/product/env-builds', async (request, reply) => {
    reply.code(202).send(templateBuilds.create(learnerId(request), request.body))
  })
  app.get('/api/product/env-builds/:buildJobId/stream', async (request, reply) => {
    const build = templateBuilds.get(learnerId(request), (request.params as { buildJobId: string }).buildJobId)
    await templateBuilds.stream(build, createFastifySseWriter(reply))
  })

  app.get('/api/product/workspaces/:workspaceRunId/terminal', {
    websocket: true,
    preValidation: async (request) => { service.terminalWorkspace(learnerId(request), workspaceId(request)) },
  }, (browser, request) => {
    const learner = learnerId(request)
    const workspace = workspaceId(request)
    const send = (message: object) => {
      if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(message))
    }
    let runner: WebSocket
    try {
      runner = service.openTerminal(learner, workspace)
    } catch {
      send({ type: 'status', status: 'closed', reason: '工作区终端暂不可用' })
      browser.close()
      return
    }
    const closeRunner = () => runner.close()
    browser.on('close', closeRunner)
    browser.on('error', closeRunner)
    let connected = false
    let initialResize: object | undefined
    browser.on('message', (raw) => {
      try {
        const message = JSON.parse(raw.toString())
        if (message.type === 'input' && typeof message.data === 'string' && connected) {
          runner.send(JSON.stringify({ type: 'input', data: message.data }))
        }
        if (message.type === 'resize' && [message.cols, message.rows].every((size) => Number.isInteger(size) && size >= 1 && size <= 1000)) {
          const resize = { type: 'resize', cols: message.cols, rows: message.rows }
          if (connected) runner.send(JSON.stringify(resize))
          else initialResize = resize
        }
        if (message.type === 'ping' && connected) runner.send('{"type":"ping"}')
      } catch {
        browser.close(1003, 'invalid terminal message')
      }
    })
    runner.on('message', (raw) => {
      try {
        const message = JSON.parse(raw.toString())
        if (message.type === 'status' && message.status === 'connected') {
          connected = true
          if (initialResize) runner.send(JSON.stringify(initialResize))
          send(message)
        }
        if (message.type === 'output') send(message)
        if (message.type === 'command') {
          const { command, cwd, exitCode, stdoutTail, stderrTail, durationMs } = message as TerminalCommandEvidence
          const artifactId = service.recordTerminalCommand(learner, workspace, { command, cwd, exitCode, stdoutTail, stderrTail, durationMs })
          send({ type: 'command_recorded', artifactId, command, exitCode })
        }
      } catch (error) {
        request.log.error(error, 'terminal evidence failed')
        send({ type: 'status', status: 'closed', reason: '终端会话处理失败' })
        browser.close(1011)
      }
    })
    runner.on('error', () => undefined)
    runner.on('close', (code) => {
      send({ type: 'status', status: code === 4001 ? 'expired' : 'closed', reason: connected ? undefined : '工作区终端暂不可用' })
      browser.close()
    })
  })
  app.post('/api/product/roadmap-nodes/:nodeId/case-requests', async (request, reply) => {
    const body = productBody(request); const params = request.params as { nodeId: string }
    reply.code(202).send(service.createCaseRequest(learnerId(request), { ...body, roadmapNodeId: params.nodeId }))
  })
  app.get('/api/product/case-generation-jobs/:jobId', async (request, reply) => {
    reply.send(service.getCaseGenerationJob(learnerId(request), String((request.params as { jobId: string }).jobId)))
  })
  app.post('/api/product/case-generation-jobs/:jobId/retry', async (request, reply) => {
    reply.code(202).send(service.retryCaseGeneration(learnerId(request), String((request.params as { jobId: string }).jobId)))
  })
  app.get('/api/product/learning-cases/:caseId', async (request, reply) => {
    reply.send(service.getLearningCase(learnerId(request), String((request.params as { caseId: string }).caseId)))
  })
  app.post('/api/product/learning-cases/:caseId/practice', async (request, reply) => {
    reply.code(201).send(await service.startPractice(learnerId(request), String((request.params as { caseId: string }).caseId)))
  })
  app.get('/api/product/workspace-runs/:workspaceRunId', async (request, reply) => reply.send(service.getWorkspace(learnerId(request), workspaceId(request))))
  app.get('/api/product/workspace-runs/:workspaceRunId/completion', async (request, reply) => reply.send(service.getCompletion(learnerId(request), workspaceId(request))))
  app.post('/api/product/workspace-runs/:workspaceRunId/completion/recheck', async (request, reply) => reply.send(service.recheckCompletion(learnerId(request), workspaceId(request))))
  app.get('/api/product/workspace-runs/:workspaceRunId/tutor-history', async (request, reply) => reply.send(service.getTutorHistory(learnerId(request), workspaceId(request))))
  app.get('/api/product/workspace-runs/:workspaceRunId/files/:path', async (request, reply) => {
    const params = request.params as { workspaceRunId: string; path: string }
    reply.send(service.getFile(learnerId(request), params.workspaceRunId, params.path))
  })
  app.patch('/api/product/workspace-runs/:workspaceRunId/files/:path', async (request, reply) => {
    const body = productBody(request); const params = request.params as { workspaceRunId: string; path: string }
    if (typeof body.content !== 'string') throw new LabError('invalid_request', 'content 必须是字符串', 400)
    reply.send(await service.saveFile(learnerId(request), params.workspaceRunId, params.path, body.content, numberField(body, 'expectedRevision')))
  })
  app.post('/api/product/workspace-runs/:workspaceRunId/executions', async (request, reply) => {
    const body = productBody(request); const result = await service.execute(learnerId(request), workspaceId(request), stringField(body, 'command'), stringField(body, 'clientRequestId'))
    if (result.execution.status === 'timed_out') return reply.code(504).send(result)
    if (result.execution.status === 'failed' || result.execution.status === 'rejected') return reply.code(422).send(result)
    reply.send(result)
  })
  app.post('/api/product/workspace-runs/:workspaceRunId/reset', async (request, reply) => reply.send(await service.reset(learnerId(request), workspaceId(request))))
  app.post('/api/product/workspace-runs/:workspaceRunId/end', async (request, reply) => reply.send(await service.end(learnerId(request), workspaceId(request))))
}

export function registerGymBuildRoutes(app: FastifyInstance, service: EnvironmentBuildOrchestrator): void {
  app.post('/api/product/plans/:planId/units/:planUnitId/gym-builds', async (request, reply) => {
    const params = request.params as { planId: string; planUnitId: string }
    const body = productBody(request)
    reply.code(202).send(service.create(learnerId(request), params.planId, params.planUnitId, optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.get('/api/product/gym-builds/:id', async (request, reply) => reply.send(service.get(learnerId(request), String((request.params as { id: string }).id))))
  app.get('/api/product/gym-builds/:id/events', async (request, reply) => {
    const query = request.query as { afterSequence?: string }
    const afterSequence = query.afterSequence == null ? 0 : Number(query.afterSequence)
    if (!Number.isInteger(afterSequence) || afterSequence < 0) throw new LabError('invalid_request', 'afterSequence 必须是非负整数', 400)
    reply.send(service.events(learnerId(request), String((request.params as { id: string }).id), afterSequence))
  })
  app.post('/api/product/gym-builds/:id/retry', async (request, reply) => reply.code(202).send(service.retry(learnerId(request), String((request.params as { id: string }).id))))
  app.post('/api/product/gym-builds/:id/start', async (request, reply) => {
    const result = await service.start(learnerId(request), String((request.params as { id: string }).id))
    const queued = Boolean(result && typeof result === 'object' && 'queue' in result && result.queue)
    return reply.code(queued ? 202 : 201).send(result)
  })
}
