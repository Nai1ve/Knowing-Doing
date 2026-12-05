import type { FastifyInstance } from 'fastify'
import { LabError } from '../errors.js'
import { createFastifySseWriter } from '../llm/sse.js'
import type { ProductRepository } from '../product-repository.js'
import { ZhihuOpenApiClient, ZhihuOpenApiError } from '../zhihu-openapi.js'
import { optionalString, productBody, stringField } from './helpers.js'

export function registerZhihuProductRoutes(
  app: FastifyInstance,
  zhihu: ZhihuOpenApiClient,
  repository?: ProductRepository,
  pdfParseEnabled = false,
): void {
  app.get('/api/product/zhihu/status', async (_request, reply) => {
    reply.send({
      configured: zhihu.configured,
      capabilities: zhihu.configured
        ? [
            'zhihu_search',
            'global_search',
            'question_recommendations',
            'question_answers',
            'zhida',
            ...(pdfParseEnabled ? ['pdf_parse'] : []),
          ]
        : [],
    })
  })

  app.get('/api/product/zhihu/search', async (request, reply) => {
    const query = request.query as { q?: string; mode?: string; count?: string }
    const q = (query.q ?? '').trim()
    if (!q) throw new LabError('invalid_request', 'q 不能为空', 400)
    const mode = query.mode === 'global' ? 'global' : 'zhihu'
    const rawCount = query.count == null ? 5 : Number(query.count)
    const count = Number.isFinite(rawCount) ? Math.min(10, Math.max(1, Math.trunc(rawCount))) : 5

    try {
      const items = mode === 'global' ? await zhihu.globalSearch(q, count) : await zhihu.search(q, count)
      const persisted = mode === 'zhihu' && repository ? items.map((item) => repository.saveSource(item)) : items
      reply.send({ query: q, mode, count: persisted.length, items: persisted })
    } catch (error) {
      if (error instanceof ZhihuOpenApiError) {
        throw new LabError(error.code, error.message, error.code === 'zhihu_not_configured' ? 503 : 502, error.retryable)
      }
      throw error
    }
  })

  app.get('/api/product/zhihu/questions', async (request, reply) => {
    const query = request.query as { q?: string; questionUrl?: string; count?: string }
    const rawCount = query.count == null ? 5 : Number(query.count)
    const count = Number.isFinite(rawCount) ? Math.min(10, Math.max(1, Math.trunc(rawCount))) : 5
    try {
      const recommendations = await zhihu.recommendQuestions(query.q?.trim() || undefined, count)
      const targetUrl = query.questionUrl?.trim() || recommendations[0]?.url
      const answers = targetUrl ? await zhihu.questionAnswers(targetUrl, 0, Math.min(5, count)) : []
      reply.send({ query: query.q?.trim() || null, recommendations, questionUrl: targetUrl ?? null, answers })
    } catch (error) {
      if (error instanceof ZhihuOpenApiError) {
        throw new LabError(error.code, error.message, error.code === 'zhihu_not_configured' ? 503 : 502, error.retryable)
      }
      throw error
    }
  })

  app.post('/api/product/zhihu/zhida/stream', async (request, reply) => {
    const body = productBody(request)
    const query = stringField(body, 'query')
    const context = optionalString(body, 'context') ?? undefined
    const writer = createFastifySseWriter(reply)
    try {
      writer.phase({ phase: 'zhida_query', label: '正在向知乎直答检索工程原理共识', progress: 0.2 })
      const result = await zhihu.streamZhida({ query, context }, (text) => {
        writer.delta(text)
      })
      writer.completed({ content: result.content, provider: 'zhihu_zhida' })
    } catch (error) {
      const code = error instanceof ZhihuOpenApiError ? error.code : 'zhida_failed'
      const message = error instanceof Error ? error.message : '知乎直答调用失败'
      const retryable = error instanceof ZhihuOpenApiError ? error.retryable : true
      writer.failed({ code, message, retryable })
    } finally {
      writer.close()
    }
  })
}
