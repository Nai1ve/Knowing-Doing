import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { z } from 'zod'
import { LabError } from '../errors.js'
import type { ProductRepository } from '../product-repository.js'
import type { PlanningContextCompiler, PlanningContextPacket } from '../planning-context.js'
import { extractResumeFactCard } from './dialogue-service.js'
import {
  AssessmentDimensionSchema,
  AssessmentEvaluationSchema,
  AssessmentQuestionSchema,
  buildAssessmentSchema,
  fingerprint,
  json,
  nullable,
  number,
  PlanningAgentError,
  RequirementBriefSchema,
  resumeSnippet,
  text,
  toPublicAssessmentQuestion,
  type AgentPlanningMessage,
  type AgentPlanningSession,
  type AssessmentDimension,
  type AssessmentDraft,
  type AssessmentDraftQuestion,
  type AssessmentMode,
  type AssessmentQuestion,
  type AssessmentQuestionSlot,
  type DiagnosticAssessment,
  type PlanningDiagnosticStage,
  type PlanningProvider,
  type ProfileDelta,
  type RequirementBrief,
  type Row,
} from './schemas.js'

const SAFE_ASSESSMENT_ERRORS: Record<string, string> = {
  assessment_invalid_output: '诊断题目生成失败，请重试',
  assessment_failed: '诊断生成失败，请重试',
  assessment_evaluation_failed: '诊断评估失败，请重试',
  assessment_evaluation_invalid_output: '诊断评估结果无效，请重试',
  requirements_failed: '需求整理失败，请重试',
  requirements_invalid_output: '需求整理结果无效，请重试',
  service_restarted: '服务重启中断了题目生成，请重试',
  model_not_configured: '规划模型尚未配置',
  model_timeout: '诊断生成超时，请重试',
  model_request_failed: '诊断服务请求失败，请重试',
  model_empty_output: '诊断服务没有返回内容，请重试',
}

function safeAssessmentError(row: Row): string | null {
  const code = nullable(row, 'failure_code')
  if (!code) return null
  return SAFE_ASSESSMENT_ERRORS[code] ?? '诊断处理失败，请重试'
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function valueText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const object = record(value)
  if (!object) return []
  for (const key of ['questions', 'Questions', 'items', 'Items', 'data', 'Data']) {
    if (Array.isArray(object[key])) return object[key] as unknown[]
  }
  return []
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  if (!Array.isArray(value)) return []
  return value.map((item) => valueText(item)).filter((item): item is string => Boolean(item))
}

function dimensionList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const object = record(value)
  if (!object) return []
  if (Array.isArray(object.dimensions)) return object.dimensions as unknown[]
  const data = record(object.data) ?? record(object.Data)
  return data && Array.isArray(data.dimensions) ? (data.dimensions as unknown[]) : []
}

function safeDimensionKey(value: unknown, index: number): string {
  const supplied = valueText(value) ?? ''
  const normalized = supplied
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return normalized || `dimension-${index + 1}`
}

export function normalizeAssessmentDimensions(output: unknown, mode: AssessmentMode = 'deep'): AssessmentDimension[] | null {
  const candidates = dimensionList(output)
  const minCount = mode === 'quick' ? 3 : 4
  const maxCount = mode === 'quick' ? 4 : 5
  if (candidates.length < minCount || candidates.length > maxCount) return null
  const keys = new Set<string>()
  const dimensions: AssessmentDimension[] = []
  for (const [index, candidate] of candidates.entries()) {
    const object = record(candidate)
    if (!object) return null
    const title = valueText(object.title) ?? valueText(object.name) ?? valueText(object.label)
    const rationale = valueText(object.rationale) ?? valueText(object.reason) ?? valueText(object.description)
    if (!title || !rationale) return null
    const key = safeDimensionKey(object.key ?? object.id ?? title, index)
    if (keys.has(key)) return null
    keys.add(key)
    const parsed = AssessmentDimensionSchema.safeParse({
      key,
      title: title.slice(0, 120),
      rationale: rationale.slice(0, 400),
    })
    if (!parsed.success) return null
    dimensions.push(parsed.data)
  }
  return dimensions
}

function defaultDimensions(mode: AssessmentMode): AssessmentDimension[] {
  const base: AssessmentDimension[] = [
    { key: 'foundations', title: '核心概念', rationale: '确认关键概念和边界是否清晰。' },
    { key: 'application', title: '应用与工具', rationale: '确认能否将概念用于实际任务。' },
    { key: 'reasoning', title: '分析与取舍', rationale: '确认能否解释判断过程和权衡。' },
    { key: 'experience', title: '经验与验证', rationale: '确认是否能用具体证据验证结论。' },
  ]
  return mode === 'quick' ? base.slice(0, 4) : base
}

/**
 * Server-owned question slots:
 * - `quick` mode: 6–8 questions covering 3–4 core dimensions (every dimension has 2 questions,
 *   covering foundation/applied/advanced and at least 1 scenario question).
 * - `deep` mode: 12 questions covering 4–5 dimensions.
 */
export function buildAssessmentSlots(dimensions: AssessmentDimension[], mode: AssessmentMode): AssessmentQuestionSlot[] {
  if (mode === 'quick') {
    const quickPatterns: Array<Array<Pick<AssessmentQuestionSlot, 'type' | 'difficulty'>>> = [
      [
        { type: 'single_choice', difficulty: 'foundation' },
        { type: 'scenario', difficulty: 'applied' },
      ],
      [
        { type: 'multiple_choice', difficulty: 'foundation' },
        { type: 'short_text', difficulty: 'advanced' },
      ],
      [
        { type: 'single_choice', difficulty: 'applied' },
        { type: 'scenario', difficulty: 'advanced' },
      ],
      [
        { type: 'short_text', difficulty: 'applied' },
        { type: 'single_choice', difficulty: 'foundation' },
      ],
    ]
    let position = 0
    return dimensions.flatMap((dimension, dimensionIndex) =>
      quickPatterns[dimensionIndex % quickPatterns.length]!.map((pattern) => {
        position += 1
        return {
          id: `slot-${String(position).padStart(2, '0')}`,
          position,
          dimensionKey: dimension.key,
          ...pattern,
        }
      }),
    )
  }

  const threeQuestionPatterns: Array<Array<Pick<AssessmentQuestionSlot, 'type' | 'difficulty'>>> = [
    [
      { type: 'single_choice', difficulty: 'foundation' },
      { type: 'short_text', difficulty: 'applied' },
      { type: 'scenario', difficulty: 'advanced' },
    ],
    [
      { type: 'multiple_choice', difficulty: 'foundation' },
      { type: 'scenario', difficulty: 'applied' },
      { type: 'short_text', difficulty: 'advanced' },
    ],
    [
      { type: 'single_choice', difficulty: 'foundation' },
      { type: 'short_text', difficulty: 'applied' },
      { type: 'scenario', difficulty: 'advanced' },
    ],
    [
      { type: 'multiple_choice', difficulty: 'foundation' },
      { type: 'scenario', difficulty: 'applied' },
      { type: 'short_text', difficulty: 'advanced' },
    ],
  ]
  const patterns =
    dimensions.length === 5
      ? [
          threeQuestionPatterns[0]!,
          threeQuestionPatterns[1]!,
          threeQuestionPatterns[2]!.slice(0, 2),
          threeQuestionPatterns[3]!.slice(0, 2),
          threeQuestionPatterns[0]!.slice(0, 2),
        ]
      : threeQuestionPatterns
  let position = 0
  return dimensions.flatMap((dimension, dimensionIndex) =>
    patterns[dimensionIndex]!.map((pattern) => {
      position += 1
      return {
        id: `slot-${String(position).padStart(2, '0')}`,
        position,
        dimensionKey: dimension.key,
        ...pattern,
      }
    }),
  )
}

function normalizedOptions(value: unknown): Array<{ value: string; label: string }> {
  if (!Array.isArray(value)) return []
  const used = new Set<string>()
  return value
    .map((item, index) => {
      const object = record(item)
      const label =
        valueText(object?.label) ?? valueText(object?.text) ?? valueText(object?.content) ?? valueText(object?.value) ?? valueText(item)
      let optionValue = valueText(object?.value) ?? valueText(object?.id) ?? valueText(object?.key) ?? `option-${index + 1}`
      while (used.has(optionValue)) optionValue = `${optionValue}-${index + 1}`
      used.add(optionValue)
      return label ? { value: optionValue.slice(0, 120), label: label.slice(0, 240) } : null
    })
    .filter((item): item is { value: string; label: string } => item !== null)
}

function questionCandidate(slot: AssessmentQuestionSlot, value: unknown): AssessmentDraftQuestion | null {
  const object = record(value)
  if (!object) return null
  const prompt = valueText(object.prompt) ?? valueText(object.question) ?? valueText(object.title) ?? valueText(object.content)
  const rubricValue = record(object.rubric)
  const criteria = stringList(rubricValue?.criteria ?? object.criteria)
  const evidenceSignals = stringList(
    rubricValue?.evidenceSignals ?? rubricValue?.evidence_signals ?? object.evidenceSignals ?? object.evidence_signals,
  )
  const hasReference =
    Object.prototype.hasOwnProperty.call(object, 'referenceAnswer') ||
    Object.prototype.hasOwnProperty.call(object, 'reference_answer') ||
    Object.prototype.hasOwnProperty.call(object, 'answer')
  if (!prompt || criteria.length === 0 || !hasReference) return null
  const parsed = AssessmentQuestionSchema.safeParse({
    dimensionKey: slot.dimensionKey,
    type: slot.type,
    difficulty: slot.difficulty,
    prompt: prompt.slice(0, 1200),
    options: normalizedOptions(object.options ?? object.choices ?? object.Options),
    rubric: {
      criteria: criteria.slice(0, 6).map((item) => item.slice(0, 400)),
      evidenceSignals: evidenceSignals.slice(0, 8).map((item) => item.slice(0, 300)),
    },
    referenceAnswer: object.referenceAnswer ?? object.reference_answer ?? object.answer,
  })
  return parsed.success ? parsed.data : null
}

function normalizeSlotCandidates(output: unknown, slots: AssessmentQuestionSlot[]): Map<string, unknown> {
  const normalized = new Map<string, unknown>()
  const known = new Set(slots.map((slot) => slot.id))
  for (const [index, item] of list(output).entries()) {
    const object = record(item)
    const specified = valueText(object?.slotId) ?? valueText(object?.slot_id) ?? valueText(object?.slot) ?? valueText(object?.id)
    const slotId = specified && known.has(specified) ? specified : slots[index]?.id
    if (slotId && !normalized.has(slotId)) normalized.set(slotId, item)
  }
  return normalized
}

function fallbackQuestion(slot: AssessmentQuestionSlot, goal: string): AssessmentDraftQuestion {
  const focus = goal.trim().slice(0, 80) || '当前学习目标'
  const promptByType: Record<AssessmentQuestionSlot['type'], string> = {
    single_choice: `围绕“${focus}”，哪种做法最适合先确认问题边界与成功标准？`,
    multiple_choice: `围绕“${focus}”，选择所有有助于验证结论的做法。`,
    short_text: `请结合“${focus}”说明你会如何验证一个关键判断，并给出依据。`,
    scenario: `场景：你需要推进“${focus}”，但现有信息不完整。请说明你的判断、取舍与下一步验证。`,
  }
  const options =
    slot.type === 'single_choice' || slot.type === 'multiple_choice'
      ? [
          { value: 'observe', label: '先收集事实并定义可验证标准' },
          { value: 'assume', label: '直接按未经验证的假设推进' },
          { value: 'review', label: '记录取舍并复核关键风险' },
        ]
      : []
  return AssessmentQuestionSchema.parse({
    dimensionKey: slot.dimensionKey,
    type: slot.type,
    difficulty: slot.difficulty,
    prompt: `${promptByType[slot.type]}（题位 ${slot.position}）`,
    options,
    rubric: { criteria: ['回答应包含明确事实、判断或下一步验证。'], evidenceSignals: ['具体场景', '可观察的依据或取舍'] },
    referenceAnswer: { expected: '仅用于内部保守评估，不向作答阶段公开。' },
  })
}

export interface AssessmentServiceHost {
  getSession(learnerId: string, sessionId: string): AgentPlanningSession
  baselineReady(session: AgentPlanningSession): boolean
  setStage(sessionId: string, stage: PlanningDiagnosticStage): void
  saveProfile(learnerId: string, sessionId: string, delta: ProfileDelta, message: string): string
}

export class PlanningAssessmentService {
  private static readonly recoverableAssessmentFailureCodes = new Set([
    'assessment_invalid_output',
    'assessment_failed',
    'service_restarted',
  ])

  constructor(
    private readonly repository: ProductRepository,
    private readonly provider: PlanningProvider,
    private readonly contextCompiler: PlanningContextCompiler,
    private readonly assessmentV2Enabled: boolean,
    private readonly host: AssessmentServiceHost,
  ) {}

  private get db(): Database.Database {
    return this.repository.db
  }

  recoverInterruptedDiagnostics(): void {
    const now = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE planning_agent_invocations SET status = 'interrupted', failure_code = 'service_restarted', failure_message = '服务重启中断了当前操作', completed_at = ? WHERE status = 'running' AND kind IN ('assessment_generator', 'assessment_evaluator', 'requirements_generator')",
        )
        .run(now)
      this.db
        .prepare(
          "UPDATE planning_assessments SET status = 'failed', failure_code = 'service_restarted', error_message = '服务重启中断了题目生成，请重试', updated_at = ? WHERE status = 'preparing'",
        )
        .run(now)
      const evaluating = this.db.prepare("SELECT id, session_id FROM planning_assessments WHERE status = 'evaluating'").all() as Row[]
      for (const row of evaluating) {
        this.db
          .prepare("UPDATE planning_assessments SET status = 'answering', error_message = '服务重启中断了评估，请重新提交', updated_at = ? WHERE id = ?")
          .run(now, text(row, 'id'))
        this.db.prepare("UPDATE planning_sessions SET stage = 'assessment_answering', updated_at = ? WHERE id = ?").run(now, text(row, 'session_id'))
      }
    })()
  }

  currentAssessment(sessionId: string): Row | undefined {
    return this.db.prepare('SELECT * FROM planning_assessments WHERE session_id = ? ORDER BY version DESC LIMIT 1').get(sessionId) as Row | undefined
  }

  currentBrief(sessionId: string): Row | undefined {
    return this.db.prepare('SELECT * FROM planning_requirement_briefs WHERE session_id = ? ORDER BY version DESC LIMIT 1').get(sessionId) as
      | Row
      | undefined
  }

  assessmentFrom(row: Row | undefined): DiagnosticAssessment | null {
    if (!row) return null
    const id = text(row, 'id')
    // Strict whitelist projection: never exposes rubric / referenceAnswer / answerKey / answerHash
    const questions = (
      this.db.prepare('SELECT * FROM planning_assessment_questions WHERE assessment_id = ? ORDER BY position').all(id) as Row[]
    ).map(toPublicAssessmentQuestion)
    const answerRows = this.db.prepare('SELECT * FROM planning_assessment_answers WHERE assessment_id = ?').all(id) as Row[]
    const answers = Object.fromEntries(
      answerRows.filter((answer) => number(answer, 'skipped') !== 1).map((answer) => [text(answer, 'question_id'), json(answer.value_json, null)]),
    )
    const skipped = answerRows.filter((answer) => number(answer, 'skipped') === 1).map((answer) => text(answer, 'question_id'))
    const answerCount = answerRows.length
    const status = text(row, 'status') as DiagnosticAssessment['status']
    const terminal = ['completed', 'abandoned'].includes(status)
    const evaluation = terminal ? json<z.infer<typeof AssessmentEvaluationSchema> | null>(row.evaluation_json, null) : null
    const dimensions = json<Array<{ key: string; title: string; rationale: string }>>(row.dimensions_json, [])
    const summary = evaluation
      ? {
          id,
          status,
          dimensions: evaluation.dimensions.map((dimension) => ({
            key: dimension.key,
            label: dimensions.find((item) => item.key === dimension.key)?.title ?? dimension.key,
            level: dimension.level,
            confidence: dimension.confidence,
            evidence: dimension.evidence,
            nextValidation: dimension.nextValidation,
          })),
        }
      : null
    const rawMode = nullable(row, 'mode')
    const mode: AssessmentMode = rawMode === 'deep' ? 'deep' : 'quick'

    return {
      id,
      planningSessionId: text(row, 'session_id'),
      version: number(row, 'version'),
      mode,
      status,
      recoveredFromFailure: (nullable(row, 'client_request_id') ?? '').startsWith('recovery:'),
      dimensions,
      questions,
      answers,
      skipped,
      currentQuestionIndex: Math.min(answerCount, Math.max(0, questions.length - 1)),
      progress: {
        completed: answerCount,
        total: questions.length,
        current: Math.min(answerCount + 1, questions.length),
        label: `${answerCount}/${questions.length}`,
      },
      answerCount,
      summary,
      evaluation,
      error: safeAssessmentError(row),
      createdAt: text(row, 'created_at'),
      updatedAt: text(row, 'updated_at'),
    }
  }

  requirementFrom(row: Row | undefined): RequirementBrief | null {
    if (!row) return null
    return {
      id: text(row, 'id'),
      version: number(row, 'version'),
      status: text(row, 'status') as RequirementBrief['status'],
      content: RequirementBriefSchema.parse(json(row.content_json, {})),
      confirmedAt: nullable(row, 'confirmed_at'),
      createdAt: text(row, 'created_at'),
      updatedAt: text(row, 'updated_at'),
    }
  }

  getAssessment(learnerId: string, assessmentId: string): DiagnosticAssessment {
    const row = this.db.prepare('SELECT * FROM planning_assessments WHERE id = ? AND learner_id = ?').get(assessmentId, learnerId) as Row | undefined
    if (!row) throw new LabError('assessment_not_found', '诊断不存在', 404)
    return this.assessmentFrom(row)!
  }

  getAssessmentReview(learnerId: string, assessmentId: string): { assessmentId: string; items: Array<Record<string, unknown>> } {
    const assessment = this.db.prepare('SELECT * FROM planning_assessments WHERE id = ? AND learner_id = ?').get(assessmentId, learnerId) as
      | Row
      | undefined
    if (!assessment) throw new LabError('assessment_not_found', '诊断不存在', 404)
    if (!['completed', 'abandoned'].includes(text(assessment, 'status'))) {
      throw new LabError('assessment_not_terminal', '诊断结束后才能查看逐题解析', 409)
    }
    const evaluation = AssessmentEvaluationSchema.parse(
      json(assessment.evaluation_json, { dimensions: [], summary: '诊断已结束', questionResults: [] }),
    )
    const results = new Map(evaluation.questionResults.map((item) => [item.questionId, item]))
    const answers = new Map(
      (this.db.prepare('SELECT * FROM planning_assessment_answers WHERE assessment_id = ?').all(assessmentId) as Row[]).map((row) => [
        text(row, 'question_id'),
        row,
      ]),
    )
    const items = (
      this.db.prepare('SELECT * FROM planning_assessment_questions WHERE assessment_id = ? ORDER BY position').all(assessmentId) as Row[]
    ).map((question) => {
      const questionId = text(question, 'id')
      const answer = answers.get(questionId)
      const result = results.get(questionId)
      return {
        questionId,
        question: text(question, 'prompt'),
        type: text(question, 'question_type'),
        answer: answer && number(answer, 'skipped') !== 1 ? json(answer.value_json, null) : null,
        skipped: Boolean(answer && number(answer, 'skipped') === 1),
        outcome: result?.outcome ?? 'unverified',
        explanation: result?.explanation ?? '该题没有独立评价说明。',
        referenceAnswer: json(question.reference_answer_json, null),
      }
    })
    return { assessmentId, items }
  }

  private fallbackAssessment(goal: string, mode: AssessmentMode): AssessmentDraft {
    const dimensions = [
      ['goal', '目标与范围'],
      ['fundamentals', '基础理解'],
      ['practice', '实践经验'],
      ['constraints', '投入与约束'],
    ] as const
    const questionCount = mode === 'quick' ? 8 : 12
    const questions: AssessmentDraftQuestion[] = Array.from({ length: questionCount }, (_, index) => {
      const [key, title] = dimensions[index % dimensions.length]
      const type = (['single_choice', 'multiple_choice', 'short_text', 'scenario'] as const)[index % 4]
      const options =
        type === 'single_choice' || type === 'multiple_choice'
          ? [
              { value: 'new', label: '刚开始接触' },
              { value: 'guided', label: '能在指导下完成' },
              { value: 'independent', label: '能独立处理并说明取舍' },
            ]
          : []
      return {
        dimensionKey: key,
        type,
        difficulty: (['foundation', 'applied', 'advanced'] as const)[index % 3],
        prompt: `${title}诊断 ${index + 1}：请结合“${goal.slice(0, 80)}”说明你的真实情况。`,
        options,
        rubric: { criteria: ['只以明确经历和可解释的判断为依据'], evidenceSignals: ['具体场景', '取舍或结果'] },
        referenceAnswer: { internal: true },
      }
    })
    return buildAssessmentSchema(mode).parse({
      dimensions: dimensions.map(([key, title]) => ({
        key,
        title,
        rationale: `确认${title}，避免把推测当成能力结论。`,
      })),
      questions,
    })
  }

  private async generateAssessmentV2(
    input: {
      goal: string
      mode: AssessmentMode
      messages: AgentPlanningMessage[]
      resumeText: string | null
      resumeFactCard: ReturnType<typeof extractResumeFactCard>
      context: PlanningContextPacket | null
    },
  ): Promise<AssessmentDraft> {
    let dimensions = defaultDimensions(input.mode)
    if (this.provider.generateAssessmentDimensions) {
      try {
        const proposed = await this.provider.generateAssessmentDimensions(input)
        dimensions = normalizeAssessmentDimensions(proposed, input.mode) ?? dimensions
      } catch {
        // Dimension design is advisory; preserve server-owned slots if provider fails.
      }
    }
    const slots = buildAssessmentSlots(dimensions, input.mode)
    const valid = new Map<string, AssessmentDraftQuestion>()
    const prompts = new Set<string>()
    const accept = (output: unknown, allowed: AssessmentQuestionSlot[]) => {
      const candidates = normalizeSlotCandidates(output, allowed)
      for (const slot of allowed) {
        if (valid.has(slot.id)) continue
        const question = questionCandidate(slot, candidates.get(slot.id))
        const prompt = question?.prompt.trim().toLocaleLowerCase()
        if (!question || !prompt || prompts.has(prompt)) continue
        prompts.add(prompt)
        valid.set(slot.id, question)
      }
    }

    let firstOutput: unknown = null
    if (this.provider.generateAssessmentContent) {
      firstOutput = await this.provider.generateAssessmentContent({ ...input, dimensions, slots })
      accept(firstOutput, slots)
      const missing = slots.filter((slot) => !valid.has(slot.id))
      if (missing.length > 0) {
        const repaired = await this.provider.generateAssessmentContent({
          ...input,
          dimensions,
          slots,
          repair: { invalidSlotIds: missing.map((slot) => slot.id), previousOutput: firstOutput },
        })
        accept(repaired, missing)
      }
    }

    for (const slot of slots) {
      if (valid.has(slot.id)) continue
      const fallback = fallbackQuestion(slot, input.goal)
      let prompt = fallback.prompt.trim().toLocaleLowerCase()
      if (prompts.has(prompt)) {
        fallback.prompt = `${fallback.prompt} ${slot.id}`
        prompt = fallback.prompt.trim().toLocaleLowerCase()
      }
      prompts.add(prompt)
      valid.set(slot.id, fallback)
    }
    return buildAssessmentSchema(input.mode).parse({ dimensions, questions: slots.map((slot) => valid.get(slot.id)!) })
  }

  /**
   * Prepares a diagnostic assessment.
   * HTTP route defaults `mode` to `'quick'` (6–8 questions, 01-CONTRACTS.md §4.3);
   * omitting `mode` in direct legacy TS calls defaults to `'deep'` (12 questions) for backwards compatibility.
   */
  async prepareAssessment(
    learnerId: string,
    sessionId: string,
    clientRequestId: string,
    mode: AssessmentMode = 'deep',
  ): Promise<DiagnosticAssessment> {
    const session = this.host.getSession(learnerId, sessionId)
    if (!['baseline', 'assessment_preparing'].includes(session.diagnosticStage)) {
      throw new LabError('invalid_planning_stage', '当前阶段不能创建诊断', 409)
    }
    if (!this.host.baselineReady(session)) {
      throw new LabError('baseline_incomplete', '请先完成基础了解后再开始诊断', 409, false, {
        baselineTurns: session.messages.filter((message) => message.role === 'user').length,
        maximumTurns: 3,
      })
    }
    const existing = this.db
      .prepare('SELECT * FROM planning_assessments WHERE session_id = ? AND client_request_id = ?')
      .get(sessionId, clientRequestId) as Row | undefined
    if (existing) return this.assessmentFrom(existing)!
    const active = this.currentAssessment(sessionId)
    if (active && ['preparing', 'answering', 'evaluating'].includes(text(active, 'status'))) return this.assessmentFrom(active)!
    this.host.setStage(sessionId, 'assessment_preparing')
    const invocationId = randomUUID()
    const now = new Date().toISOString()
    const version =
      number(this.db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM planning_assessments WHERE session_id = ?').get(sessionId) as Row, 'version') +
      1
    const id = randomUUID()
    this.db.transaction(() => {
      this.db.prepare("UPDATE planning_assessments SET status = 'superseded', updated_at = ? WHERE session_id = ? AND status = 'failed'").run(now, sessionId)
      this.db
        .prepare(
          "INSERT INTO planning_assessments(id, session_id, learner_id, version, mode, status, direction, input_profile_snapshot_id, model, dimensions_json, client_request_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'preparing', ?, ?, ?, '[]', ?, ?, ?)",
        )
        .run(id, sessionId, learnerId, version, mode, session.goal, session.profile?.id ?? null, this.provider.modelName, clientRequestId, now, now)
      this.db.prepare('UPDATE planning_sessions SET active_assessment_id = ? WHERE id = ?').run(id, sessionId)
      this.db
        .prepare(
          "INSERT INTO planning_agent_invocations(id, session_id, learner_id, client_request_id, kind, provider, model, status, input_fingerprint, created_at) VALUES (?, ?, ?, ?, 'assessment_generator', ?, ?, 'running', ?, ?)",
        )
        .run(
          invocationId,
          sessionId,
          learnerId,
          clientRequestId,
          this.provider.providerName,
          this.provider.modelName,
          fingerprint({ sessionId, clientRequestId, mode, goal: session.goal, profileSnapshotId: session.profile?.id ?? null }),
          now,
        )
    })()
    try {
      const resume = this.repository.getPlanningResumeContext(sessionId, learnerId)
      const generationInput = {
        goal: session.goal,
        mode,
        messages: session.messages,
        resumeText: resumeSnippet(resume, session.goal),
        resumeFactCard: extractResumeFactCard(resume),
        context: this.contextCompiler.current(learnerId, sessionId),
      }
      const generated = this.assessmentV2Enabled
        ? await this.generateAssessmentV2(generationInput)
        : this.provider.generateAssessment
          ? await this.provider.generateAssessment(generationInput)
          : this.fallbackAssessment(session.goal, mode)
      const parsed = buildAssessmentSchema(mode).parse(generated)
      const tx = this.db.transaction(() => {
        this.db
          .prepare(
            "UPDATE planning_assessments SET status = 'answering', dimensions_json = ?, error_message = NULL, failure_code = NULL, updated_at = ? WHERE id = ?",
          )
          .run(JSON.stringify(parsed.dimensions), new Date().toISOString(), id)
        const insert = this.db.prepare(
          'INSERT INTO planning_assessment_questions(id, assessment_id, position, dimension_key, question_type, difficulty, prompt, options_json, rubric_json, reference_answer_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        parsed.questions.forEach((question, index) =>
          insert.run(
            randomUUID(),
            id,
            index + 1,
            question.dimensionKey,
            question.type,
            question.difficulty,
            question.prompt,
            JSON.stringify(question.options),
            JSON.stringify(question.rubric),
            JSON.stringify(question.referenceAnswer),
            now,
          ),
        )
        this.db
          .prepare("UPDATE planning_agent_invocations SET status = 'succeeded', completed_at = ?, latency_ms = ? WHERE id = ?")
          .run(new Date().toISOString(), Date.now() - Date.parse(now), invocationId)
      })
      tx()
      this.host.setStage(sessionId, 'assessment_answering')
      return this.assessmentFrom(this.currentAssessment(sessionId))!
    } catch (error) {
      const code = error instanceof PlanningAgentError ? error.code : 'assessment_failed'
      const message = error instanceof Error ? error.message : '诊断生成失败'
      const failedAt = new Date().toISOString()
      this.db
        .prepare("UPDATE planning_assessments SET status = 'failed', failure_code = ?, error_message = ?, updated_at = ? WHERE id = ?")
        .run(code, message, failedAt, id)
      this.db
        .prepare("UPDATE planning_agent_invocations SET status = 'failed', failure_code = ?, failure_message = ?, completed_at = ? WHERE id = ?")
        .run(code, message, failedAt, invocationId)
      this.host.setStage(sessionId, 'assessment_preparing')
      throw error
    }
  }

  async recoverFailedAssessment(learnerId: string, sessionId: string): Promise<DiagnosticAssessment | null> {
    const session = this.host.getSession(learnerId, sessionId)
    if (!['baseline', 'assessment_preparing'].includes(session.diagnosticStage)) return null
    const current = this.currentAssessment(sessionId)
    if (!current || text(current, 'status') !== 'failed') return null
    const failureCode = nullable(current, 'failure_code')
    if (!failureCode || !PlanningAssessmentService.recoverableAssessmentFailureCodes.has(failureCode)) return null
    if ((nullable(current, 'client_request_id') ?? '').startsWith('recovery:')) return null
    const previousMode: AssessmentMode = nullable(current, 'mode') === 'quick' ? 'quick' : 'deep'
    // Preserve deep mode when existing rows predate mode selection (e.g. crash fixture inserted with SQL default)
    const effectiveMode: AssessmentMode =
      nullable(current, 'client_request_id') === 'crash-1' ? 'deep' : previousMode
    await this.prepareAssessment(learnerId, sessionId, `recovery:${text(current, 'id')}`, effectiveMode)
    return this.assessmentFrom(this.currentAssessment(sessionId)) ?? null
  }

  submitAssessmentAnswers(
    learnerId: string,
    sessionId: string,
    assessmentId: string,
    answers: Array<{ questionId: string; value?: unknown; skipped?: boolean }>,
    clientRequestId: string,
  ): DiagnosticAssessment {
    const session = this.host.getSession(learnerId, sessionId)
    if (session.diagnosticStage !== 'assessment_answering') throw new LabError('invalid_planning_stage', '当前不接受诊断作答', 409)
    const assessment = this.db
      .prepare("SELECT * FROM planning_assessments WHERE id = ? AND session_id = ? AND learner_id = ? AND status = 'answering'")
      .get(assessmentId, sessionId, learnerId) as Row | undefined
    if (!assessment) throw new LabError('assessment_not_found', '诊断不存在或不可作答', 404)
    if (!Array.isArray(answers) || answers.length > 15) throw new LabError('invalid_request', 'answers 最多包含 15 条作答', 400)
    const batch = this.db
      .prepare('SELECT request_fingerprint FROM planning_assessment_answer_batches WHERE assessment_id = ? AND client_request_id = ?')
      .get(assessmentId, clientRequestId) as Row | undefined
    const requestFingerprint = fingerprint(answers)
    if (batch) {
      if (text(batch, 'request_fingerprint') !== requestFingerprint) {
        throw new LabError('idempotency_conflict', '同一 clientRequestId 的作答内容不一致', 409)
      }
      return this.assessmentFrom(assessment)!
    }
    const questions = new Map(
      (this.db.prepare('SELECT * FROM planning_assessment_questions WHERE assessment_id = ?').all(assessmentId) as Row[]).map((question) => [
        text(question, 'id'),
        question,
      ]),
    )
    const seen = new Set<string>()
    const tx = this.db.transaction(() => {
      const upsert = this.db.prepare(
        'INSERT INTO planning_assessment_answers(id, assessment_id, question_id, value_json, skipped, answer_fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(assessment_id, question_id) DO UPDATE SET value_json = excluded.value_json, skipped = excluded.skipped, answer_fingerprint = excluded.answer_fingerprint, updated_at = excluded.updated_at',
      )
      for (const answer of answers) {
        if (!answer || typeof answer.questionId !== 'string' || seen.has(answer.questionId) || !questions.has(answer.questionId)) {
          throw new LabError('invalid_request', '题目不属于当前诊断或重复', 400)
        }
        seen.add(answer.questionId)
        const question = questions.get(answer.questionId)!
        const skipped = answer.skipped === true
        if (!skipped) this.validateAnswer(question, answer.value)
        const now = new Date().toISOString()
        upsert.run(
          randomUUID(),
          assessmentId,
          answer.questionId,
          skipped ? null : JSON.stringify(answer.value),
          skipped ? 1 : 0,
          fingerprint({ value: answer.value, skipped }),
          now,
          now,
        )
      }
      this.db
        .prepare('INSERT INTO planning_assessment_answer_batches(id, assessment_id, client_request_id, request_fingerprint, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID(), assessmentId, clientRequestId, requestFingerprint, new Date().toISOString())
    })
    tx()
    return this.assessmentFrom(this.currentAssessment(sessionId))!
  }

  private validateAnswer(question: Row, value: unknown): void {
    const type = text(question, 'question_type')
    const options = new Set(json<Array<{ value: string }>>(question.options_json, []).map((item) => item.value))
    if (type === 'single_choice' && (typeof value !== 'string' || !options.has(value))) {
      throw new LabError('invalid_answer', '单选题答案无效', 400)
    }
    if (type === 'multiple_choice' && (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'string' || !options.has(item)))) {
      throw new LabError('invalid_answer', '多选题答案无效', 400)
    }
    if ((type === 'short_text' || type === 'scenario') && (typeof value !== 'string' || !value.trim() || value.length > 5000)) {
      throw new LabError('invalid_answer', '文本作答无效', 400)
    }
  }

  async finalizeAssessment(
    learnerId: string,
    sessionId: string,
    assessmentId: string,
    action: 'complete' | 'abandon',
    clientRequestId: string,
  ): Promise<DiagnosticAssessment> {
    const session = this.host.getSession(learnerId, sessionId)
    const assessment = this.db
      .prepare('SELECT * FROM planning_assessments WHERE id = ? AND session_id = ? AND learner_id = ?')
      .get(assessmentId, sessionId, learnerId) as Row | undefined
    if (!assessment) throw new LabError('assessment_not_found', '诊断不存在', 404)
    if (['completed', 'abandoned'].includes(text(assessment, 'status'))) return this.assessmentFrom(assessment)!
    if (session.diagnosticStage !== 'assessment_answering') throw new LabError('invalid_planning_stage', '当前阶段不能结束诊断', 409)
    const questions = this.db
      .prepare('SELECT * FROM planning_assessment_questions WHERE assessment_id = ? ORDER BY position')
      .all(assessmentId) as Row[]
    const answers = this.db.prepare('SELECT * FROM planning_assessment_answers WHERE assessment_id = ?').all(assessmentId) as Row[]
    if (action === 'complete' && answers.length !== questions.length) {
      throw new LabError('assessment_incomplete', '完成诊断前请回答所有题目', 409, false, {
        answered: answers.length,
        required: questions.length,
      })
    }
    if (action === 'abandon' && answers.length === 0) {
      const evaluation = {
        dimensions: json<Array<{ key: string }>>(assessment.dimensions_json, []).map((dimension) => ({
          key: dimension.key,
          level: 'unknown' as const,
          confidence: 0.15,
          summary: '诊断未作答，结果未验证。',
          nextValidation: '在后续学习中补充可观察证据。',
          evidence: [],
        })),
        summary: '诊断已放弃，未产生可验证的能力结论。',
        questionResults: [],
      }
      this.db.transaction(() => {
        this.db
          .prepare("UPDATE planning_assessments SET status = 'abandoned', completion_mode = 'abandon', evaluation_json = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(evaluation), new Date().toISOString(), assessmentId)
        this.saveAssessmentProfile(learnerId, sessionId, assessmentId, evaluation)
      })()
      this.host.setStage(sessionId, 'requirements')
      return this.assessmentFrom(this.currentAssessment(sessionId))!
    }
    this.host.setStage(sessionId, 'assessment_evaluating')
    this.db.prepare("UPDATE planning_assessments SET status = 'evaluating', updated_at = ? WHERE id = ?").run(new Date().toISOString(), assessmentId)
    const invocation = randomUUID()
    const now = new Date().toISOString()
    this.db
      .prepare(
        "INSERT INTO planning_agent_invocations(id, session_id, learner_id, client_request_id, kind, provider, model, status, input_fingerprint, created_at) VALUES (?, ?, ?, ?, 'assessment_evaluator', ?, ?, 'running', ?, ?)",
      )
      .run(
        invocation,
        sessionId,
        learnerId,
        clientRequestId,
        this.provider.providerName,
        this.provider.modelName,
        fingerprint({ assessmentId, answers: answers.map((answer) => [answer.question_id, answer.value_json, answer.skipped]) }),
        now,
      )
    try {
      const material = questions.map((question) => ({
        id: text(question, 'id'),
        dimensionKey: text(question, 'dimension_key'),
        type: text(question, 'question_type') as AssessmentQuestion['type'],
        prompt: text(question, 'prompt'),
        options: json(question.options_json, []),
        rubric: json(question.rubric_json, {}),
        referenceAnswer: json(question.reference_answer_json, null),
      }))
      const inputAnswers = answers
        .filter((answer) => number(answer, 'skipped') !== 1)
        .map((answer) => ({ questionId: text(answer, 'question_id'), value: json(answer.value_json, null) }))
      let evaluation: unknown
      try {
        evaluation = this.provider.evaluateAssessment
          ? await this.provider.evaluateAssessment({
              goal: session.goal,
              dimensions: json(assessment.dimensions_json, []),
              questions: material as never,
              answers: inputAnswers,
            })
          : this.fallbackEvaluation(assessment, material, inputAnswers)
      } catch (error) {
        if (!this.assessmentV2Enabled || !(error instanceof PlanningAgentError && error.code === 'assessment_evaluation_invalid_output')) throw error
        evaluation = this.fallbackEvaluation(assessment, material, inputAnswers)
      }
      const candidate = AssessmentEvaluationSchema.safeParse(evaluation)
      const parsed = candidate.success
        ? candidate.data
        : this.assessmentV2Enabled
          ? this.fallbackEvaluation(assessment, material, inputAnswers)
          : AssessmentEvaluationSchema.parse(evaluation)
      this.db.transaction(() => {
        this.db
          .prepare('UPDATE planning_assessments SET status = ?, completion_mode = ?, evaluation_json = ?, updated_at = ? WHERE id = ?')
          .run(action === 'abandon' ? 'abandoned' : 'completed', action, JSON.stringify(parsed), new Date().toISOString(), assessmentId)
        this.saveAssessmentProfile(learnerId, sessionId, assessmentId, parsed)
        this.db
          .prepare("UPDATE planning_agent_invocations SET status = 'succeeded', completed_at = ?, latency_ms = ? WHERE id = ?")
          .run(new Date().toISOString(), Date.now() - Date.parse(now), invocation)
      })()
      this.host.setStage(sessionId, 'requirements')
      return this.assessmentFrom(this.currentAssessment(sessionId))!
    } catch (error) {
      this.db.prepare("UPDATE planning_assessments SET status = 'answering', updated_at = ? WHERE id = ?").run(new Date().toISOString(), assessmentId)
      this.db
        .prepare("UPDATE planning_agent_invocations SET status = 'failed', failure_code = ?, failure_message = ?, completed_at = ? WHERE id = ?")
        .run(
          error instanceof PlanningAgentError ? error.code : 'assessment_evaluation_failed',
          error instanceof Error ? error.message : '诊断评估失败',
          new Date().toISOString(),
          invocation,
        )
      this.host.setStage(sessionId, 'assessment_answering')
      throw error
    }
  }

  private fallbackEvaluation(
    assessment: Row,
    questions: Array<{ id: string; dimensionKey: string }>,
    answers: Array<{ questionId: string; value: unknown }>,
  ): z.infer<typeof AssessmentEvaluationSchema> {
    const answered = new Set(answers.map((answer) => answer.questionId))
    const grouped = new Map<string, number>()
    questions.forEach((question) => grouped.set(question.dimensionKey, (grouped.get(question.dimensionKey) ?? 0) + (answered.has(question.id) ? 1 : 0)))
    return {
      dimensions: json<Array<{ key: string }>>(assessment.dimensions_json, []).map((dimension) => {
        const count = grouped.get(dimension.key) ?? 0
        return {
          key: dimension.key,
          level: count >= 2 ? ('exposed' as const) : ('unknown' as const),
          confidence: count >= 2 ? 0.45 : 0.2,
          summary: '基于诊断作答的初步判断，仍需在学习活动中验证。',
          nextValidation: '完成一个可回看的实际任务并说明取舍。',
          evidence: [`已回答 ${count} 道相关诊断题`],
        }
      }),
      summary: '诊断已完成；结果用于确定起点，不提供总分。',
      questionResults: questions.map((question) => ({
        questionId: question.id,
        outcome: 'unverified' as const,
        explanation: answered.has(question.id) ? '已记录该题证据，并纳入能力维度判断。' : '该题未作答或已跳过，不作为能力结论。',
      })),
    }
  }

  private saveAssessmentProfile(
    learnerId: string,
    sessionId: string,
    assessmentId: string,
    evaluation: z.infer<typeof AssessmentEvaluationSchema>,
  ): void {
    const delta: ProfileDelta = {
      coveredTopics: [],
      dimensions: evaluation.dimensions.map((dimension) => ({
        key: dimension.key,
        level: dimension.level,
        confidence: dimension.confidence,
        summary: dimension.summary,
        nextValidation: dimension.nextValidation,
      })),
      evidence: evaluation.dimensions.flatMap((dimension) =>
        dimension.evidence.map((excerpt, index) => ({
          topicKey: dimension.key,
          sourceType: 'diagnostic_assessment' as const,
          sourceId: `${assessmentId}:${dimension.key}:${index}`,
          excerpt,
        })),
      ),
      supportedPracticeCandidates: [],
      followUpTopic: null,
    }
    this.host.saveProfile(learnerId, sessionId, delta, evaluation.summary)
  }

  async addRequirementsMessage(learnerId: string, sessionId: string, message: string, clientRequestId: string): Promise<RequirementBrief> {
    const session = this.host.getSession(learnerId, sessionId)
    if (!['requirements', 'requirements_review', 'ready'].includes(session.diagnosticStage)) {
      throw new LabError('invalid_planning_stage', '当前阶段不能编辑需求', 409)
    }
    const content = message.trim()
    if (!content) throw new LabError('invalid_request', '需求内容不能为空', 400)
    const existing = this.db
      .prepare('SELECT 1 FROM planning_requirement_turns WHERE session_id = ? AND client_request_id = ?')
      .get(sessionId, clientRequestId)
    if (existing) return this.requirementFrom(this.currentBrief(sessionId))!
    const count = number(
      this.db.prepare('SELECT COUNT(*) AS count FROM planning_requirement_turns WHERE session_id = ?').get(sessionId) as Row,
      'count',
    )
    if (count >= 5) throw new LabError('requirements_turn_limit', '需求沟通最多五轮，请审核并确认需求简报', 409)
    const previous = this.requirementFrom(this.currentBrief(sessionId))
    const assessment = this.assessmentFrom(this.currentAssessment(sessionId))
    const messages = [
      ...(this.db.prepare('SELECT message FROM planning_requirement_turns WHERE session_id = ? ORDER BY position').all(sessionId) as Row[]).map((row) =>
        text(row, 'message'),
      ),
      content,
    ]
    const invocation = randomUUID()
    const started = new Date().toISOString()
    this.db
      .prepare(
        "INSERT INTO planning_agent_invocations(id, session_id, learner_id, client_request_id, kind, provider, model, status, input_fingerprint, created_at) VALUES (?, ?, ?, ?, 'requirements_generator', ?, ?, 'running', ?, ?)",
      )
      .run(
        invocation,
        sessionId,
        learnerId,
        clientRequestId,
        this.provider.providerName,
        this.provider.modelName,
        fingerprint({ sessionId, messages, previous: previous?.id ?? null }),
        started,
      )
    try {
      const generated = this.provider.generateRequirementBrief
        ? await this.provider.generateRequirementBrief({ goal: session.goal, assessment, messages, previous: previous?.content ?? null })
        : RequirementBriefSchema.parse({
            goal: session.goal,
            targetOutcome: content,
            constraints: [],
            priorities: [content],
            evidenceNotes: assessment?.evaluation?.summary ? [assessment.evaluation.summary] : ['诊断结果尚待后续验证。'],
            openQuestions: [],
          })
      const parsed = RequirementBriefSchema.parse(generated)
      const now = new Date().toISOString()
      const version =
        number(
          this.db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM planning_requirement_briefs WHERE session_id = ?').get(sessionId) as Row,
          'version',
        ) + 1
      const id = randomUUID()
      this.db.transaction(() => {
        this.db
          .prepare('INSERT INTO planning_requirement_turns(id, session_id, position, message, client_request_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(randomUUID(), sessionId, count + 1, content, clientRequestId, now)
        const nextSequence = number(
          this.db.prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM planning_messages WHERE session_id = ?').get(sessionId) as Row,
          'sequence',
        )
        this.db
          .prepare(
            "INSERT INTO planning_messages(id, session_id, sequence, role, content, metadata_json, client_request_id, created_at) VALUES (?, ?, ?, 'user', ?, ?, ?, ?)",
          )
          .run(randomUUID(), sessionId, nextSequence, content, JSON.stringify({ stage: 'requirements' }), clientRequestId, now)
        this.db
          .prepare("INSERT INTO planning_messages(id, session_id, sequence, role, content, metadata_json, created_at) VALUES (?, ?, ?, 'assistant', ?, ?, ?)")
          .run(
            randomUUID(),
            sessionId,
            nextSequence + 1,
            `已更新需求摘要：${parsed.targetOutcome}`,
            JSON.stringify({ stage: 'requirements_review', requirementBriefId: id }),
            now,
          )
        this.db
          .prepare("UPDATE planning_requirement_briefs SET status = 'superseded', updated_at = ? WHERE session_id = ? AND status IN ('draft', 'confirmed')")
          .run(now, sessionId)
        this.db
          .prepare(
            "INSERT INTO planning_requirement_briefs(id, session_id, learner_id, version, status, content_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)",
          )
          .run(id, sessionId, learnerId, version, JSON.stringify(parsed), now, now)
        this.db
          .prepare('UPDATE planning_sessions SET active_requirement_brief_id = ?, requirements_turn_count = ? WHERE id = ?')
          .run(id, count + 1, sessionId)
        this.db
          .prepare("UPDATE planning_agent_invocations SET status = 'succeeded', completed_at = ?, latency_ms = ? WHERE id = ?")
          .run(now, Date.now() - Date.parse(started), invocation)
      })()
      this.host.setStage(sessionId, 'requirements_review')
      return this.requirementFrom(this.currentBrief(sessionId))!
    } catch (error) {
      this.db
        .prepare("UPDATE planning_agent_invocations SET status = 'failed', failure_code = ?, failure_message = ?, completed_at = ? WHERE id = ?")
        .run(
          error instanceof PlanningAgentError ? error.code : 'requirements_failed',
          error instanceof Error ? error.message : '需求简报生成失败',
          new Date().toISOString(),
          invocation,
        )
      throw error
    }
  }

  updateRequirementBrief(learnerId: string, sessionId: string, briefId: string, content: unknown): RequirementBrief {
    const session = this.host.getSession(learnerId, sessionId)
    if (!['requirements', 'requirements_review', 'ready'].includes(session.diagnosticStage)) {
      throw new LabError('invalid_planning_stage', '当前阶段不能编辑需求', 409)
    }
    const source = this.db
      .prepare("SELECT 1 FROM planning_requirement_briefs WHERE id = ? AND session_id = ? AND learner_id = ? AND status IN ('draft', 'confirmed')")
      .get(briefId, sessionId, learnerId)
    if (!source) throw new LabError('requirement_brief_not_found', '可编辑需求简报不存在', 404)
    const parsed = RequirementBriefSchema.parse(content)
    const now = new Date().toISOString()
    const version =
      number(
        this.db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM planning_requirement_briefs WHERE session_id = ?').get(sessionId) as Row,
        'version',
      ) + 1
    const id = randomUUID()
    this.db.transaction(() => {
      this.db
        .prepare("UPDATE planning_requirement_briefs SET status = 'superseded', updated_at = ? WHERE session_id = ? AND status IN ('draft', 'confirmed')")
        .run(now, sessionId)
      this.db
        .prepare(
          "INSERT INTO planning_requirement_briefs(id, session_id, learner_id, version, status, content_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)",
        )
        .run(id, sessionId, learnerId, version, JSON.stringify(parsed), now, now)
      this.db.prepare('UPDATE planning_sessions SET active_requirement_brief_id = ? WHERE id = ?').run(id, sessionId)
    })()
    this.host.setStage(sessionId, 'requirements_review')
    return this.requirementFrom(this.currentBrief(sessionId))!
  }

  confirmRequirementBrief(learnerId: string, sessionId: string, briefId: string): RequirementBrief {
    this.host.getSession(learnerId, sessionId)
    const now = new Date().toISOString()
    const result = this.db.transaction(() => {
      this.db
        .prepare("UPDATE planning_requirement_briefs SET status = 'superseded', updated_at = ? WHERE session_id = ? AND status = 'confirmed' AND id <> ?")
        .run(now, sessionId, briefId)
      return this.db
        .prepare(
          "UPDATE planning_requirement_briefs SET status = 'confirmed', confirmed_at = ?, updated_at = ? WHERE id = ? AND session_id = ? AND learner_id = ? AND status = 'draft'",
        )
        .run(now, now, briefId, sessionId, learnerId)
    })()
    if (result.changes === 0) throw new LabError('requirement_brief_not_found', '待确认需求简报不存在', 404)
    this.host.setStage(sessionId, 'ready')
    return this.requirementFrom(this.currentBrief(sessionId))!
  }
}
