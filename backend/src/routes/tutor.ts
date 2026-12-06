import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { LabError } from '../errors.js'
import type { MySqlDynamicCaseService } from '../mysql-dynamic-case-service.js'
import type { PracticeService, TutorStreamEvent } from '../practice-service.js'
import { TutorProviderError } from '../tutor.js'
import { bearer, learnerId, numberField, optionalString, productBody, productRunId, stringField } from './helpers.js'

export function registerPracticeRoutes(
  app: FastifyInstance,
  service: PracticeService,
  mysqlDynamicCaseService?: MySqlDynamicCaseService,
): void {
  app.get('/api/product/plans/:planId', async (request, reply) => {
    reply.send(service.getPlan(learnerId(request), String((request.params as { planId: string }).planId)))
  })

  app.post('/api/product/plans/:planId/units/:unitId/practice', async (request, reply) => {
    const params = request.params as { planId: string; unitId: string }
    const plan = service.getPlan(learnerId(request), params.planId)
    const unit = plan.units.find((candidate) => candidate.id === params.unitId)
    if (mysqlDynamicCaseService && unit?.learningMode === 'lab' && unit.learningCaseId) {
      const result = await mysqlDynamicCaseService.startPractice(learnerId(request), unit.learningCaseId, unit.id)
      return reply.code(result.queue ? 202 : 201).send(result)
    }
    throw new LabError('gym_build_required', '当前学习单元需要先完成动态 Gym 构建', 409, true)
  })
  if (mysqlDynamicCaseService) {
    app.get('/api/product/practice-runs/:runId/runtime', async (request, reply) => {
      reply.send(await mysqlDynamicCaseService.runtime(learnerId(request), String((request.params as { runId: string }).runId)))
    })
    app.post('/api/product/practice-runs/:runId/runtime/sessions', async (request, reply) => {
      const body = productBody(request)
      reply.code(201).send(await mysqlDynamicCaseService.openSession(learnerId(request), productRunId(request), optionalString(body, 'name') ?? 'default'))
    })
    app.post('/api/product/practice-runs/:runId/runtime/reset', async (request, reply) => {
      reply.send(await mysqlDynamicCaseService.resetPractice(learnerId(request), productRunId(request), numberField(productBody(request), 'revision')))
    })
    app.post('/api/product/practice-runs/:runId/runtime/end', async (request, reply) => {
      await mysqlDynamicCaseService.endPractice(learnerId(request), productRunId(request))
      reply.code(204).send()
    })
    app.post('/api/product/practice-runs/:runId/runtime/restart', async (request, reply) => {
      const result = await mysqlDynamicCaseService.restartPractice(learnerId(request), productRunId(request))
      reply.code(result.queue ? 202 : 201).send(result)
    })
  }

  app.get('/api/product/practice-runs', async (request, reply) => {
    const query = request.query as { cursor?: string; limit?: string }
    const limit = query.limit == null ? 20 : Number(query.limit)
    if (!Number.isInteger(limit) || limit <= 0) throw new LabError('invalid_request', 'limit 必须是正整数', 400)
    reply.send(service.history(learnerId(request), query.cursor, limit))
  })
  app.get('/api/product/practice-runs/:runId', async (request, reply) => {
    service.assertOwnership(productRunId(request), learnerId(request))
    reply.send(service.snapshot(productRunId(request)))
  })
  app.post('/api/product/practice-runs/:runId/pins', async (request, reply) => {
    const body = productBody(request); const runId = productRunId(request)
    service.assertOwnership(runId, learnerId(request))
    const targetType = stringField(body, 'targetType')
    if (!['artifact', 'source'].includes(targetType)) throw new LabError('invalid_request', 'targetType 必须是 artifact 或 source', 400)
    const pin = service.createPin(learnerId(request), runId, { targetType: targetType as 'artifact' | 'source', targetId: stringField(body, 'targetId') })
    reply.code(201).send(pin)
  })
  app.delete('/api/product/practice-runs/:runId/pins/:pinId', async (request, reply) => {
    const runId = productRunId(request); const pinId = String((request.params as { pinId: string }).pinId)
    service.assertOwnership(runId, learnerId(request))
    service.deletePin(learnerId(request), runId, pinId)
    reply.code(204).send()
  })
  app.post('/api/product/practice-runs/:runId/messages', async (request, reply) => {
    const body = productBody(request); const message = stringField(body, 'message')
    service.assertOwnership(productRunId(request), learnerId(request))
    reply.send(await service.ask(productRunId(request), message, optionalString(body, 'clientRequestId') ?? undefined))
  })
  const streamTutor = async (
    _request: FastifyRequest,
    reply: FastifyReply,
    runId: string,
    message: string,
    clientRequestId: string,
    retryInvocationId?: string,
    liveFile?: { path: string; content: string },
  ) => {
    reply.hijack()
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    const send = async (event: TutorStreamEvent) => {
      if (reply.raw.destroyed || reply.raw.writableEnded) return
      reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    }
    try {
      if (retryInvocationId) await service.retryTutor(runId, retryInvocationId, send)
      else await service.streamTutor({ runId, message, clientRequestId, liveFile }, send)
    } catch (error) {
      if (!(error instanceof TutorProviderError) && !reply.raw.destroyed && !reply.raw.writableEnded) {
        const message = error instanceof Error ? error.message : 'Tutor 调用失败'
        await send({ type: 'failed', invocationId: retryInvocationId ?? clientRequestId, code: 'tutor_failed', message, retryable: true })
      }
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  }
  app.post('/api/product/practice-runs/:runId/messages/stream', async (request, reply) => {
    const body = productBody(request); const runId = productRunId(request); const message = stringField(body, 'message'); const requestId = optionalString(body, 'clientRequestId') ?? randomUUID()
    const rawLive = body.liveFile && typeof body.liveFile === 'object' ? (body.liveFile as Record<string, unknown>) : null
    const liveFile = rawLive && typeof rawLive.path === 'string' && typeof rawLive.content === 'string'
      ? { path: rawLive.path.slice(0, 180), content: rawLive.content.slice(0, 48_000) }
      : undefined
    service.assertOwnership(runId, learnerId(request))
    await streamTutor(request, reply, runId, message, requestId, undefined, liveFile)
  })
  app.post('/api/product/practice-runs/:runId/tutor-invocations/:invocationId/retry', async (request, reply) => {
    const runId = productRunId(request); const invocationId = String((request.params as { invocationId: string }).invocationId)
    service.assertOwnership(runId, learnerId(request))
    await streamTutor(request, reply, runId, '', randomUUID(), invocationId)
  })
  app.get('/api/product/practice-runs/:runId/tutor-invocations/:invocationId', async (request, reply) => {
    const runId = productRunId(request); const invocationId = String((request.params as { invocationId: string }).invocationId)
    service.assertOwnership(runId, learnerId(request))
    reply.send(service.getTutorInvocation(runId, invocationId))
  })
  app.post('/api/product/practice-runs/:runId/reference-solution', async (request, reply) => {
    const runId = productRunId(request)
    reply.send(service.revealReferenceSolution(runId, learnerId(request)))
  })
  app.post('/api/product/practice-runs/:runId/artifacts', async (request, reply) => {
    const body = productBody(request); const content = stringField(body, 'content')
    service.assertOwnership(productRunId(request), learnerId(request))
    const kind = optionalString(body, 'kind'); const sourceKind = optionalString(body, 'sourceKind')
    if (kind && !['external_text', 'source_excerpt'].includes(kind)) throw new LabError('invalid_request', '不支持的外部素材类型', 400)
    if (sourceKind && !['user', 'zhihu', 'global_search'].includes(sourceKind)) throw new LabError('invalid_request', '不支持的来源类型', 400)
    reply.code(201).send(service.addExternalArtifact(productRunId(request), { kind: kind as 'external_text' | 'source_excerpt' | undefined, sourceKind: sourceKind as 'user' | 'zhihu' | 'global_search' | undefined, content, metadata: typeof body.metadata === 'object' && body.metadata ? body.metadata as Record<string, unknown> : undefined }))
  })
  app.post('/api/product/practice-runs/:runId/lab-executions', async (request, reply) => {
    const body = productBody(request); const token = bearer(request)
    if (!token) throw new LabError('unauthorized', '缺少 Lab 访问令牌', 401)
    service.assertOwnership(productRunId(request), learnerId(request))
    const result = await service.executeLab({ runId: productRunId(request), token, revision: numberField(body, 'revision'), sessionId: stringField(body, 'sessionId'), statement: stringField(body, 'statement'), clientRequestId: stringField(body, 'clientRequestId') })
    if (result.execution.status === 'timed_out') return reply.code(504).send(result)
    if (result.execution.status === 'failed') return reply.code(422).send(result)
    return reply.send(result)
  })
  app.post('/api/product/practice-runs/:runId/verify', async (request, reply) => { service.assertOwnership(productRunId(request), learnerId(request)); reply.send(service.verify(productRunId(request))) })
  app.post('/api/product/practice-runs/:runId/note-outline', async (request, reply) => { service.assertOwnership(productRunId(request), learnerId(request)); reply.code(201).send(service.generateNoteOutline(productRunId(request))) })
  app.post('/api/product/practice-runs/:runId/article-draft', async (request, reply) => {
    service.assertOwnership(productRunId(request), learnerId(request))
    const outline = optionalString(productBody(request), 'outline')
    reply.code(201).send(service.generateArticleDraft(productRunId(request), outline ?? undefined))
  })
  app.get('/api/product/memories', async (request, reply) => reply.send(service.memories(learnerId(request))))
  app.patch('/api/product/memories/:memoryId', async (request, reply) => {
    const body = productBody(request); const update: { statement?: string; userNote?: string | null; status?: 'active' | 'corrected' | 'deleted' } = {}
    const statement = optionalString(body, 'statement'); const userNote = optionalString(body, 'userNote'); const status = optionalString(body, 'status')
    if (statement !== undefined) update.statement = statement ?? ''
    if (userNote !== undefined) update.userNote = userNote
    if (status !== undefined) {
      if (!['active', 'corrected', 'deleted'].includes(status ?? '')) throw new LabError('invalid_request', '不支持的记忆状态', 400)
      update.status = status as 'active' | 'corrected' | 'deleted'
    }
    reply.send(service.updateMemory(learnerId(request), String((request.params as { memoryId: string }).memoryId), update))
  })
}
