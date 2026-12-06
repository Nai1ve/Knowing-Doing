import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { LearnerResumeContext } from '../product-types.js'
import type { PlanningContextPacket } from '../planning-context.js'
import type { AgentPracticeEnvironment } from '../practice-environment-catalog.js'
import type { KnowledgeCard } from './knowledge-card-repository.js'

export type Row = Record<string, unknown>

export const REQUIRED_TOPICS = [
  ['goal_deadline', '目标与期限', 1],
  ['projects', '真实项目经历', 2],
  ['responsibility', '实际职责与决策范围', 3],
  ['strengths_gaps', '当前强弱项', 4],
  ['time_constraints', '每周投入与约束', 5],
  ['outcome', '预期产出', 6],
] as const

export type AssessmentMode = 'quick' | 'deep'

export const LearnerLevelSchema = z.enum(['unknown', 'exposed', 'applied', 'independent', 'advanced'])
export type LearnerLevel = z.infer<typeof LearnerLevelSchema>

export const SupportedRuntimeSchema = z.enum([
  'python',
  'mysql',
  'linux_shell',
  'redis',
  'kafka',
  'nginx',
  'go',
  'postgresql',
])
export type SupportedRuntime = z.infer<typeof SupportedRuntimeSchema>

/**
 * Standard handoff contract from M1 Planning Agent to M2 Env Builder (01-CONTRACTS.md §4.2).
 */
export const NodeExperimentIntentSchema = z.object({
  nodeId: z.string().min(1),
  knowledgeCardId: z.string().min(1).optional(),
  title: z.string().min(1).max(160),
  objective: z.string().min(1).max(600),
  targetGap: z.string().min(1).max(400),
  learnerLevel: LearnerLevelSchema,
  suggestedRuntime: SupportedRuntimeSchema,
  verificationGoal: z.string().min(1).max(500),
  topicKeywords: z.array(z.string().min(1).max(80)).min(1).max(12),
})
export type NodeExperimentIntent = z.infer<typeof NodeExperimentIntentSchema>

export const NodeExperimentIntentDraftSchema = NodeExperimentIntentSchema.omit({ nodeId: true }).partial()
export type NodeExperimentIntentDraft = z.infer<typeof NodeExperimentIntentDraftSchema>

export const ProfileDeltaSchema = z.object({
  coveredTopics: z.array(z.string()).default([]),
  dimensions: z
    .array(
      z.object({
        key: z.string().min(1),
        level: LearnerLevelSchema,
        confidence: z.number().min(0).max(1),
        summary: z.string(),
        nextValidation: z.string(),
      }),
    )
    .default([]),
  evidence: z
    .array(
      z.object({
        topicKey: z.string().nullable().optional(),
        sourceType: z.enum([
          'user_message',
          'resume',
          'reading',
          'concept',
          'lab',
          'workspace',
          'workspace_verification',
          'diagnostic_assessment',
        ]),
        sourceId: z.string(),
        excerpt: z.string(),
      }),
    )
    .default([]),
  supportedPracticeCandidates: z
    .array(
      z.object({
        capabilityKey: z.string().min(1),
        rationale: z.string().min(1).max(500),
        evidenceRefs: z.array(z.string().min(1)).min(1).max(6),
      }),
    )
    .max(4)
    .default([]),
  followUpTopic: z.string().nullable().optional(),
})

export const AssessmentQuestionSchema = z
  .object({
    dimensionKey: z.string().trim().min(1).max(80),
    type: z.enum(['single_choice', 'multiple_choice', 'short_text', 'scenario']),
    difficulty: z.enum(['foundation', 'applied', 'advanced']),
    prompt: z.string().trim().min(8).max(1200),
    options: z
      .array(
        z.object({
          value: z.string().trim().min(1).max(120),
          label: z.string().trim().min(1).max(240),
        }),
      )
      .max(8)
      .default([]),
    rubric: z.object({
      criteria: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
      evidenceSignals: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
    }),
    referenceAnswer: z.unknown(),
  })
  .superRefine((value, ctx) => {
    if (['single_choice', 'multiple_choice'].includes(value.type) && value.options.length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: '选择题至少需要两个选项' })
    }
    if (['short_text', 'scenario'].includes(value.type) && value.options.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: '文本和场景题不能包含选项' })
    }
  })

export const AssessmentDimensionSchema = z.object({
  key: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  rationale: z.string().trim().min(1).max(400),
})

export function buildAssessmentSchema(mode: AssessmentMode = 'deep') {
  const minDimensions = mode === 'quick' ? 3 : 4
  const maxDimensions = mode === 'quick' ? 4 : 6
  const minQuestions = mode === 'quick' ? 6 : 12
  const maxQuestions = mode === 'quick' ? 8 : 15
  const minPerDimension = mode === 'quick' ? 1 : 2

  return z
    .object({
      dimensions: z.array(AssessmentDimensionSchema).min(minDimensions).max(maxDimensions),
      questions: z.array(AssessmentQuestionSchema).min(minQuestions).max(maxQuestions),
    })
    .superRefine((value, ctx) => {
      const keys = new Set(value.dimensions.map((dimension) => dimension.key))
      value.questions.forEach((question, index) => {
        if (!keys.has(question.dimensionKey)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['questions', index, 'dimensionKey'],
            message: '题目必须属于已声明的维度',
          })
        }
      })
      for (const key of keys) {
        if (value.questions.filter((question) => question.dimensionKey === key).length < minPerDimension) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['questions'],
            message: `能力维度 ${key} 至少需要 ${minPerDimension} 道题`,
          })
        }
      }
      const prompts = value.questions.map((question) => question.prompt.trim().toLocaleLowerCase())
      if (new Set(prompts).size !== prompts.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['questions'], message: '诊断题不能重复' })
      }
      for (const difficulty of ['foundation', 'applied', 'advanced'] as const) {
        if (!value.questions.some((question) => question.difficulty === difficulty)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['questions'],
            message: `诊断题必须包含 ${difficulty} 难度`,
          })
        }
      }
      if (!value.questions.some((question) => question.type === 'scenario')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['questions'], message: '诊断题必须包含场景题' })
      }
    })
}

export const AssessmentSchema = buildAssessmentSchema('deep')
export const QuickAssessmentSchema = buildAssessmentSchema('quick')

export const AssessmentEvaluationSchema = z.object({
  dimensions: z
    .array(
      z.object({
        key: z.string().min(1),
        level: LearnerLevelSchema,
        confidence: z.number().min(0).max(1),
        summary: z.string().min(1).max(500),
        nextValidation: z.string().min(1).max(500),
        evidence: z.array(z.string().min(1).max(500)).max(5).default([]),
      }),
    )
    .min(1)
    .max(6),
  summary: z.string().min(1).max(1200),
  questionResults: z
    .array(
      z.object({
        questionId: z.string().min(1),
        outcome: z.enum(['correct', 'partial', 'incorrect', 'unverified']),
        explanation: z.string().min(1).max(600),
      }),
    )
    .max(15)
    .default([]),
})

export const RequirementBriefSchema = z.object({
  goal: z.string().min(1).max(500),
  targetOutcome: z.string().min(1).max(800),
  deadline: z.string().max(200).nullable().default(null),
  weeklyCommitment: z.string().max(200).nullable().default(null),
  preferredDeliverable: z.string().max(400).nullable().default(null),
  constraints: z.array(z.string().min(1).max(400)).max(8).default([]),
  priorities: z.array(z.string().min(1).max(300)).min(1).max(8),
  evidenceNotes: z.array(z.string().min(1).max(500)).max(8).default([]),
  openQuestions: z.array(z.string().min(1).max(400)).max(8).default([]),
})

export const RoadmapNodeDraftSchema = z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
  parentKey: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/).nullable(),
  type: z.enum(['domain', 'capability', 'concept', 'lab', 'project']),
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(500),
  points: z.array(z.string().min(1).max(100)).max(8).default([]),
  standard: z.string().min(1).max(500),
  minutes: z.number().int().positive().max(600),
  priority: z.number().int().positive().max(100),
  mode: z.enum(['knowledge', 'lab', 'workspace', 'unavailable']),
  capabilityKey: z.string().trim().min(1).max(160).nullable().optional(),
  exerciseProfileKey: z.string().trim().min(1).max(160).nullable().optional(),
  caseIntent: z.string().nullable().default(null),
  contextKeys: z.array(z.string()).max(8).default([]),
  knowledgeCardId: z.string().trim().min(1).max(120).nullable().optional(),
  experimentIntent: NodeExperimentIntentDraftSchema.nullable().optional(),
})

export const RoadmapPlanSchema = z
  .object({
    nodes: z.array(RoadmapNodeDraftSchema).min(1).max(80),
    unitKeys: z.array(z.string()).min(1).max(6),
    dependencies: z.array(z.object({ nodeKey: z.string(), dependsOnKey: z.string() })).max(80).default([]),
  })
  .superRefine((value, context) => {
    const nodes = new Map(value.nodes.map((node) => [node.key, node]))
    value.unitKeys.forEach((key, index) => {
      const node = nodes.get(key)
      if (!node) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['unitKeys', index],
          message: `学习单元不存在：${key}`,
        })
      } else if (node.type === 'domain' || node.type === 'capability') {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['unitKeys', index],
          message: `能力域和能力分支不能作为学习单元：${key}`,
        })
      }
    })
  })

export const DomainPhaseSchema = z.object({
  domains: z
    .array(
      z.object({
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
        title: z.string().min(1).max(120),
        summary: z.string().min(1).max(500),
        points: z.array(z.string().min(1).max(100)).max(8).default([]),
        standard: z.string().min(1).max(500),
        minutes: z.number().int().positive().max(600),
        priority: z.number().int().positive().max(100),
        contextKeys: z.array(z.string()).max(8).default([]),
      }),
    )
    .min(2)
    .max(6),
})

export const ModulePhaseSchema = z.object({
  modules: z
    .array(
      z.object({
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
        domainKey: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
        title: z.string().min(1).max(120),
        summary: z.string().min(1).max(500),
        points: z.array(z.string().min(1).max(100)).max(8).default([]),
        standard: z.string().min(1).max(500),
        minutes: z.number().int().positive().max(600),
        priority: z.number().int().positive().max(100),
        contextKeys: z.array(z.string()).max(8).default([]),
      }),
    )
    .min(1)
    .max(30),
})

export const UnitPhaseSchema = z.object({
  units: z
    .array(
      RoadmapNodeDraftSchema.extend({
        parentKey: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
        type: z.enum(['concept', 'lab', 'project']),
      }),
    )
    .min(1)
    .max(60),
  unitKeys: z.array(z.string()).min(1).max(4),
})

export const ExecutionProposalOptionSchema = z.object({
  unitKey: z.string().min(1),
  rationale: z.array(z.string().min(1).max(300)).min(1).max(4),
  orderedInitialUnitKeys: z.array(z.string()).min(1).max(6),
})

export const ExecutionProposalSchema = z.object({
  recommendedUnitKey: z.string().min(1),
  options: z.array(ExecutionProposalOptionSchema).min(1).max(3),
})

export const PlanAdjustmentProposalSchema = z.object({
  unitKeys: z.array(z.string().min(1)).min(1).max(4),
  rationale: z.array(z.string().min(1).max(300)).min(1).max(4),
  appendGym: z.object({ capabilityKey: z.string().min(1) }).nullable().optional(),
})

export const CriticReviewSchema = z
  .object({
    executionProposal: ExecutionProposalSchema.optional(),
    unitKeys: z.array(z.string()).min(1).max(6).optional(),
    dependencies: z.array(z.object({ nodeKey: z.string(), dependsOnKey: z.string() })).max(80).default([]),
    revisions: z
      .array(
        z.object({
          key: z.string(),
          title: z.string().min(1).max(120).optional(),
          summary: z.string().min(1).max(500).optional(),
          standard: z.string().min(1).max(500).optional(),
          points: z.array(z.string().min(1).max(100)).max(8).optional(),
          minutes: z.number().int().positive().max(600).optional(),
          priority: z.number().int().positive().max(100).optional(),
        }),
      )
      .max(80)
      .default([]),
  })
  .superRefine((value, context) => {
    if (!value.executionProposal && (!value.unitKeys || value.unitKeys.length === 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['executionProposal'],
        message: 'critic 必须返回 executionProposal',
      })
    }
  })

export type DomainPhase = z.infer<typeof DomainPhaseSchema>
export type ModulePhase = z.infer<typeof ModulePhaseSchema>
export type UnitPhase = z.infer<typeof UnitPhaseSchema>
export type CriticReview = z.infer<typeof CriticReviewSchema>
export type ExecutionProposal = z.infer<typeof ExecutionProposalSchema>
export type ExecutionProposalOption = z.infer<typeof ExecutionProposalOptionSchema>
export type ProfileDeltaInput = z.input<typeof ProfileDeltaSchema>
export type ProfileDelta = z.infer<typeof ProfileDeltaSchema>
export type PlanAdjustmentProposal = z.infer<typeof PlanAdjustmentProposalSchema>
export type RoadmapNodeDraft = z.infer<typeof RoadmapNodeDraftSchema>
export type RoadmapPlan = z.infer<typeof RoadmapPlanSchema> & { executionProposal: ExecutionProposal | null }
export type RoadmapPhase = 'domain' | 'module' | 'unit' | 'critic'
export type RoadmapPhaseEvent = {
  phase: RoadmapPhase
  scopeKey?: string | null
  status: 'started' | 'succeeded' | 'failed'
  output?: unknown
}
export type RoadmapPhaseCallback = (event: RoadmapPhaseEvent) => Promise<void> | void
export type RoadmapGenerationCache = { domain?: unknown; module?: unknown; units: Record<string, unknown>; critic?: unknown }
export type ValidationIssue = { path: string; code: string; message: string }
export type AssessmentDraftQuestion = z.infer<typeof AssessmentQuestionSchema>
export type AssessmentDimension = z.infer<typeof AssessmentDimensionSchema>
export type AssessmentDraft = z.infer<typeof AssessmentSchema>

export function normalizeProfileDelta(value: ProfileDeltaInput): ProfileDelta {
  return ProfileDeltaSchema.parse(value)
}

export interface ResumeFactCard {
  filename: string
  detectedDomains: SupportedRuntime[]
  techKeywords: string[]
  experienceHighlights: string[]
  knownTopics: string[]
  summary: string
}

export type PlanningDiagnosticStage =
  | 'baseline'
  | 'assessment_preparing'
  | 'assessment_answering'
  | 'assessment_evaluating'
  | 'requirements'
  | 'requirements_review'
  | 'ready'
  | 'generating'
  | 'proposed'
  | 'confirmed'

export interface PlanningReadiness {
  ready: boolean
  canGenerateRoadmap: boolean
  blockers: string[]
  stage: PlanningDiagnosticStage
  nextAction: string | null
}

export interface PlanningProgress {
  completed: number
  total: number
  current: number
  label?: string
}

export interface AssessmentQuestion {
  id: string
  key: string
  position: number
  dimensionKey: string
  type: 'single_choice' | 'multiple_choice' | 'short_text' | 'scenario'
  difficulty: 'foundation' | 'applied' | 'advanced'
  prompt: string
  options: Array<{ value: string; label: string }>
}

export interface DiagnosticAssessment {
  id: string
  planningSessionId: string
  version: number
  mode: AssessmentMode
  status: 'preparing' | 'answering' | 'evaluating' | 'completed' | 'abandoned' | 'failed' | 'superseded'
  recoveredFromFailure: boolean
  dimensions: Array<{ key: string; title: string; rationale: string }>
  questions: AssessmentQuestion[]
  answers: Record<string, unknown>
  skipped: string[]
  currentQuestionIndex: number
  progress: PlanningProgress
  answerCount: number
  summary: {
    id: string
    status: DiagnosticAssessment['status']
    dimensions: Array<{
      key: string
      label: string
      level: string
      confidence: number
      evidence: string[]
      nextValidation: string
    }>
  } | null
  evaluation: z.infer<typeof AssessmentEvaluationSchema> | null
  error: string | null
  createdAt: string
  updatedAt: string
}

export interface RequirementBrief {
  id: string
  version: number
  status: 'draft' | 'confirmed' | 'superseded'
  content: z.infer<typeof RequirementBriefSchema>
  confirmedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface PhasedPlanningStatus {
  sessionId: string
  stage: PlanningDiagnosticStage
  baselineTurns: number
  assessment: DiagnosticAssessment | null
  requirementBrief: RequirementBrief | null
  readiness: PlanningReadiness
}

export interface AgentPlanningMessage {
  id: string
  sequence: number
  role: 'user' | 'assistant' | 'system'
  content: string
  metadata: Record<string, unknown>
  createdAt: string
}

export interface AgentPlanningTopic {
  key: string
  label: string
  priority: number
  status: 'unknown' | 'covered' | 'needs_follow_up'
  evidenceRefs: string[]
}

export interface AgentProfileDimension {
  key: string
  level: LearnerLevel
  confidence: number
  summary: string
  nextValidation: string
}

export interface AgentProfile {
  id: string
  version: number
  summary: Record<string, unknown>
  dimensions: AgentProfileDimension[]
  evidence: Array<{
    id: string
    topicKey: string | null
    sourceType: string
    sourceId: string
    excerpt: string
    createdAt: string
  }>
}

export interface AgentRoadmapGeneration {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'interrupted'
  phase: RoadmapPhase | 'completed' | 'failed'
  scopeKey?: string | null
  attemptCount: number
  roadmapId: string | null
  failureCode: string | null
  failureMessage: string | null
  updatedAt: string
}

export interface AgentPlanningSession {
  id: string
  learnerId: string
  goal: string
  status: string
  mode: 'agent'
  agentStatus: string
  stage: PlanningDiagnosticStage
  diagnosticStage: PlanningDiagnosticStage
  progress: PlanningProgress
  readiness: PlanningReadiness
  assessment: DiagnosticAssessment | null
  requirementBrief: RequirementBrief | null
  revision: number
  messages: AgentPlanningMessage[]
  requiredTopics: AgentPlanningTopic[]
  profile: AgentProfile | null
  resume: unknown
  roadmapId: string | null
  roadmapGeneration: AgentRoadmapGeneration | null
  createdAt: string
  updatedAt: string
}

export interface AgentPlanningState {
  session: {
    id: string
    goal: string
    status: string
    agentStatus: string
    revision: number
    roadmapId: string | null
    updatedAt: string
  } | null
  generation: AgentRoadmapGeneration | null
  currentPlan: {
    id: string
    title: string
    goal: string
    status: string
    planState: string
    roadmapId: string | null
  } | null
}

export interface AgentPlanAdjustment {
  id: string
  learnerId: string
  planId: string
  basePlanRevision: number
  status: 'ready' | 'confirmed' | 'failed' | 'superseded'
  request: string
  proposal: PlanAdjustmentProposal
  diff: { before: string[]; after: string[]; rationale: string[] }
  provider: string
  failureCode: string | null
  failureMessage: string | null
  confirmedAt: string | null
  createdAt: string
  updatedAt: string
}

export type PlanningStreamEvent =
  | { type: 'accepted'; invocationId: string; sessionId: string }
  | { type: 'assistant_delta'; invocationId: string; delta: string }
  | {
      type: 'profile_updated'
      invocationId: string
      profileSnapshotId: string
      coveredTopics: string[]
      pendingTopics: string[]
      dimensions: ProfileDelta['dimensions']
    }
  | {
      type: 'roadmap_readiness'
      invocationId: string
      readiness: 'ready' | 'blocked'
      coveredTopicCount: number
      pendingTopicCount: number
    }
  | { type: 'next_question'; invocationId: string; question: string; topicKey: string | null; canGenerateRoadmap: boolean }
  | { type: 'planning_stage'; sessionId: string; stage: PlanningDiagnosticStage; readiness: PlanningReadiness }
  | {
      type: 'stage_changed'
      invocationId: string
      stage: PlanningDiagnosticStage
      progress?: PlanningProgress
      readiness?: PlanningReadiness
      session?: AgentPlanningSession
    }
  | { type: 'readiness_changed'; invocationId: string; readiness: PlanningReadiness }
  | { type: 'completed'; invocationId: string; session: AgentPlanningSession }
  | { type: 'failed'; invocationId: string; code: string; message: string; retryable: boolean }

export type SendEvent = (event: PlanningStreamEvent) => Promise<void> | void

export interface AssessmentQuestionSlot {
  id: string
  position: number
  dimensionKey: string
  type: 'single_choice' | 'multiple_choice' | 'short_text' | 'scenario'
  difficulty: 'foundation' | 'applied' | 'advanced'
}

export interface AssessmentContentGenerationInput {
  goal: string
  mode?: AssessmentMode
  messages: AgentPlanningMessage[]
  resumeText?: string | null
  resumeFactCard?: ResumeFactCard | null
  context: PlanningContextPacket | null
  dimensions: AssessmentDimension[]
  slots: AssessmentQuestionSlot[]
  repair?: { invalidSlotIds: string[]; previousOutput?: unknown }
}

export interface AssessmentDimensionGenerationInput {
  goal: string
  mode?: AssessmentMode
  messages: AgentPlanningMessage[]
  resumeText?: string | null
  resumeFactCard?: ResumeFactCard | null
  context: PlanningContextPacket | null
}

export interface RoadmapGenerationProviderInput {
  goal: string
  messages: AgentPlanningMessage[]
  context: PlanningContextPacket | null
  planningEvidence?: {
    assessment: z.infer<typeof AssessmentEvaluationSchema> | null
    requirementBrief: z.infer<typeof RequirementBriefSchema> | null
  }
  knowledgeCards?: KnowledgeCard[]
  masteredDimensions?: string[]
  cached?: RoadmapGenerationCache
  onPhase: RoadmapPhaseCallback
  practiceEnvironments?: AgentPracticeEnvironment[]
}

export interface PlanningProvider {
  readonly providerName: string
  readonly modelName: string
  stream(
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
  ): Promise<string>
  interpret(input: {
    userMessage: string
    assistantMessage: string
    messages: AgentPlanningMessage[]
    resumeText?: string | null
    resumeFactCard?: ResumeFactCard | null
    context?: PlanningContextPacket | null
    practiceEnvironments?: AgentPracticeEnvironment[]
  }): Promise<ProfileDeltaInput>
  generateRoadmap?(input: RoadmapGenerationProviderInput): Promise<RoadmapPlan>
  adjustPlan?(input: {
    request: string
    goal: string
    currentUnitKey: string
    planUnits: Array<{ nodeKey: string; title: string; status: string }>
    candidateNodes: Array<{ nodeKey: string; title: string; nodeType: string }>
    context: PlanningContextPacket | null
  }): Promise<PlanAdjustmentProposal>
  generateAssessment?(input: {
    goal: string
    mode?: AssessmentMode
    messages: AgentPlanningMessage[]
    resumeText?: string | null
    resumeFactCard?: ResumeFactCard | null
    context: PlanningContextPacket | null
  }): Promise<AssessmentDraft>
  generateAssessmentDimensions?(input: AssessmentDimensionGenerationInput): Promise<unknown>
  generateAssessmentContent?(input: AssessmentContentGenerationInput): Promise<unknown>
  evaluateAssessment?(input: {
    goal: string
    dimensions: AssessmentDimension[]
    questions: Array<AssessmentDraftQuestion & { id: string }>
    answers: Array<{ questionId: string; value: unknown }>
  }): Promise<z.infer<typeof AssessmentEvaluationSchema>>
  generateRequirementBrief?(input: {
    goal: string
    assessment: DiagnosticAssessment | null
    messages: string[]
    previous: z.infer<typeof RequirementBriefSchema> | null
  }): Promise<z.infer<typeof RequirementBriefSchema>>
}

export class PlanningAgentError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = true,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'PlanningAgentError'
  }
}

export function stripThinking(value: string): string {
  return value
    .replace(/<think(?:ing)?>([\s\S]*?)<\/(?:think|thinking)>/gi, '')
    .replace(/<\|(?:thinking|reasoning)[\s\S]*?<\|end(?:thinking|reasoning)\|>/gi, '')
}

export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function phaseResult(value: unknown): unknown {
  if (value && typeof value === 'object' && 'result' in value) return (value as { result: unknown }).result
  return value
}

export function text(row: Row, key: string): string {
  return String(row[key])
}

export function nullable(row: Row, key: string): string | null {
  return row[key] == null ? null : String(row[key])
}

export function number(row: Row, key: string): number {
  return Number(row[key])
}

export function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function resumeSnippet(resume: LearnerResumeContext | null, focus: string, limit = 20): string | null {
  if (!resume) return null
  const terms = [...new Set((focus.toLowerCase().match(/[a-z0-9+#.]{2,}|[\u4e00-\u9fff]{2,}/g) ?? []).slice(0, 24))]
  const chunks = [...resume.chunks]
    .map((chunk) => ({
      chunk,
      score: terms.reduce((score, term) => score + (chunk.content.toLowerCase().includes(term) ? 1 : 0), 0),
    }))
    .sort((left, right) => right.score - left.score || left.chunk.position - right.chunk.position)
    .slice(0, limit)
  return chunks.map(({ chunk }) => `[简历片段 ${chunk.position}] ${chunk.content}`).join('\n\n').slice(0, 60_000) || null
}

export function resumeEvidence(resume: LearnerResumeContext | null, focus: string): ProfileDelta['evidence'] {
  if (!resume) return []
  const selected = resumeSnippet(resume, focus)
  if (!selected) return []
  const selectedPositions = new Set([...selected.matchAll(/\[简历片段 (\d+)\]/g)].map((match) => Number(match[1])))
  return resume.chunks
    .filter((chunk) => selectedPositions.has(chunk.position))
    .map((chunk) => ({ topicKey: null, sourceType: 'resume' as const, sourceId: chunk.id, excerpt: chunk.content }))
}

export function generationFrom(row: Row | undefined): AgentRoadmapGeneration | null {
  if (!row) return null
  return {
    id: text(row, 'id'),
    status: text(row, 'status') as AgentRoadmapGeneration['status'],
    phase: text(row, 'phase') as AgentRoadmapGeneration['phase'],
    scopeKey: nullable(row, 'scope_key'),
    attemptCount: number(row, 'attempt_count'),
    roadmapId: nullable(row, 'roadmap_id'),
    failureCode: nullable(row, 'failure_code'),
    failureMessage: nullable(row, 'failure_message'),
    updatedAt: text(row, 'updated_at'),
  }
}

export function adjustmentFrom(row: Row | undefined): AgentPlanAdjustment | null {
  if (!row) return null
  return {
    id: text(row, 'id'),
    learnerId: text(row, 'learner_id'),
    planId: text(row, 'plan_id'),
    basePlanRevision: number(row, 'base_plan_revision'),
    status: text(row, 'status') as AgentPlanAdjustment['status'],
    request: text(row, 'request_text'),
    proposal: json<PlanAdjustmentProposal>(row.proposal_json, { unitKeys: [], rationale: [] }),
    diff: json(row.diff_json, { before: [], after: [], rationale: [] }),
    provider: text(row, 'provider'),
    failureCode: nullable(row, 'failure_code'),
    failureMessage: nullable(row, 'failure_message'),
    confirmedAt: nullable(row, 'confirmed_at'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
  }
}

/**
 * Whitelist projection for public assessment questions.
 * Physically guarantees private grading fields (`rubric`, `referenceAnswer`, `answerKey`, `answerHash`)
 * can never leak into API responses (01-CONTRACTS.md §4.3).
 */
export function toPublicAssessmentQuestion(row: Row): AssessmentQuestion {
  return {
    id: text(row, 'id'),
    key: text(row, 'id'),
    position: number(row, 'position'),
    dimensionKey: text(row, 'dimension_key'),
    type: text(row, 'question_type') as AssessmentQuestion['type'],
    difficulty: (nullable(row, 'difficulty') ?? 'foundation') as AssessmentQuestion['difficulty'],
    prompt: text(row, 'prompt'),
    options: json<Array<{ value: string; label: string }>>(row.options_json, []),
  }
}
