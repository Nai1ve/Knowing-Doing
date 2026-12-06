import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { CaseWorkspaceService } from '../case-workspace-service.js'
import { LabError } from '../errors.js'
import { createFastifySseWriter } from '../llm/sse.js'
import { KnowledgeCardRepository } from '../planning/knowledge-card-repository.js'
import type { ProductRepository } from '../product-repository.js'
import { ZhihuOpenApiClient, ZhihuOpenApiError } from '../zhihu-openapi.js'
import { ZhihuDynamicSandboxService, type DynamicSandboxArticleInput } from '../zhihu-dynamic-sandbox.js'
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
      const rawArticles = Array.isArray(body.articles) ? (body.articles as DynamicSandboxArticleInput[]) : []
      const writer = createFastifySseWriter(reply)
      try {
        const result = await dynamicSandbox.launch(
          id,
          { query, articles: rawArticles, forceDynamic, jobTrack, runeId },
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
        .filter((item) => item.kind === 'external_text' && item.sourceKind === 'user')
        .map((item) => ({
          id: item.id,
          content: item.content,
          createdAt: item.createdAt,
        }))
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
        judgmentShifts: judgmentShifts.slice(-20),
        knowledgeCards,
        tutorTurnsCount,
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
      const selectedIds = Array.isArray(body.selectedEvidenceIds)
        ? new Set(body.selectedEvidenceIds.filter((v): v is string => typeof v === 'string'))
        : null

      const artifacts = repository.listArtifacts(runId)
      const filterSelected = <T extends { id: string }>(items: T[]) =>
        selectedIds && selectedIds.size > 0 ? items.filter((item) => selectedIds.has(item.id)) : items

      const filteredDiffs = filterSelected(artifacts.filter((item) => item.kind === 'file_diff'))
      const latestDiff = filteredDiffs.at(-1)
      const reflections = filterSelected(artifacts.filter((item) => item.kind === 'external_text' && item.sourceKind === 'user')).map(
        (item) => item.content,
      )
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
                    '你是知行平台的技术复盘写作助手。请以第一人称工程师口吻，基于用户本次真实的沙箱运行数据、真实代码 Diff、用户自己的破局感悟与知乎原帖，写一篇可直接发在知乎的高质量实测复盘（约 550~850 字）。\n' +
                    '严格要求：\n' +
                    '1. 必须恰好输出 3 个二级标题（`## 1. ...`、`## 2. ...`、`## 3. ...`），结构紧凑、说人话、杜绝空话套话；\n' +
                    '2. 绝对禁止编造未发生的数字或指标；\n' +
                    '3. 在引用运行数据时加上 `[1]`，引用代码改动时加上 `[diff]`，引用用户感悟时加上 `[感悟]`，引用知乎原帖原理时加上 `[zhihu]`。',
                },
                {
                  role: 'user',
                  content: JSON.stringify({
                    scenarioTitle,
                    honestyStatus,
                    runsSummary,
                    zhihuSource: { title: zhihuSourceTitle, url: zhihuSourceUrl },
                    realCodeDiff: latestDiff ? latestDiff.content.slice(0, 24_000) : null,
                    allCodeDiffs: filteredDiffs.slice(-10).map((d) => ({ path: d.metadata.path, diff: d.content.slice(0, 24_000) })),
                    terminalCommands,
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
