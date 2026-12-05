import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import {
  AgentPlanningService,
  DeepSeekPlanningAgent,
  extractResumeFactCard,
  type PlanningProvider,
  type ResumeFactCard,
} from '../src/agent-planning.js'
import { PlanningService } from '../src/planning.js'
import { NodeExperimentIntentSchema } from '../src/planning/schemas.js'
import { applyProductMigrations } from '../src/product-migrate.js'
import { ProductRepository } from '../src/product-repository.js'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(TEST_DIR, '../..')
const PIPELINE_SCRIPT = path.join(REPO_ROOT, 'scripts/knowledge-extract/run_pipeline.py')
const SAMPLES_DIR = path.join(REPO_ROOT, 'scripts/knowledge-extract/samples')

function pythonBinary(): string {
  return process.platform === 'win32' ? 'python' : 'python3'
}

function modelJsonResponse(value: unknown): Response {
  return new Response(JSON.stringify({ model: 'deepseek-chat', choices: [{ message: { content: JSON.stringify(value) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function parseSseFrames(raw: string): Array<{ headerEvent: string; data: { event: string; sequence: number; timestamp: string; payload: Record<string, unknown> } }> {
  return raw
    .trim()
    .split(/\n\n+/)
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n')
      const eventLine = lines.find((line) => line.startsWith('event:')) ?? ''
      const dataLine = lines.find((line) => line.startsWith('data:')) ?? ''
      return {
        headerEvent: eventLine.replace(/^event:\s*/, '').trim(),
        data: JSON.parse(dataLine.replace(/^data:\s*/, '').trim()),
      }
    })
}

function createTestEnv(options?: { seedKnowledgeCards?: boolean; provider?: PlanningProvider; v2Assessment?: boolean }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zhixing-planning-v2-'))
  const dbPath = path.join(dir, 'product.db')
  applyProductMigrations(dbPath)
  if (options?.seedKnowledgeCards) {
    execFileSync(pythonBinary(), [PIPELINE_SCRIPT, SAMPLES_DIR, '--mode', 'heuristic', '--db', dbPath], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    })
  }
  const repository = new ProductRepository(dbPath)
  const provider: PlanningProvider =
    options?.provider ?? {
      providerName: 'test-v2',
      modelName: 'test-model',
      async stream(_input, onDelta) {
        await onDelta('我已了解你的背景，准备进入快速诊断。')
        return '我已了解你的背景，准备进入快速诊断。'
      },
      async interpret() {
        return {
          coveredTopics: ['goal_deadline', 'projects'],
          dimensions: [
            { key: 'mysql-tuning', level: 'exposed', confidence: 0.5, summary: '有基础查询经验但缺少慢查询诊断实操', nextValidation: '用 EXPLAIN 诊断慢查询' },
            { key: 'redis-caching', level: 'unknown', confidence: 0.3, summary: '高并发缓存异常未验证', nextValidation: '复现并解决缓存穿透' },
            { key: 'python-basics', level: 'independent', confidence: 0.85, summary: '已有扎实 Python 开发经验', nextValidation: '进阶并发排查' },
          ],
          evidence: [{ topicKey: 'projects', sourceType: 'user_message', sourceId: 'msg-1', excerpt: '负责电商订单接口维护。' }],
          supportedPracticeCandidates: [],
          followUpTopic: null,
        }
      },
    }

  const planningService = new PlanningService(repository, {
    resumeStoragePath: path.join(dir, 'resumes'),
    resumeMaxBytes: 5 * 1024 * 1024,
  })
  const agentService = new AgentPlanningService(repository, provider, {
    modelName: 'test-model',
    plannerAssessmentV2Enabled: options?.v2Assessment ?? true,
  })
  const config = {
    ...loadConfig(),
    productDbPath: dbPath,
    identityMode: 'client' as const,
    signedDeviceSessionEnabled: false,
    legacyHeaderLearnerId: true,
  }
  const { app } = buildApp({
    config,
    planningServiceFactory: () => planningService,
    agentPlanningServiceFactory: () => agentService,
  })

  return {
    dir,
    dbPath,
    repository,
    planningService,
    agentService,
    app,
    async cleanup() {
      await app.close()
      repository.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

describe('M1 Planning Agent Web v2 (Stage A3)', () => {
  it('extracts structured Resume Fact Card and injects it into dialogue stream without re-asking known facts', async () => {
    let capturedFactCard: ResumeFactCard | null = null
    const env = createTestEnv({
      provider: {
        providerName: 'fact-card-probe',
        modelName: 'test-model',
        async stream(input, onDelta) {
          capturedFactCard = input.resumeFactCard ?? null
          await onDelta('已阅读你的简历，我们重点确认你的目标和薄弱环节。')
          return '已阅读你的简历，我们重点确认你的目标和薄弱环节。'
        },
        async interpret() {
          return { coveredTopics: [], dimensions: [], evidence: [], followUpTopic: null }
        },
      },
    })

    try {
      const learnerId = 'resume-fact-learner'
      const session = env.agentService.createSession(learnerId, {
        message: '我想在两个月内攻克 MySQL 慢查询和 Redis 高并发排障',
        clientRequestId: 'fact-start',
      })
      env.repository.replacePlanningResumeAttachment({
        id: 'resume-1',
        learnerId,
        planningSessionId: session.id,
        originalFilename: 'backend-engineer.pdf',
        storedFilename: 'resume-1.pdf',
        sizeBytes: 256,
        sha256: 'hash-1',
        pageCount: 1,
        extractedText: '主导电商订单系统后端架构设计，熟练使用 Python、MySQL 与 Redis，负责线上接口性能调优与发布决策。',
      })

      await env.agentService.attachResume(learnerId, session.id)
      const resumeCtx = env.repository.getPlanningResumeContext(session.id, learnerId)
      const card = extractResumeFactCard(resumeCtx)
      expect(card).not.toBeNull()
      expect(card?.detectedDomains).toEqual(expect.arrayContaining(['mysql', 'redis', 'python']))
      expect(card?.knownTopics).toEqual(expect.arrayContaining(['projects', 'responsibility']))

      await env.agentService.streamMessage(learnerId, session.id, session.goal, 'fact-start', async () => undefined)
      expect(capturedFactCard).not.toBeNull()
      expect((capturedFactCard as ResumeFactCard | null)?.detectedDomains).toEqual(expect.arrayContaining(['mysql', 'redis']))
    } finally {
      await env.cleanup()
    }
  })

  it('defaults HTTP assessments to quick mode (6-8 questions), supports deep mode (12 questions), and never leaks private fields', async () => {
    const env = createTestEnv({ v2Assessment: true })
    try {
      const learnerId = 'assessment-mode-learner'
      const session = env.agentService.createSession(learnerId, {
        message: '提升 MySQL 和 Redis 生产排障能力',
        clientRequestId: 'mode-start',
      })
      await env.agentService.streamMessage(learnerId, session.id, session.goal, 'mode-start', async () => undefined)
      await env.agentService.streamMessage(learnerId, session.id, '我维护过电商订单服务，最近被慢查询卡住。', 'mode-turn-2', async () => undefined)

      // 1. Default HTTP POST without mode -> quick (6-8 questions, 3-4 dimensions)
      const quickRes = await env.app.inject({
        method: 'POST',
        url: `/api/product/planning-sessions/${session.id}/assessments`,
        headers: { 'x-learner-id': learnerId, 'content-type': 'application/json' },
        payload: { clientRequestId: 'http-quick-1' },
      })
      expect(quickRes.statusCode).toBe(202)
      const quickText = quickRes.body
      // Strict privacy boundary check (01-CONTRACTS.md §4.3)
      for (const forbidden of ['rubric', 'referenceAnswer', 'answerKey', 'answerHash']) {
        expect(quickText).not.toContain(forbidden)
      }
      const quickBody = quickRes.json() as { id: string; mode: string; dimensions: unknown[]; questions: unknown[] }
      expect(quickBody.mode).toBe('quick')
      expect(quickBody.dimensions.length).toBeGreaterThanOrEqual(3)
      expect(quickBody.dimensions.length).toBeLessThanOrEqual(4)
      expect(quickBody.questions.length).toBeGreaterThanOrEqual(6)
      expect(quickBody.questions.length).toBeLessThanOrEqual(8)

      // Confirm migration 067 persisted mode='quick'
      const quickRow = env.repository.db.prepare('SELECT mode FROM planning_assessments WHERE id = ?').get(quickBody.id) as { mode: string }
      expect(quickRow.mode).toBe('quick')

      // 2. Invalid mode -> 400
      const badRes = await env.app.inject({
        method: 'POST',
        url: `/api/product/planning-sessions/${session.id}/assessments`,
        headers: { 'x-learner-id': learnerId, 'content-type': 'application/json' },
        payload: { mode: 'ultra', clientRequestId: 'http-bad' },
      })
      expect(badRes.statusCode).toBe(400)

      // 3. Explicit mode='deep' on a fresh session -> 12 questions
      const deepSession = env.agentService.createSession(learnerId, {
        message: '深入系统学习 Linux 和 MySQL 内核调优',
        clientRequestId: 'deep-start',
      })
      await env.agentService.streamMessage(learnerId, deepSession.id, deepSession.goal, 'deep-start', async () => undefined)
      await env.agentService.streamMessage(learnerId, deepSession.id, '负责过线上核心服务运维和排查。', 'deep-turn-2', async () => undefined)

      const deepRes = await env.app.inject({
        method: 'POST',
        url: `/api/product/planning-sessions/${deepSession.id}/assessments`,
        headers: { 'x-learner-id': learnerId, 'content-type': 'application/json' },
        payload: { mode: 'deep', clientRequestId: 'http-deep-1' },
      })
      expect(deepRes.statusCode).toBe(202)
      const deepBody = deepRes.json() as { id: string; mode: string; questions: unknown[] }
      expect(deepBody.mode).toBe('deep')
      expect(deepBody.questions).toHaveLength(12)
      expect(deepRes.body).not.toContain('referenceAnswer')
      expect(deepRes.body).not.toContain('rubric')
    } finally {
      await env.cleanup()
    }
  })

  it('executes unit phase with controlled concurrency=3 across 6 modules (provable parallel speedup)', async () => {
    let inFlightUnits = 0
    let peakInFlightUnits = 0
    let unitCalls = 0

    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> }
      const system = body.messages[0]?.content ?? ''
      const userPayload = JSON.parse(body.messages[1]?.content ?? '{}') as { previous?: { module?: { key: string } } }

      if (system.includes('当前阶段是 domain')) {
        return modelJsonResponse({
          domains: [
            { key: 'data-layer', title: '数据存储与缓存', summary: 'MySQL与Redis实战', points: ['索引', '缓存'], standard: '能定位慢查询和缓存异常', minutes: 180, priority: 1, contextKeys: ['goal'] },
            { key: 'runtime-ops', title: '系统与运行时排障', summary: 'Linux与Python排障', points: ['端口', '并发'], standard: '能定位系统与进程故障', minutes: 180, priority: 2, contextKeys: ['goal'] },
          ],
        })
      }

      if (system.includes('当前阶段是 module')) {
        return modelJsonResponse({
          modules: [
            { key: 'mod-1', domainKey: 'data-layer', title: 'MySQL 慢查询', summary: '索引优化', points: ['EXPLAIN'], standard: '完成验证', minutes: 90, priority: 1, contextKeys: [] },
            { key: 'mod-2', domainKey: 'data-layer', title: 'MySQL 锁与事务', summary: '死锁排查', points: ['MVCC'], standard: '完成验证', minutes: 90, priority: 2, contextKeys: [] },
            { key: 'mod-3', domainKey: 'data-layer', title: 'Redis 缓存防护', summary: '穿透与击穿', points: ['布隆'], standard: '完成验证', minutes: 90, priority: 3, contextKeys: [] },
            { key: 'mod-4', domainKey: 'runtime-ops', title: 'Linux 端口排障', summary: 'ss与网络', points: ['ss'], standard: '完成验证', minutes: 90, priority: 4, contextKeys: [] },
            { key: 'mod-5', domainKey: 'runtime-ops', title: 'Python 并发排障', summary: 'GIL与asyncio', points: ['GIL'], standard: '完成验证', minutes: 90, priority: 5, contextKeys: [] },
            { key: 'mod-6', domainKey: 'runtime-ops', title: 'Linux 日志分析', summary: 'awk与jq', points: ['jq'], standard: '完成验证', minutes: 90, priority: 6, contextKeys: [] },
          ],
        })
      }

      if (system.includes('当前阶段是 unit')) {
        const modKey = userPayload.previous?.module?.key ?? 'mod-1'
        inFlightUnits += 1
        unitCalls += 1
        peakInFlightUnits = Math.max(peakInFlightUnits, inFlightUnits)
        await new Promise((resolve) => setTimeout(resolve, 45))
        inFlightUnits -= 1
        const unitKey = `${modKey}-lab`
        return modelJsonResponse({
          units: [
            {
              key: unitKey,
              parentKey: modKey,
              type: 'lab',
              title: `${modKey} 动手实验`,
              summary: `针对 ${modKey} 的真实终端故障排障实验`,
              points: ['复现故障', '验证修复'],
              standard: '在终端中通过验证脚本',
              minutes: 60,
              priority: 1,
              mode: 'lab',
              capabilityKey: null,
              caseIntent: null,
              contextKeys: ['goal'],
            },
          ],
          unitKeys: [unitKey],
        })
      }

      // critic phase
      return modelJsonResponse({
        executionProposal: {
          recommendedUnitKey: 'mod-1-lab',
          options: [{ unitKey: 'mod-1-lab', rationale: ['从慢查询切入最快见效'], orderedInitialUnitKeys: ['mod-1-lab', 'mod-3-lab'] }],
        },
        dependencies: [],
        revisions: [],
      })
    })

    vi.stubGlobal('fetch', fetchMock)
    try {
      const agent = new DeepSeekPlanningAgent({
        modelBaseUrl: 'https://api.deepseek.com',
        modelApiKey: 'test-key',
        modelName: 'deepseek-chat',
        modelTimeoutMs: 10_000,
      })

      const started = Date.now()
      const plan = await agent.generateRoadmap({
        goal: '系统掌握后端数据库、缓存与 Linux 排障',
        messages: [],
        context: null,
        onPhase: () => undefined,
      })
      const elapsedMs = Date.now() - started

      expect(unitCalls).toBe(6)
      expect(peakInFlightUnits).toBe(3)
      // 6 modules * 45ms serial = 270ms+; concurrency=3 completes in ~2 waves (~90-170ms)
      expect(elapsedMs).toBeLessThan(240)
      expect(plan.nodes.filter((node) => node.type === 'lab')).toHaveLength(6)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('queries KnowledgeCardRepository, persists valid NodeExperimentIntent on 100% of leaf nodes, and streams progressive SSE branches', async () => {
    let receivedCardIds: string[] = []
    let receivedMastered: string[] = []

    const env = createTestEnv({
      seedKnowledgeCards: true,
      provider: {
        providerName: 'knowledge-sse-provider',
        modelName: 'test-model',
        async stream(_input, onDelta) {
          await onDelta('了解，我们将结合权威知识卡为你生成路线。')
          return '了解，我们将结合权威知识卡为你生成路线。'
        },
        async interpret() {
          return {
            coveredTopics: ['goal_deadline', 'projects'],
            dimensions: [
              { key: 'redis-caching', level: 'exposed', confidence: 0.4, summary: '缺少缓存穿透与大 Key 排障经验', nextValidation: '在 Redis 终端复现并解决缓存穿透' },
              { key: 'python-basics', level: 'independent', confidence: 0.9, summary: '已掌握基础语法', nextValidation: '无需重复基础' },
            ],
            evidence: [
              { topicKey: 'projects', sourceType: 'user_message', sourceId: 'm1', excerpt: '维护高并发商品详情服务。' },
              { topicKey: 'python-basics', sourceType: 'diagnostic_assessment', sourceId: 'diag-py-1', excerpt: '诊断测评验证已独立掌握 Python 基础。' },
            ],
            supportedPracticeCandidates: [],
            followUpTopic: null,
          }
        },
        async generateRoadmap(input) {
          receivedCardIds = (input.knowledgeCards ?? []).map((card) => card.id)
          receivedMastered = input.masteredDimensions ?? []
          const redisCard = input.knowledgeCards?.find((card) => card.domain === 'redis')
          const domains = [{ key: 'cache-architecture', title: '高并发缓存架构', summary: 'Redis 生产防护', points: ['缓存穿透', 'BigKey'], standard: '完成真实排障', minutes: 120, priority: 1, contextKeys: ['goal'] }]
          const modules = [{ key: 'redis-protection', domainKey: 'cache-architecture', title: '缓存异常与热点治理', summary: '穿透/击穿/雪崩排查', points: ['布隆过滤器', 'UNLINK'], standard: '完成终端验证', minutes: 120, priority: 1, contextKeys: ['goal'] }]
          const units = [
            {
              key: 'redis-penetration-lab',
              parentKey: 'redis-protection',
              type: 'lab' as const,
              title: 'Redis 缓存穿透与布隆过滤器防护',
              summary: '复现恶意随机 ID 穿透回源并接入空值缓存与布隆过滤器。',
              points: ['缓存穿透', '空值缓存', '布隆过滤器'],
              standard: '压测非法 ID 时回源 QPS 下降 95% 以上',
              minutes: 90,
              priority: 1,
              mode: 'lab' as const,
              capabilityKey: null,
              caseIntent: null,
              knowledgeCardId: redisCard?.id ?? 'redis.cache-penetration-bloom',
              experimentIntent: {
                objective: '复现恶意 ID 遍历导致的 Redis 缓存穿透并验证防护生效',
                suggestedRuntime: 'redis' as const,
                verificationGoal: '压测 1000 次不存在商品 ID 后回源计数接近 0',
                topicKeywords: ['Redis', '缓存穿透', '布隆过滤器'],
              },
              contextKeys: ['goal'],
            },
          ]

          await input.onPhase({ phase: 'domain', status: 'started' })
          await new Promise((resolve) => setTimeout(resolve, 15))
          await input.onPhase({ phase: 'domain', status: 'succeeded', output: { result: { domains } } })

          await input.onPhase({ phase: 'module', status: 'started' })
          await new Promise((resolve) => setTimeout(resolve, 15))
          await input.onPhase({ phase: 'module', status: 'succeeded', output: { result: { modules } } })

          await input.onPhase({ phase: 'unit', scopeKey: 'redis-protection', status: 'started' })
          await new Promise((resolve) => setTimeout(resolve, 15))
          await input.onPhase({ phase: 'unit', scopeKey: 'redis-protection', status: 'succeeded', output: { result: { units, unitKeys: ['redis-penetration-lab'] } } })

          await input.onPhase({ phase: 'critic', status: 'started' })
          await input.onPhase({ phase: 'critic', status: 'succeeded', output: { result: { unitKeys: ['redis-penetration-lab'] } } })

          return {
            nodes: [
              { ...domains[0]!, parentKey: null, type: 'domain', mode: 'knowledge', capabilityKey: null, caseIntent: null },
              { ...modules[0]!, parentKey: 'cache-architecture', type: 'capability', mode: 'knowledge', capabilityKey: null, caseIntent: null },
              ...units,
            ],
            unitKeys: ['redis-penetration-lab'],
            dependencies: [],
            executionProposal: {
              recommendedUnitKey: 'redis-penetration-lab',
              options: [{ unitKey: 'redis-penetration-lab', rationale: ['直击当前缓存穿透薄弱项'], orderedInitialUnitKeys: ['redis-penetration-lab'] }],
            },
          }
        },
      },
    })

    try {
      const learnerId = 'sse-kc-learner'
      const session = env.agentService.createSession(learnerId, {
        message: '我想攻克 Redis 缓存穿透与 BigKey 高并发排障',
        clientRequestId: 'sse-start',
      })
      await env.agentService.streamMessage(learnerId, session.id, session.goal, 'sse-start', async () => undefined)
      await env.agentService.streamMessage(learnerId, session.id, '维护高并发商品服务，想补齐缓存排障实战。', 'sse-turn-2', async () => undefined)

      const generation = await env.agentService.generateRoadmap(learnerId, session.id, 'sse-roadmap-1')

      // Subscribe to unified SSE stream endpoint (01-CONTRACTS.md §3.2 & §4.3)
      const sseRes = await env.app.inject({
        method: 'GET',
        url: `/api/product/roadmap-generation-runs/${generation.id}/stream`,
        headers: { 'x-learner-id': learnerId },
      })

      expect(sseRes.statusCode).toBe(200)
      expect(sseRes.headers['content-type']).toContain('text/event-stream')
      const frames = parseSseFrames(sseRes.body)

      // Monotonic sequence & unified envelope verification
      expect(frames.length).toBeGreaterThanOrEqual(5)
      frames.forEach((frame, idx) => {
        expect(frame.headerEvent).toBe(frame.data.event)
        expect(frame.data.sequence).toBe(idx + 1)
        expect(typeof frame.data.timestamp).toBe('string')
      })

      expect(frames.some((f) => f.data.event === 'tool' && f.data.payload.tool === 'search_knowledge_cards')).toBe(true)
      const branchArtifacts = frames.filter((f) => f.data.event === 'artifact' && f.data.payload.kind === 'roadmap_branch')
      expect(branchArtifacts.length).toBeGreaterThanOrEqual(3)
      expect(frames.at(-1)?.data.event).toBe('completed')

      // Verify KnowledgeCards & masteredDimensions were passed to Planning Agent
      expect(receivedCardIds.length).toBeGreaterThan(0)
      expect(receivedCardIds.some((id) => id.startsWith('redis.'))).toBe(true)
      expect(receivedMastered).toContain('python-basics')

      // Verify 100% of leaf nodes persisted valid NodeExperimentIntent + knowledge_card_id in migration 067 columns
      const completed = env.agentService.getRoadmapGeneration(learnerId, generation.id)
      expect(completed.status).toBe('succeeded')
      expect(completed.roadmapId).toBeTruthy()

      const leafRows = env.repository.db
        .prepare("SELECT id, node_key, node_type, learning_mode, experiment_intent_json, knowledge_card_id FROM roadmap_nodes WHERE roadmap_id = ? AND node_type IN ('concept', 'lab', 'project')")
        .all(completed.roadmapId) as Array<{
        id: string
        node_key: string
        node_type: string
        learning_mode: string
        experiment_intent_json: string | null
        knowledge_card_id: string | null
      }>

      expect(leafRows.length).toBeGreaterThan(0)
      for (const row of leafRows) {
        expect(row.experiment_intent_json).toBeTruthy()
        const intent = NodeExperimentIntentSchema.parse(JSON.parse(row.experiment_intent_json!))
        expect(intent.nodeId).toBe(row.id)
        expect(intent.suggestedRuntime).toBe('redis')
        expect(intent.knowledgeCardId).toBeTruthy()
        expect(row.knowledge_card_id).toBe(intent.knowledgeCardId)
        expect(row.learning_mode).toBe('lab')
      }
    } finally {
      await env.cleanup()
    }
  })
})
