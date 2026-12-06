import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { CaseWorkspaceService } from '../case-workspace-service.js'
import { LabError } from '../errors.js'
import { createFastifySseWriter } from '../llm/sse.js'
import { KnowledgeCardRepository } from '../planning/knowledge-card-repository.js'
import type { ProductRepository } from '../product-repository.js'
import { ZhihuOpenApiClient, ZhihuOpenApiError } from '../zhihu-openapi.js'
import { ZhihuDynamicSandboxService, type DynamicSandboxArticleInput, type SandboxLanguage } from '../zhihu-dynamic-sandbox.js'
import {
  buildZhihuShowcaseCase,
  getZhihuShowcaseScenario,
  loadZhihuShowcaseScenarios,
} from '../zhihu-showcase-cases.js'
import { learnerId, optionalString, productBody, stringField } from './helpers.js'

export interface S3ModelConfig {
  modelBaseUrl: string
  modelApiKey: string
  modelName: string
  modelTimeoutMs: number
}

function stripReasoningTags(raw: string): string {
  return raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/(?:think|thinking)>/gi, '')
    .replace(/<\|(?:thinking|reasoning)[\s\S]*?<\|end(?:thinking|reasoning)\|>/gi, '')
    .trim()
}

function rerankZhihuItems<T extends { title: string; excerpt: string; url: string }>(query: string, items: T[]): T[] {
  const qLower = query.toLowerCase().trim()
  const asciiTokens = [...new Set((qLower.match(/[a-z0-9+#]{2,}/g) ?? []).filter((t) => !['the', 'and', 'for', 'with'].includes(t)))]
  const cjkRaw = qLower.replace(/[a-z0-9+#\s.,，。？！?!:：/\\-]+/g, '')
  const cjkTokens = new Set<string>()
  for (let i = 0; i + 2 <= cjkRaw.length; i++) {
    const bg = cjkRaw.slice(i, i + 2)
    if (!['原理', '什么', '怎么', '如何', '介绍', '一下', '问题'].includes(bg)) cjkTokens.add(bg)
  }
  const wantsPrinciple = /原理|源码|底层|机制|实现|核心|架构|面试/i.test(query)
  const wantsRelease = /新版本|新特性|发布|升级/i.test(query)

  const seen = new Set<string>()
  const deduped = items.filter((item) => {
    const key = item.url || item.title
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  return deduped
    .map((item, idx) => {
      const title = item.title.toLowerCase()
      const excerpt = (item.excerpt ?? '').toLowerCase()
      let score = Math.max(0, 3 - idx * 0.25)
      if (qLower.length >= 2 && title.includes(qLower)) score += 10
      for (const tok of asciiTokens) {
        if (title.includes(tok)) score += 5
        else if (excerpt.includes(tok)) score += 2
      }
      for (const tok of cjkTokens) {
        if (title.includes(tok)) score += 4
        else if (excerpt.includes(tok)) score += 1.5
      }
      if (wantsPrinciple && /原理|源码|底层|剖析|机制|实现|详解/.test(item.title + ' ' + item.excerpt.slice(0, 200))) {
        score += 3
      }
      if (!wantsRelease && /新特性|新版本|正式发布|版本更新|发布亮点/.test(item.title)) {
        score -= 6
      }
      return { item, score }
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item)
}

export function registerZhihuProductRoutes(
  app: FastifyInstance,
  zhihu: ZhihuOpenApiClient,
  repository?: ProductRepository,
  pdfParseEnabled = false,
  caseWorkspaceService?: CaseWorkspaceService,
  modelConfig?: S3ModelConfig,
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
      const fetchCount = Math.max(count, 10)
      let items = mode === 'global' ? await zhihu.globalSearch(q, fetchCount) : await zhihu.search(q, fetchCount)
      if (mode === 'zhihu') {
        const reranked = rerankZhihuItems(q, items)
        if (reranked.length < count) {
          try {
            const extra = await zhihu.globalSearch(q, 6)
            items = rerankZhihuItems(q, [...reranked, ...extra]).slice(0, count)
          } catch {
            items = reranked.slice(0, count)
          }
        } else {
          items = reranked.slice(0, count)
        }
      } else {
        items = rerankZhihuItems(q, items).slice(0, count)
      }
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

  if (repository && caseWorkspaceService) {
    const dynamicSandbox = new ZhihuDynamicSandboxService(repository, caseWorkspaceService, zhihu, modelConfig)
    app.post('/api/product/zhihu/sandbox/launch-stream', async (request, reply) => {
      const id = learnerId(request)
      const body = productBody(request)
      const query = stringField(body, 'query')
      const forceDynamic = Boolean(body.forceDynamic)
      const rawJobTrack = typeof body.jobTrack === 'string' ? body.jobTrack.trim() : undefined
      const jobTrack =
        rawJobTrack && ['base', 'software', 'ai', 'embedded'].includes(rawJobTrack)
          ? (rawJobTrack as 'base' | 'software' | 'ai' | 'embedded')
          : undefined
      const runeId = typeof body.runeId === 'string' && body.runeId.trim() ? body.runeId.trim() : undefined
      const rawLang = typeof body.language === 'string' ? body.language.trim().toLowerCase() : 'auto'
      const language = (['auto', 'python', 'cpp', 'c', 'java'].includes(rawLang) ? rawLang : 'auto') as 'auto' | SandboxLanguage
      const rawArticles = Array.isArray(body.articles) ? (body.articles as DynamicSandboxArticleInput[]) : []
      const writer = createFastifySseWriter(reply)
      try {
        const result = await dynamicSandbox.launch(
          id,
          { query, articles: rawArticles, forceDynamic, jobTrack, runeId, language },
          (phase) => writer.phase({ phase: phase.phase, label: phase.label, progress: phase.progress }),
        )
        writer.completed({
          track: result.track,
          scenario: result.scenario,
          caseId: result.caseId,
          workspaceRunId: result.workspaceRunId,
          workspace: result.workspace,
          preflightMs: result.preflightMs ?? null,
        })
      } catch (error) {
        writer.failed({
          code: 'dynamic_sandbox_failed',
          message: error instanceof Error ? error.message : '动态沙箱构建失败',
          retryable: true,
        })
      } finally {
        writer.close()
      }
    })
  }

  if (repository) {
    const assertPracticeOwner = (runId: string, learner: string) => {
      const run = repository.getPracticeRun(runId)
      if (!run || run.learnerId !== learner) {
        throw new LabError('not_found', '实践记录不存在', 404)
      }
      return run
    }

    const knowledgeCardsRepo = new KnowledgeCardRepository(repository.db)

    app.get('/api/product/practice-runs/:runId/s3-journey', async (request, reply) => {
      const { runId } = request.params as { runId: string }
      const query = request.query as { scenarioTitle?: string }
      const id = learnerId(request)
      const run = assertPracticeOwner(runId, id)
      const artifacts = repository.listArtifacts(runId)
      const fileDiffs = artifacts
        .filter((item) => item.kind === 'file_diff')
        .map((item) => ({
          id: item.id,
          path: typeof item.metadata.path === 'string' ? item.metadata.path : 'src/main.py',
          diff: item.content,
          linesAdded: Number(item.metadata.linesAdded ?? 0),
          linesRemoved: Number(item.metadata.linesRemoved ?? 0),
          createdAt: item.createdAt,
        }))
      const terminalCommands = artifacts
        .filter((item) => item.kind === 'terminal_command')
        .map((item) => ({
          id: item.id,
          command: typeof item.metadata.command === 'string' ? item.metadata.command : item.content.slice(0, 500),
          exitCode: Number(item.metadata.exitCode ?? 0),
          outputTail: (typeof item.metadata.stdoutTail === 'string' ? item.metadata.stdoutTail : item.content).slice(0, 4000),
          createdAt: item.createdAt,
        }))
      const verifications = artifacts
        .filter((item) => item.kind === 'verifier_result')
        .map((item) => ({
          id: item.id,
          passed: Boolean(item.metadata.passed),
          content: item.content,
          createdAt: item.createdAt,
        }))
      const reflections = artifacts
        .filter((item) => item.kind === 'external_text' && item.sourceKind === 'user' && item.metadata.stage !== 'zhida_warmup')
        .map((item) => ({
          id: item.id,
          content: item.content,
          createdAt: item.createdAt,
        }))
      const zhidaNotes = artifacts
        .filter((item) => item.kind === 'external_text' && item.metadata.stage === 'zhida_warmup')
        .map((item) => {
          const q = typeof item.metadata.query === 'string' ? item.metadata.query : '知乎直答原理查证'
          return {
            id: item.id,
            question: q,
            answer: item.content,
            query: q,
            content: item.content,
            createdAt: item.createdAt,
          }
        })
      const judgmentShifts = artifacts
        .filter((item) => item.kind === 'judgment_shift')
        .map((item) => ({
          id: item.id,
          content: item.content,
          createdAt: item.createdAt,
        }))
      const searchHint = query.scenarioTitle?.trim() || run.caseId || '缓存 索引 并发'
      let knowledgeCards: Array<{ id: string; bookTitle: string; chapterPath: string; title: string; summary: string }> = []
      try {
        knowledgeCards = knowledgeCardsRepo.search(searchHint, { limit: 6 }).map((hit) => ({
          id: hit.card.id,
          bookTitle: hit.card.bookTitle,
          chapterPath: hit.card.chapterPath,
          title: hit.card.title,
          summary: hit.card.summary,
        }))
      } catch {
        knowledgeCards = []
      }
      const tutorTurnsCount = repository.listTutorTurns(runId).length
      reply.send({
        practiceRunId: runId,
        fileDiffs: fileDiffs.slice(-20),
        terminalCommands: terminalCommands.slice(-30),
        verifications: verifications.slice(-25),
        reflections: reflections.slice(-25),
        zhidaNotes: zhidaNotes.slice(-15),
        judgmentShifts: judgmentShifts.slice(-20),
        knowledgeCards,
        tutorTurnsCount,
      })
    })

    app.get('/api/product/me/hub', async (request, reply) => {
      const id = learnerId(request)
      repository.ensureLearner(id)
      const profileRow = repository.db
        .prepare('SELECT active_job, recommended_rune_id, mastered_runes_json, plan_summary_json, resume_summary_json, updated_at FROM learner_s3_profiles WHERE learner_id = ?')
        .get(id) as {
          active_job: string
          recommended_rune_id: string | null
          mastered_runes_json: string
          plan_summary_json: string
          resume_summary_json: string
          updated_at: string
        } | undefined

      const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
        if (!raw) return fallback
        try { return JSON.parse(raw) as T } catch { return fallback }
      }

      const workspaceRows = repository.db
        .prepare(`
          SELECT
            wr.id AS workspaceRunId,
            wr.practice_run_id AS practiceRunId,
            wr.learning_case_id AS caseId,
            wr.template_key AS templateKey,
            wr.status AS workspaceStatus,
            wr.updated_at AS updatedAt,
            lc.input_snapshot_json AS inputSnapshotJson,
            lc.case_spec_json AS caseSpecJson,
            (SELECT wc.status FROM workspace_completion_evaluations wc WHERE wc.workspace_run_id = wr.id ORDER BY wc.updated_at DESC LIMIT 1) AS completionStatus
          FROM workspace_runs wr
          JOIN learning_cases lc ON lc.id = wr.learning_case_id
          WHERE wr.learner_id = ?
          ORDER BY wr.updated_at DESC
          LIMIT 20
        `)
        .all(id) as Array<Record<string, unknown>>

      const unfinishedWorkspaces: Array<{
        workspaceRunId: string
        practiceRunId: string
        caseId: string
        scenarioId: string
        title: string
        status: string
        language: string
        templateKey: string
        starterFilePath: string
        updatedAt: string
      }> = []
      const completedWorkspaces: Array<{
        scenarioId: string
        title: string
        honestyStatus: string
        verifiedAt: string
      }> = []

      const seenUnfinished = new Set<string>()
      const seenCompleted = new Set<string>()
      for (const row of workspaceRows) {
        const snap = parseJson<{ scenarioId?: string; brief?: string }>(String(row.inputSnapshotJson ?? '{}'), {})
        const spec = parseJson<{ title?: string; starterFiles?: Array<{ path: string }> }>(String(row.caseSpecJson ?? '{}'), {})
        const scenarioId = snap.scenarioId || String(row.caseId)
        const title = spec.title || snap.brief || '工程实战挑战'
        const starterFilePath = spec.starterFiles?.find((f) => f.path.startsWith('src/'))?.path || spec.starterFiles?.[0]?.path || 'src/solution.py'
        const isVerified = row.completionStatus === 'verified'
        if (isVerified) {
          if (!seenCompleted.has(scenarioId)) {
            seenCompleted.add(scenarioId)
            completedWorkspaces.push({
              scenarioId,
              title,
              honestyStatus: 'independent_verified',
              verifiedAt: String(row.updatedAt),
            })
          }
        } else if (row.workspaceStatus === 'active' && !seenUnfinished.has(scenarioId) && unfinishedWorkspaces.length < 5) {
          seenUnfinished.add(scenarioId)
          const tpl = String(row.templateKey)
          const language = tpl.startsWith('cpp') ? 'cpp' : tpl.startsWith('c11') ? 'c' : tpl.startsWith('java') ? 'java' : 'python'
          unfinishedWorkspaces.push({
            workspaceRunId: String(row.workspaceRunId),
            practiceRunId: String(row.practiceRunId),
            caseId: String(row.caseId),
            scenarioId,
            title,
            status: String(row.workspaceStatus),
            language,
            templateKey: tpl,
            starterFilePath,
            updatedAt: String(row.updatedAt),
          })
        }
      }

      const masteredRunes = parseJson<string[]>(profileRow?.mastered_runes_json, [])
      const planSummary = parseJson<Record<string, unknown>>(profileRow?.plan_summary_json, {})
      const resumeSummary = parseJson<Record<string, unknown>>(profileRow?.resume_summary_json, {})
      const recommendedRunes = Array.isArray(planSummary.recommendedRunes)
        ? (planSummary.recommendedRunes as string[])
        : profileRow?.recommended_rune_id
          ? [String(profileRow.recommended_rune_id)]
          : []
      const isReturningUser =
        unfinishedWorkspaces.length > 0 ||
        completedWorkspaces.length > 0 ||
        masteredRunes.length > 0 ||
        Object.keys(planSummary).length > 0

      reply.send({
        learnerId: id,
        isReturningUser,
        profile: {
          activeJob: profileRow?.active_job ?? 'software',
          targetRole: profileRow?.active_job ?? 'software',
          recommendedRuneId: profileRow?.recommended_rune_id ?? null,
          recommendedRunes,
          masteredRunes,
          planSummary,
          resumeText: typeof resumeSummary.resumeText === 'string' ? resumeSummary.resumeText : null,
          resumeSummary,
          assessmentResult: (planSummary.assessmentResult as Record<string, unknown> | undefined) ?? null,
          updatedAt: profileRow?.updated_at ?? null,
        },
        unfinishedWorkspaces,
        completedWorkspaces,
      })
    })

    app.put('/api/product/me/hub/profile', async (request, reply) => {
      const id = learnerId(request)
      repository.ensureLearner(id)
      const body = productBody(request)
      const rawJob = typeof body.activeJob === 'string' ? body.activeJob : typeof body.targetRole === 'string' ? body.targetRole : 'software'
      const activeJob = ['software', 'ai', 'embedded'].includes(rawJob) ? rawJob : 'software'
      const recommendedRunes = Array.isArray(body.recommendedRunes) ? body.recommendedRunes.filter((x): x is string => typeof x === 'string').slice(0, 6) : []
      const recommendedRuneId = typeof body.recommendedRuneId === 'string'
        ? body.recommendedRuneId.slice(0, 40)
        : (recommendedRunes[0]?.slice(0, 40) ?? null)
      const mergedPlanSummary = {
        ...(body.planSummary && typeof body.planSummary === 'object' ? (body.planSummary as Record<string, unknown>) : {}),
        ...(recommendedRunes.length ? { recommendedRunes } : {}),
        ...(body.assessmentResult && typeof body.assessmentResult === 'object' ? { assessmentResult: body.assessmentResult } : {}),
      }
      const mergedResumeSummary = {
        ...(body.resumeSummary && typeof body.resumeSummary === 'object' ? (body.resumeSummary as Record<string, unknown>) : {}),
        ...(typeof body.resumeText === 'string' ? { resumeText: body.resumeText.slice(0, 4000) } : {}),
      }
      const masteredRunes = Array.isArray(body.masteredRunes) ? body.masteredRunes.slice(0, 60) : []
      const now = new Date().toISOString()
      repository.db
        .prepare(`
          INSERT INTO learner_s3_profiles(learner_id, active_job, recommended_rune_id, mastered_runes_json, plan_summary_json, resume_summary_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(learner_id) DO UPDATE SET
            active_job = excluded.active_job,
            recommended_rune_id = excluded.recommended_rune_id,
            mastered_runes_json = excluded.mastered_runes_json,
            plan_summary_json = excluded.plan_summary_json,
            resume_summary_json = excluded.resume_summary_json,
            updated_at = excluded.updated_at
        `)
        .run(id, activeJob, recommendedRuneId, JSON.stringify(masteredRunes), JSON.stringify(mergedPlanSummary), JSON.stringify(mergedResumeSummary), now)
      reply.send({
        ok: true,
        profile: {
          activeJob,
          targetRole: activeJob,
          recommendedRuneId,
          recommendedRunes,
          resumeText: typeof mergedResumeSummary.resumeText === 'string' ? mergedResumeSummary.resumeText : null,
          resumeSummary: mergedResumeSummary,
          assessmentResult: (mergedPlanSummary.assessmentResult as Record<string, unknown> | undefined) ?? null,
          updatedAt: now,
        },
      })
    })

    app.post('/api/product/practice-runs/:runId/s3-zhida-note', async (request, reply) => {
      const { runId } = request.params as { runId: string }
      const id = learnerId(request)
      assertPracticeOwner(runId, id)
      const body = productBody(request)
      const question = optionalString(body, 'question') ?? optionalString(body, 'query') ?? '知乎直答原理预热'
      const answer = (optionalString(body, 'answer') ?? stringField(body, 'content')).slice(0, 8000)
      const artifact = repository.createArtifact({
        learnerId: id,
        practiceRunId: runId,
        kind: 'external_text',
        sourceKind: 'zhihu',
        verificationStatus: 'not_applicable',
        content: answer,
        metadata: { stage: 'zhida_warmup', query: question },
      })
      reply.code(201).send({
        id: artifact.id,
        question,
        answer: artifact.content,
        query: question,
        content: artifact.content,
        createdAt: artifact.createdAt,
      })
    })

    app.post('/api/product/practice-runs/:runId/s3-reflection', async (request, reply) => {
      const { runId } = request.params as { runId: string }
      const id = learnerId(request)
      assertPracticeOwner(runId, id)
      const body = productBody(request)
      const content = stringField(body, 'content').slice(0, 8000)
      const honestyStatus = optionalString(body, 'honestyStatus') ?? 'unverified'
      const artifact = repository.createArtifact({
        learnerId: id,
        practiceRunId: runId,
        kind: 'external_text',
        sourceKind: 'user',
        verificationStatus: 'not_applicable',
        content,
        metadata: { stage: 's3_reflection', honestyStatus },
      })
      reply.code(201).send({
        id: artifact.id,
        content: artifact.content,
        createdAt: artifact.createdAt,
      })
    })

    app.post('/api/product/practice-runs/:runId/s3-writing/stream', async (request, reply) => {
      const { runId } = request.params as { runId: string }
      const id = learnerId(request)
      assertPracticeOwner(runId, id)
      const body = productBody(request)
      const scenarioTitle = optionalString(body, 'scenarioTitle') ?? '高并发工程实战案例'
      const zhihuSourceTitle = optionalString(body, 'zhihuSourceTitle') ?? '知乎真实工程专栏'
      const zhihuSourceUrl = optionalString(body, 'zhihuSourceUrl') ?? ''
      const honestyStatus = optionalString(body, 'honestyStatus') ?? 'independent_verified'
      const runsSummary = optionalString(body, 'runsSummary') ?? ''
      const rawStyle = optionalString(body, 'articleStyle') ?? 'incident_postmortem'
      const articleStyle = ['incident_postmortem', 'principle_deepdive', 'interview_counter'].includes(rawStyle)
        ? rawStyle
        : 'incident_postmortem'
      const selectedIds = Array.isArray(body.selectedEvidenceIds)
        ? new Set(body.selectedEvidenceIds.filter((v): v is string => typeof v === 'string'))
        : null

      const artifacts = repository.listArtifacts(runId)
      const filterSelected = <T extends { id: string }>(items: T[]) =>
        selectedIds && selectedIds.size > 0 ? items.filter((item) => selectedIds.has(item.id)) : items

      const filteredDiffs = filterSelected(artifacts.filter((item) => item.kind === 'file_diff'))
      const latestDiff = filteredDiffs.at(-1)
      const reflections = filterSelected(
        artifacts.filter((item) => item.kind === 'external_text' && item.sourceKind === 'user' && item.metadata.stage !== 'zhida_warmup'),
      ).map((item) => item.content)
      const zhidaNotes = filterSelected(
        artifacts.filter((item) => item.kind === 'external_text' && item.metadata.stage === 'zhida_warmup'),
      ).map((item) => ({ query: String(item.metadata.query ?? ''), content: item.content.slice(0, 2000) }))
      const judgmentShifts = filterSelected(artifacts.filter((item) => item.kind === 'judgment_shift')).map((item) => item.content)
      const terminalCommands = filterSelected(artifacts.filter((item) => item.kind === 'terminal_command'))
        .slice(-15)
        .map((item) => `${String(item.metadata.command ?? '')} (exit=${Number(item.metadata.exitCode ?? 0)})`)
      let matchedBooks: Array<{ bookTitle: string; title: string; summary: string }> = []
      try {
        matchedBooks = knowledgeCardsRepo.search(scenarioTitle, { limit: 5 }).map((hit) => ({
          bookTitle: hit.card.bookTitle,
          title: hit.card.title,
          summary: hit.card.summary,
        }))
      } catch {
        matchedBooks = []
      }

      const writer = createFastifySseWriter(reply)
      const buildFallbackMarkdown = () => {
        const diffExcerpt = latestDiff ? `\n\n关键手写改动（\`${String(latestDiff.metadata.path ?? 'src')}\`）：新增 ${Number(latestDiff.metadata.linesAdded ?? 0)} 行，删除 ${Number(latestDiff.metadata.linesRemoved ?? 0)} 行 [diff]。` : ''
        const reflectionExcerpt = reflections.length ? `\n\n本次亲手排查后的核心感悟：「${reflections[reflections.length - 1]}」 [感悟]。` : ''
        const shiftExcerpt = judgmentShifts.length ? `\n\n排查中的关键认知转折：${judgmentShifts[judgmentShifts.length - 1]}。` : ''
        const bookExcerpt = matchedBooks.length ? `\n\n对照《${matchedBooks[0].bookTitle}》中的「${matchedBooks[0].title}」原理，工程本质在于用确定性约束替代侥幸心理。` : ''
        return [
          `## 1. 为什么背过八股，还是踩了「${scenarioTitle}」的坑？`,
          `在真实沙箱复现中，常规写法在边界/高并发窗口期直接暴露故障。实测记录：${runsSummary || '初始基线断言失败，触发线上典型故障'} [1]。`,
          `## 2. 核心代码修复与真实沙箱验证`,
          `结合知乎社区一线实践《${zhihuSourceTitle}》 [zhihu]，完成核心边界修复并重跑测试通过（诚实状态：${honestyStatus}）。${diffExcerpt}${shiftExcerpt}`,
          `## 3. 工程边界复盘与可迁移方法`,
          `计算机八股本质上是前人线上故障后的最优工程解。只有亲手复现失败、看到真实指标收敛，才能真正内化。${reflectionExcerpt}${bookExcerpt}`,
        ].join('\n\n')
      }

      try {
        writer.phase({ phase: 'collect_runs', label: '核对勾选的第一幕真实沙箱压测与断言记录', progress: 0.2 })
        writer.phase({ phase: 'collect_diff', label: latestDiff ? `提取已勾选真实代码 Diff (${String(latestDiff.metadata.path ?? '')})` : '整理代码修复上下文', progress: 0.42 })
        writer.phase({ phase: 'collect_books', label: matchedBooks.length ? `关联权威书籍知识卡《${matchedBooks[0].bookTitle}》` : '整理工程原理依据', progress: 0.6 })
        writer.phase({ phase: 'collect_reflection', label: reflections.length || judgmentShifts.length ? `融合 ${reflections.length} 条破局感悟与 ${judgmentShifts.length} 条认知转折` : '融合知乎原帖出处', progress: 0.75 })

        if (!modelConfig?.modelBaseUrl || !modelConfig?.modelApiKey) {
          const fallback = buildFallbackMarkdown()
          writer.delta(fallback)
          writer.completed({ markdown: fallback, provider: 'fallback' })
          return
        }

        writer.phase({ phase: 'generating', label: 'DeepSeek 正在基于真实 Diff 与感悟流式撰写复盘', progress: 0.85 })
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), Math.min(modelConfig.modelTimeoutMs || 45_000, 45_000))
        let raw = ''
        let emitted = ''
        try {
          const response = await fetch(`${modelConfig.modelBaseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${modelConfig.modelApiKey}`,
            },
            body: JSON.stringify({
              model: modelConfig.modelName,
              temperature: 0.25,
              max_tokens: 2800,
              stream: true,
              thinking: { type: 'disabled' },
              messages: [
                {
                  role: 'system',
                  content:
                    '你是知乎万赞一线工程师专栏主笔。请以真实第一人称口吻，基于本次真实沙箱压测数据、真实代码 Diff、战前知乎直答查证笔记、用户破局感悟与权威书籍知识卡，写一篇硬核、有阅读张力的知乎技术复盘（850~1300 字）。\n' +
                    (articleStyle === 'principle_deepdive'
                      ? '【指定文体：底层源码深潜体】重点结合知乎直答原理笔记与权威书籍机制，从底层数据结构/并发调度/内存模型讲透“为什么常规写法会失效，以及工程方案的 Trade-off”。\n'
                      : articleStyle === 'interview_counter'
                        ? '【指定文体：面试官追问反杀体】以高频大厂面试追问切入，先点出“背诵标准八股为什么在线上会翻车”，再用真实压测指标与核心代码 Diff 给出降维打击级作答。\n'
                        : '【指定文体：线上事故破局体】以真实故障现场与刺眼压测数字开场制造悬念，还原最小复现证据、核心几行 Diff 破局过程与可复用的工程避坑 Checklist。\n') +
                    '严格要求：\n' +
                    '1. 输出 3~4 个有冲击力的二级标题（`## ...`），严禁“综上所述/值得注意的是/总而言之/赋能”等 AI 套话；\n' +
                    '2. 必须嵌入 1 段精简的 Markdown 代码块（```...```）展示最关键的修复前后差异或核心代码逻辑（必须源自 realCodeDiff，绝不编造）；\n' +
                    '3. 绝对禁止编造未发生的数字或指标；\n' +
                    '4. 在引用运行数据时加 `[1]`，引用代码改动时加 `[diff]`，引用用户感悟时加 `[感悟]`，引用知乎原帖或直答结论时加 `[zhihu]`。',
                },
                {
                  role: 'user',
                  content: JSON.stringify({
                    scenarioTitle,
                    articleStyle,
                    honestyStatus,
                    runsSummary,
                    zhihuSource: { title: zhihuSourceTitle, url: zhihuSourceUrl },
                    realCodeDiff: latestDiff ? latestDiff.content.slice(0, 24_000) : null,
                    allCodeDiffs: filteredDiffs.slice(-10).map((d) => ({ path: d.metadata.path, diff: d.content.slice(0, 24_000) })),
                    terminalCommands,
                    zhidaWarmupNotes: zhidaNotes.slice(-8),
                    judgmentShifts: judgmentShifts.slice(-15),
                    learnerReflections: reflections.slice(-15),
                    authoritativeKnowledgeCards: matchedBooks,
                  }),
                },
              ],
            }),
          })
          if (!response.ok || !response.body) {
            throw new Error(`HTTP ${response.status}`)
          }
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          const consumeLine = (line: string) => {
            if (!line.startsWith('data:')) return
            const data = line.slice(5).trim()
            if (!data || data === '[DONE]') return
            try {
              const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: unknown } }> }
              const piece = payload.choices?.[0]?.delta?.content
              if (typeof piece !== 'string') return
              raw += piece
              const cleaned = stripReasoningTags(raw)
              if (cleaned.length > emitted.length && cleaned.startsWith(emitted)) {
                const delta = cleaned.slice(emitted.length)
                emitted = cleaned
                writer.delta(delta)
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
          while (true) {
            const chunk = await reader.read()
            if (chunk.done) break
            buffer += decoder.decode(chunk.value, { stream: true })
            let idx = buffer.indexOf('\n')
            while (idx >= 0) {
              consumeLine(buffer.slice(0, idx).replace(/\r$/, ''))
              buffer = buffer.slice(idx + 1)
              idx = buffer.indexOf('\n')
            }
          }
          if (buffer.trim()) consumeLine(buffer.trim())
          const finalMd = stripReasoningTags(raw) || buildFallbackMarkdown()
          writer.completed({ markdown: finalMd, provider: 'deepseek' })
        } catch {
          const fallback = buildFallbackMarkdown()
          if (!emitted) writer.delta(fallback)
          writer.completed({ markdown: emitted || fallback, provider: 'fallback' })
        } finally {
          clearTimeout(timer)
        }
      } finally {
        writer.close()
      }
    })

    app.post('/api/product/practice-runs/:runId/s3-writing/rewrite', async (request, reply) => {
      const { runId } = request.params as { runId: string }
      const id = learnerId(request)
      assertPracticeOwner(runId, id)
      const body = productBody(request)
      const content = stringField(body, 'content').slice(0, 12_000)
      const rawMode = optionalString(body, 'mode') ?? 'block'
      const mode = ['humanize', 'deepen_principle', 'add_evidence', 'concise', 'block'].includes(rawMode) ? rawMode : 'block'
      const scenarioTitle = optionalString(body, 'scenarioTitle') ?? ''

      const artifacts = repository.listArtifacts(runId)
      const latestDiff = [...artifacts].reverse().find((a) => a.kind === 'file_diff')
      const recentCmds = artifacts
        .filter((a) => a.kind === 'terminal_command')
        .slice(-3)
        .map((a) => String(a.metadata.command ?? ''))
      let bookRef = ''
      if (mode === 'deepen_principle') {
        try {
          const cards = knowledgeCardsRepo.search(scenarioTitle || content.slice(0, 80), { limit: 2 })
          bookRef = cards.map((c) => `《${c.card.bookTitle}》${c.card.chapterPath}「${c.card.title}」：${c.card.summary}`).join('\n')
        } catch {
          bookRef = ''
        }
      }

      if (!modelConfig?.modelBaseUrl || !modelConfig?.modelApiKey) {
        const cleaned = content.replace(/综上所述[，,]?/g, '').replace(/值得注意的是[，,]?/g, '')
        return reply.send({ rewritten: bookRef ? `${cleaned}\n\n（底层原理补充：${bookRef.slice(0, 140)}）` : cleaned, provider: 'fallback' })
      }

      const modePrompts: Record<string, string> = {
        humanize:
          '你是资深知乎技术专栏编辑。请去除这段技术复盘的 AI 腔和空话（禁绝“综上所述/值得注意的是/赋能/总而言之”），改成简洁克制的一线工程师口吻。原样保留所有 `[1]`、`[diff]`、`[感悟]`、`[zhihu]` 标记，绝不编造新数字。只返回改写后的正文。',
        deepen_principle:
          '你是计算机系统架构专家。请结合提供的权威书籍知识卡，为这段文字补充底层计算机原理与机制剖析（不超过 180 字新增），保持一线工程师简洁文风，原样保留所有 `[1]`、`[diff]`、`[感悟]`、`[zhihu]` 标记。只返回改写后的段落。',
        add_evidence:
          '你是硬核技术专栏编辑。请把提供的真实代码 Diff 与终端实测命令自然融入这段文字，用具体事实替代泛泛而谈，原样保留 `[1]`、`[diff]`、`[感悟]`、`[zhihu]` 标记，绝不编造未出现的数据。只返回改写后的段落。',
        concise:
          '你是极致精炼的技术编辑。请删去这段文字中的冗余铺垫与重复描述，保留核心因果、实测数字与 `[1]`、`[diff]`、`[感悟]`、`[zhihu]` 标记，将字数压缩约 30%。只返回精简后的段落。',
        block:
          '你是资深技术编辑。请把这段文字改写得更精准紧凑，突出因果逻辑与工程取舍，原样保留所有 `[1]`、`[diff]`、`[感悟]`、`[zhihu]` 引用标记。只返回改写后的段落。',
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 25_000)
      try {
        const response = await fetch(`${modelConfig.modelBaseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${modelConfig.modelApiKey}`,
          },
          body: JSON.stringify({
            model: modelConfig.modelName,
            temperature: 0.2,
            max_tokens: 1800,
            stream: false,
            thinking: { type: 'disabled' },
            messages: [
              { role: 'system', content: modePrompts[mode] ?? modePrompts.block },
              {
                role: 'user',
                content: JSON.stringify({
                  paragraph: content,
                  ...(bookRef ? { authoritativeBookCards: bookRef } : {}),
                  ...(mode === 'add_evidence' && latestDiff ? { realCodeDiff: latestDiff.content.slice(0, 16_000) } : {}),
                  ...(mode === 'add_evidence' && recentCmds.length ? { recentTerminalCommands: recentCmds } : {}),
                }),
              },
            ],
          }),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const json = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
        const rewritten = stripReasoningTags(json.choices?.[0]?.message?.content ?? '') || content
        reply.send({ rewritten, provider: 'deepseek' })
      } catch {
        reply.send({ rewritten: content, provider: 'fallback' })
      } finally {
        clearTimeout(timer)
      }
    })
  }
}
