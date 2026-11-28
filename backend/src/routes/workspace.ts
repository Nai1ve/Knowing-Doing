import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { CaseWorkspaceService } from '../case-workspace-service.js'
import { LabError } from '../errors.js'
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
    reply.send(await service.saveFile(learnerId(request), params.workspaceRunId, params.path, stringField(body, 'content'), numberField(body, 'expectedRevision')))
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
