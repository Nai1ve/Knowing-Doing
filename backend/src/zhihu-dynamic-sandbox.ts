import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseCaseSpec } from './case-schemas.js'
import type { CaseWorkspaceService } from './case-workspace-service.js'
import type { ProductRepository } from './product-repository.js'
import type { CaseSpec, ReferenceSolution } from './product-types.js'
import { buildSafeLearnerEnv } from './workspace-runner-client.js'
import type { ZhihuOpenApiClient } from './zhihu-openapi.js'
import {
  buildZhihuShowcaseCase,
  loadZhihuShowcaseScenarios,
  type ZhihuShowcaseArticle,
  type ZhihuShowcaseScenario,
} from './zhihu-showcase-cases.js'

export interface DynamicSandboxArticleInput {
  id?: string
  title: string
  author?: string | null
  url: string
  excerpt: string
  voteUpCount?: number
}

export interface DynamicSandboxLaunchInput {
  query: string
  articles?: DynamicSandboxArticleInput[]
  forceDynamic?: boolean
  jobTrack?: 'base' | 'software' | 'ai' | 'embedded'
  runeId?: string
}

export interface DynamicSandboxPhaseEvent {
  phase: string
  label: string
  progress: number
}

export interface DynamicSandboxLaunchResult {
  track: 'archetype_instant' | 'dynamic_generated' | 'dynamic_cached' | 'fallback_archetype'
  scenario: ZhihuShowcaseScenario
  caseId: string
  workspaceRunId: string
  workspace: Awaited<ReturnType<CaseWorkspaceService['startPractice']>>
  preflightMs?: number
}

export interface DynamicSandboxModelConfig {
  modelBaseUrl: string
  modelApiKey: string
  modelName: string
  modelTimeoutMs: number
}

interface GeneratedMicroSandboxPayload {
  title: string
  subtitle?: string
  jobTrack?: 'base' | 'software' | 'ai' | 'embedded'
  difficulty?: 'introductory' | 'applied' | 'advanced'
  tags?: string[]
  zhihuSummary: string
  challengeBrief: string
  verifierTarget: string
  starterFilePath?: string
  starterCode: string
  skeletonCode: string
  referenceCode: string
  testFilePath?: string
  testCode: string
  readmeContent?: string
  codeSenseHint?: {
    pattern?: string
    missingPattern?: string
    nudgeTitle?: string
    nudgeBody?: string
  }
  telemetrySpec?: {
    card1Label?: string
    failBefore?: string
    failAfter?: string
    passAfter?: string
    failSub?: string
    passSub?: string
    card2Label?: string
    latBefore?: string
    latFail?: string
    latPass?: string
  }
}

const ARCHETYPE_MATCHERS: Array<{ scenarioId: string; keywords: RegExp; weight: number }> = [
  { scenarioId: 'scenario-a-singleflight', keywords: /singleflight|缓存击穿|并发合并|热点\s*key|cache\s*stampede/i, weight: 3 },
  { scenarioId: 'case-redis-bigkey', keywords: /bigkey|大\s*key|unlink|redis\s*阻塞|渐进删除/i, weight: 3 },
  { scenarioId: 'case-mysql-covering-index', keywords: /覆盖索引|联合索引|最左前缀|回表|explain|b\+树|b\+tree/i, weight: 3 },
  { scenarioId: 'case-mysql-deadlock', keywords: /死锁|deadlock|间隙锁|gap\s*lock|innodb.*锁/i, weight: 3 },
  { scenarioId: 'case-kafka-rebalance', keywords: /kafka|rebalance|消费组|重平衡|max\.poll/i, weight: 3 },
  { scenarioId: 'case-linux-perf', keywords: /memavailable|oomkill|close[-_ ]?wait|句柄泄漏|linux.*内存|cgroup/i, weight: 3 },
  { scenarioId: 'case-ai-structured-output', keywords: /structured\s*output|json\s*schema|大模型.*格式|llm.*校验|幻觉.*结构化/i, weight: 3 },
  { scenarioId: 'case-embedded-ringbuffer', keywords: /ringbuffer|环形缓冲|无锁队列|spsc|嵌入式|rtos/i, weight: 3 },
]

function resolvePythonBin(): string {
  const candidates = [
    resolve(process.cwd(), '../scripts/knowledge-extract/.venv/bin/python'),
    resolve(process.cwd(), 'scripts/knowledge-extract/.venv/bin/python'),
    resolve(import.meta.dirname ?? process.cwd(), '../../scripts/knowledge-extract/.venv/bin/python'),
  ]
  return candidates.find((p) => existsSync(p)) ?? 'python3'
}

export function matchShowcaseArchetype(
  query: string,
  articles: DynamicSandboxArticleInput[],
): ZhihuShowcaseScenario | null {
  const haystack = [query, ...articles.slice(0, 3).map((a) => `${a.title} ${a.excerpt.slice(0, 200)}`)].join(' ')
  let bestId: string | null = null
  let bestScore = 0

  for (const matcher of ARCHETYPE_MATCHERS) {
    const queryHit = matcher.keywords.test(query) ? matcher.weight * 2 : 0
    const textHit = matcher.keywords.test(haystack) ? matcher.weight : 0
    const score = queryHit + textHit
    if (score > bestScore) {
      bestScore = score
      bestId = matcher.scenarioId
    }
  }

  if (!bestId || bestScore < 3) return null
  return loadZhihuShowcaseScenarios().find((s) => s.scenarioId === bestId) ?? null
}

function toShowcaseArticles(query: string, rawArticles: DynamicSandboxArticleInput[]): ZhihuShowcaseArticle[] {
  const now = new Date().toISOString()
  return rawArticles.slice(0, 4).map((item, idx) => ({
    id: item.id,
    provider: 'zhihu',
    externalId: item.id ?? `zhihu-live-${createHash('sha1').update(item.url || item.title).digest('hex').slice(0, 12)}`,
    contentType: 'answer',
    title: item.title,
    author: item.author || '知乎社区工程师',
    url: item.url,
    excerpt: item.excerpt,
    voteUpCount: Number(item.voteUpCount ?? 0),
    authorityLevel: 'live_search',
    rankingScore: Math.max(1, 10 - idx),
    query,
    rank: idx + 1,
    retrievedAt: now,
  }))
}

function runPytestInDir(dir: string, timeoutMs = 8_000): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolveResult) => {
    const child = spawn(resolvePythonBin(), ['-m', 'pytest', '-q'], {
      cwd: dir,
      shell: false,
      env: buildSafeLearnerEnv(dir),
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf-8') })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf-8') })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolveResult({ exitCode: 1, stdout, stderr: err.message, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolveResult({ exitCode: code, stdout: stdout.slice(0, 8000), stderr: stderr.slice(0, 8000), timedOut })
    })
  })
}

export async function runDualStagePreflight(files: {
  starterFilePath: string
  starterCode: string
  referenceCode: string
  testFilePath: string
  testCode: string
}): Promise<{ ok: boolean; durationMs: number; errorSummary?: string }> {
  const started = Date.now()
  const dir = mkdtempSync(join(tmpdir(), 'zhixing-preflight-'))
  try {
    const starterAbs = join(dir, files.starterFilePath)
    const testAbs = join(dir, files.testFilePath)
    mkdirSync(dirname(starterAbs), { recursive: true })
    mkdirSync(dirname(testAbs), { recursive: true })
    writeFileSync(join(dir, 'src/__init__.py'), '', 'utf-8')
    writeFileSync(starterAbs, files.starterCode, 'utf-8')
    writeFileSync(testAbs, files.testCode, 'utf-8')

    const starterRun = await runPytestInDir(dir)
    if (starterRun.timedOut || starterRun.exitCode === 0) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        errorSummary: starterRun.timedOut
          ? '初始故障代码执行超时'
          : `初始故障代码意外通过了测试（预期必须先复现失败）：${starterRun.stdout.slice(0, 400)}`,
      }
    }

    writeFileSync(starterAbs, files.referenceCode, 'utf-8')
    const refRun = await runPytestInDir(dir)
    if (refRun.timedOut || refRun.exitCode !== 0) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        errorSummary: refRun.timedOut
          ? '参考修复代码执行超时'
          : `参考修复代码未能通过测试：${(refRun.stdout + '\n' + refRun.stderr).slice(0, 800)}`,
      }
    }

    return { ok: true, durationMs: Date.now() - started }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function extractJsonObject(raw: string): GeneratedMicroSandboxPayload | null {
  const cleaned = raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/(?:think|thinking)>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as GeneratedMicroSandboxPayload
    if (!parsed.title || !parsed.starterCode || !parsed.referenceCode || !parsed.testCode) return null
    return parsed
  } catch {
    return null
  }
}

async function synthesizeWithDeepSeek(
  modelConfig: DynamicSandboxModelConfig,
  query: string,
  articles: ZhihuShowcaseArticle[],
  repairFeedback?: string,
  targetTrack?: 'base' | 'software' | 'ai' | 'embedded',
): Promise<GeneratedMicroSandboxPayload | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(modelConfig.modelTimeoutMs || 45_000, 45_000))
  try {
    const trackHintMap: Record<'base' | 'software' | 'ai' | 'embedded', string> = {
      base: '计算机通识底盘（数据结构/复杂度、内存局部性、编程语言契约、OS/Linux 或 TCP 帧协议）',
      software: '软件/后端工程（高并发缓存、限流熔断、事务一致性、检索与分布式架构）',
      ai: 'Agent 算法工程（LLM 采样/Attention/KV-Cache、Structured Output、ReAct 规划状态机、Hybrid RAG、记忆压缩、GRPO/Eval）',
      embedded: '嵌入式与系统工程（位运算对齐、总线协议 FSM、无锁队列、RTOS 优先级继承、ISR/静态内存池、INT8 量化）',
    }
    const systemPrompt = [
      '你是知行（Knowing-Doing）平台的动态实战沙箱铸造引擎。',
      '请把用户的知乎真实工程问题转化为一个极简、自包含的 Python 3.12 + pytest 实战排障沙箱。',
      targetTrack ? `目标方向：${trackHintMap[targetTrack]}（请确保 jobTrack 为 "${targetTrack}"）。` : '',
      '严格要求：',
      '1. 只输出合法 JSON，不要输出任何额外说明或 Markdown 围栏外文本；',
      '2. 仅输出 8 个精炼字段：title, jobTrack("base"|"software"|"ai"|"embedded"), zhihuSummary, verifierTarget, starterCode, skeletonCode, referenceCode, testCode；',
      '3. 每个代码文件严格控制在 35 行以内，逻辑短小精悍，仅用 Python 标准库，严禁发起网络请求或 time.sleep 超过 0.05 秒；',
      '4. starterCode 与 referenceCode 必须导出完全一致的函数/类名；',
      '5. starterCode 必须包含真实工程 Bug 使得 testCode 下触发 AssertionError 失败，referenceCode 必须在同一份 testCode 下 100% 通过；',
      '6. skeletonCode 保留函数签名与 # TODO 提示；testCode 用 `from src.solution import ...` 导入，含 2 个清晰断言函数。',
    ]
      .filter(Boolean)
      .join('\n')

    const userPayload: Record<string, unknown> = {
      query,
      zhihuArticles: articles.slice(0, 4).map((a) => ({
        title: a.title,
        author: a.author,
        excerpt: a.excerpt.slice(0, 4000),
      })),
    }
    if (repairFeedback) {
      userPayload.previousPreflightError = repairFeedback
      userPayload.instruction = '上一次生成未通过 pytest 预检，请按报错直接修正 starterCode / referenceCode / testCode 并重新输出完整 JSON。'
    }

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
        max_tokens: 2600,
        stream: false,
        thinking: { type: 'disabled' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      }),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const content = data.choices?.[0]?.message?.content ?? ''
    return extractJsonObject(content)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function buildCaseFromGenerated(
  scenarioId: string,
  query: string,
  articles: ZhihuShowcaseArticle[],
  payload: GeneratedMicroSandboxPayload,
  overrides?: { jobTrack?: 'base' | 'software' | 'ai' | 'embedded'; runeId?: string },
): { scenario: ZhihuShowcaseScenario; spec: CaseSpec; referenceSolution: ReferenceSolution } {
  const starterFilePath = payload.starterFilePath && payload.starterFilePath.startsWith('src/') ? payload.starterFilePath : 'src/solution.py'
  const testFilePath = payload.testFilePath && payload.testFilePath.startsWith('tests/') ? payload.testFilePath : 'tests/test_case.py'
  const jobTrack =
    overrides?.jobTrack ??
    (payload.jobTrack && ['base', 'software', 'ai', 'embedded'].includes(payload.jobTrack) ? payload.jobTrack : 'software')
  const domainKey = jobTrack === 'ai' ? 'ai' : jobTrack === 'embedded' ? 'embedded' : 'redis'
  const runeId =
    overrides?.runeId ||
    (jobTrack === 'ai' ? 'AI3' : jobTrack === 'embedded' ? 'EM3' : jobTrack === 'base' ? 'CS1' : 'SW1')

  const scenario: ZhihuShowcaseScenario = {
    scenarioId,
    act: '⚡ 知乎动态铸造沙箱',
    domain: payload.tags?.[0] || '动态工程排障',
    domainKey,
    jobTrack,
    runeId,
    featured: true,
    labTitle: payload.title,
    baguEssence: payload.zhihuSummary || payload.challengeBrief,
    verifierTarget: payload.verifierTarget || 'pytest -q 全量断言通过',
    zhidaPrompt: `围绕「${query}」，对比常规直觉写法与生产级工程解法的底层原理与边界权衡。`,
    planningGoal: `攻克「${payload.title}」核心工程机制`,
    environmentKey: 'python-pytest-v1',
    starterFilePath,
    starterPreview: payload.starterCode.split('\n').slice(0, 12).join('\n'),
    skeletonCode: payload.skeletonCode || payload.starterCode,
    referenceCode: payload.referenceCode,
    codeSenseHint: {
      pattern: payload.codeSenseHint?.pattern || 'TODO',
      missingPattern: payload.codeSenseHint?.missingPattern,
      nudgeTitle: payload.codeSenseHint?.nudgeTitle || '⚡ 编码实时感知：关注核心边界条件',
      nudgeBody: payload.codeSenseHint?.nudgeBody || '先跑一次 pytest -q 观察断言失败详情，再结合右侧 Tutor 逐步收口修复。',
    },
    telemetrySpec: {
      card1Label: payload.telemetrySpec?.card1Label || '核心故障断言',
      failBefore: payload.telemetrySpec?.failBefore || '基线',
      failAfter: payload.telemetrySpec?.failAfter || 'FAIL',
      passAfter: payload.telemetrySpec?.passAfter || 'PASS',
      failSub: payload.telemetrySpec?.failSub || '已复现知乎原帖描述的工程故障',
      passSub: payload.telemetrySpec?.passSub || '核心边界修复生效，断言全绿',
      card2Label: payload.telemetrySpec?.card2Label || '异常指标收敛',
      latBefore: payload.telemetrySpec?.latBefore || '峰值',
      latFail: payload.telemetrySpec?.latFail || '超标',
      latPass: payload.telemetrySpec?.latPass || '稳态',
    },
    articles,
  }

  const spec = parseCaseSpec({
    title: payload.title,
    scenario: payload.challengeBrief || payload.zhihuSummary,
    learningGoal: payload.verifierTarget || `修复 ${payload.title} 的核心工程问题并通过 pytest 验收`,
    difficulty: payload.difficulty ?? 'applied',
    environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
    starterFiles: [
      { path: 'README.md', content: payload.readmeContent || `# ${payload.title}\n\n${payload.challengeBrief || payload.zhihuSummary}\n` },
      { path: 'src/__init__.py', content: '' },
      { path: starterFilePath, content: payload.starterCode },
      { path: testFilePath, content: payload.testCode },
    ],
    tasks: [
      {
        key: 'reproduce-and-fix',
        instruction: `先运行 pytest -q 复现「${payload.title}」的故障，再修改 ${starterFilePath} 完成修复并重新验证。`,
        recommendedCommands: ['pytest -q'],
        expectedObservation: payload.verifierTarget || 'pytest -q 全部通过',
      },
    ],
    verification: {
      commands: ['pytest -q'],
      successSignals: ['passed'],
    },
    tutorContext: {
      concepts: payload.tags?.length ? payload.tags : [query, payload.title],
      likelyMisconceptions: ['只背概念结论而忽略并发/边界实测'],
      evidenceToNotice: ['pytest 失败堆栈', '修复前后的文件 Diff'],
    },
  })

  const referenceSolution: ReferenceSolution = {
    files: [{ path: starterFilePath, content: payload.referenceCode }],
    verificationCommands: ['pytest -q'],
  }

  return { scenario, spec, referenceSolution }
}

export class ZhihuDynamicSandboxService {
  constructor(
    private readonly repository: ProductRepository,
    private readonly caseWorkspaceService: CaseWorkspaceService,
    private readonly zhihuOpenApi: ZhihuOpenApiClient,
    private readonly modelConfig?: DynamicSandboxModelConfig,
  ) {}

  private persistAndLaunchCase(input: {
    learnerId: string
    scenario: ZhihuShowcaseScenario
    spec: CaseSpec
    referenceSolution: ReferenceSolution
    fingerprint: string
    provider: 'fixture' | 'model'
  }): Promise<{ caseId: string; workspace: Awaited<ReturnType<CaseWorkspaceService['startPractice']>> }> {
    const { learnerId, scenario, spec, referenceSolution, fingerprint, provider } = input
    const now = new Date().toISOString()
    const primaryArticle = scenario.articles[0]
    const savedSource = primaryArticle
      ? this.repository.saveSource({
          provider: 'zhihu',
          externalId: primaryArticle.externalId,
          query: primaryArticle.query || scenario.labTitle,
          title: primaryArticle.title,
          author: primaryArticle.author || null,
          url: primaryArticle.url,
          excerpt: primaryArticle.excerpt,
          retrievedAt: primaryArticle.retrievedAt || now,
          metadata: {
            scenarioId: scenario.scenarioId,
            voteUpCount: primaryArticle.voteUpCount,
            dynamic: provider === 'model',
          },
        })
      : null

    const caseId = this.repository.db.transaction(() => {
      this.repository.ensureLearner(learnerId)
      const roadmapId = `showcase:${learnerId}`
      const defaultNodeId = `showcase:${learnerId}:${scenario.scenarioId}`

      this.repository.db
        .prepare(
          `INSERT OR IGNORE INTO learning_roadmaps(id, learner_id, template_key, goal, status, revision, input_snapshot_json, created_at, updated_at)
           VALUES (?, ?, 'zhihu-showcase-v1', '知乎真问题极速实战精选', 'showcase', 1, '{}', ?, ?)`,
        )
        .run(roadmapId, learnerId, now, now)

      this.repository.db
        .prepare(
          `INSERT OR IGNORE INTO roadmap_nodes(id, roadmap_id, parent_id, node_key, node_type, title, summary, knowledge_card_json, completion_standard, estimated_minutes, priority, position, learning_mode, capability_key, created_at)
           VALUES (?, ?, NULL, ?, 'practice', ?, ?, '{}', ?, 15, 1, 1, 'workspace', 'python.testing', ?)`,
        )
        .run(defaultNodeId, roadmapId, scenario.scenarioId, scenario.labTitle, scenario.baguEssence, scenario.verifierTarget, now)

      const persistedNode = this.repository.db
        .prepare('SELECT id FROM roadmap_nodes WHERE roadmap_id = ? AND node_key = ? LIMIT 1')
        .get(roadmapId, scenario.scenarioId) as { id: string } | undefined
      const nodeId = persistedNode?.id ?? defaultNodeId

      const existingCase = this.repository.db
        .prepare('SELECT id FROM learning_cases WHERE learner_id = ? AND input_fingerprint = ? LIMIT 1')
        .get(learnerId, fingerprint) as { id: string } | undefined
      const targetCaseId = existingCase?.id ?? `case_${randomUUID()}`

      const inputSnapshot = {
        kind: 'zhihu_article',
        scenarioId: scenario.scenarioId,
        dynamicScenario: scenario,
        context: {
          roadmapNode: {
            id: nodeId,
            title: scenario.labTitle,
            summary: scenario.baguEssence,
            completionStandard: scenario.verifierTarget,
          },
        },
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
        this.repository.db
          .prepare(
            `UPDATE learning_cases
             SET roadmap_node_id = ?, status = 'ready', preflight_status = 'passed', case_spec_json = ?, reference_solution_json = ?, input_snapshot_json = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nodeId, JSON.stringify(spec), JSON.stringify(referenceSolution), JSON.stringify(inputSnapshot), now, targetCaseId)
      } else {
        this.repository.db
          .prepare(
            `INSERT INTO learning_cases(id, learner_id, roadmap_node_id, capability_key, template_key, environment_key, environment_version, runtime_kind, input_kind, input_snapshot_json, input_fingerprint, provider, version, status, preflight_status, case_spec_json, reference_solution_json, created_at, updated_at)
             VALUES (?, ?, ?, 'python.testing', 'python-pytest-v1', 'python-pytest-v1', '1', 'docker_workspace', 'zhihu_article', ?, ?, ?, 1, 'ready', 'passed', ?, ?, ?, ?)`,
          )
          .run(
            targetCaseId,
            learnerId,
            nodeId,
            JSON.stringify(inputSnapshot),
            fingerprint,
            provider,
            JSON.stringify(spec),
            JSON.stringify(referenceSolution),
            now,
            now,
          )
      }
      return targetCaseId
    })()

    return this.caseWorkspaceService.startPractice(learnerId, caseId).then((workspace) => ({ caseId, workspace }))
  }

  async launch(
    learnerId: string,
    input: DynamicSandboxLaunchInput,
    onPhase?: (event: DynamicSandboxPhaseEvent) => void,
  ): Promise<DynamicSandboxLaunchResult> {
    const query = input.query.trim()
    let rawArticles = (input.articles ?? []).filter((a) => a.title?.trim())

    if (rawArticles.length === 0 && this.zhihuOpenApi.configured) {
      onPhase?.({ phase: 'search_zhihu', label: `正在实时检索知乎「${query}」高赞工程回答...`, progress: 0.12 })
      try {
        const searched = await this.zhihuOpenApi.search(query, 4)
        rawArticles = searched.map((item) => ({
          id: item.externalId ?? undefined,
          title: item.title,
          author: item.author,
          url: item.url,
          excerpt: item.excerpt,
          voteUpCount: Number(item.metadata?.voteUpCount ?? 0),
        }))
      } catch {
        // Fallback smoothly even if live search temporarily fails
      }
    }

    const liveArticles = toShowcaseArticles(
      query,
      rawArticles.length > 0
        ? rawArticles
        : [{ title: `知乎工程讨论：${query}`, author: '知乎社区', url: 'https://www.zhihu.com', excerpt: query }],
    )

    // Track A: Instant archetype match (<200ms) unless forceDynamic is set
    const matched = !input.forceDynamic ? matchShowcaseArchetype(query, rawArticles) : null
    if (matched) {
      onPhase?.({ phase: 'archetype_match', label: `命中经典工程母题「${matched.labTitle}」，正在挂载知乎实时原帖...`, progress: 0.65 })
      const mergedArticles = [...liveArticles, ...matched.articles].slice(0, 4)
      const hydratedScenario: ZhihuShowcaseScenario = {
        ...matched,
        jobTrack: input.jobTrack ?? matched.jobTrack,
        runeId: input.runeId ?? matched.runeId,
        articles: mergedArticles,
      }
      const built = buildZhihuShowcaseCase(matched.scenarioId)
      if (!built) throw new Error(`未找到经典场景构建器：${matched.scenarioId}`)
      const fingerprint = createHash('sha256')
        .update(`s3-archetype:${matched.scenarioId}:${liveArticles[0]?.url ?? query}`)
        .digest('hex')
      const { caseId, workspace } = await this.persistAndLaunchCase({
        learnerId,
        scenario: hydratedScenario,
        spec: built.spec,
        referenceSolution: built.referenceSolution,
        fingerprint,
        provider: 'fixture',
      })
      onPhase?.({ phase: 'provision_workspace', label: '预构建沙箱与知乎实时信源已就绪', progress: 0.95 })
      return {
        track: 'archetype_instant',
        scenario: hydratedScenario,
        caseId,
        workspaceRunId: workspace.workspace.id,
        workspace,
      }
    }

    // Track B: Dynamic micro-sandbox generation + SQLite cache + 150ms host preflight
    const normalizedKey = `${query.toLowerCase().replace(/\s+/g, ' ')}|${liveArticles
      .slice(0, 2)
      .map((a) => a.url)
      .join('|')}`
    const fingerprint = createHash('sha256').update(`s3-dyn-v1:${normalizedKey}`).digest('hex')

    const cachedRow = this.repository.db
      .prepare(
        `SELECT id, input_snapshot_json FROM learning_cases
         WHERE learner_id = ? AND input_fingerprint = ? AND status = 'ready' AND preflight_status = 'passed'
         LIMIT 1`,
      )
      .get(learnerId, fingerprint) as { id: string; input_snapshot_json: string } | undefined

    if (cachedRow) {
      try {
        const snap = JSON.parse(cachedRow.input_snapshot_json) as { dynamicScenario?: ZhihuShowcaseScenario }
        if (snap.dynamicScenario) {
          onPhase?.({ phase: 'cache_hit', label: '命中本地已预检的知乎动态微沙箱缓存，秒级恢复...', progress: 0.8 })
          const workspace = await this.caseWorkspaceService.startPractice(learnerId, cachedRow.id)
          return {
            track: 'dynamic_cached',
            scenario: {
              ...snap.dynamicScenario,
              jobTrack: input.jobTrack ?? snap.dynamicScenario.jobTrack,
              runeId: input.runeId ?? snap.dynamicScenario.runeId,
            },
            caseId: cachedRow.id,
            workspaceRunId: workspace.workspace.id,
            workspace,
          }
        }
      } catch {
        // Fall through to regenerate
      }
    }

    if (this.modelConfig?.modelBaseUrl && this.modelConfig?.modelApiKey) {
      onPhase?.({ phase: 'analyze_zhihu', label: '正在提炼知乎高赞回答中的工程故障模型与复现边界...', progress: 0.28 })
      onPhase?.({ phase: 'synthesize_code', label: 'DeepSeek 正在铸造可运行 Python 故障源码与 pytest 压测断言...', progress: 0.52 })

      let generated = await synthesizeWithDeepSeek(this.modelConfig, query, liveArticles, undefined, input.jobTrack)
      let preflightDuration = 0

      if (generated) {
        const starterPath = generated.starterFilePath?.startsWith('src/') ? generated.starterFilePath : 'src/solution.py'
        const testPath = generated.testFilePath?.startsWith('tests/') ? generated.testFilePath : 'tests/test_case.py'
        onPhase?.({ phase: 'preflight_sandbox', label: '宿主机双阶段预检中（验证初始必挂 & 参考解必过）...', progress: 0.76 })
        let preflight = await runDualStagePreflight({
          starterFilePath: starterPath,
          starterCode: generated.starterCode,
          referenceCode: generated.referenceCode,
          testFilePath: testPath,
          testCode: generated.testCode,
        })
        preflightDuration = preflight.durationMs

        if (!preflight.ok) {
          onPhase?.({ phase: 'repair_sandbox', label: '首轮预检未过，自动触发 1 轮 AI 定向自愈修复...', progress: 0.84 })
          const repaired = await synthesizeWithDeepSeek(
            this.modelConfig,
            query,
            liveArticles,
            preflight.errorSummary,
            input.jobTrack,
          )
          if (repaired) {
            const rStarter = repaired.starterFilePath?.startsWith('src/') ? repaired.starterFilePath : 'src/solution.py'
            const rTest = repaired.testFilePath?.startsWith('tests/') ? repaired.testFilePath : 'tests/test_case.py'
            preflight = await runDualStagePreflight({
              starterFilePath: rStarter,
              starterCode: repaired.starterCode,
              referenceCode: repaired.referenceCode,
              testFilePath: rTest,
              testCode: repaired.testCode,
            })
            preflightDuration += preflight.durationMs
            if (preflight.ok) generated = repaired
          }
        }

        if (preflight.ok) {
          const scenarioId = `case-dyn-${fingerprint.slice(0, 10)}`
          const { scenario, spec, referenceSolution } = buildCaseFromGenerated(scenarioId, query, liveArticles, generated, {
            jobTrack: input.jobTrack,
            runeId: input.runeId,
          })
          onPhase?.({ phase: 'provision_workspace', label: `双阶段预检通过 (${preflightDuration}ms)，正在挂载工作区...`, progress: 0.94 })
          const { caseId, workspace } = await this.persistAndLaunchCase({
            learnerId,
            scenario,
            spec,
            referenceSolution,
            fingerprint,
            provider: 'model',
          })
          return {
            track: 'dynamic_generated',
            scenario,
            caseId,
            workspaceRunId: workspace.workspace.id,
            workspace,
            preflightMs: preflightDuration,
          }
        }
      }
    }

    // Graceful fallback: never show a broken screen even if model fails or topic is non-code
    const fallbackScenario = loadZhihuShowcaseScenarios()[0]!
    const hydratedFallback: ZhihuShowcaseScenario = {
      ...fallbackScenario,
      articles: [...liveArticles, ...fallbackScenario.articles].slice(0, 4),
    }
    const built = buildZhihuShowcaseCase(fallbackScenario.scenarioId)
    if (!built) throw new Error(`未找到兜底场景构建器：${fallbackScenario.scenarioId}`)
    const fallbackFingerprint = createHash('sha256')
      .update(`s3-fallback:${fallbackScenario.scenarioId}:${query}`)
      .digest('hex')
    onPhase?.({ phase: 'provision_workspace', label: '已为你无缝衔接最贴近的经典实战沙箱并保留知乎原帖上下文', progress: 0.94 })
    const { caseId, workspace } = await this.persistAndLaunchCase({
      learnerId,
      scenario: hydratedFallback,
      spec: built.spec,
      referenceSolution: built.referenceSolution,
      fingerprint: fallbackFingerprint,
      provider: 'fixture',
    })
    return {
      track: 'fallback_archetype',
      scenario: hydratedFallback,
      caseId,
      workspaceRunId: workspace.workspace.id,
      workspace,
    }
  }
}
