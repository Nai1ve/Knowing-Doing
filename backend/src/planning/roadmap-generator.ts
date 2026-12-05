import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { LabError } from '../errors.js'
import type { UnifiedStreamEventType } from '../llm/sse.js'
import type { ProductRepository } from '../product-repository.js'
import type { PlanningContextCompiler, PlanningContextPacket } from '../planning-context.js'
import type { PracticeEnvironmentCatalog } from '../practice-environment-catalog.js'
import { KnowledgeCardRepository, type KnowledgeCard } from './knowledge-card-repository.js'
import {
  fingerprint,
  generationFrom,
  json,
  NodeExperimentIntentSchema,
  nullable,
  number,
  phaseResult,
  PlanningAgentError,
  SupportedRuntimeSchema,
  text,
  type AgentPlanningSession,
  type AgentRoadmapGeneration,
  type DiagnosticAssessment,
  type ExecutionProposalOption,
  type LearnerLevel,
  type NodeExperimentIntent,
  type PlanningDiagnosticStage,
  type PlanningProvider,
  type PlanningReadiness,
  type RequirementBrief,
  type RoadmapGenerationCache,
  type RoadmapNodeDraft,
  type RoadmapPhase,
  type RoadmapPhaseEvent,
  type RoadmapPlan,
  type Row,
  type SupportedRuntime,
} from './schemas.js'

export interface RoadmapStreamBroadcast {
  event: UnifiedStreamEventType
  payload: unknown
}

type StreamSubscriber = (msg: RoadmapStreamBroadcast) => void

/**
 * In-memory progressive SSE event hub per roadmap generation run.
 * Buffers ordered events so slightly late-connecting SSE clients receive the full
 * progressive branch sequence without missing early `domain`/`module` artifacts.
 */
export class RoadmapStreamHub {
  private readonly history = new Map<string, RoadmapStreamBroadcast[]>()
  private readonly subscribers = new Map<string, Set<StreamSubscriber>>()
  private readonly terminal = new Set<string>()

  emit(generationId: string, event: UnifiedStreamEventType, payload: unknown): void {
    const entry: RoadmapStreamBroadcast = { event, payload }
    let list = this.history.get(generationId)
    if (!list) {
      list = []
      this.history.set(generationId, list)
      // Bound in-memory history map to recent 64 runs
      if (this.history.size > 64) {
        const oldest = this.history.keys().next().value
        if (oldest) {
          this.history.delete(oldest)
          this.terminal.delete(oldest)
        }
      }
    }
    list.push(entry)
    if (event === 'completed' || event === 'failed') {
      this.terminal.add(generationId)
    }
    const listeners = this.subscribers.get(generationId)
    if (listeners) {
      for (const listener of [...listeners]) {
        try {
          listener(entry)
        } catch {
          /* ignore broken client sink */
        }
      }
    }
  }

  subscribe(generationId: string, listener: StreamSubscriber): { replay: RoadmapStreamBroadcast[]; isTerminal: boolean; unsubscribe: () => void } {
    const replay = [...(this.history.get(generationId) ?? [])]
    const isTerminal = this.terminal.has(generationId)
    if (isTerminal) {
      return { replay, isTerminal: true, unsubscribe: () => undefined }
    }
    let set = this.subscribers.get(generationId)
    if (!set) {
      set = new Set()
      this.subscribers.set(generationId, set)
    }
    set.add(listener)
    return {
      replay,
      isTerminal: false,
      unsubscribe: () => {
        set?.delete(listener)
        if (set && set.size === 0) this.subscribers.delete(generationId)
      },
    }
  }
}

/**
 * Runs async tasks with strict bounded concurrency (used for concurrency=3 module->unit roadmap expansion).
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.floor(concurrency))
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const runner = async () => {
    while (true) {
      const current = nextIndex
      if (current >= items.length) return
      nextIndex += 1
      results[current] = await worker(items[current]!, current)
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner())
  await Promise.all(workers)
  return results
}

export function inferSuggestedRuntime(textToInspect: string, matchedCard?: KnowledgeCard | null): SupportedRuntime {
  if (matchedCard?.domain) {
    const parsed = SupportedRuntimeSchema.safeParse(matchedCard.domain)
    if (parsed.success) return parsed.data
  }
  const source = textToInspect.toLowerCase()
  if (/mysql|innodb|慢查询|执行计划|explain|联合索引|间隙锁|mvcc|binlog|\bsql\b/.test(source)) return 'mysql'
  if (/redis|缓存穿透|缓存击穿|缓存雪崩|bigkey|hotkey|分布式锁|listpack|aof|rdb/.test(source)) return 'redis'
  if (/kafka|redpanda|消费积压|partition|broker|offset/.test(source)) return 'kafka'
  if (/nginx|反向代理|upstream|rewrite|502/.test(source)) return 'nginx'
  if (/linux|shell|bash|inode|lsof|strace|systemd|journalctl|ulimit|oom|端口|ss\s+-/.test(source)) return 'linux_shell'
  if (/postgres|postgresql|pg_stat/.test(source)) return 'postgresql'
  if (/\bgolang\b|\bgo\s+语言|\bgoroutine\b/.test(source)) return 'go'
  return 'python'
}

function inferLearnerLevel(session: AgentPlanningSession, node: RoadmapNodeDraft): LearnerLevel {
  const dimensions = session.profile?.dimensions ?? []
  if (dimensions.length === 0) return 'unknown'
  const haystack = `${node.title} ${node.summary} ${node.points.join(' ')}`.toLowerCase()
  const matched = dimensions.find(
    (dim) => haystack.includes(dim.key.toLowerCase()) || dim.summary.toLowerCase().includes(node.key.toLowerCase()),
  )
  if (matched) return matched.level
  // Pick the weakest non-mastered diagnostic dimension as conservative baseline
  const order: Record<LearnerLevel, number> = { unknown: 0, exposed: 1, applied: 2, independent: 3, advanced: 4 }
  const sorted = [...dimensions].sort((a, b) => order[a.level] - order[b.level])
  return sorted[0]?.level ?? 'unknown'
}

function extractTopicKeywords(node: RoadmapNodeDraft, card: KnowledgeCard | null): string[] {
  const candidates: string[] = [
    ...(node.experimentIntent?.topicKeywords ?? []),
    ...(card?.tags ?? []),
    ...(card?.keyConcepts.slice(0, 4) ?? []),
    ...node.points,
    node.title,
  ]
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of candidates) {
    const cleaned = raw.trim().slice(0, 80)
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue
    seen.add(cleaned.toLowerCase())
    result.push(cleaned)
    if (result.length >= 8) break
  }
  return result.length > 0 ? result : [node.title.slice(0, 80)]
}

export function buildNodeExperimentIntent(params: {
  nodeId: string
  node: RoadmapNodeDraft
  session: AgentPlanningSession
  matchedCard: KnowledgeCard | null
}): NodeExperimentIntent {
  const { nodeId, node, session, matchedCard } = params
  const draft = node.experimentIntent ?? {}
  const problem = matchedCard?.typicalProblems[0]
  const weakDims = (session.profile?.dimensions ?? []).filter(
    (dim) => dim.level === 'unknown' || dim.level === 'exposed' || dim.confidence < 0.65,
  )
  const defaultTargetGap =
    weakDims[0]?.summary ||
    weakDims[0]?.nextValidation ||
    `围绕「${node.title}」缺少真实终端与可验证的工程实操证据`

  const runtimeParsed = draft.suggestedRuntime ? SupportedRuntimeSchema.safeParse(draft.suggestedRuntime) : null
  const suggestedRuntime: SupportedRuntime =
    runtimeParsed?.success
      ? runtimeParsed.data
      : inferSuggestedRuntime(`${node.title} ${node.summary} ${node.points.join(' ')} ${node.caseIntent ?? ''} ${session.goal}`, matchedCard)

  const objective =
    draft.objective?.trim() ||
    (problem ? `复现并定位「${problem.title}」：${problem.symptom}` : node.summary)

  const verificationGoal =
    draft.verificationGoal?.trim() ||
    node.standard ||
    `在 ${suggestedRuntime} 终端中通过可观测命令输出与验证脚本确认修复生效`

  const candidate: NodeExperimentIntent = {
    nodeId,
    ...(matchedCard?.id || node.knowledgeCardId || draft.knowledgeCardId
      ? { knowledgeCardId: (matchedCard?.id ?? node.knowledgeCardId ?? draft.knowledgeCardId)! }
      : {}),
    title: (draft.title?.trim() || node.title).slice(0, 160),
    objective: objective.slice(0, 600),
    targetGap: (draft.targetGap?.trim() || defaultTargetGap).slice(0, 400),
    learnerLevel: draft.learnerLevel ?? inferLearnerLevel(session, node),
    suggestedRuntime,
    verificationGoal: verificationGoal.slice(0, 500),
    topicKeywords: extractTopicKeywords(node, matchedCard),
  }

  return NodeExperimentIntentSchema.parse(candidate)
}

export interface RoadmapGeneratorHost {
  sessionRow(learnerId: string, sessionId: string): Row
  getSession(learnerId: string, sessionId: string): AgentPlanningSession
  roadmapReadiness(learnerId: string, sessionId: string): PlanningReadiness
  currentAssessment(sessionId: string): Row | undefined
  currentBrief(sessionId: string): Row | undefined
  assessmentFrom(row: Row | undefined): DiagnosticAssessment | null
  requirementFrom(row: Row | undefined): RequirementBrief | null
  setStage(sessionId: string, stage: PlanningDiagnosticStage): void
}

export class PlanningRoadmapGenerator {
  private readonly knowledgeCards: KnowledgeCardRepository
  readonly streamHub = new RoadmapStreamHub()

  constructor(
    private readonly repository: ProductRepository,
    private readonly provider: PlanningProvider,
    private readonly contextCompiler: PlanningContextCompiler,
    private readonly practiceEnvironments: PracticeEnvironmentCatalog,
    private readonly host: RoadmapGeneratorHost,
  ) {
    this.knowledgeCards = new KnowledgeCardRepository(this.repository.db)
  }

  private get db(): Database.Database {
    return this.repository.db
  }

  private hasMysqlIntent(value: string): boolean {
    return /(mysql|MySQL|慢查询|慢查|explain|执行计划|联合索引|索引优化)/i.test(value)
  }

  private hasPythonListIntent(value: string): boolean {
    return /(python\s*list|python\s*列表|python.*列表|列表|list|切片|可变性)/i.test(value)
  }

  private searchCandidateKnowledgeCards(session: AgentPlanningSession, context: PlanningContextPacket | null): {
    cards: KnowledgeCard[]
    masteredDimensions: string[]
  } {
    const masteredDimensions = (session.profile?.dimensions ?? [])
      .filter((dim) => (dim.level === 'independent' || dim.level === 'advanced') && dim.confidence >= 0.75)
      .map((dim) => dim.key)

    const weakText = (session.profile?.dimensions ?? [])
      .filter((dim) => !masteredDimensions.includes(dim.key))
      .map((dim) => `${dim.key} ${dim.summary}`)
      .join(' ')
    const factsText = (context?.explicitFacts ?? []).map((fact) => fact.content).join(' ')
    const query = `${session.goal} ${weakText} ${factsText}`.slice(0, 300)

    try {
      const hits = this.knowledgeCards.search(query, { limit: 12 })
      const cards = hits.map((hit) => hit.card)
      return { cards, masteredDimensions }
    } catch {
      return { cards: [], masteredDimensions }
    }
  }

  private matchKnowledgeCardForNode(node: RoadmapNodeDraft, candidateCards: KnowledgeCard[]): KnowledgeCard | null {
    const explicitId = node.knowledgeCardId ?? node.experimentIntent?.knowledgeCardId
    if (explicitId) {
      const fromCandidates = candidateCards.find((card) => card.id === explicitId)
      if (fromCandidates) return fromCandidates
      try {
        const fromDb = this.knowledgeCards.getById(explicitId)
        if (fromDb) return fromDb
      } catch {
        /* ignore */
      }
    }
    const query = `${node.title} ${node.points.join(' ')} ${node.summary}`.slice(0, 160)
    try {
      const hits = this.knowledgeCards.search(query, { limit: 1 })
      if (hits[0] && hits[0].score >= 12) return hits[0].card
    } catch {
      /* ignore */
    }
    return null
  }

  private recommendedGym(session: AgentPlanningSession, context: PlanningContextPacket | null) {
    const facts = context?.explicitFacts ?? []
    const evidenceText = facts.map((item) => item.content).join(' ')
    const allText = `${session.goal} ${evidenceText}`
    const explicit = this.practiceEnvironments.recommend(allText)
    if (explicit) return explicit
    const backendGoal = /(后端|backend)/i.test(session.goal)
    const trustedBackendEvidence = facts.some(
      (item) =>
        item.sourceRefs.some((reference) => reference.startsWith('resume:')) &&
        /(后端|服务|接口|数据库|mysql|性能|系统|java|go|python)/i.test(item.content),
    )
    return backendGoal && trustedBackendEvidence ? this.practiceEnvironments.get('mysql.slow-query-index') : null
  }

  private addGymCandidate(plan: RoadmapPlan, session: AgentPlanningSession, context: PlanningContextPacket | null): RoadmapPlan {
    const capability = this.recommendedGym(session, context)
    if (!capability) return plan
    const nodes = [...plan.nodes]
    let gym = nodes.find((node) => node.caseIntent === capability.caseIntent) ?? null
    if (!gym) {
      const parent =
        nodes.find((node) => node.type === 'capability' && /(数据|性能|数据库|稳定|后端|data|performance)/i.test(`${node.key} ${node.title}`)) ??
        nodes.find((node) => node.type === 'capability')
      if (!parent) return plan
      gym = {
        key: capability.planningKey,
        parentKey: parent.key,
        type: capability.learningMode === 'lab' ? 'lab' : 'concept',
        title: capability.displayName,
        summary: capability.agentSummary,
        points: [capability.displayName],
        standard: '完成案例要求的观察、修改或验证。',
        minutes: 120,
        priority: 1,
        mode: capability.learningMode,
        capabilityKey: capability.capabilityKey,
        exerciseProfileKey: capability.exerciseProfileKey,
        caseIntent: capability.caseIntent,
        contextKeys:
          context?.explicitFacts
            .filter((item) => item.sourceRefs.some((reference) => reference.startsWith('resume:')) || item.key === 'goal')
            .slice(0, 4)
            .map((item) => item.key) ?? ['goal'],
      }
      nodes.push(gym)
    }
    const baseProposal = plan.executionProposal ?? {
      recommendedUnitKey: plan.unitKeys[0],
      options: [{ unitKey: plan.unitKeys[0], rationale: ['基于当前目标和已确认信息安排。'], orderedInitialUnitKeys: plan.unitKeys.slice(0, 4) }],
    }
    const alreadyOffered = baseProposal.options.some((option) => option.unitKey === gym!.key)
    const gymOption: ExecutionProposalOption = {
      unitKey: gym.key,
      rationale: ['目标与可信经历显示这里适合作为近期实践起点。', `该起点使用已注册的${capability.displayName}，并要求用真实执行结果验证。`],
      orderedInitialUnitKeys: [gym.key],
    }
    const options = alreadyOffered ? baseProposal.options : [...baseProposal.options.slice(0, 2), gymOption]
    const explicitMatch =
      this.practiceEnvironments.recommend(`${session.goal} ${(context?.explicitFacts ?? []).map((item) => item.content).join(' ')}`)?.planningKey ===
      capability.planningKey
    const executionProposal = { recommendedUnitKey: explicitMatch ? gym.key : baseProposal.recommendedUnitKey, options }
    if (!executionProposal.options.some((option) => option.unitKey === executionProposal.recommendedUnitKey)) {
      executionProposal.options.unshift(gymOption)
    }
    return { ...plan, nodes, unitKeys: [...new Set([...plan.unitKeys, gym.key])], executionProposal }
  }

  private localRoadmap(session: AgentPlanningSession, context: PlanningContextPacket | null, candidateCards: KnowledgeCard[]): RoadmapPlan {
    const allText = `${session.goal} ${context?.explicitFacts.map((item) => item.content).join(' ') ?? ''}`
    const mysql = this.hasMysqlIntent(allText) && this.practiceEnvironments.get('mysql.slow-query-index') != null
    const pythonList = this.hasPythonListIntent(allText) && this.practiceEnvironments.get('python.collections.list') != null
    const focus = context?.currentFocus || session.goal
    const nodes: RoadmapPlan['nodes'] = [
      {
        key: 'goal',
        parentKey: null,
        type: 'domain',
        title: session.goal.slice(0, 120),
        summary: '从当前目标出发组织后续能力与实践。',
        points: ['目标', '约束', '产出'],
        standard: '能够说明当前目标、现实约束和阶段性产出。',
        minutes: 60,
        priority: 1,
        mode: 'knowledge',
        capabilityKey: null,
        caseIntent: null,
        contextKeys: ['goal'],
      },
    ]
    if (mysql) {
      const card = candidateCards.find((item) => item.id === 'mysql.slow-query-explain') ?? candidateCards.find((item) => item.domain === 'mysql')
      nodes.push({
        key: 'mysql-performance',
        parentKey: 'goal',
        type: 'capability',
        title: '数据访问与性能',
        summary: focus.slice(0, 500),
        points: ['现象', '执行计划', '验证'],
        standard: '能从真实现象出发说明判断、尝试和验证。',
        minutes: 120,
        priority: 1,
        mode: 'knowledge',
        capabilityKey: null,
        caseIntent: null,
        contextKeys: [],
      })
      nodes.push({
        key: 'mysql-slow-query',
        parentKey: 'mysql-performance',
        type: 'lab',
        title: 'MySQL 慢查询与索引',
        summary: '通过真实实验观察慢查询，使用 EXPLAIN 和索引验证优化判断。',
        points: ['慢查询', 'EXPLAIN', '索引'],
        standard: '完成一次慢查询排查，并用实验结果验证优化判断。',
        minutes: 120,
        priority: 1,
        mode: 'lab',
        capabilityKey: 'mysql.slow-query',
        caseIntent: 'mysql.slow-query-index',
        knowledgeCardId: card?.id ?? null,
        contextKeys: [],
      })
      return { nodes, unitKeys: ['mysql-slow-query'], dependencies: [], executionProposal: null }
    }
    if (pythonList) {
      const card = candidateCards.find((item) => item.id === 'python.list-dict-complexity') ?? candidateCards.find((item) => item.domain === 'python')
      nodes.push({
        key: 'python-collections',
        parentKey: 'goal',
        type: 'capability',
        title: 'Python 容器与数据操作',
        summary: focus.slice(0, 500),
        points: ['创建', '索引', '切片', '可变性'],
        standard: '能在代码中正确创建、读取、切片和修改 list，并通过测试说明行为。',
        minutes: 90,
        priority: 1,
        mode: 'knowledge',
        capabilityKey: null,
        caseIntent: null,
        contextKeys: [],
      })
      nodes.push({
        key: 'python-list',
        parentKey: 'python-collections',
        type: 'concept',
        title: 'Python list：创建、索引、切片与可变性',
        summary: '通过一个可运行案例观察 list 的创建、索引、切片和原地修改。',
        points: ['创建', '索引', '切片', '可变性'],
        standard: '完成 Python list 工作区案例，并能解释测试结果。',
        minutes: 120,
        priority: 1,
        mode: 'workspace',
        capabilityKey: 'python.collections.list',
        caseIntent: 'python.collections.list',
        knowledgeCardId: card?.id ?? null,
        contextKeys: [],
      })
      return { nodes, unitKeys: ['python-list'], dependencies: [], executionProposal: null }
    }
    if (candidateCards.length > 0) {
      const topCards = candidateCards.slice(0, 3)
      nodes.push({
        key: 'hands-on-track',
        parentKey: 'goal',
        type: 'capability',
        title: '核心工程实操分支',
        summary: focus.slice(0, 500),
        points: topCards.map((card) => card.title.slice(0, 60)),
        standard: '基于权威知识卡完成可验证的终端实操排障任务。',
        minutes: 120,
        priority: 1,
        mode: 'knowledge',
        capabilityKey: null,
        caseIntent: null,
        contextKeys: [],
      })
      const unitKeys: string[] = []
      topCards.forEach((card, index) => {
        const key = card.id.replace(/[^a-z0-9-]+/g, '-').slice(0, 72)
        unitKeys.push(key)
        nodes.push({
          key,
          parentKey: 'hands-on-track',
          type: 'lab',
          title: card.title.slice(0, 120),
          summary: card.summary.slice(0, 500),
          points: card.keyConcepts.slice(0, 4),
          standard: card.typicalProblems[0]
            ? `在终端复现并解决「${card.typicalProblems[0].title}」，给出前后对比验证。`
            : '完成实操任务并验证关键观测结果。',
          minutes: 90,
          priority: index + 1,
          mode: 'lab',
          capabilityKey: null,
          caseIntent: null,
          knowledgeCardId: card.id,
          contextKeys: ['goal'],
        })
      })
      return { nodes, unitKeys, dependencies: [], executionProposal: null }
    }
    nodes.push({
      key: 'current-focus',
      parentKey: 'goal',
      type: 'concept',
      title: '当前重点',
      summary: focus.slice(0, 500),
      points: ['理解问题', '形成方法', '完成产出'],
      standard: '能围绕当前目标完成一个可回看的最小学习产出。',
      minutes: 120,
      priority: 1,
      mode: 'knowledge',
      capabilityKey: null,
      caseIntent: null,
      contextKeys: [],
    })
    return { nodes, unitKeys: ['current-focus'], dependencies: [], executionProposal: null }
  }

  private normalizeRoadmap(plan: RoadmapPlan, session: AgentPlanningSession, context: PlanningContextPacket | null): RoadmapPlan {
    const allText = `${session.goal} ${context?.explicitFacts.map((item) => item.content).join(' ') ?? ''} ${context?.recentMessages.map((item) => item.content).join(' ') ?? ''}`
    const mysql = this.hasMysqlIntent(allText)
    const pythonList = this.hasPythonListIntent(allText)
    const withGym = this.addGymCandidate(plan, session, context)
    const nodes = [...withGym.nodes]
    const keys = new Set<string>()
    for (const node of nodes) {
      if (keys.has(node.key)) throw new PlanningAgentError('roadmap_duplicate_node', `路线节点重复：${node.key}`, false)
      keys.add(node.key)
      if (node.parentKey === node.key || (node.parentKey && !keys.has(node.parentKey) && !nodes.some((candidate) => candidate.key === node.parentKey))) {
        throw new PlanningAgentError('roadmap_invalid_parent', `路线节点父级不存在：${node.parentKey ?? ''}`, false)
      }
    }
    if (!nodes.some((node) => node.parentKey === null)) throw new PlanningAgentError('roadmap_no_root', '路线没有根节点', false)
    if (mysql && this.practiceEnvironments.get('mysql.slow-query-index') && !nodes.some((node) => node.caseIntent === 'mysql.slow-query-index')) {
      throw new PlanningAgentError('roadmap_missing_capability', '上下文包含 MySQL 慢查询意图，但模型没有生成对应实验节点', true)
    }
    if (pythonList && this.practiceEnvironments.get('python.collections.list') && !nodes.some((node) => node.caseIntent === 'python.collections.list')) {
      throw new PlanningAgentError('roadmap_missing_capability', '上下文包含 Python list 意图，但模型没有生成对应工作区节点', true)
    }
    const invalidUnitKeys = withGym.unitKeys.filter((key) => {
      const node = nodes.find((candidate) => candidate.key === key)
      return !node || node.type === 'domain' || node.type === 'capability'
    })
    if (invalidUnitKeys.length > 0) {
      throw new PlanningAgentError('roadmap_unit_not_actionable', `路线单元必须指向具体学习节点：${invalidUnitKeys.join(', ')}`, true)
    }
    const unitKeys = [...new Set(withGym.unitKeys.filter((key) => nodes.some((node) => node.key === key)))]
    if (unitKeys.length === 0) throw new PlanningAgentError('roadmap_no_units', '路线没有可执行的学习单元', false)
    return {
      nodes: nodes.map((node) => {
        const capability = node.caseIntent
          ? this.practiceEnvironments.get(node.caseIntent)
          : node.capabilityKey
            ? this.practiceEnvironments.byCapability(node.capabilityKey)
            : null
        if (capability) {
          return {
            ...node,
            type: capability.learningMode === 'lab' ? ('lab' as const) : node.type,
            mode: capability.learningMode,
            capabilityKey: capability.capabilityKey,
            exerciseProfileKey: capability.exerciseProfileKey,
            caseIntent: capability.caseIntent,
          }
        }
        // Web v2: leaf nodes linked to KnowledgeCards or carrying experimentIntent stay actionable for M2 Env Builder
        if ((node.mode === 'lab' || node.mode === 'workspace') && !node.knowledgeCardId && !node.experimentIntent) {
          return { ...node, type: 'concept' as const, mode: 'knowledge' as const, capabilityKey: null, caseIntent: null }
        }
        return node
      }),
      unitKeys: [...new Set(unitKeys)],
      dependencies: withGym.dependencies.filter(
        (item) => nodes.some((node) => node.key === item.nodeKey) && nodes.some((node) => node.key === item.dependsOnKey),
      ),
      executionProposal: withGym.executionProposal,
    }
  }

  private generationCache(generationId: string, diagnostics: { phase?: RoadmapPhase; scopeKey?: string | null }): RoadmapGenerationCache {
    const cache: RoadmapGenerationCache = { units: {} }
    const rows = this.db
      .prepare("SELECT phase, scope_key, output_json FROM roadmap_generation_phase_attempts WHERE generation_run_id = ? AND status = 'succeeded' ORDER BY phase, scope_key, attempt_no DESC")
      .all(generationId) as Row[]
    const seen = new Set<string>()
    for (const row of rows) {
      const phase = text(row, 'phase') as RoadmapPhase
      const scope = nullable(row, 'scope_key')
      const key = `${phase}:${scope ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      const value = phaseResult(json(row.output_json, null))
      if (value == null) continue
      if (phase === 'domain' && scope == null) cache.domain = value
      else if (phase === 'module' && scope == null) cache.module = value
      else if (phase === 'unit' && scope != null) cache.units[scope] = value
      else if (phase === 'critic' && scope == null) cache.critic = value
    }
    if (!diagnostics.phase) return cache
    if (diagnostics.phase === 'domain') return { units: {} }
    if (diagnostics.phase === 'module') return { domain: cache.domain, units: {} }
    if (diagnostics.phase === 'unit' && diagnostics.scopeKey) delete cache.units[diagnostics.scopeKey]
    if (diagnostics.phase === 'critic') delete cache.critic
    return cache
  }

  async generateRoadmap(
    learnerId: string,
    sessionId: string,
    clientRequestId: string,
    replaceCurrent = false,
    requirePlanningReady = false,
  ): Promise<AgentRoadmapGeneration> {
    const session = this.host.sessionRow(learnerId, sessionId)
    if (requirePlanningReady) {
      const readiness = this.host.roadmapReadiness(learnerId, sessionId)
      if (!readiness.ready) {
        throw new LabError('planning_not_ready', '诊断与需求确认完成前不能生成路线', 409, false, {
          blockers: readiness.blockers,
          stage: readiness.stage,
        })
      }
    }
    const context = this.contextCompiler.current(learnerId, sessionId)
    const activePlan = this.repository.getActivePlan(learnerId)
    const assessment = this.host.currentAssessment(sessionId)
    const brief = this.host.currentBrief(sessionId)
    const inputFingerprint = fingerprint({
      generatorVersion: 'agent-roadmap-v2',
      sessionId,
      contextSnapshotId: context?.snapshotId ?? null,
      assessmentId: assessment ? text(assessment, 'id') : null,
      requirementBriefId: brief && text(brief, 'status') === 'confirmed' ? text(brief, 'id') : null,
      messages: this.host.getSession(learnerId, sessionId).messages.map((item) => [item.role, item.content]),
      profile: session.profile_snapshot_id,
      replaceCurrent,
      activeRoadmapId: replaceCurrent ? activePlan?.roadmapId ?? null : null,
    })
    const existing = this.db
      .prepare('SELECT * FROM roadmap_generation_runs WHERE learner_id = ? AND (client_request_id = ? OR input_fingerprint = ?) ORDER BY created_at DESC LIMIT 1')
      .get(learnerId, clientRequestId, inputFingerprint) as Row | undefined
    if (existing) return generationFrom(existing)!
    const running = this.db
      .prepare("SELECT * FROM roadmap_generation_runs WHERE learner_id = ? AND planning_session_id = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1")
      .get(learnerId, sessionId) as Row | undefined
    if (running) return generationFrom(running)!
    const id = randomUUID()
    const now = new Date().toISOString()
    try {
      const created = this.db.transaction(() => {
        const claimed = this.db
          .prepare("UPDATE planning_sessions SET agent_status = 'generating', updated_at = ? WHERE id = ? AND learner_id = ? AND mode = 'agent' AND agent_status NOT IN ('running', 'generating')")
          .run(now, sessionId, learnerId)
        if (claimed.changes === 0) return false
        this.db
          .prepare(
            "INSERT INTO roadmap_generation_runs(id, learner_id, planning_session_id, input_fingerprint, client_request_id, phase, status, attempt_count, diagnostics_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'domain', 'queued', 0, ?, ?, ?)",
          )
          .run(
            id,
            learnerId,
            sessionId,
            inputFingerprint,
            clientRequestId,
            JSON.stringify(replaceCurrent ? { replaceCurrent: true, targetPlanId: activePlan?.id ?? null, targetRoadmapId: activePlan?.roadmapId ?? null } : {}),
            now,
            now,
          )
        return true
      })()
      if (!created) {
        const concurrent = this.db
          .prepare("SELECT * FROM roadmap_generation_runs WHERE learner_id = ? AND planning_session_id = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1")
          .get(learnerId, sessionId) as Row | undefined
        if (concurrent) return generationFrom(concurrent)!
        throw new LabError('planning_busy', '当前规划会话正在处理上一条消息，请稍后重试', 409, true)
      }
    } catch (error) {
      const concurrent = this.db
        .prepare('SELECT * FROM roadmap_generation_runs WHERE learner_id = ? AND (client_request_id = ? OR input_fingerprint = ?) ORDER BY created_at DESC LIMIT 1')
        .get(learnerId, clientRequestId, inputFingerprint) as Row | undefined
      if (concurrent) return generationFrom(concurrent)!
      throw error
    }
    if (requirePlanningReady) this.host.setStage(sessionId, 'generating')
    void this.buildRoadmap(learnerId, sessionId, id, inputFingerprint).catch((error) =>
      console.error('[zhixing-planning] roadmap_worker_unhandled', { generationId: id, sessionId, error: error instanceof Error ? error.message : String(error) }),
    )
    return generationFrom(this.db.prepare('SELECT * FROM roadmap_generation_runs WHERE id = ?').get(id) as Row)!
  }

  async repairCurrentRoadmap(learnerId: string, sessionId: string, clientRequestId: string): Promise<AgentRoadmapGeneration> {
    const plan = this.repository.getActivePlan(learnerId)
    if (!plan?.roadmapId) throw new LabError('roadmap_not_found', '当前 learner 没有可替换的 Agent 路线', 404)
    this.host.sessionRow(learnerId, sessionId)
    const roadmap = this.db
      .prepare("SELECT id, input_snapshot_json FROM learning_roadmaps WHERE id = ? AND learner_id = ? AND status = 'active' AND template_key = 'agent-roadmap-v2'")
      .get(plan.roadmapId, learnerId) as Row | undefined
    const roadmapInput = json<{ sessionId?: string }>(roadmap?.input_snapshot_json, {})
    if (!roadmap || roadmapInput.sessionId !== sessionId) {
      throw new LabError('roadmap_replace_session_mismatch', '规划会话不属于当前 Agent 路线，不能直接替换', 409)
    }
    const referenced = this.db
      .prepare('SELECT 1 FROM plan_units u INNER JOIN practice_runs p ON p.plan_unit_id = u.id WHERE u.plan_id = ? LIMIT 1')
      .get(plan.id)
    if (referenced) throw new LabError('roadmap_replace_has_practice', '当前计划已经存在实践记录，不能直接替换路线', 409)
    const generation = await this.generateRoadmap(learnerId, sessionId, clientRequestId, true)
    const row = this.db.prepare('SELECT client_request_id FROM roadmap_generation_runs WHERE id = ? AND learner_id = ?').get(generation.id, learnerId) as
      | Row
      | undefined
    if (['failed', 'interrupted'].includes(generation.status) && (row ? text(row, 'client_request_id') : null) !== clientRequestId) {
      return this.retryRoadmap(learnerId, generation.id, { replaceCurrent: true, targetPlanId: plan.id, targetRoadmapId: plan.roadmapId })
    }
    return generation
  }

  getRoadmapGeneration(learnerId: string, id: string): AgentRoadmapGeneration {
    const row = this.db.prepare('SELECT * FROM roadmap_generation_runs WHERE id = ? AND learner_id = ?').get(id, learnerId) as Row | undefined
    if (!row) throw new LabError('roadmap_generation_not_found', '路线生成任务不存在', 404)
    return generationFrom(row)!
  }

  async retryRoadmap(
    learnerId: string,
    id: string,
    replacementTarget?: { replaceCurrent: boolean; targetPlanId: string; targetRoadmapId: string },
  ): Promise<AgentRoadmapGeneration> {
    const row = this.db.prepare('SELECT * FROM roadmap_generation_runs WHERE id = ? AND learner_id = ?').get(id, learnerId) as Row | undefined
    if (!row) throw new LabError('roadmap_generation_not_found', '路线生成任务不存在', 404)
    if (!['failed', 'interrupted'].includes(text(row, 'status'))) {
      if (['queued', 'running'].includes(text(row, 'status'))) return generationFrom(row)!
      throw new LabError('invalid_request', '只有失败或中断的路线任务可以重试', 409)
    }
    const sessionId = text(row, 'planning_session_id')
    const now = new Date().toISOString()
    const previousDiagnostics = json<{ replaceCurrent?: boolean; targetPlanId?: string | null; targetRoadmapId?: string | null }>(row.diagnostics_json, {})
    const target = replacementTarget ?? {
      replaceCurrent: previousDiagnostics.replaceCurrent ?? false,
      targetPlanId: previousDiagnostics.targetPlanId ?? null,
      targetRoadmapId: previousDiagnostics.targetRoadmapId ?? null,
    }
    const claimed = this.db.transaction(() => {
      const updated = this.db
        .prepare(
          "UPDATE roadmap_generation_runs SET status = 'queued', phase = 'domain', failure_code = NULL, failure_message = NULL, diagnostics_json = ?, completed_at = NULL, updated_at = ? WHERE id = ? AND learner_id = ? AND status IN ('failed', 'interrupted')",
        )
        .run(
          JSON.stringify({
            replaceCurrent: target.replaceCurrent,
            targetPlanId: target.targetPlanId,
            targetRoadmapId: target.targetRoadmapId,
            retryOf: id,
          }),
          now,
          id,
          learnerId,
        )
      if (updated.changes === 0) return false
      const sessionUpdated = this.db
        .prepare("UPDATE planning_sessions SET agent_status = 'generating', updated_at = ? WHERE id = ? AND learner_id = ? AND mode = 'agent' AND agent_status <> 'running'")
        .run(now, sessionId, learnerId)
      if (sessionUpdated.changes === 0) throw new LabError('planning_busy', '当前规划会话正在处理上一条消息，请稍后重试', 409, true)
      return true
    })()
    if (claimed) {
      void this.buildRoadmap(learnerId, sessionId, id, text(row, 'input_fingerprint')).catch((error) =>
        console.error('[zhixing-planning] roadmap_worker_unhandled', { generationId: id, sessionId, error: error instanceof Error ? error.message : String(error) }),
      )
    }
    return this.getRoadmapGeneration(learnerId, id)
  }

  recoverRoadmapGenerations(): void {
    const now = new Date().toISOString()
    const interrupted = this.db.prepare("SELECT id, planning_session_id FROM roadmap_generation_runs WHERE status IN ('queued', 'running')").all() as Row[]
    if (interrupted.length === 0) return
    this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE roadmap_generation_runs SET status = 'interrupted', phase = 'failed', failure_code = 'worker_interrupted', failure_message = '服务重启，中断了上一次路线生成，请重试', diagnostics_json = ?, updated_at = ?, completed_at = ? WHERE status IN ('queued', 'running')",
        )
        .run(JSON.stringify({ reason: 'process_restart' }), now, now)
      const updateSession = this.db.prepare("UPDATE planning_sessions SET agent_status = 'failed', updated_at = ? WHERE id = ? AND agent_status = 'generating'")
      for (const row of interrupted) updateSession.run(now, text(row, 'planning_session_id'))
    })()
    console.warn('[zhixing-planning] roadmap_workers_interrupted', { count: interrupted.length })
  }

  private emitBranchArtifact(generationId: string, event: RoadmapPhaseEvent): void {
    if (event.status !== 'succeeded' || event.output == null) return
    const result = phaseResult(event.output)
    if (!result || typeof result !== 'object') return
    const record = result as Record<string, unknown>
    if (event.phase === 'domain' && Array.isArray(record.domains)) {
      this.streamHub.emit(generationId, 'artifact', {
        kind: 'roadmap_branch',
        data: { phase: 'domain', nodes: record.domains },
      })
    } else if (event.phase === 'module' && Array.isArray(record.modules)) {
      this.streamHub.emit(generationId, 'artifact', {
        kind: 'roadmap_branch',
        data: { phase: 'module', nodes: record.modules },
      })
    } else if (event.phase === 'unit' && Array.isArray(record.units)) {
      this.streamHub.emit(generationId, 'artifact', {
        kind: 'roadmap_branch',
        data: { phase: 'unit', scopeKey: event.scopeKey ?? null, nodes: record.units },
      })
    }
  }

  private async buildRoadmap(learnerId: string, sessionId: string, generationId: string, inputFingerprint: string): Promise<void> {
    const now = new Date().toISOString()
    const claimed = this.db
      .prepare("UPDATE roadmap_generation_runs SET status = 'running', phase = 'domain', attempt_count = attempt_count + 1, updated_at = ? WHERE id = ? AND status = 'queued'")
      .run(now, generationId)
    if (claimed.changes === 0) return
    const attemptRow = this.db.prepare('SELECT attempt_count FROM roadmap_generation_runs WHERE id = ?').get(generationId) as Row
    const attemptCount = number(attemptRow, 'attempt_count')
    const startedAt = Date.now()
    let currentPhase: RoadmapPhase | null = null
    let currentScope: string | null = null
    const phaseAttempts = new Map<string, number>()

    const phaseProgress: Record<RoadmapPhase, { label: string; progress: number }> = {
      domain: { label: '规划核心能力域', progress: 0.2 },
      module: { label: '拆分能力分支', progress: 0.45 },
      unit: { label: '并发生成实验节点', progress: 0.75 },
      critic: { label: '校验路线与实验意图', progress: 0.92 },
    }

    const recordPhase = (event: RoadmapPhaseEvent) => {
      const timestamp = new Date().toISOString()
      const scope = event.scopeKey ?? null
      const attemptKey = `${event.phase}:${scope ?? ''}`
      if (event.status === 'started') {
        const previous = this.db
          .prepare('SELECT COALESCE(MAX(attempt_no), 0) AS attempt_no FROM roadmap_generation_phase_attempts WHERE generation_run_id = ? AND phase = ? AND scope_key IS ?')
          .get(generationId, event.phase, scope) as Row
        const attemptNo = number(previous, 'attempt_no') + 1
        phaseAttempts.set(attemptKey, attemptNo)
        this.db
          .prepare(
            "INSERT INTO roadmap_generation_phase_attempts(id, generation_run_id, phase, scope_key, attempt_no, status, input_fingerprint, output_json, validation_issues_json, provider, model, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'running', ?, '{}', '[]', ?, ?, ?, ?, ?)",
          )
          .run(
            randomUUID(),
            generationId,
            event.phase,
            scope,
            attemptNo,
            fingerprint({ inputFingerprint, phase: event.phase, scopeKey: scope }),
            this.provider.providerName,
            this.provider.modelName,
            timestamp,
            timestamp,
            timestamp,
          )
        this.db
          .prepare(
            "INSERT INTO roadmap_generation_steps(id, generation_run_id, phase, input_fingerprint, status, output_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'running', '{}', ?, ?) ON CONFLICT(generation_run_id, phase) DO UPDATE SET status = 'running', input_fingerprint = excluded.input_fingerprint, output_json = '{}', failure_message = NULL, updated_at = excluded.updated_at",
          )
          .run(randomUUID(), generationId, event.phase, fingerprint({ inputFingerprint, phase: event.phase, scopeKey: scope, attemptCount }), timestamp, timestamp)
        this.db
          .prepare("UPDATE roadmap_generation_runs SET phase = ?, scope_key = ?, updated_at = ? WHERE id = ? AND status = 'running' AND attempt_count = ?")
          .run(event.phase, scope, timestamp, generationId, attemptCount)
        currentPhase = event.phase
        currentScope = scope
        const meta = phaseProgress[event.phase]
        this.streamHub.emit(generationId, 'phase', {
          phase: event.phase,
          label: scope ? `${meta.label}（${scope}）` : meta.label,
          progress: meta.progress,
          ...(scope ? { scopeKey: scope } : {}),
        })
      } else {
        const attemptNo = phaseAttempts.get(attemptKey)
        if (attemptNo != null) {
          this.db
            .prepare(
              "UPDATE roadmap_generation_phase_attempts SET status = ?, output_json = ?, latency_ms = ?, completed_at = ?, updated_at = ? WHERE generation_run_id = ? AND phase = ? AND scope_key IS ? AND attempt_no = ? AND status = 'running'",
            )
            .run(
              event.status === 'succeeded' ? 'succeeded' : 'failed',
              JSON.stringify(event.output ?? {}),
              Date.now() - startedAt,
              timestamp,
              timestamp,
              generationId,
              event.phase,
              scope,
              attemptNo,
            )
        }
        this.db
          .prepare('UPDATE roadmap_generation_steps SET status = ?, output_json = ?, updated_at = ? WHERE generation_run_id = ? AND phase = ?')
          .run(event.status, JSON.stringify(event.output ?? {}), timestamp, generationId, event.phase)
        this.emitBranchArtifact(generationId, event)
      }
    }

    try {
      const session = this.host.getSession(learnerId, sessionId)
      const context = this.contextCompiler.current(learnerId, sessionId)
      const generationRow = this.db.prepare('SELECT diagnostics_json FROM roadmap_generation_runs WHERE id = ?').get(generationId) as Row | undefined
      const generationConfig = json<{ replaceCurrent?: boolean; targetPlanId?: string | null; targetRoadmapId?: string | null; phase?: RoadmapPhase; scopeKey?: string | null }>(
        generationRow?.diagnostics_json,
        {},
      )
      const cached = this.generationCache(generationId, generationConfig)
      const assessment = this.host.assessmentFrom(this.host.currentAssessment(sessionId))
      const requirementBrief = this.host.requirementFrom(this.host.currentBrief(sessionId))
      const planningEvidence = {
        assessment: assessment?.evaluation ?? null,
        requirementBrief: requirementBrief?.status === 'confirmed' ? requirementBrief.content : null,
      }

      // Query authoritative KnowledgeCardRepository (built in A2)
      const { cards: candidateCards, masteredDimensions } = this.searchCandidateKnowledgeCards(session, context)
      this.streamHub.emit(generationId, 'tool', {
        tool: 'search_knowledge_cards',
        summary: candidateCards.length > 0 ? `已从权威知识卡库命中 ${candidateCards.length} 张候选知识卡` : '知识卡库暂未命中对应卡片，按目标与画像规划',
        cardCount: candidateCards.length,
      })

      let generated: RoadmapPlan
      if (this.provider.generateRoadmap) {
        generated = await this.provider.generateRoadmap({
          goal: session.goal,
          messages: session.messages,
          context,
          planningEvidence,
          knowledgeCards: candidateCards,
          masteredDimensions,
          cached,
          onPhase: recordPhase,
          practiceEnvironments: this.practiceEnvironments.agentContext(),
        })
      } else {
        for (const phase of ['domain', 'module', 'unit', 'critic'] as const) {
          recordPhase({ phase, status: 'started' })
          recordPhase({ phase, status: 'succeeded', output: {} })
        }
        generated = this.localRoadmap(session, context, candidateCards)
        this.streamHub.emit(generationId, 'artifact', {
          kind: 'roadmap_branch',
          data: { phase: 'unit', nodes: generated.nodes.filter((n) => n.type !== 'domain' && n.type !== 'capability') },
        })
      }

      const plan = this.normalizeRoadmap(generated, session, context)
      const roadmapId = randomUUID()
      const generatedAt = new Date().toISOString()
      const tx = this.db.transaction(() => {
        this.db
          .prepare(
            "INSERT INTO learning_roadmaps(id, learner_id, template_key, goal, status, revision, input_snapshot_json, execution_proposal_json, based_on_roadmap_id, created_at, updated_at) VALUES (?, ?, 'agent-roadmap-v2', ?, 'draft', 1, ?, ?, ?, ?, ?)",
          )
          .run(
            roadmapId,
            learnerId,
            session.goal,
            JSON.stringify({
              sessionId,
              profileSnapshotId: session.profile?.id ?? null,
              contextSnapshotId: context?.snapshotId ?? null,
              assessmentId: assessment?.id ?? null,
              requirementBriefId: requirementBrief?.status === 'confirmed' ? requirementBrief.id : null,
              mode: 'agent',
              generatorVersion: 'agent-roadmap-v2',
              inputFingerprint,
              unitKeys: plan.unitKeys,
              knowledgeCardIds: candidateCards.map((card) => card.id),
            }),
            JSON.stringify(plan.executionProposal),
            generationConfig.replaceCurrent ? generationConfig.targetRoadmapId ?? null : null,
            generatedAt,
            generatedAt,
          )
        const ids = new Map<string, string>()
        const remaining = new Map(plan.nodes.map((node, index) => [node.key, { node, index }]))
        const ordered: Array<{ node: RoadmapPlan['nodes'][number]; index: number }> = []
        while (remaining.size > 0) {
          const next = [...remaining.values()].find(({ node }) => node.parentKey === null || ids.has(node.parentKey))
          if (!next) throw new PlanningAgentError('roadmap_cycle', '路线节点存在循环依赖', false)
          ordered.push(next)
          ids.set(next.node.key, randomUUID())
          remaining.delete(next.node.key)
        }
        const insertNode = this.db.prepare(
          'INSERT INTO roadmap_nodes(id, roadmap_id, parent_id, node_key, node_type, title, summary, knowledge_card_json, completion_standard, estimated_minutes, priority, position, learning_mode, capability_key, exercise_profile_key, case_id, experiment_intent_json, knowledge_card_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)',
        )
        const activeKeys = new Set(plan.unitKeys)
        for (const item of ordered) {
          const node = item.node
          const nodeId = ids.get(node.key)!
          const parent = node.parentKey ? ids.get(node.parentKey) ?? null : null
          const capability = node.caseIntent
            ? this.practiceEnvironments.get(node.caseIntent)
            : node.capabilityKey
              ? this.practiceEnvironments.byCapability(node.capabilityKey)
              : null
          const mode = capability?.learningMode ?? node.mode
          const capabilityKey = capability?.capabilityKey ?? node.capabilityKey ?? null
          const exerciseProfileKey = capability?.exerciseProfileKey ?? node.exerciseProfileKey ?? null
          if (capability) activeKeys.add(node.key)

          const isLeaf = node.type === 'concept' || node.type === 'lab' || node.type === 'project'
          const matchedCard = isLeaf ? this.matchKnowledgeCardForNode(node, candidateCards) : null
          const experimentIntent = isLeaf
            ? buildNodeExperimentIntent({ nodeId, node, session, matchedCard })
            : null
          const linkedCardId = experimentIntent?.knowledgeCardId ?? matchedCard?.id ?? node.knowledgeCardId ?? null

          insertNode.run(
            nodeId,
            roadmapId,
            parent,
            node.key,
            node.type,
            node.title,
            node.summary,
            JSON.stringify({
              keyPoints: node.points,
              contextKeys: node.contextKeys,
              caseIntent: capability?.caseIntent ?? node.caseIntent,
              ...(linkedCardId ? { knowledgeCardId: linkedCardId } : {}),
              ...(experimentIntent ? { experimentIntent } : {}),
            }),
            node.standard,
            node.minutes,
            node.priority,
            item.index + 1,
            mode,
            capabilityKey,
            exerciseProfileKey,
            experimentIntent ? JSON.stringify(experimentIntent) : null,
            linkedCardId,
            generatedAt,
          )
        }
        const insertProgress = this.db.prepare(
          "INSERT INTO roadmap_node_progress(roadmap_id, node_id, status, source, completed_at, verified_at, revision, updated_at) VALUES (?, ?, ?, 'agent', NULL, NULL, 1, ?)",
        )
        for (const item of ordered) {
          let available = item.node.parentKey === null || activeKeys.has(item.node.key)
          let parent = item.node.parentKey
          while (parent) {
            if (activeKeys.has(parent)) available = true
            parent = plan.nodes.find((node) => node.key === parent)?.parentKey ?? null
          }
          insertProgress.run(roadmapId, ids.get(item.node.key), available ? 'available' : 'locked', generatedAt)
        }
        const insertDependency = this.db.prepare('INSERT OR IGNORE INTO roadmap_node_dependencies(roadmap_id, node_id, depends_on_node_id) VALUES (?, ?, ?)')
        for (const dependency of plan.dependencies) {
          if (ids.has(dependency.nodeKey) && ids.has(dependency.dependsOnKey)) {
            insertDependency.run(roadmapId, ids.get(dependency.nodeKey), ids.get(dependency.dependsOnKey))
          }
        }
        const insertEvidence = this.db.prepare(
          'INSERT OR IGNORE INTO roadmap_node_evidence(id, roadmap_id, node_id, source_type, source_id, excerpt, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        for (const item of ordered) {
          const contextKeys = new Set(item.node.contextKeys)
          if (item.node.key === 'goal') contextKeys.add('goal')
          const evidence = (context?.explicitFacts ?? []).filter((fact) => contextKeys.has(fact.key))
          evidence.forEach((fact, position) => {
            insertEvidence.run(randomUUID(), roadmapId, ids.get(item.node.key), 'planning_context', fact.id, fact.content.slice(0, 2000), position + 1, generatedAt)
          })
        }
        if (generationConfig.replaceCurrent) {
          const targetPlanId = generationConfig.targetPlanId
          const targetRoadmapId = generationConfig.targetRoadmapId
          const current =
            targetPlanId && targetRoadmapId
              ? (this.db.prepare("SELECT id, roadmap_id FROM learning_plans WHERE id = ? AND learner_id = ? AND status = 'active'").get(targetPlanId, learnerId) as
                  | Row
                  | undefined)
              : undefined
          if (!current || text(current, 'roadmap_id') !== targetRoadmapId) {
            throw new PlanningAgentError('roadmap_replace_target_changed', '当前路线在生成期间已经发生变化，请重新执行修复', true)
          }
          this.db.prepare("UPDATE learning_roadmaps SET status = 'archived', updated_at = ? WHERE id = ? AND learner_id = ? AND status = 'active'").run(generatedAt, targetRoadmapId, learnerId)
          this.db.prepare("UPDATE learning_roadmaps SET status = 'active', updated_at = ? WHERE id = ? AND learner_id = ? AND status = 'draft'").run(generatedAt, roadmapId, learnerId)
          this.db.prepare("UPDATE learning_plans SET roadmap_id = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND learner_id = ? AND status = 'active'").run(roadmapId, generatedAt, targetPlanId, learnerId)
          this.db.prepare('UPDATE plan_start_decisions SET plan_unit_id = NULL WHERE plan_id = ? AND plan_unit_id NOT IN (SELECT DISTINCT plan_unit_id FROM practice_runs WHERE plan_unit_id IS NOT NULL)').run(targetPlanId)
          this.db.prepare('DELETE FROM plan_units WHERE plan_id = ? AND id NOT IN (SELECT DISTINCT plan_unit_id FROM practice_runs WHERE plan_unit_id IS NOT NULL)').run(targetPlanId)
          const insertReplacementUnit = this.db.prepare(
            "INSERT INTO plan_units(id, plan_id, roadmap_node_id, position, title, objective, case_id, exercise_profile_key, status, availability, learning_mode, estimated_minutes, rationale, completed_at, source_refs_json) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, '[]')",
          )
          const selectedReplacementNodes = plan.unitKeys
            .map((key) => ordered.find((item) => item.node.key === key)?.node)
            .filter((node): node is RoadmapPlan['nodes'][number] => Boolean(node))
          selectedReplacementNodes.forEach((node, index) =>
            insertReplacementUnit.run(
              randomUUID(),
              targetPlanId,
              ids.get(node.key),
              index + 1,
              node.title,
              node.summary,
              node.exerciseProfileKey ?? (node.caseIntent ? this.practiceEnvironments.get(node.caseIntent)?.exerciseProfileKey ?? null : null),
              index === 0 ? 'current' : 'upcoming',
              'available',
              node.mode,
              node.minutes,
              '根据完整路线树自动切出的当前学习单元。',
            ),
          )
          this.db
            .prepare("INSERT INTO roadmap_events(id, learner_id, roadmap_id, node_id, type, payload_json, created_at) VALUES (?, ?, ?, NULL, 'roadmap_replaced', ?, ?)")
            .run(randomUUID(), learnerId, roadmapId, JSON.stringify({ previousRoadmapId: targetRoadmapId, planId: targetPlanId, generationId }), generatedAt)
          this.db
            .prepare("INSERT INTO plan_events(id, learner_id, plan_id, plan_unit_id, practice_run_id, type, payload_json, created_at) VALUES (?, ?, ?, NULL, NULL, 'plan_replanned', ?, ?)")
            .run(randomUUID(), learnerId, targetPlanId, JSON.stringify({ previousRoadmapId: targetRoadmapId, roadmapId, generationId }), generatedAt)
          this.db
            .prepare("UPDATE planning_sessions SET status = 'confirmed', agent_status = 'confirmed', stage = 'confirmed', updated_at = ? WHERE id = ? AND learner_id = ?")
            .run(generatedAt, sessionId, learnerId)
        } else {
          this.db
            .prepare("UPDATE planning_sessions SET status = 'proposed', agent_status = 'ready', stage = 'proposed', updated_at = ? WHERE id = ? AND learner_id = ?")
            .run(generatedAt, sessionId, learnerId)
        }
        this.db
          .prepare(
            "UPDATE roadmap_generation_runs SET status = 'succeeded', phase = 'completed', roadmap_id = ?, input_snapshot_json = ?, diagnostics_json = ?, updated_at = ?, completed_at = ? WHERE id = ? AND status = 'running' AND attempt_count = ?",
          )
          .run(
            roadmapId,
            JSON.stringify({ sessionId, unitKeys: plan.unitKeys }),
            JSON.stringify({
              provider: this.provider.providerName,
              model: this.provider.modelName,
              phase: currentPhase,
              attemptCount,
              elapsedMs: Date.now() - startedAt,
              nodeCount: plan.nodes.length,
              unitCount: plan.unitKeys.length,
            }),
            generatedAt,
            generatedAt,
            generationId,
            attemptCount,
          )
      })
      tx()
      this.streamHub.emit(generationId, 'completed', {
        generationId,
        roadmapId,
        nodeCount: plan.nodes.length,
        unitKeys: plan.unitKeys,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '路线生成失败'
      const code = error instanceof PlanningAgentError ? error.code : 'roadmap_generation_failed'
      const retryable = error instanceof PlanningAgentError ? error.retryable : true
      const details = error instanceof PlanningAgentError ? error.details : {}
      const outputHashes = [details.initialOutput, details.repairedOutput]
        .filter((value): value is string => typeof value === 'string')
        .map((value) => fingerprint(value))
      const runConfig = json<{ replaceCurrent?: boolean; targetPlanId?: string | null; targetRoadmapId?: string | null }>(
        (this.db.prepare('SELECT diagnostics_json FROM roadmap_generation_runs WHERE id = ?').get(generationId) as Row | undefined)?.diagnostics_json,
        {},
      )
      const diagnostics = {
        replaceCurrent: runConfig.replaceCurrent ?? false,
        targetPlanId: runConfig.targetPlanId ?? null,
        targetRoadmapId: runConfig.targetRoadmapId ?? null,
        generationId,
        sessionId,
        provider: this.provider.providerName,
        model: this.provider.modelName,
        phase: currentPhase ?? 'domain',
        scopeKey: currentScope,
        attemptCount,
        elapsedMs: Date.now() - startedAt,
        code,
        message,
        responseHashes: outputHashes,
        details,
        failedAt: new Date().toISOString(),
      }
      const failedAt = new Date().toISOString()
      this.db.transaction(() => {
        this.db
          .prepare(
            "UPDATE roadmap_generation_steps SET status = 'failed', failure_message = ?, output_json = CASE WHEN ? = '{}' THEN output_json ELSE ? END, updated_at = ? WHERE generation_run_id = ? AND phase = ?",
          )
          .run(message, JSON.stringify(details), JSON.stringify(details), failedAt, generationId, currentPhase ?? 'domain')
        this.db
          .prepare(
            "UPDATE roadmap_generation_runs SET status = 'failed', phase = 'failed', failure_code = ?, failure_message = ?, diagnostics_json = ?, updated_at = ?, completed_at = ? WHERE id = ? AND status = 'running' AND attempt_count = ?",
          )
          .run(code, message, JSON.stringify(diagnostics), failedAt, failedAt, generationId, attemptCount)
        this.db
          .prepare(
            "UPDATE planning_sessions SET agent_status = 'failed', stage = CASE WHEN stage = 'generating' THEN 'ready' ELSE stage END, updated_at = ? WHERE id = ? AND learner_id = ? AND agent_status = 'generating'",
          )
          .run(failedAt, sessionId, learnerId)
      })()
      this.streamHub.emit(generationId, 'failed', { code, message, retryable })
      console.warn('[zhixing-planning] roadmap_generation_failed', {
        generationId,
        sessionId,
        phase: currentPhase ?? 'domain',
        attemptCount,
        code,
        message,
        validationIssues: (details.validationIssues as unknown[]) ?? (details.repairIssues as unknown[]) ?? [],
      })
    }
  }
}
