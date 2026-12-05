import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { CaseWorkspaceService } from '../case-workspace-service.js'
import { LabError } from '../errors.js'
import { createFastifySseWriter } from '../llm/sse.js'
import type { ProductRepository } from '../product-repository.js'
import { ZhihuOpenApiClient, ZhihuOpenApiError } from '../zhihu-openapi.js'
import {
  buildZhihuShowcaseCase,
  getZhihuShowcaseScenario,
  loadZhihuShowcaseScenarios,
} from '../zhihu-showcase-cases.js'
import { learnerId, optionalString, productBody, stringField } from './helpers.js'

export function registerZhihuProductRoutes(
  app: FastifyInstance,
  zhihu: ZhihuOpenApiClient,
  repository?: ProductRepository,
  pdfParseEnabled = false,
  caseWorkspaceService?: CaseWorkspaceService,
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

  app.get('/api/product/zhihu/showcase', async (_request, reply) => {
    const scenarios = loadZhihuShowcaseScenarios().map((scenario) => ({
      ...scenario,
      articles: scenario.articles.map((article) => {
        if (!repository) return article
        const saved = repository.saveSource({
          provider: 'zhihu',
          externalId: article.externalId,
          title: article.title,
          author: article.author || null,
          url: article.url,
          excerpt: article.excerpt,
          query: article.query,
          retrievedAt: article.retrievedAt || new Date().toISOString(),
          metadata: {
            contentType: article.contentType,
            voteUpCount: article.voteUpCount,
            authorityLevel: article.authorityLevel,
            rankingScore: article.rankingScore,
            scenarioId: scenario.scenarioId,
          },
        })
        return { ...article, id: saved.id }
      }),
    }))
    reply.send({
      count: scenarios.length,
      zhihuConfigured: zhihu.configured,
      workspaceEnabled: Boolean(caseWorkspaceService),
      scenarios,
    })
  })

  app.post('/api/product/zhihu/showcase/:scenarioId/launch', async (request, reply) => {
    if (!repository || !caseWorkspaceService) {
      throw new LabError('workspace_not_available', '代码工作区服务尚未初始化', 503)
    }
    const { scenarioId } = request.params as { scenarioId: string }
    const scenario = getZhihuShowcaseScenario(scenarioId)
    if (!scenario) {
      throw new LabError('showcase_scenario_not_found', `未找到精选案例：${scenarioId}`, 404)
    }

    const id = learnerId(request)
    repository.ensureLearner(id)
    const primaryArticle = scenario.articles[0]
    const savedSource = primaryArticle
      ? repository.saveSource({
          provider: 'zhihu',
          externalId: primaryArticle.externalId,
          title: primaryArticle.title,
          author: primaryArticle.author || null,
          url: primaryArticle.url,
          excerpt: primaryArticle.excerpt,
          query: primaryArticle.query,
          retrievedAt: primaryArticle.retrievedAt || new Date().toISOString(),
          metadata: { scenarioId: scenario.scenarioId, contentType: primaryArticle.contentType },
        })
      : null

    const sourceContext = primaryArticle
      ? `知乎真实来源：《${primaryArticle.title}》（作者：${primaryArticle.author}，${primaryArticle.url}）\n摘要：${primaryArticle.excerpt.slice(0, 400)}`
      : undefined
    const built = buildZhihuShowcaseCase(scenario.scenarioId, sourceContext)
    if (!built) {
      throw new LabError('showcase_scenario_not_found', `无法构建精选案例：${scenarioId}`, 404)
    }

    const now = new Date().toISOString()
    const roadmapId = `showcase:${id}`
    const nodeId = `showcase:${id}:${scenario.scenarioId}`
    const fingerprint = createHash('sha256')
      .update(`showcase:v1:${scenario.scenarioId}`)
      .digest('hex')

    const caseId = repository.db.transaction(() => {
      const existingRoadmap = repository.db
        .prepare('SELECT id FROM learning_roadmaps WHERE id = ?')
        .get(roadmapId) as { id: string } | undefined
      if (!existingRoadmap) {
        repository.db
          .prepare(
            `INSERT INTO learning_roadmaps(id, learner_id, template_key, goal, status, revision, input_snapshot_json, created_at, updated_at)
             VALUES (?, ?, 'zhihu-showcase-v1', '知乎真问题极速实战精选', 'showcase', 1, '{}', ?, ?)`,
          )
          .run(roadmapId, id, now, now)
      }

      const existingNode = repository.db
        .prepare('SELECT id FROM roadmap_nodes WHERE id = ?')
        .get(nodeId) as { id: string } | undefined
      if (!existingNode) {
        repository.db
          .prepare(
            `INSERT INTO roadmap_nodes(id, roadmap_id, parent_id, node_key, node_type, title, summary, knowledge_card_json, completion_standard, estimated_minutes, priority, position, learning_mode, capability_key, created_at)
             VALUES (?, ?, NULL, ?, 'practice', ?, ?, '{}', ?, 15, 1, 1, 'workspace', 'python.testing', ?)`,
          )
          .run(nodeId, roadmapId, scenario.scenarioId, scenario.labTitle, scenario.baguEssence, scenario.verifierTarget, now)
      }

      const existingCase = repository.db
        .prepare('SELECT id FROM learning_cases WHERE learner_id = ? AND input_fingerprint = ?')
        .get(id, fingerprint) as { id: string } | undefined

      const targetCaseId = existingCase?.id ?? randomUUID()
      const inputSnapshot = {
        kind: 'brief',
        brief: scenario.labTitle,
        scenarioId: scenario.scenarioId,
        source: savedSource
          ? {
              id: savedSource.id,
              title: savedSource.title,
              author: savedSource.author,
              url: savedSource.url,
              excerpt: savedSource.excerpt,
              retrievedAt: savedSource.retrievedAt,
            }
          : null,
      }

      if (existingCase) {
        repository.db
          .prepare(
            `UPDATE learning_cases
             SET status = 'ready', preflight_status = 'passed', case_spec_json = ?, reference_solution_json = ?, input_snapshot_json = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(JSON.stringify(built.spec), JSON.stringify(built.referenceSolution), JSON.stringify(inputSnapshot), now, targetCaseId)
      } else {
        repository.db
          .prepare(
            `INSERT INTO learning_cases(id, learner_id, roadmap_node_id, capability_key, template_key, environment_key, environment_version, runtime_kind, input_kind, input_snapshot_json, input_fingerprint, provider, version, status, preflight_status, case_spec_json, reference_solution_json, created_at, updated_at)
             VALUES (?, ?, ?, 'python.testing', 'python-pytest-v1', 'python-pytest-v1', '1', 'docker_workspace', 'brief', ?, ?, 'fixture', 1, 'ready', 'passed', ?, ?, ?, ?)`,
          )
          .run(
            targetCaseId,
            id,
            nodeId,
            JSON.stringify(inputSnapshot),
            fingerprint,
            JSON.stringify(built.spec),
            JSON.stringify(built.referenceSolution),
            now,
            now,
          )
      }
      return targetCaseId
    })()

    const summary = await caseWorkspaceService.startPractice(id, caseId)
    reply.code(201).send({
      scenarioId: scenario.scenarioId,
      caseId,
      workspaceRunId: summary.workspace.id,
      workspace: summary,
    })
  })
}
