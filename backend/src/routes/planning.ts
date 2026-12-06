import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AgentPlanningService, AssessmentMode, PlanningStreamEvent } from '../agent-planning.js'
import { LabError } from '../errors.js'
import { createFastifySseWriter } from '../llm/sse.js'
import type { PlanningService } from '../planning.js'
import { learnerId, numberField, optionalString, productBody, stringField } from './helpers.js'

export function registerPlanningRoutes(app: FastifyInstance, service: PlanningService, agent: AgentPlanningService): void {
  app.get('/api/product/planning-sessions/:sessionId', async (request, reply) => {
    const id = String((request.params as { sessionId: string }).sessionId)
    const learner = learnerId(request)
    if (!agent.isAgentSession(learner, id)) throw new LabError('planning_not_found', '规划对话不存在', 404)
    // Reopening a planner must self-heal sessions whose assessment failed before
    // the stable generation protocol existed. Recovery is idempotent and bounded;
    // it must not delay surfacing the current session state.
    void agent.recoverFailedAssessment(learner, id).catch(() => undefined)
    reply.send(agent.getSession(learner, id))
  })
  app.post('/api/product/planning-sessions/:sessionId/resume', async (request, reply) => {
    const sessionId = String((request.params as { sessionId: string }).sessionId)
    const file = await request.file()
    if (!file || file.fieldname !== 'resume') throw new LabError('resume_required', '请选择 PDF 或 Markdown (.md) 格式的简历', 422)
    const learner = learnerId(request)
    if (!agent.isAgentSession(learner, sessionId)) throw new LabError('planning_not_found', '规划对话不存在', 404)
    const requestId = request.headers['x-client-request-id']
    const attachment = await service.uploadResume(learner, sessionId, { filename: file.filename, mimetype: file.mimetype, file: file.file, clientRequestId: typeof requestId === 'string' ? requestId : undefined })
    await agent.attachResume(learner, sessionId)
    reply.code(201).send(attachment)
  })
  app.get('/api/product/roadmap-drafts/:roadmapId', async (request, reply) => {
    const learner = learnerId(request); const id = String((request.params as { roadmapId: string }).roadmapId)
    if (!agent.isAgentRoadmap(learner, id)) throw new LabError('roadmap_not_found', '路线草案不存在', 404)
    reply.send(service.getDraftForLearner(learner, id))
  })
  app.post('/api/product/roadmap-drafts/:roadmapId/confirm', async (request, reply) => {
    const id = String((request.params as { roadmapId: string }).roadmapId); const learner = learnerId(request)
    if (!agent.isAgentRoadmap(learner, id)) throw new LabError('roadmap_not_found', '路线草案不存在', 404)
    const body = productBody(request); const snapshot = service.getDraftForLearner(learner, id); const plan = service.confirm(learner, id, numberField(body, 'revision'), optionalString(body, 'startUnitKey') ?? undefined); agent.markRoadmapConfirmed(learner, snapshot.planningSessionId); return reply.send(plan)
  })
  app.get('/api/product/roadmaps/current', async (request, reply) => {
    reply.send(service.current(learnerId(request)))
  })
  app.get('/api/product/roadmaps/:roadmapId/tree', async (request, reply) => {
    const params = request.params as { roadmapId: string }
    const query = request.query as { depth?: string; focusNodeId?: string }
    const depth = query.depth == null ? 2 : Number(query.depth)
    reply.send(service.tree(learnerId(request), params.roadmapId, { depth, focusNodeId: query.focusNodeId || null }))
  })
  app.get('/api/product/roadmaps/:roadmapId/nodes', async (request, reply) => {
    const query = request.query as { parentId?: string; depth?: string }
    const depth = query.depth == null ? 1 : Number(query.depth)
    if (!Number.isInteger(depth) || depth < 1 || depth > 2) throw new LabError('invalid_request', 'depth 必须是 1 或 2', 400)
    reply.send(service.listNodes(learnerId(request), String((request.params as { roadmapId: string }).roadmapId), query.parentId || null, depth))
  })
  app.post('/api/product/roadmaps/:roadmapId/nodes/:nodeId/complete', async (request, reply) => {
    const body = productBody(request); const status = body.status == null ? undefined : body.status === 'self_reported' || body.status === 'completed' ? body.status : (() => { throw new LabError('invalid_request', 'status 不受支持', 400) })()
    reply.send(service.completeNode(learnerId(request), String((request.params as { roadmapId: string }).roadmapId), String((request.params as { nodeId: string }).nodeId), { revision: numberField(body, 'revision'), status }))
  })

  if (agent) registerAgentPlanningRoutes(app, agent, service)
}

function registerAgentPlanningRoutes(app: FastifyInstance, service: AgentPlanningService, _planningService: PlanningService): void {
  const stream = async (_request: FastifyRequest, reply: FastifyReply, action: (send: (event: PlanningStreamEvent) => Promise<void>) => Promise<void>) => {
    reply.hijack(); reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    const send = async (event: PlanningStreamEvent) => { if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`) }
    try { await action(send) } catch (error) { if (!reply.raw.destroyed && !reply.raw.writableEnded) await send({ type: 'failed', invocationId: 'unknown', code: error instanceof Error ? error.name : 'planning_failed', message: error instanceof Error ? error.message : '规划调用失败', retryable: true }) } finally { if (!reply.raw.writableEnded) reply.raw.end() }
  }
  app.post('/api/product/planning-sessions/agent', async (request, reply) => {
    const body = productBody(request)
    reply.code(201).send(service.createSession(learnerId(request), { message: stringField(body, 'message'), clientRequestId: optionalString(body, 'clientRequestId') ?? randomUUID() }))
  })
  app.get('/api/product/planning-sessions/:sessionId/diagnostic', async (request, reply) => {
    reply.send(service.phasedStatus(learnerId(request), String((request.params as { sessionId: string }).sessionId)))
  })
  app.get('/api/product/planning-sessions/:sessionId/diagnostic/events', async (request, reply) => {
    const sessionId = String((request.params as { sessionId: string }).sessionId); const status = service.phasedStatus(learnerId(request), sessionId)
    reply.hijack(); reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); reply.raw.write(`event: stage_changed\ndata: ${JSON.stringify({ type: 'stage_changed', invocationId: 'snapshot', sessionId, stage: status.stage, readiness: status.readiness })}\n\n`); if (status.assessment) reply.raw.write(`event: assessment_status\ndata: ${JSON.stringify({ type: 'assessment_status', invocationId: 'snapshot', assessment: status.assessment, status: status.assessment.status, progress: status.assessment.progress, summary: status.assessment.summary })}\n\n`); reply.raw.write(`event: requirements_brief_updated\ndata: ${JSON.stringify({ type: 'requirements_brief_updated', invocationId: 'snapshot', requirementBrief: status.requirementBrief })}\n\n`); reply.raw.write(`event: readiness_changed\ndata: ${JSON.stringify({ type: 'readiness_changed', invocationId: 'snapshot', readiness: status.readiness })}\n\n`); reply.raw.end()
  })
  app.post('/api/product/planning-sessions/:sessionId/assessments', async (request, reply) => {
    const body = productBody(request)
    const sessionId = String((request.params as { sessionId: string }).sessionId)
    const rawMode = optionalString(body, 'mode')
    const mode: AssessmentMode =
      rawMode == null
        ? 'quick'
        : rawMode === 'quick' || rawMode === 'deep'
          ? rawMode
          : (() => {
              throw new LabError('invalid_request', 'mode 必须是 quick 或 deep', 400)
            })()
    reply.code(202).send(await service.prepareAssessment(learnerId(request), sessionId, optionalString(body, 'clientRequestId') ?? randomUUID(), mode))
  })
  app.post('/api/product/planning-sessions/:sessionId/assessments/:assessmentId/answers', async (request, reply) => {
    const body = productBody(request); const answers = body.answers; if (!Array.isArray(answers)) throw new LabError('invalid_request', 'answers 必须是数组', 400); reply.send(service.submitAssessmentAnswers(learnerId(request), String((request.params as { sessionId: string }).sessionId), String((request.params as { assessmentId: string }).assessmentId), answers as Array<{ questionId: string; value: unknown }>, optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.post('/api/product/planning-sessions/:sessionId/assessments/:assessmentId/finalize', async (request, reply) => {
    const body = productBody(request); const action = body.action === 'abandon' ? 'abandon' : body.action === 'complete' ? 'complete' : (() => { throw new LabError('invalid_request', 'action 必须是 complete 或 abandon', 400) })(); reply.send(await service.finalizeAssessment(learnerId(request), String((request.params as { sessionId: string }).sessionId), String((request.params as { assessmentId: string }).assessmentId), action, optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.post('/api/product/planning-sessions/:sessionId/requirements/messages', async (request, reply) => {
    const body = productBody(request); reply.code(201).send(await service.addRequirementsMessage(learnerId(request), String((request.params as { sessionId: string }).sessionId), stringField(body, 'message'), optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.patch('/api/product/planning-sessions/:sessionId/requirements/:briefId', async (request, reply) => {
    const body = productBody(request); reply.send(service.updateRequirementBrief(learnerId(request), String((request.params as { sessionId: string }).sessionId), String((request.params as { briefId: string }).briefId), body.content))
  })
  app.post('/api/product/planning-sessions/:sessionId/requirements/:briefId/confirm', async (request, reply) => {
    reply.send(service.confirmRequirementBrief(learnerId(request), String((request.params as { sessionId: string }).sessionId), String((request.params as { briefId: string }).briefId)))
  })
  app.get('/api/product/planning-assessments/:assessmentId', async (request, reply) => {
    reply.send(service.getAssessment(learnerId(request), String((request.params as { assessmentId: string }).assessmentId)))
  })
  app.put('/api/product/planning-assessments/:assessmentId/answers', async (request, reply) => {
    const body = productBody(request); const assessmentId = String((request.params as { assessmentId: string }).assessmentId); const assessment = service.getAssessment(learnerId(request), assessmentId)
    const values = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers as Record<string, unknown> : {}; const skipped = Array.isArray(body.skipped) ? body.skipped.filter((item): item is string => typeof item === 'string') : []
    const skippedSet = new Set(skipped); const questionIds = new Set([...Object.keys(values), ...skipped]); const answers = [...questionIds].map((questionId) => ({ questionId, value: values[questionId], skipped: skippedSet.has(questionId) }))
    reply.send(service.submitAssessmentAnswers(learnerId(request), assessment.planningSessionId, assessmentId, answers, optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.post('/api/product/planning-assessments/:assessmentId/finalize', async (request, reply) => {
    const body = productBody(request); const assessmentId = String((request.params as { assessmentId: string }).assessmentId); const assessment = service.getAssessment(learnerId(request), assessmentId); const mode = body.mode === 'abandon' ? 'abandon' : body.mode === 'complete' ? 'complete' : (() => { throw new LabError('invalid_request', 'mode 必须是 complete 或 abandon', 400) })()
    reply.send(await service.finalizeAssessment(learnerId(request), assessment.planningSessionId, assessmentId, mode, optionalString(body, 'clientRequestId') ?? randomUUID()))
  })
  app.get('/api/product/planning-assessments/:assessmentId/review', async (request, reply) => {
    reply.send(service.getAssessmentReview(learnerId(request), String((request.params as { assessmentId: string }).assessmentId)))
  })
  app.post('/api/product/planning-sessions/:sessionId/requirement-brief/confirm', async (request, reply) => {
    const body = productBody(request); const sessionId = String((request.params as { sessionId: string }).sessionId); const requirementBrief = body.requirementBrief && typeof body.requirementBrief === 'object' ? body.requirementBrief as Record<string, unknown> : {}; const briefId = typeof requirementBrief.id === 'string' ? requirementBrief.id : optionalString(body, 'briefId')
    if (!briefId) throw new LabError('invalid_request', '缺少待确认的需求摘要', 400)
    const currentBriefId = requirementBrief.content ? service.updateRequirementBrief(learnerId(request), sessionId, briefId, requirementBrief.content).id : briefId
    service.confirmRequirementBrief(learnerId(request), sessionId, currentBriefId)
    reply.send(service.getSession(learnerId(request), sessionId))
  })
  app.post('/api/product/planning-sessions/stream', async (request, reply) => { const body = productBody(request); const message = stringField(body, 'message'); const requestId = optionalString(body, 'clientRequestId') ?? randomUUID(); await stream(request, reply, (send) => service.createAndStream(learnerId(request), message, requestId, send)) })
  app.get('/api/product/planning/state', async (request, reply) => reply.send(service.planningState(learnerId(request))))
  app.post('/api/product/planning-sessions/:sessionId/messages/stream', async (request, reply) => { const body = productBody(request); const sessionId = String((request.params as { sessionId: string }).sessionId); const message = stringField(body, 'message'); const requestId = optionalString(body, 'clientRequestId') ?? randomUUID(); await stream(request, reply, (send) => service.streamMessage(learnerId(request), sessionId, message, requestId, send)) })
  app.post('/api/product/planning-invocations/:invocationId/retry', async (request, reply) => { const invocationId = String((request.params as { invocationId: string }).invocationId); await stream(request, reply, (send) => service.retryInvocation(learnerId(request), invocationId, send)) })
  app.post('/api/product/planning-sessions/:sessionId/roadmap-generations', async (request, reply) => { const body = productBody(request); const result = await service.generateRoadmap(learnerId(request), String((request.params as { sessionId: string }).sessionId), optionalString(body, 'clientRequestId') ?? randomUUID(), false, true); reply.code(202).send(result) })
  app.get('/api/product/roadmap-generation-runs/:id', async (request, reply) => reply.send(service.getRoadmapGeneration(learnerId(request), String((request.params as { id: string }).id))))
  app.get('/api/product/roadmap-generation-runs/:id/stream', async (request, reply) => {
    const id = String((request.params as { id: string }).id)
    const learner = learnerId(request)
    // Verify ownership before hijacking SSE response
    const initial = service.getRoadmapGeneration(learner, id)
    const writer = createFastifySseWriter(reply)
    await new Promise<void>((resolve) => {
      let settled = false
      let unsubscribe: () => void = () => undefined
      const finish = () => {
        if (settled) return
        settled = true
        unsubscribe()
        writer.close()
        resolve()
      }

      const sub = service.subscribeRoadmapGeneration(learner, id, (msg) => {
        writer.send(msg.event, msg.payload)
        if (msg.event === 'completed' || msg.event === 'failed') finish()
      })
      unsubscribe = sub.unsubscribe
      request.raw.once('close', finish)

      for (const msg of sub.replay) {
        writer.send(msg.event, msg.payload)
      }
      if (sub.isTerminal) {
        finish()
        return
      }
      if (sub.replay.length === 0) {
        if (initial.status === 'succeeded') {
          writer.completed({ generationId: initial.id, roadmapId: initial.roadmapId })
          finish()
          return
        }
        if (initial.status === 'failed' || initial.status === 'interrupted') {
          writer.failed({
            code: initial.failureCode ?? 'roadmap_generation_failed',
            message: initial.failureMessage ?? '路线生成失败',
            retryable: true,
          })
          finish()
          return
        }
        writer.phase({ phase: initial.phase, label: '等待路线生成开始', progress: 0.05 })
      }
    })
  })
  app.post('/api/product/roadmap-generation-runs/:id/retry', async (request, reply) => { const id = String((request.params as { id: string }).id); reply.code(202).send(await service.retryRoadmap(learnerId(request), id)) })
  app.post('/api/product/plans/:planId/adjustments', async (request, reply) => { const body = productBody(request); const params = request.params as { planId: string }; reply.code(201).send(await service.createPlanAdjustment(learnerId(request), params.planId, stringField(body, 'request'), optionalString(body, 'clientRequestId') ?? randomUUID())) })
  app.get('/api/product/plan-adjustments/:id', async (request, reply) => reply.send(service.getPlanAdjustment(learnerId(request), String((request.params as { id: string }).id))))
  app.post('/api/product/plan-adjustments/:id/confirm', async (request, reply) => reply.send(service.confirmPlanAdjustment(learnerId(request), String((request.params as { id: string }).id))))
  app.post('/api/product/roadmaps/:roadmapId/nodes/:nodeId/knowledge-route', async (request, reply) => { const params = request.params as { roadmapId: string; nodeId: string }; const refresh = Boolean((productBody(request) as { refresh?: unknown }).refresh); reply.send(await service.knowledgeRoute(learnerId(request), params.roadmapId, params.nodeId, refresh)) })
  app.get('/api/product/roadmaps/:roadmapId/nodes/:nodeId/knowledge-route', async (request, reply) => { const params = request.params as { roadmapId: string; nodeId: string }; reply.send(await service.knowledgeRoute(learnerId(request), params.roadmapId, params.nodeId)) })
  app.post('/api/product/knowledge-routes/:routeSetId/feedback', async (request, reply) => { const body = productBody(request); const feedback = stringField(body, 'feedback'); if (!['read', 'too_hard', 'too_easy', 'irrelevant', 'helpful'].includes(feedback)) throw new LabError('invalid_request', '反馈类型不受支持', 400); service.feedback(learnerId(request), String((request.params as { routeSetId: string }).routeSetId), stringField(body, 'sourceItemId'), feedback as 'read' | 'too_hard' | 'too_easy' | 'irrelevant' | 'helpful'); reply.code(204).send() })
}
