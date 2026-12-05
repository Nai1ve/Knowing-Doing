import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { z } from 'zod'
import { LabError } from './errors.js'
import { ProductRepository } from './product-repository.js'
import type { LabConfig } from './config.js'
import type { LearningPlan } from './product-types.js'
import { PlanningContextCompiler, type PlanningContextPacket } from './planning-context.js'
import { ZhihuOpenApiClient } from './zhihu-openapi.js'
import { PracticeEnvironmentCatalog, type AgentPracticeEnvironment } from './practice-environment-catalog.js'
import { HttpModelClient, loadModelGatewayConfig, ModelClientError, parseJsonCandidate, type ModelClient } from './llm/index.js'
import {
  AssessmentEvaluationSchema,
  buildAssessmentSchema,
  CriticReviewSchema,
  DomainPhaseSchema,
  fingerprint,
  generationFrom,
  json,
  ModulePhaseSchema,
  nullable,
  number,
  phaseResult,
  PlanAdjustmentProposalSchema,
  PlanningAgentError,
  ProfileDeltaSchema,
  RequirementBriefSchema,
  RoadmapPlanSchema,
  stripThinking,
  text,
  UnitPhaseSchema,
  type AgentPlanAdjustment,
  type AgentPlanningMessage,
  type AgentPlanningSession,
  type AgentPlanningState,
  type AgentPlanningTopic,
  type AgentProfile,
  type AgentRoadmapGeneration,
  type AssessmentContentGenerationInput,
  type AssessmentDimensionGenerationInput,
  type AssessmentDraft,
  type AssessmentDraftQuestion,
  type AssessmentMode,
  type DiagnosticAssessment,
  type DomainPhase,
  type ExecutionProposal,
  type ModulePhase,
  type NodeExperimentIntent,
  type PhasedPlanningStatus,
  type PlanAdjustmentProposal,
  type PlanningDiagnosticStage,
  type PlanningProgress,
  type PlanningProvider,
  type PlanningReadiness,
  type PlanningStreamEvent,
  type ProfileDelta,
  type RequirementBrief,
  type ResumeFactCard,
  type RoadmapGenerationProviderInput,
  type RoadmapPhase,
  type RoadmapPhaseCallback,
  type RoadmapPlan,
  type Row,
  type SendEvent,
  type UnitPhase,
  type ValidationIssue,
} from './planning/schemas.js'
import { extractResumeFactCard, PlanningDialogueService } from './planning/dialogue-service.js'
import { PlanningAssessmentService } from './planning/assessment-service.js'
import {
  buildNodeExperimentIntent,
  PlanningRoadmapGenerator,
  runWithConcurrency,
  type RoadmapStreamBroadcast,
} from './planning/roadmap-generator.js'
import { PlanAdjustmentService } from './planning/plan-adjustment.js'

export {
  buildNodeExperimentIntent,
  extractResumeFactCard,
  PlanningAgentError,
  runWithConcurrency,
  type AgentPlanAdjustment,
  type AgentPlanningMessage,
  type AgentPlanningSession,
  type AgentPlanningState,
  type AgentPlanningTopic,
  type AgentProfile,
  type AgentRoadmapGeneration,
  type AssessmentContentGenerationInput,
  type AssessmentDimensionGenerationInput,
  type AssessmentMode,
  type DiagnosticAssessment,
  type NodeExperimentIntent,
  type PhasedPlanningStatus,
  type PlanAdjustmentProposal,
  type PlanningDiagnosticStage,
  type PlanningProgress,
  type PlanningProvider,
  type PlanningReadiness,
  type PlanningStreamEvent,
  type ProfileDelta,
  type RequirementBrief,
  type ResumeFactCard,
  type RoadmapStreamBroadcast,
}

const DEFAULT_UNIT_CONCURRENCY = 3

function toPlanningError(error: unknown, fallbackCode = 'model_request_failed', fallbackMessage = '规划模型请求失败'): PlanningAgentError {
  if (error instanceof PlanningAgentError) return error
  if (error instanceof ModelClientError) {
    return new PlanningAgentError(error.code, error.message, error.retryable, error.details ?? {})
  }
  return new PlanningAgentError(fallbackCode, error instanceof Error ? error.message : fallbackMessage, true)
}

export class DeepSeekPlanningAgent implements PlanningProvider {
  readonly providerName = 'deepseek'
  readonly modelName: string
  private readonly modelClient: ModelClient
  private readonly unitConcurrency: number

  constructor(
    private readonly config: Pick<LabConfig, 'modelBaseUrl' | 'modelApiKey' | 'modelName' | 'modelTimeoutMs'>,
    options?: { modelClient?: ModelClient; unitConcurrency?: number },
  ) {
    this.modelName = config.modelName
    this.unitConcurrency = Math.max(1, options?.unitConcurrency ?? DEFAULT_UNIT_CONCURRENCY)
    const envGateway = loadModelGatewayConfig()
    this.modelClient =
      options?.modelClient ??
      new HttpModelClient({
        config: {
          default: {
            baseUrl: config.modelBaseUrl,
            apiKey: config.modelApiKey,
            model: config.modelName,
            timeoutMs: config.modelTimeoutMs,
          },
          ...(envGateway.roles ? { roles: envGateway.roles } : {}),
        },
        // Defer globalThis.fetch lookup per call so test stubs (`vi.stubGlobal('fetch', ...)`) work cleanly.
        fetchImpl: (...args) => globalThis.fetch(...args),
        logger: () => undefined,
      })
  }

  async stream(
    input: {
      goal: string
      messages: AgentPlanningMessage[]
      requiredTopics: AgentPlanningTopic[]
      resumeText?: string | null
      resumeFactCard?: ResumeFactCard | null
      context?: PlanningContextPacket | null
      practiceEnvironments?: AgentPracticeEnvironment[]
    },
    onDelta: (delta: string) => Promise<void> | void,
  ): Promise<string> {
    const conversation = input.messages.slice(-8).map((message) => ({ role: message.role, content: message.content }))
    const systemMessages: Array<{ role: 'system'; content: string }> = [
      {
        role: 'system',
        content:
          '你是知行 Planner。用自然中文与用户快速确认学习目标、经历、弱项、时间和产出，最多 3 轮即切入水平测评。' +
          '严禁重复追问简历事实卡或首轮目标中已经明确写出的技术栈、项目经历或职责；每次只提一个最有价值的增量追问。' +
          '不要展示思维过程、不要输出 JSON、不要假装已经理解用户未说过的内容。',
      },
    ]
    if (input.resumeFactCard) {
      systemMessages.push({
        role: 'system',
        content: `【简历结构化事实卡（已确认事实，严禁重复追问）】：${JSON.stringify(input.resumeFactCard)}`,
      })
    }
    if (input.context) {
      systemMessages.push({
        role: 'system',
        content: `这是当前已编译的规划上下文，只能把 explicitFacts 视为用户明确提供的信息，hypotheses 必须继续验证：${JSON.stringify(input.context)}`,
      })
    }

    try {
      const response = await this.modelClient.stream(
        'planner',
        {
          temperature: 0.35,
          retries: 1,
          messages: [
            ...systemMessages,
            ...conversation,
            {
              role: 'user',
              content: JSON.stringify({
                goal: input.goal,
                requiredTopics: input.requiredTopics.map((topic) => ({ key: topic.key, label: topic.label, status: topic.status })),
                practiceEnvironments: input.practiceEnvironments ?? [],
                resume: (input.resumeText ?? input.context?.resumeExcerpt)?.slice(0, 12000) ?? null,
              }),
            },
          ],
        },
        async (delta) => {
          const clean = stripThinking(delta)
          if (clean) await onDelta(clean)
        },
      )
      const cleaned = stripThinking(response.content).trim()
      if (!cleaned) throw new PlanningAgentError('model_empty_output', '规划模型没有返回内容')
      return cleaned
    } catch (error) {
      throw toPlanningError(error)
    }
  }

  private async structuredRaw(messages: Array<{ role: 'system' | 'user'; content: string }>): Promise<{ value: unknown; raw: string; parseError?: string }> {
    try {
      const response = await this.modelClient.chat('planner', {
        temperature: 0.1,
        retries: 0,
        messages,
      })
      const parsed = parseJsonCandidate(response.content)
      if (!parsed.ok) return { value: null, raw: response.content, parseError: 'invalid_json' }
      return { value: parsed.value, raw: response.content }
    } catch (error) {
      throw toPlanningError(error)
    }
  }

  private async structuredPhase<T>(input: {
    name: RoadmapPhase
    scopeKey?: string | null
    cached?: unknown
    instruction: string
    previous: unknown
    context: string
    schema: z.ZodType<T>
    contract: string
    onPhase: RoadmapPhaseCallback
    validate?: (value: T) => ValidationIssue[]
  }): Promise<T> {
    if (input.cached != null) {
      const cached = input.schema.safeParse(phaseResult(input.cached))
      const issues = cached.success
        ? (input.validate?.(cached.data) ?? [])
        : cached.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message }))
      if (cached.success && issues.length === 0) {
        await input.onPhase({ phase: input.name, scopeKey: input.scopeKey, status: 'started' })
        await input.onPhase({ phase: input.name, scopeKey: input.scopeKey, status: 'succeeded', output: { reused: true, result: cached.data } })
        return cached.data
      }
      throw new PlanningAgentError('roadmap_cached_output_invalid', `${input.name} 已成功结果无法复用`, false, {
        phase: input.name,
        scopeKey: input.scopeKey,
        validationIssues: issues,
      })
    }
    await input.onPhase({ phase: input.name, scopeKey: input.scopeKey, status: 'started' })
    const result = await this.structuredRaw([
      {
        role: 'system',
        content: `你是知行路线规划器，当前阶段是 ${input.name}。${input.instruction} 只返回 JSON，不输出解释。路线只能使用用户目标、诊断薄弱项与权威知识卡，跳过已掌握维度。输出必须严格符合以下 JSON 合约：${input.contract}`,
      },
      { role: 'user', content: JSON.stringify({ context: input.context, previous: input.previous }) },
    ])
    const parsed = input.schema.safeParse(result.value)
    const initialIssues: ValidationIssue[] = parsed.success
      ? (input.validate?.(parsed.data) ?? [])
      : parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message }))
    if (parsed.success && initialIssues.length === 0) {
      await input.onPhase({ phase: input.name, scopeKey: input.scopeKey, status: 'succeeded', output: { result: parsed.data, diagnostics: { repaired: false } } })
      return parsed.data
    }
    const repair = await this.structuredRaw([
      {
        role: 'system',
        content: `你是知行路线规划器的 ${input.name} 阶段修复器。只返回完整 JSON，不输出解释。不得改变用户目标，不得删除已有的有效父子关系。严格符合：${input.contract}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          context: input.context,
          previous: input.previous,
          draft: result.raw,
          parseError: result.parseError ?? null,
          validationIssues: initialIssues,
          contract: input.contract,
        }),
      },
    ])
    const repaired = input.schema.safeParse(repair.value)
    const repairIssues: ValidationIssue[] = repaired.success
      ? (input.validate?.(repaired.data) ?? [])
      : repaired.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message }))
    if (!repaired.success || repairIssues.length > 0) {
      await input.onPhase({
        phase: input.name,
        scopeKey: input.scopeKey,
        status: 'failed',
        output: {
          result: repair.parseError ? null : repair.value,
          diagnostics: {
            initial: result.parseError ? { raw: result.raw, parseError: result.parseError } : result.value,
            validationIssues: initialIssues,
            repaired: repair.parseError ? { raw: repair.raw, parseError: repair.parseError } : repair.value,
            repairIssues,
          },
        },
      })
      throw new PlanningAgentError('roadmap_invalid_output', `${input.name} 阶段输出无效，自动修复也未通过校验`, true, {
        phase: input.name,
        validationIssues: initialIssues,
        repairIssues,
        initialOutput: result.raw,
        repairedOutput: repair.raw,
      })
    }
    await input.onPhase({
      phase: input.name,
      scopeKey: input.scopeKey,
      status: 'succeeded',
      output: {
        result: repaired.data,
        diagnostics: {
          repaired: true,
          initial: result.parseError ? { raw: result.raw, parseError: result.parseError } : result.value,
          validationIssues: initialIssues,
        },
      },
    })
    return repaired.data
  }

  private compileRoadmap(domain: DomainPhase, modules: ModulePhase, units: UnitPhase, criticValue: unknown): RoadmapPlan {
    const domains: RoadmapPlan['nodes'] = domain.domains.map((item) => ({
      key: item.key,
      parentKey: null,
      type: 'domain' as const,
      title: item.title,
      summary: item.summary,
      points: item.points,
      standard: item.standard,
      minutes: item.minutes,
      priority: item.priority,
      mode: 'knowledge' as const,
      capabilityKey: null,
      caseIntent: null,
      contextKeys: item.contextKeys,
    }))
    const domainKeys = new Set(domain.domains.map((item) => item.key))
    const moduleNodes: RoadmapPlan['nodes'] = modules.modules.map((item) => ({
      key: item.key,
      parentKey: item.domainKey,
      type: 'capability' as const,
      title: item.title,
      summary: item.summary,
      points: item.points,
      standard: item.standard,
      minutes: item.minutes,
      priority: item.priority,
      mode: 'knowledge' as const,
      capabilityKey: null,
      caseIntent: null,
      contextKeys: item.contextKeys,
    }))
    const moduleKeys = new Set(modules.modules.map((item) => item.key))
    const unitNodes = units.units.map((item) => ({ ...item, parentKey: item.parentKey }))
    const nodeKeys = new Set<string>()
    for (const node of [...domains, ...moduleNodes, ...unitNodes]) {
      if (nodeKeys.has(node.key)) throw new PlanningAgentError('roadmap_duplicate_node', `路线节点重复：${node.key}`, false)
      nodeKeys.add(node.key)
    }
    for (const module of modules.modules) {
      if (!domainKeys.has(module.domainKey)) throw new PlanningAgentError('roadmap_invalid_parent', `能力分支父级不存在：${module.domainKey}`, false)
    }
    for (const unit of units.units) {
      if (!moduleKeys.has(unit.parentKey)) throw new PlanningAgentError('roadmap_invalid_parent', `学习节点父级不存在：${unit.parentKey}`, false)
    }
    const children = new Map<string, RoadmapPlan['nodes']>()
    for (const node of [...moduleNodes, ...unitNodes]) {
      const list = children.get(node.parentKey!) ?? []
      list.push(node)
      children.set(node.parentKey!, list)
    }
    for (const item of domains) {
      if ((children.get(item.key) ?? []).length === 0) throw new PlanningAgentError('roadmap_empty_domain', `能力域没有能力分支：${item.key}`, true)
    }
    for (const item of moduleNodes) {
      if ((children.get(item.key) ?? []).length === 0) throw new PlanningAgentError('roadmap_empty_capability', `能力分支没有可执行节点：${item.key}`, true)
    }

    const review = CriticReviewSchema.safeParse(criticValue)
    const legacy = RoadmapPlanSchema.safeParse(criticValue)
    const fallbackKeys = review.success ? (review.data.unitKeys ?? units.unitKeys) : legacy.success ? legacy.data.unitKeys : units.unitKeys
    const dependencies = review.success ? review.data.dependencies : legacy.success ? legacy.data.dependencies : []
    const revisions = review.success ? review.data.revisions : []
    const proposal: ExecutionProposal =
      review.success && review.data.executionProposal
        ? review.data.executionProposal
        : {
            recommendedUnitKey: fallbackKeys[0],
            options: [{ unitKey: fallbackKeys[0], rationale: ['根据当前规划上下文切出近期可执行单元。'], orderedInitialUnitKeys: fallbackKeys }],
          }
    const allUnitKeys = new Set(unitNodes.map((node) => node.key))
    const proposalIssues: ValidationIssue[] = []
    if (!allUnitKeys.has(proposal.recommendedUnitKey)) {
      proposalIssues.push({ path: 'executionProposal.recommendedUnitKey', code: 'unknown_unit', message: `推荐起点不存在：${proposal.recommendedUnitKey}` })
    }
    const optionKeys = new Set<string>()
    proposal.options.forEach((option, index) => {
      if (optionKeys.has(option.unitKey)) {
        proposalIssues.push({ path: `executionProposal.options.${index}.unitKey`, code: 'duplicate_key', message: `起点选项重复：${option.unitKey}` })
      }
      optionKeys.add(option.unitKey)
      if (!allUnitKeys.has(option.unitKey)) {
        proposalIssues.push({ path: `executionProposal.options.${index}.unitKey`, code: 'unknown_unit', message: `起点选项不存在：${option.unitKey}` })
      }
      if (option.orderedInitialUnitKeys[0] !== option.unitKey) {
        proposalIssues.push({
          path: `executionProposal.options.${index}.orderedInitialUnitKeys`,
          code: 'invalid_order',
          message: '执行切片的第一项必须是起点选项',
        })
      }
      option.orderedInitialUnitKeys.forEach((key) => {
        if (!allUnitKeys.has(key)) {
          proposalIssues.push({
            path: `executionProposal.options.${index}.orderedInitialUnitKeys`,
            code: 'unknown_unit',
            message: `执行单元不存在：${key}`,
          })
        }
      })
    })
    if (!optionKeys.has(proposal.recommendedUnitKey)) {
      proposalIssues.push({ path: 'executionProposal.recommendedUnitKey', code: 'missing_option', message: '推荐起点必须出现在起点选项中' })
    }
    if (proposalIssues.length > 0) {
      throw new PlanningAgentError('roadmap_invalid_execution_proposal', '路线起点提案未通过校验', true, { validationIssues: proposalIssues })
    }
    const selectedOption = proposal.options.find((item) => item.unitKey === proposal.recommendedUnitKey) ?? proposal.options[0]
    const unitKeys = selectedOption.orderedInitialUnitKeys
    const revisionMap = new Map(revisions.map((item) => [item.key, item]))
    const merged = [...domains, ...moduleNodes, ...unitNodes].map((node) => {
      const revision = revisionMap.get(node.key)
      if (!revision) return node
      return {
        ...node,
        title: revision.title ?? node.title,
        summary: revision.summary ?? node.summary,
        standard: revision.standard ?? node.standard,
        points: revision.points ?? node.points,
        minutes: revision.minutes ?? node.minutes,
        priority: revision.priority ?? node.priority,
      }
    })
    const parsed = RoadmapPlanSchema.safeParse({ nodes: merged, unitKeys, dependencies })
    if (!parsed.success) {
      throw new PlanningAgentError('roadmap_invalid_output', '合并后的路线树未通过结构校验', true, {
        validationIssues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message })),
      })
    }
    return { ...parsed.data, executionProposal: proposal }
  }

  async generateRoadmap(input: RoadmapGenerationProviderInput): Promise<RoadmapPlan> {
    const compactKnowledgeCards = (input.knowledgeCards ?? []).slice(0, 12).map((card) => ({
      id: card.id,
      domain: card.domain,
      title: card.title,
      summary: card.summary.slice(0, 220),
      keyConcepts: card.keyConcepts.slice(0, 5),
      prerequisites: card.prerequisites,
      typicalProblem: card.typicalProblems[0] ?? null,
    }))
    const context = JSON.stringify({
      goal: input.goal,
      context: input.context,
      messages: input.messages.slice(-10),
      assessment: input.planningEvidence?.assessment ?? null,
      confirmedRequirementBrief: input.planningEvidence?.requirementBrief ?? null,
      knowledgeCards: compactKnowledgeCards,
      masteredDimensions: input.masteredDimensions ?? [],
      practiceEnvironments: input.practiceEnvironments ?? [],
    })

    const domains = await this.structuredPhase({
      name: 'domain',
      cached: input.cached?.domain,
      instruction: '提炼 2 到 6 个能力域。每个能力域只描述长期方向，不直接承担学习单元。',
      previous: null,
      context,
      schema: DomainPhaseSchema,
      contract:
        '{"domains":[{"key":"backend-depth","title":"能力域","summary":"能力域说明","points":["关键点"],"standard":"完成标准","minutes":120,"priority":1,"contextKeys":["goal"]}]}',
      onPhase: input.onPhase,
      validate: (value) => {
        const seen = new Set<string>()
        const issues: ValidationIssue[] = []
        value.domains.forEach((item, index) => {
          if (seen.has(item.key)) issues.push({ path: `domains.${index}.key`, code: 'duplicate_key', message: `能力域 key 重复：${item.key}` })
          seen.add(item.key)
        })
        return issues
      },
    })

    const modules = await this.structuredPhase({
      name: 'module',
      cached: input.cached?.module,
      instruction: '针对每个能力域生成至少一个能力分支，确保每个 domain 都有子节点；优先围绕薄弱项与权威知识卡组织动手实践分支。',
      previous: domains,
      context,
      schema: ModulePhaseSchema,
      contract:
        '{"modules":[{"key":"backend-performance","domainKey":"backend-depth","title":"能力分支","summary":"能力分支说明","points":["关键点"],"standard":"完成标准","minutes":120,"priority":1,"contextKeys":["goal"]}]}',
      onPhase: input.onPhase,
      validate: (value) => {
        const domainKeys = new Set(domains.domains.map((item) => item.key))
        const covered = new Set(value.modules.map((item) => item.domainKey))
        const seen = new Set(domainKeys)
        const issues: ValidationIssue[] = []
        domains.domains.forEach((item, index) => {
          if (!covered.has(item.key)) issues.push({ path: `domains.${index}`, code: 'missing_child', message: `能力域必须至少有一个能力分支：${item.key}` })
        })
        value.modules.forEach((item, index) => {
          if (!domainKeys.has(item.domainKey)) {
            issues.push({ path: `modules.${index}.domainKey`, code: 'invalid_parent', message: `能力分支父级不存在：${item.domainKey}` })
          }
          if (seen.has(item.key)) issues.push({ path: `modules.${index}.key`, code: 'duplicate_key', message: `能力节点 key 重复：${item.key}` })
          seen.add(item.key)
        })
        return issues
      },
    })

    const allowedParentKeys = new Set(modules.modules.map((item) => item.key))
    const runModuleUnits = (module: ModulePhase['modules'][number]) =>
      this.structuredPhase({
        name: 'unit',
        scopeKey: module.key,
        cached: input.cached?.units[module.key],
        instruction:
          `只为能力分支 ${module.key} 生成 1 到 4 个以动手实践为主的 concept、lab 或 project 节点。` +
          `所有节点 parentKey 必须等于 ${module.key}，不要生成其他分支的节点。` +
          `命中 context.knowledgeCards 时必须填写 knowledgeCardId 并在 experimentIntent 中给出 objective、suggestedRuntime 和 verificationGoal。` +
          `选出本分支未来 1 到 2 周最值得推进的 1 到 4 个 unitKeys。`,
        previous: { domains, module },
        context,
        schema: UnitPhaseSchema,
        contract:
          '{"units":[{"key":"backend-performance-unit","parentKey":"backend-performance","type":"lab","title":"具体实验节点","summary":"节点说明","points":["观察"],"standard":"完成标准","minutes":90,"priority":1,"mode":"lab","capabilityKey":null,"caseIntent":null,"knowledgeCardId":"mysql.slow-query-explain","experimentIntent":{"objective":"复现并修复慢查询","suggestedRuntime":"mysql","verificationGoal":"EXPLAIN 从 ALL 优化为 ref","topicKeywords":["MySQL","慢查询"]},"contextKeys":["goal"]}],"unitKeys":["backend-performance-unit"]}',
        onPhase: input.onPhase,
        validate: (value) => {
          const seen = new Set<string>()
          const issues: ValidationIssue[] = []
          value.units.forEach((item, index) => {
            if (!allowedParentKeys.has(item.parentKey)) {
              issues.push({ path: `units.${index}.parentKey`, code: 'invalid_parent', message: `学习节点父级不存在：${item.parentKey}` })
            }
            if (seen.has(item.key)) issues.push({ path: `units.${index}.key`, code: 'duplicate_key', message: `学习节点 key 重复：${item.key}` })
            seen.add(item.key)
          })
          value.unitKeys.forEach((key, index) => {
            if (!seen.has(key)) issues.push({ path: `unitKeys.${index}`, code: 'unknown_unit', message: `当前单元不存在：${key}` })
          })
          return issues
        },
      })

    let unitOutputs: UnitPhase[] = []
    const generatedParents = new Set<string>()

    if (modules.modules.length <= 2) {
      // Probe first module so legacy 2-module combined mocks short-circuit cleanly
      const first = await runModuleUnits(modules.modules[0]!)
      unitOutputs.push(first)
      first.units.forEach((item) => generatedParents.add(item.parentKey))
      const remaining = modules.modules.slice(1).filter((mod) => !generatedParents.has(mod.key))
      if (remaining.length > 0) {
        const rest = await runWithConcurrency(remaining, this.unitConcurrency, (mod) => runModuleUnits(mod))
        unitOutputs.push(...rest)
        rest.forEach((phase) => phase.units.forEach((item) => generatedParents.add(item.parentKey)))
      }
    } else {
      // Controlled concurrency = 3 across all modules (TASK-BE-A.md Stage A3)
      unitOutputs = await runWithConcurrency(modules.modules, this.unitConcurrency, (mod) => runModuleUnits(mod))
      unitOutputs.forEach((phase) => phase.units.forEach((item) => generatedParents.add(item.parentKey)))
    }

    const units: UnitPhase = {
      units: unitOutputs.flatMap((item) => item.units),
      unitKeys: unitOutputs.flatMap((item) => item.unitKeys).slice(0, 6),
    }
    if (generatedParents.size !== modules.modules.length) {
      throw new PlanningAgentError('roadmap_empty_capability', '存在未生成学习节点的能力分支', true)
    }

    const critic = await this.structuredPhase({
      name: 'critic',
      cached: input.cached?.critic,
      instruction:
        '只审阅合并后的完整路线。不能删除能力域、能力分支、叶节点或改变父子关系。只返回 executionProposal、依赖和已有节点的有限字段修订。executionProposal 必须提供推荐起点和最多两个合法备选，每个选项的 orderedInitialUnitKeys 第一项必须是自身 unitKey。',
      previous: { domains, modules, units },
      context,
      schema: CriticReviewSchema,
      contract:
        '{"executionProposal":{"recommendedUnitKey":"backend-performance-unit","options":[{"unitKey":"backend-performance-unit","rationale":["基于明确目标和当前约束"],"orderedInitialUnitKeys":["backend-performance-unit"]}]},"dependencies":[],"revisions":[]}',
      onPhase: input.onPhase,
    })
    return this.compileRoadmap(domains, modules, units, critic)
  }

  async adjustPlan(input: {
    request: string
    goal: string
    currentUnitKey: string
    planUnits: Array<{ nodeKey: string; title: string; status: string }>
    candidateNodes: Array<{ nodeKey: string; title: string; nodeType: string }>
    context: PlanningContextPacket | null
  }): Promise<PlanAdjustmentProposal> {
    const contract = '{"unitKeys":["具体学习节点 key"],"rationale":["引用目标、约束、经历或依赖关系说明调整原因"]}'
    const first = await this.structuredRaw([
      {
        role: 'system',
        content: `你是知行规划助手，只为已经确认的计划生成受控调整建议。只能从 candidateNodes 中选择节点，不能改变路线树，不能删除已完成或已有实践证据的单元。第一项必须是当前执行起点；只有用户明确要求且当前起点没有实践时才允许更换。只返回 JSON，严格符合：${contract}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          request: input.request,
          goal: input.goal,
          currentUnitKey: input.currentUnitKey,
          planUnits: input.planUnits,
          candidateNodes: input.candidateNodes,
          context: input.context,
        }),
      },
    ])
    const parsed = PlanAdjustmentProposalSchema.safeParse(first.value)
    if (parsed.success) return parsed.data
    const repair = await this.structuredRaw([
      { role: 'system', content: `修复规划调整 JSON。只返回 JSON，不增加说明。${contract}` },
      {
        role: 'user',
        content: JSON.stringify({
          draft: first.raw,
          parseError: first.parseError ?? null,
          validationIssues: parsed.error.issues,
          candidateNodes: input.candidateNodes,
          currentUnitKey: input.currentUnitKey,
        }),
      },
    ])
    const repaired = PlanAdjustmentProposalSchema.safeParse(repair.value)
    if (!repaired.success) {
      throw new PlanningAgentError('plan_adjustment_invalid_output', '规划助手返回的调整建议无效', true, {
        validationIssues: repaired.error.issues,
      })
    }
    return repaired.data
  }

  async interpret(input: {
    userMessage: string
    assistantMessage: string
    messages: AgentPlanningMessage[]
    resumeText?: string | null
    resumeFactCard?: ResumeFactCard | null
    context?: PlanningContextPacket | null
    practiceEnvironments?: AgentPracticeEnvironment[]
  }): Promise<ProfileDelta> {
    const response = await this.structuredRaw([
      {
        role: 'system',
        content:
          '你是学习画像解释器。只返回 JSON，不写解释。根据用户原话和简历事实卡提取结构化增量，不把阅读或模型推测写成已掌握。格式：{"coveredTopics":string[],"dimensions":[{"key":string,"level":"unknown|exposed|applied|independent|advanced","confidence":number,"summary":string,"nextValidation":string}],"evidence":[{"topicKey":string|null,"sourceType":"user_message|resume|reading|concept|lab","sourceId":string,"excerpt":string}],"supportedPracticeCandidates":[{"capabilityKey":"目录中的 planningKey","rationale":string,"evidenceRefs":string[]}],"followUpTopic":string|null}。',
      },
      {
        role: 'user',
        content: JSON.stringify({
          userMessage: input.userMessage,
          assistantMessage: input.assistantMessage,
          context: input.context,
          resumeFactCard: input.resumeFactCard ?? null,
          messages: input.messages.slice(-12),
          practiceEnvironments: input.practiceEnvironments ?? [],
          resume: (input.resumeText ?? input.context?.resumeExcerpt)?.slice(0, 12000) ?? null,
        }),
      },
    ])
    if (response.parseError) throw new PlanningAgentError('profile_invalid_json', '画像解释器返回的 JSON 无效')
    const parsed = ProfileDeltaSchema.safeParse(response.value)
    if (!parsed.success) throw new PlanningAgentError('profile_invalid_output', '画像解释器返回的结构不完整')
    return parsed.data
  }

  async generateAssessment(input: {
    goal: string
    mode?: AssessmentMode
    messages: AgentPlanningMessage[]
    resumeText?: string | null
    resumeFactCard?: ResumeFactCard | null
    context: PlanningContextPacket | null
  }): Promise<AssessmentDraft> {
    const mode: AssessmentMode = input.mode ?? 'quick'
    const schema = buildAssessmentSchema(mode)
    const countInstruction =
      mode === 'quick'
        ? '3-4 个核心维度，严格 6-8 道题（每维度 2 题）'
        : '4-6 个维度，默认 12 道题（最多 15 题，每维度至少 2 题）'
    const contract =
      '{"dimensions":[{"key":"backend-design","title":"能力维度","rationale":"为什么要验证"}],"questions":[{"dimensionKey":"backend-design","type":"single_choice","difficulty":"foundation","prompt":"问题","options":[{"value":"a","label":"选项"},{"value":"b","label":"选项"}],"rubric":{"criteria":["判定标准"],"evidenceSignals":["证据"]},"referenceAnswer":{"expected":"仅供评估器"}}]}'
    const generate = async (repair?: { raw: string; issues: unknown }) =>
      this.structuredRaw([
        {
          role: 'system',
          content: `你是学习诊断设计器。仅用用户明确提供的目标、消息和简历事实卡生成一次冻结诊断：${countInstruction}。覆盖 foundation/applied/advanced 三档难度，必须包含 scenario 题，题型仅 single_choice/multiple_choice/short_text/scenario。每题必须包含内部 rubric 与 referenceAnswer；它们绝不能写入 prompt。只返回 JSON。${repair ? '修复以下无效草稿，保持目标不变。' : ''} 合约：${contract}`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            goal: input.goal,
            mode,
            messages: input.messages.slice(-12),
            resumeFactCard: input.resumeFactCard ?? null,
            resume: input.resumeText ?? null,
            context: input.context,
            repair,
          }),
        },
      ])
    const first = await generate()
    const parsed = schema.safeParse(first.value)
    if (parsed.success) return parsed.data
    const repair = await generate({ raw: first.raw, issues: parsed.error.issues })
    const repaired = schema.safeParse(repair.value)
    if (!repaired.success) {
      throw new PlanningAgentError('assessment_invalid_output', '诊断题目未通过结构校验，修复后仍无效', true, {
        validationIssues: repaired.error.issues,
      })
    }
    return repaired.data
  }

  async generateAssessmentDimensions(input: AssessmentDimensionGenerationInput): Promise<unknown> {
    const mode: AssessmentMode = input.mode ?? 'quick'
    const countHint = mode === 'quick' ? '3 或 4 个' : '4 或 5 个'
    const contract = '{"dimensions":[{"key":"safe-lowercase-key","title":"方向相关能力维度","rationale":"说明为什么需要验证"}]}'
    const response = await this.structuredRaw([
      {
        role: 'system',
        content: `你是学习诊断维度设计器。只根据用户明确提供的目标、对话、简历事实卡和上下文，提出 ${countHint}与学习方向直接相关的能力维度。每项必须有唯一的 lowercase-hyphen key、title 和 rationale；不要生成题目、答案、分数或对用户能力的结论。只返回 JSON。合约：${contract}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          goal: input.goal,
          mode,
          messages: input.messages.slice(-12),
          resumeFactCard: input.resumeFactCard ?? null,
          resume: input.resumeText ?? null,
          context: input.context,
        }),
      },
    ])
    return response.value
  }

  async generateAssessmentContent(input: AssessmentContentGenerationInput): Promise<unknown> {
    const contract =
      '{"questions":[{"slotId":"slot-01","prompt":"至少八个字符的问题","options":[{"value":"a","label":"选项 A"},{"value":"b","label":"选项 B"}],"rubric":{"criteria":["内部判定标准"],"evidenceSignals":["可观察证据"]},"referenceAnswer":{"expected":"仅供评估器"}}]}'
    const slots = input.repair ? input.slots.filter((slot) => input.repair!.invalidSlotIds.includes(slot.id)) : input.slots
    const response = await this.structuredRaw([
      {
        role: 'system',
        content: `你是学习诊断题内容设计器。服务端已经冻结了能力维度、题数、题型、难度和题号；只能为给定 slotId 填写题目内容，不能新增、删除或改写 slot。每题必须有 prompt、内部 rubric 与 referenceAnswer；参考答案不得出现在题干。选择题提供至少两个选项，文本/场景题 options 必须为空。仅返回 JSON。${input.repair ? '只修复以下题位，不要返回其他题位。' : ''} 合约：${contract}`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          goal: input.goal,
          mode: input.mode ?? 'quick',
          messages: input.messages.slice(-12),
          resumeFactCard: input.resumeFactCard ?? null,
          resume: input.resumeText ?? null,
          context: input.context,
          dimensions: input.dimensions,
          slots,
          repair: input.repair ? { invalidSlotIds: input.repair.invalidSlotIds, previousOutput: input.repair.previousOutput ?? null } : null,
        }),
      },
    ])
    return response.value
  }

  async evaluateAssessment(input: {
    goal: string
    dimensions: AssessmentDraft['dimensions']
    questions: Array<AssessmentDraftQuestion & { id: string }>
    answers: Array<{ questionId: string; value: unknown }>
  }): Promise<z.infer<typeof AssessmentEvaluationSchema>> {
    const contract =
      '{"dimensions":[{"key":"dimension-key","level":"exposed","confidence":0.6,"summary":"仅基于作答的判断","nextValidation":"下一步验证","evidence":["作答摘要"]}],"summary":"不包含总分的诊断摘要","questionResults":[{"questionId":"题目ID","outcome":"correct|partial|incorrect|unverified","explanation":"终结后可见的简短解析"}]}'
    const first = await this.structuredRaw([
      {
        role: 'system',
        content: `你是学习诊断评估器。只基于题目、隐藏 rubric/referenceAnswer 和用户作答评估，不得给总分、百分比或排名。未知和未作答必须低置信。只返回 JSON：${contract}`,
      },
      { role: 'user', content: JSON.stringify(input) },
    ])
    const parsed = AssessmentEvaluationSchema.safeParse(first.value)
    if (parsed.success) return parsed.data
    const repair = await this.structuredRaw([
      { role: 'system', content: `修复诊断评估 JSON。不得给总分。${contract}` },
      { role: 'user', content: JSON.stringify({ draft: first.raw, validationIssues: parsed.error.issues, input }) },
    ])
    const repaired = AssessmentEvaluationSchema.safeParse(repair.value)
    if (!repaired.success) {
      throw new PlanningAgentError('assessment_evaluation_invalid_output', '诊断评估结果无效', true, {
        validationIssues: repaired.error.issues,
      })
    }
    return repaired.data
  }

  async generateRequirementBrief(input: {
    goal: string
    assessment: DiagnosticAssessment | null
    messages: string[]
    previous: z.infer<typeof RequirementBriefSchema> | null
  }): Promise<z.infer<typeof RequirementBriefSchema>> {
    const contract =
      '{"goal":"目标","targetOutcome":"可验证的产出","deadline":null,"weeklyCommitment":null,"preferredDeliverable":null,"constraints":["约束"],"priorities":["优先项"],"evidenceNotes":["证据边界"],"openQuestions":["待确认问题"]}'
    const first = await this.structuredRaw([
      { role: 'system', content: `你是学习路线需求梳理器。只返回可编辑的需求简报 JSON，不能声称未验证的能力。${contract}` },
      { role: 'user', content: JSON.stringify(input) },
    ])
    const parsed = RequirementBriefSchema.safeParse(first.value)
    if (parsed.success) return parsed.data
    const repair = await this.structuredRaw([
      { role: 'system', content: `修复需求简报 JSON。${contract}` },
      { role: 'user', content: JSON.stringify({ draft: first.raw, validationIssues: parsed.error.issues, input }) },
    ])
    const repaired = RequirementBriefSchema.safeParse(repair.value)
    if (!repaired.success) {
      throw new PlanningAgentError('requirements_invalid_output', '需求简报无效', true, {
        validationIssues: repaired.error.issues,
      })
    }
    return repaired.data
  }
}

/**
 * Thin facade preserving all existing public entrypoints while delegating to modular
 * planning sub-services under `backend/src/planning/*`.
 */
export class AgentPlanningService {
  private get db(): Database.Database {
    return this.repository.db
  }

  private readonly contextCompiler: PlanningContextCompiler
  private readonly practiceEnvironments: PracticeEnvironmentCatalog
  private readonly dialogueService: PlanningDialogueService
  private readonly assessmentService: PlanningAssessmentService
  private readonly roadmapGenerator: PlanningRoadmapGenerator
  private readonly adjustmentService: PlanAdjustmentService

  constructor(
    private readonly repository: ProductRepository,
    private readonly provider: PlanningProvider,
    private readonly config?: Pick<LabConfig, 'modelName'> & Partial<Pick<LabConfig, 'plannerAssessmentV2Enabled'>>,
    private readonly zhihu?: ZhihuOpenApiClient,
  ) {
    this.contextCompiler = new PlanningContextCompiler(this.db)
    this.practiceEnvironments = new PracticeEnvironmentCatalog(this.db)

    this.dialogueService = new PlanningDialogueService(this.repository, this.provider, this.contextCompiler, this.practiceEnvironments, {
      getSession: (learnerId, sessionId) => this.getSession(learnerId, sessionId),
      sessionRow: (learnerId, sessionId) => this.sessionRow(learnerId, sessionId),
      topics: (sessionId) => this.topics(sessionId),
      profile: (snapshotId) => this.profile(snapshotId),
      currentAssessment: (sessionId) => this.assessmentService.currentAssessment(sessionId),
      setStage: (sessionId, stage) => this.setStage(sessionId, stage),
      roadmapReadiness: (learnerId, sessionId) => this.roadmapReadiness(learnerId, sessionId),
    })

    this.assessmentService = new PlanningAssessmentService(
      this.repository,
      this.provider,
      this.contextCompiler,
      this.config?.plannerAssessmentV2Enabled === true,
      {
        getSession: (learnerId, sessionId) => this.getSession(learnerId, sessionId),
        baselineReady: (session) => this.dialogueService.baselineReady(session),
        setStage: (sessionId, stage) => this.setStage(sessionId, stage),
        saveProfile: (learnerId, sessionId, delta, message) => this.dialogueService.saveProfile(learnerId, sessionId, delta, message),
      },
    )

    this.roadmapGenerator = new PlanningRoadmapGenerator(this.repository, this.provider, this.contextCompiler, this.practiceEnvironments, {
      sessionRow: (learnerId, sessionId) => this.sessionRow(learnerId, sessionId),
      getSession: (learnerId, sessionId) => this.getSession(learnerId, sessionId),
      roadmapReadiness: (learnerId, sessionId) => this.roadmapReadiness(learnerId, sessionId),
      currentAssessment: (sessionId) => this.assessmentService.currentAssessment(sessionId),
      currentBrief: (sessionId) => this.assessmentService.currentBrief(sessionId),
      assessmentFrom: (row) => this.assessmentService.assessmentFrom(row),
      requirementFrom: (row) => this.assessmentService.requirementFrom(row),
      setStage: (sessionId, stage) => this.setStage(sessionId, stage),
    })

    this.adjustmentService = new PlanAdjustmentService(this.repository, this.provider, this.contextCompiler, this.practiceEnvironments)
    this.assessmentService.recoverInterruptedDiagnostics()
  }

  private sessionRow(learnerId: string, sessionId: string): Row {
    const row = this.db.prepare("SELECT * FROM planning_sessions WHERE id = ? AND learner_id = ? AND mode = 'agent'").get(sessionId, learnerId) as Row | undefined
    if (!row) throw new LabError('planning_not_found', '规划会话不存在', 404)
    return row
  }

  private topics(sessionId: string): AgentPlanningTopic[] {
    return (this.db.prepare('SELECT * FROM planning_required_topics WHERE session_id = ? ORDER BY priority ASC').all(sessionId) as Row[]).map((row) => ({
      key: text(row, 'topic_key'),
      label: text(row, 'label'),
      priority: number(row, 'priority'),
      status: text(row, 'status') as AgentPlanningTopic['status'],
      evidenceRefs: json<string[]>(row.evidence_refs_json, []),
    }))
  }

  private profile(snapshotId: string | null): AgentProfile | null {
    if (!snapshotId) return null
    const row = this.db.prepare('SELECT * FROM learner_profile_snapshots WHERE id = ?').get(snapshotId) as Row | undefined
    if (!row) return null
    const dimensions = (this.db.prepare('SELECT * FROM learner_profile_dimensions WHERE snapshot_id = ? ORDER BY dimension_key').all(snapshotId) as Row[]).map(
      (item) => ({
        key: text(item, 'dimension_key'),
        level: text(item, 'level') as ProfileDelta['dimensions'][number]['level'],
        confidence: number(item, 'confidence'),
        summary: text(item, 'summary'),
        nextValidation: text(item, 'next_validation'),
      }),
    )
    const evidence = (this.db.prepare('SELECT * FROM learner_profile_evidence WHERE snapshot_id = ? ORDER BY created_at ASC').all(snapshotId) as Row[]).map(
      (item) => ({
        id: text(item, 'id'),
        topicKey: nullable(item, 'topic_key'),
        sourceType: text(item, 'source_type'),
        sourceId: text(item, 'source_id'),
        excerpt: text(item, 'excerpt'),
        createdAt: text(item, 'created_at'),
      }),
    )
    return { id: text(row, 'id'), version: number(row, 'version'), summary: json(row.summary_json, {}), dimensions, evidence }
  }

  private setStage(sessionId: string, stage: PlanningDiagnosticStage): void {
    this.db.prepare('UPDATE planning_sessions SET stage = ?, updated_at = ? WHERE id = ?').run(stage, new Date().toISOString(), sessionId)
  }

  private progressFor(
    sessionId: string,
    stage: PlanningDiagnosticStage,
    messages?: AgentPlanningMessage[],
    assessment?: DiagnosticAssessment | null,
  ): PlanningProgress {
    if (stage === 'baseline') {
      const count = (messages ?? []).filter((message) => message.role === 'user').length
      return { completed: Math.min(count, 3), total: 3, current: Math.min(count + 1, 3), label: '基础了解' }
    }
    if (stage.startsWith('assessment_')) return assessment?.progress ?? { completed: 0, total: 8, current: 1, label: '水平测评' }
    if (stage === 'requirements' || stage === 'requirements_review') {
      const count = number(this.db.prepare('SELECT COUNT(*) AS count FROM planning_requirement_turns WHERE session_id = ?').get(sessionId) as Row, 'count')
      return { completed: Math.min(count, 5), total: 5, current: Math.min(count + 1, 5), label: '要求确认' }
    }
    return { completed: stage === 'ready' ? 3 : 4, total: 4, current: 4, label: '路线生成' }
  }

  private readinessForStage(sessionId: string, stage: PlanningDiagnosticStage): PlanningReadiness {
    const assessment = this.assessmentService.currentAssessment(sessionId)
    const brief = this.assessmentService.currentBrief(sessionId)
    const blockers: string[] = []
    if (!assessment || !['completed', 'abandoned'].includes(text(assessment, 'status'))) blockers.push('assessment_not_terminal')
    if (!brief || text(brief, 'status') !== 'confirmed') blockers.push('requirements_not_confirmed')
    if (stage !== 'ready') blockers.push('stage_not_ready')
    const ready = blockers.length === 0
    const nextAction =
      stage === 'baseline'
        ? '继续补充一个最能证明当前水平的具体经历'
        : stage === 'assessment_preparing'
          ? '正在准备水平测评'
          : stage === 'assessment_answering'
            ? '完成或放弃水平测评'
            : stage === 'assessment_evaluating'
              ? '正在汇总测评结果'
              : stage === 'requirements'
                ? '补充目标、期限、投入或产出要求'
                : stage === 'requirements_review'
                  ? '审核并确认需求摘要'
                  : ready
                    ? '确认并生成路线'
                    : blockers[0] ?? null
    return { ready, canGenerateRoadmap: ready, blockers, stage, nextAction }
  }

  private sessionFrom(row: Row): AgentPlanningSession {
    const id = text(row, 'id')
    const profileSnapshotId = nullable(row, 'profile_snapshot_id')
    const messages = (this.db.prepare('SELECT * FROM planning_messages WHERE session_id = ? ORDER BY sequence ASC').all(id) as Row[]).map((item) => ({
      id: text(item, 'id'),
      sequence: number(item, 'sequence'),
      role: text(item, 'role') as AgentPlanningMessage['role'],
      content: text(item, 'content'),
      metadata: json(item.metadata_json, {}),
      createdAt: text(item, 'created_at'),
    }))
    const generation = generationFrom(
      this.db
        .prepare(
          'SELECT id, status, phase, attempt_count, roadmap_id, failure_code, failure_message, updated_at FROM roadmap_generation_runs WHERE planning_session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
        )
        .get(id) as Row | undefined,
    )
    const stage = (nullable(row, 'stage') ?? 'baseline') as PlanningDiagnosticStage
    const assessment = this.assessmentService.assessmentFrom(this.assessmentService.currentAssessment(id))
    const requirementBrief = this.assessmentService.requirementFrom(this.assessmentService.currentBrief(id))
    return {
      id,
      learnerId: text(row, 'learner_id'),
      goal: text(row, 'goal'),
      status: text(row, 'status'),
      mode: 'agent',
      agentStatus: text(row, 'agent_status'),
      stage,
      diagnosticStage: stage,
      progress: this.progressFor(id, stage, messages, assessment),
      readiness: this.readinessForStage(id, stage),
      assessment,
      requirementBrief,
      revision: number(row, 'revision'),
      messages,
      requiredTopics: this.topics(id),
      profile: this.profile(profileSnapshotId),
      resume: this.repository.getPlanningResumeAttachment(id, text(row, 'learner_id')),
      roadmapId: generation?.status === 'succeeded' ? generation.roadmapId : null,
      roadmapGeneration: generation,
      createdAt: text(row, 'created_at'),
      updatedAt: text(row, 'updated_at'),
    }
  }

  isAgentSession(learnerId: string, id: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM planning_sessions WHERE id = ? AND learner_id = ? AND mode = 'agent'").get(id, learnerId))
  }

  isAgentRoadmap(learnerId: string, roadmapId: string): boolean {
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM learning_roadmaps WHERE id = ? AND learner_id = ? AND json_extract(input_snapshot_json, '$.mode') = 'agent'")
        .get(roadmapId, learnerId),
    )
  }

  getSession(learnerId: string, sessionId: string): AgentPlanningSession {
    return this.sessionFrom(this.sessionRow(learnerId, sessionId))
  }

  roadmapReadiness(learnerId: string, sessionId: string): PlanningReadiness {
    const row = this.sessionRow(learnerId, sessionId)
    return this.readinessForStage(sessionId, (nullable(row, 'stage') ?? 'baseline') as PlanningDiagnosticStage)
  }

  phasedStatus(learnerId: string, sessionId: string): PhasedPlanningStatus {
    const session = this.getSession(learnerId, sessionId)
    return {
      sessionId,
      stage: session.diagnosticStage,
      baselineTurns: session.messages.filter((message) => message.role === 'user').length,
      assessment: this.assessmentService.assessmentFrom(this.assessmentService.currentAssessment(sessionId)),
      requirementBrief: this.assessmentService.requirementFrom(this.assessmentService.currentBrief(sessionId)),
      readiness: this.roadmapReadiness(learnerId, sessionId),
    }
  }

  // Dialogue & baseline
  createSession(learnerId: string, input: { message: string; clientRequestId: string }): AgentPlanningSession {
    return this.dialogueService.createSession(learnerId, input)
  }
  attachResume(learnerId: string, sessionId: string): Promise<PlanningContextPacket | null> {
    return this.dialogueService.attachResume(learnerId, sessionId)
  }
  createAndStream(learnerId: string, message: string, clientRequestId: string, send: SendEvent): Promise<void> {
    return this.dialogueService.createAndStream(learnerId, message, clientRequestId, send)
  }
  streamMessage(
    learnerId: string,
    sessionId: string,
    message: string,
    clientRequestId: string,
    send: SendEvent,
    retryInvocationId?: string,
    suppressUserMessage = false,
  ): Promise<void> {
    return this.dialogueService.streamMessage(learnerId, sessionId, message, clientRequestId, send, retryInvocationId, suppressUserMessage)
  }
  retryInvocation(learnerId: string, invocationId: string, send: SendEvent): Promise<void> {
    return this.dialogueService.retryInvocation(learnerId, invocationId, send)
  }

  // Assessment & requirements
  prepareAssessment(learnerId: string, sessionId: string, clientRequestId: string, mode: AssessmentMode = 'deep'): Promise<DiagnosticAssessment> {
    return this.assessmentService.prepareAssessment(learnerId, sessionId, clientRequestId, mode)
  }
  recoverFailedAssessment(learnerId: string, sessionId: string): Promise<DiagnosticAssessment | null> {
    return this.assessmentService.recoverFailedAssessment(learnerId, sessionId)
  }
  getAssessment(learnerId: string, assessmentId: string): DiagnosticAssessment {
    return this.assessmentService.getAssessment(learnerId, assessmentId)
  }
  getAssessmentReview(learnerId: string, assessmentId: string): { assessmentId: string; items: Array<Record<string, unknown>> } {
    return this.assessmentService.getAssessmentReview(learnerId, assessmentId)
  }
  submitAssessmentAnswers(
    learnerId: string,
    sessionId: string,
    assessmentId: string,
    answers: Array<{ questionId: string; value?: unknown; skipped?: boolean }>,
    clientRequestId: string,
  ): DiagnosticAssessment {
    return this.assessmentService.submitAssessmentAnswers(learnerId, sessionId, assessmentId, answers, clientRequestId)
  }
  finalizeAssessment(
    learnerId: string,
    sessionId: string,
    assessmentId: string,
    action: 'complete' | 'abandon',
    clientRequestId: string,
  ): Promise<DiagnosticAssessment> {
    return this.assessmentService.finalizeAssessment(learnerId, sessionId, assessmentId, action, clientRequestId)
  }
  addRequirementsMessage(learnerId: string, sessionId: string, message: string, clientRequestId: string): Promise<RequirementBrief> {
    return this.assessmentService.addRequirementsMessage(learnerId, sessionId, message, clientRequestId)
  }
  updateRequirementBrief(learnerId: string, sessionId: string, briefId: string, content: unknown): RequirementBrief {
    return this.assessmentService.updateRequirementBrief(learnerId, sessionId, briefId, content)
  }
  confirmRequirementBrief(learnerId: string, sessionId: string, briefId: string): RequirementBrief {
    return this.assessmentService.confirmRequirementBrief(learnerId, sessionId, briefId)
  }

  // Roadmap generation & progressive SSE subscription
  generateRoadmap(
    learnerId: string,
    sessionId: string,
    clientRequestId: string,
    replaceCurrent = false,
    requirePlanningReady = false,
  ): Promise<AgentRoadmapGeneration> {
    return this.roadmapGenerator.generateRoadmap(learnerId, sessionId, clientRequestId, replaceCurrent, requirePlanningReady)
  }
  repairCurrentRoadmap(learnerId: string, sessionId: string, clientRequestId: string): Promise<AgentRoadmapGeneration> {
    return this.roadmapGenerator.repairCurrentRoadmap(learnerId, sessionId, clientRequestId)
  }
  getRoadmapGeneration(learnerId: string, id: string): AgentRoadmapGeneration {
    return this.roadmapGenerator.getRoadmapGeneration(learnerId, id)
  }
  retryRoadmap(
    learnerId: string,
    id: string,
    replacementTarget?: { replaceCurrent: boolean; targetPlanId: string; targetRoadmapId: string },
  ): Promise<AgentRoadmapGeneration> {
    return this.roadmapGenerator.retryRoadmap(learnerId, id, replacementTarget)
  }
  recoverRoadmapGenerations(): void {
    this.roadmapGenerator.recoverRoadmapGenerations()
  }
  subscribeRoadmapGeneration(
    learnerId: string,
    generationId: string,
    listener: (msg: RoadmapStreamBroadcast) => void,
  ): { generation: AgentRoadmapGeneration; replay: RoadmapStreamBroadcast[]; isTerminal: boolean; unsubscribe: () => void } {
    const generation = this.getRoadmapGeneration(learnerId, generationId)
    const sub = this.roadmapGenerator.streamHub.subscribe(generationId, listener)
    return { generation, ...sub }
  }

  // Plan adjustment & state
  planningState(learnerId: string): AgentPlanningState {
    return this.adjustmentService.planningState(learnerId)
  }
  createPlanAdjustment(learnerId: string, planId: string, request: string, clientRequestId: string): Promise<AgentPlanAdjustment> {
    return this.adjustmentService.createPlanAdjustment(learnerId, planId, request, clientRequestId)
  }
  getPlanAdjustment(learnerId: string, id: string): AgentPlanAdjustment {
    return this.adjustmentService.getPlanAdjustment(learnerId, id)
  }
  confirmPlanAdjustment(learnerId: string, id: string): LearningPlan {
    return this.adjustmentService.confirmPlanAdjustment(learnerId, id)
  }
  markRoadmapConfirmed(learnerId: string, sessionId: string): void {
    this.adjustmentService.markRoadmapConfirmed(learnerId, sessionId)
  }

  // Legacy Zhihu knowledge-route compatibility (kept intact for existing routes/tests; M1 no longer relies on RAG for roadmap generation)
  async knowledgeRoute(learnerId: string, roadmapId: string, nodeId: string, refresh = false): Promise<unknown> {
    const node = this.db
      .prepare('SELECT n.*, r.goal, r.input_snapshot_json FROM roadmap_nodes n INNER JOIN learning_roadmaps r ON r.id = n.roadmap_id WHERE n.id = ? AND n.roadmap_id = ? AND r.learner_id = ?')
      .get(nodeId, roadmapId, learnerId) as Row | undefined
    if (!node) throw new LabError('roadmap_node_not_found', '路线节点不存在', 404)
    const profileId = (
      this.db.prepare("SELECT profile_snapshot_id FROM planning_sessions WHERE learner_id = ? AND mode = 'agent' ORDER BY updated_at DESC LIMIT 1").get(learnerId) as
        | Row
        | undefined
    )?.profile_snapshot_id as string | undefined
    const roadmapInput = json<{ sessionId?: string }>(node.input_snapshot_json, {})
    const context = roadmapInput.sessionId ? this.contextCompiler.current(learnerId, roadmapInput.sessionId) : this.contextCompiler.latestForLearner(learnerId)
    const profileSummary = context
      ? JSON.stringify({
          goal: context.goal,
          currentFocus: context.currentFocus,
          explicitFacts: context.explicitFacts,
          hypotheses: context.hypotheses,
          constraints: context.constraints,
          openQuestions: context.openQuestions,
        })
      : ''
    const queryFingerprint = fingerprint({ nodeId, profileId, contextSnapshotId: context?.snapshotId ?? null, title: text(node, 'title') })
    const existing = refresh
      ? undefined
      : (this.db
          .prepare("SELECT * FROM knowledge_route_sets WHERE roadmap_node_id = ? AND query_fingerprint = ? AND status = 'ready' ORDER BY updated_at DESC LIMIT 1")
          .get(nodeId, queryFingerprint) as Row | undefined)
    if (existing) return this.routeFrom(existing)
    if (!this.zhihu?.configured) throw new LabError('zhihu_not_configured', '知乎知识路径尚未配置', 503, true)
    const research = await this.zhihu.research({ goal: text(node, 'goal'), profileSummary, nodeTitle: text(node, 'title') })
    const intent = json<{ topicKeywords?: string[] }>(node.experiment_intent_json, {})
    const intentQuery = Array.isArray(intent.topicKeywords) && intent.topicKeywords.length > 0
      ? intent.topicKeywords.slice(0, 3).join(' ')
      : ''
    const researchQueries = research
      .split(/[\n。；;]/)
      .map((item) => item.replace(/^[-*\d.、#\s]+/, '').trim())
      .filter((item) => item.length > 4 && !/^(知识地形|典型问题|公开搜索意图|搜索意图|学习路径)[:：]?$/.test(item))
      .slice(0, 2)
    const searchQueries = [...new Set([text(node, 'title'), intentQuery, ...researchQueries].filter((item) => item.length > 2))].slice(0, 3)
    const candidates: Awaited<ReturnType<ZhihuOpenApiClient['search']>> = []
    for (let i = 0; i < searchQueries.length; i += 1) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 450))
      try {
        const items = await this.zhihu!.search(searchQueries[i]!, 5)
        candidates.push(...items)
        if (new Set(candidates.map((item) => item.url)).size >= 3) break
      } catch (error) {
        if (candidates.length === 0 && i === searchQueries.length - 1) throw error
      }
    }
    const unique = [...new Map(candidates.map((item) => [item.url, item])).values()].slice(0, 3)
    if (unique.length === 0) throw new LabError('zhihu_empty_result', '知乎没有返回可用材料', 503, true)
    const setId = randomUUID()
    const now = new Date().toISOString()
    const tx = this.db.transaction(() => {
      const oldSets = this.db
        .prepare('SELECT id FROM knowledge_route_sets WHERE learner_id = ? AND roadmap_node_id = ? AND query_fingerprint = ?')
        .all(learnerId, nodeId, queryFingerprint) as Array<{ id: string }>
      for (const old of oldSets) {
        this.db.prepare('DELETE FROM knowledge_route_feedback WHERE route_set_id = ?').run(old.id)
        this.db.prepare('DELETE FROM knowledge_route_items WHERE route_set_id = ?').run(old.id)
        this.db.prepare('DELETE FROM knowledge_route_sets WHERE id = ?').run(old.id)
      }
      this.db
        .prepare(
          "INSERT INTO knowledge_route_sets(id, learner_id, roadmap_node_id, profile_snapshot_id, query_fingerprint, status, research_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?)",
        )
        .run(setId, learnerId, nodeId, profileId ?? null, queryFingerprint, JSON.stringify({ research, queries: searchQueries }), now, now)
      const insert = this.db.prepare(
        'INSERT INTO knowledge_route_items(id, route_set_id, source_item_id, position, role, reason, learning_question) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      unique.forEach((item, index) => {
        const saved = this.repository.saveSource(item)
        insert.run(
          randomUUID(),
          setId,
          saved.id,
          index + 1,
          index === 0 ? 'foundation' : index === 1 ? 'case' : 'extension',
          `与“${text(node, 'title')}”相关`,
          `读完后，尝试说明它如何帮助你理解${text(node, 'title')}。`,
        )
      })
    })
    tx()
    return this.routeFrom(this.db.prepare('SELECT * FROM knowledge_route_sets WHERE id = ?').get(setId) as Row)
  }

  private routeFrom(row: Row): unknown {
    const items = (
      this.db
        .prepare(
          'SELECT k.*, s.title, s.author, s.url, s.excerpt, s.retrieved_at FROM knowledge_route_items k INNER JOIN source_items s ON s.id = k.source_item_id WHERE k.route_set_id = ? ORDER BY k.position',
        )
        .all(text(row, 'id')) as Row[]
    ).map((item) => ({
      id: text(item, 'id'),
      sourceItemId: text(item, 'source_item_id'),
      position: number(item, 'position'),
      role: text(item, 'role'),
      reason: text(item, 'reason'),
      learningQuestion: text(item, 'learning_question'),
      source: {
        title: text(item, 'title'),
        author: nullable(item, 'author'),
        url: text(item, 'url'),
        excerpt: text(item, 'excerpt'),
        retrievedAt: text(item, 'retrieved_at'),
      },
    }))
    return { id: text(row, 'id'), roadmapNodeId: text(row, 'roadmap_node_id'), status: text(row, 'status'), research: json(row.research_json, {}), items }
  }

  feedback(learnerId: string, routeSetId: string, sourceItemId: string, value: 'read' | 'too_hard' | 'too_easy' | 'irrelevant' | 'helpful'): void {
    const owner = this.db.prepare('SELECT id FROM knowledge_route_sets WHERE id = ? AND learner_id = ?').get(routeSetId, learnerId)
    if (!owner) throw new LabError('knowledge_route_not_found', '知识路径不存在', 404)
    const item = this.db
      .prepare('SELECT id FROM knowledge_route_items WHERE route_set_id = ? AND source_item_id = ?')
      .get(routeSetId, sourceItemId)
    if (!item) throw new LabError('knowledge_source_not_found', '材料不属于当前知识路径', 404)
    this.db
      .prepare('INSERT OR IGNORE INTO knowledge_route_feedback(id, learner_id, route_set_id, source_item_id, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), learnerId, routeSetId, sourceItemId, value, new Date().toISOString())
  }
}
