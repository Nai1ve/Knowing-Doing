import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { LabError } from '../errors.js'
import type { PracticeService } from '../practice-service.js'
import type { WritingService } from '../writing-service.js'
import { learnerId, numberField, optionalString, productBody, productRunId, stringField } from './helpers.js'

export function registerWritingRoutes(app: FastifyInstance, service: WritingService, practiceService: PracticeService): void {
  app.post('/api/product/practice-runs/:runId/writing', async (request, reply) => { practiceService.assertOwnership(productRunId(request), learnerId(request)); reply.code(201).send(service.initialize(productRunId(request))) })
  app.get('/api/product/practice-runs/:runId/writing', async (request, reply) => { practiceService.assertOwnership(productRunId(request), learnerId(request)); reply.send(service.getExisting(productRunId(request))) })
  app.get('/api/product/practice-runs/:runId/writing/workspace', async (request, reply) => { const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.workspace(runId)) })
  app.post('/api/product/practice-runs/:runId/writing/regenerate', async (request, reply) => { const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.code(202).send(service.regenerate(runId, optionalString(productBody(request), 'clientRequestId') ?? randomUUID())) })
  app.get('/api/product/practice-runs/:runId/writing/overview', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.curationOverview(runId))
  })
  app.get('/api/product/practice-runs/:runId/writing/clusters/:clusterId', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request))
    const query = request.query as { filter?: string; cursor?: string; limit?: string }
    const limit = query.limit == null ? 30 : Number(query.limit)
    if (!Number.isInteger(limit) || limit <= 0) throw new LabError('invalid_request', 'limit 必须是正整数', 400)
    reply.send(service.curationDetail(runId, String((request.params as { clusterId: string }).clusterId), query.filter, query.cursor, limit))
  })
  app.patch('/api/product/practice-runs/:runId/writing/clusters/:clusterId', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); const body = productBody(request)
    const status = stringField(body, 'status')
    if (!['pending', 'accepted', 'rejected'].includes(status)) throw new LabError('invalid_request', 'status 必须是 pending、accepted 或 rejected', 400)
    const note = body.userNote == null ? undefined : optionalString(body, 'userNote')
    reply.send(service.updateCuration(runId, String((request.params as { clusterId: string }).clusterId), numberField(body, 'revision'), status as 'pending' | 'accepted' | 'rejected', note))
  })
  app.post('/api/product/practice-runs/:runId/writing/curation/refresh', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.refreshCuration(runId))
  })
  app.post('/api/product/practice-runs/:runId/writing/curation/replay', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.replayCuration(runId))
  })
  app.patch('/api/product/practice-runs/:runId/writing/materials/:materialId', async (request, reply) => {
    practiceService.assertOwnership(productRunId(request), learnerId(request))
    const body = productBody(request); const selected = body.selected
    if (typeof selected !== 'boolean') throw new LabError('invalid_request', 'selected 必须是布尔值', 400)
    const note = body.editorialNote == null ? undefined : optionalString(body, 'editorialNote')
    reply.send(service.selectMaterial(productRunId(request), String((request.params as { materialId: string }).materialId), selected, note))
  })
  app.post('/api/product/practice-runs/:runId/writing/outline', async (request, reply) => { practiceService.assertOwnership(productRunId(request), learnerId(request)); reply.code(201).send(service.generateOutline(productRunId(request))) })
  app.post('/api/product/practice-runs/:runId/writing/article', async (request, reply) => { practiceService.assertOwnership(productRunId(request), learnerId(request)); reply.code(201).send(service.generateArticle(productRunId(request))) })
  app.post('/api/product/practice-runs/:runId/writing/generations', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); const body = productBody(request); const kind = stringField(body, 'kind')
    if (!['outline', 'article'].includes(kind)) throw new LabError('invalid_request', 'kind 必须是 outline 或 article', 400)
    const clientRequestId = optionalString(body, 'clientRequestId') ?? randomUUID()
    reply.code(202).send(service.startGeneration(runId, kind as 'outline' | 'article', clientRequestId))
  })
  app.get('/api/product/practice-runs/:runId/writing/generation-jobs/:jobId', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); const jobId = String((request.params as { jobId: string }).jobId)
    reply.send(service.getGenerationJob(runId, jobId))
  })
  app.post('/api/product/practice-runs/:runId/writing/generation-jobs/:jobId/retry', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); const job = service.getGenerationJob(runId, String((request.params as { jobId: string }).jobId))
    reply.code(202).send(service.startGeneration(runId, job.kind as 'outline' | 'article', job.clientRequestId ?? randomUUID(), true))
  })
  app.get('/api/product/practice-runs/:runId/writing/draft-runs/:draftId', async (request, reply) => { const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.getDraft(runId, String((request.params as { draftId: string }).draftId))) })
  app.post('/api/product/practice-runs/:runId/writing/draft-runs/:draftId/retry', async (request, reply) => { const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.code(202).send(service.retryDraft(runId, String((request.params as { draftId: string }).draftId))) })
  app.post('/api/product/practice-runs/:runId/writing/documents/:documentId/confirm', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.confirmOutline(runId, String((request.params as { documentId: string }).documentId)))
  })
  app.post('/api/product/practice-runs/:runId/writing/review', async (request, reply) => { practiceService.assertOwnership(productRunId(request), learnerId(request)); reply.send(service.review(productRunId(request))) })
  app.patch('/api/product/practice-runs/:runId/writing/documents/:documentId/sections/:sectionId', async (request, reply) => {
    practiceService.assertOwnership(productRunId(request), learnerId(request))
    const body = productBody(request)
    if (typeof body.content !== 'string') throw new LabError('invalid_request', 'content 必须是字符串', 400)
    const revision = numberField(body, 'revision')
    reply.send(service.editSection(productRunId(request), String((request.params as { documentId: string }).documentId), String((request.params as { sectionId: string }).sectionId), revision, body.content))
  })
  app.patch('/api/product/practice-runs/:runId/writing/documents/:documentId/blocks/:blockId', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); const body = productBody(request)
    if (typeof body.content !== 'string') throw new LabError('invalid_request', 'content 必须是字符串', 400)
    reply.send(service.editBlock(runId, String((request.params as { documentId: string }).documentId), String((request.params as { blockId: string }).blockId), numberField(body, 'revision'), body.content))
  })
  app.get('/api/product/practice-runs/:runId/writing/documents/:documentId/blocks/:blockId/evidence', async (request, reply) => {
    const runId = productRunId(request); practiceService.assertOwnership(runId, learnerId(request)); reply.send(service.blockEvidence(runId, String((request.params as { documentId: string }).documentId), String((request.params as { blockId: string }).blockId)))
  })
}
