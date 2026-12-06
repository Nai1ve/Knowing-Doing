import { randomUUID } from 'node:crypto'
import type { LabExecutionResult } from './domain.js'
import type { LabScheduler } from './scheduler.js'
import { decideAfterLab, decideAfterMessage, decideAfterVerification, evaluatePracticeCompletion } from './coach.js'
import { buildMySqlTutorContext, buildTutorContext, buildWorkspaceTutorContext } from './context.js'
import type { ProductRepository } from './product-repository.js'
import type { Artifact, CaseStage, DiagnosticSession, DiagnosticTargetKey, Intake, LabSegment, MemoryItem, PlanProposal, PracticeEvent, PracticeHistoryPage, PracticePin, PracticeRun, PracticeSnapshot, SourceItem, TutorInvocation, TutorResponse, TutorSource } from './product-types.js'
import { RetrievalService } from './retrieval.js'
import { TutorEngine, TutorProviderError, tutorResponseFromGenerated } from './tutor.js'
import { validateStatement } from './sql-policy.js'
import { LabError } from './errors.js'
import type { CurationService } from './curation-service.js'
import { buildPlanProposal, DIAGNOSTIC_RULES_VERSION, inputFingerprint, type DiagnosticInput } from './onboarding.js'

export class ProductNotFoundError extends Error {}

export type TutorStreamEvent =
  | { type: 'accepted'; invocationId: string }
  | { type: 'retrieval_started'; invocationId: string }
  | { type: 'sources'; invocationId: string; status: string; items: TutorSource[]; errorCode?: string }
  | { type: 'answer_delta'; invocationId: string; delta: string }
  | { type: 'completed'; invocationId: string; run: PracticeRun; tutor: TutorResponse; snapshot: PracticeSnapshot; sources: TutorSource[] }
  | { type: 'failed'; invocationId: string; code: string; message: string; retryable: boolean }

export interface TutorStreamResult {
  invocation: TutorInvocation
  run: PracticeRun
  tutor?: TutorResponse
  snapshot: PracticeSnapshot
  sources: TutorSource[]
}

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ updatedAt, id }), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | undefined): { updatedAt: string; id: string } | undefined {
  if (!cursor) return undefined
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { updatedAt?: unknown; id?: unknown }
    if (typeof value.updatedAt !== 'string' || typeof value.id !== 'string') throw new Error('invalid cursor')
    return { updatedAt: value.updatedAt, id: value.id }
  } catch { throw new LabError('invalid_request', '历史记录游标无效', 400) }
}

export class PracticeService {
  private readonly runLocks = new Map<string, Promise<void>>()

  constructor(private readonly repository: ProductRepository, private readonly scheduler: LabScheduler, private readonly tutor: TutorEngine, private readonly retrieval?: RetrievalService, private readonly curation?: CurationService, private readonly onPracticeResolved?: (runId: string) => void) {}

  private async withRunLock<T>(runId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.runLocks.get(runId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => { release = resolve })
    const queued = previous.then(() => current)
    this.runLocks.set(runId, queued)
    await previous
    try { return await action() } finally { release(); if (this.runLocks.get(runId) === queued) this.runLocks.delete(runId) }
  }

  private run(runId: string): PracticeRun {
    try { return this.repository.getPracticeRun(runId) } catch { throw new ProductNotFoundError(`Practice run not found: ${runId}`) }
  }

  private refreshCompletion(runId: string): { run: PracticeRun; snapshot: PracticeSnapshot } {
    let run = this.run(runId)
    let snapshot = this.repository.snapshot(runId)
    if (run.status === 'active' && snapshot.completion.ready) {
      run = this.repository.updatePracticeRun(runId, { status: 'ready_to_close' })
      snapshot = this.repository.snapshot(runId)
    }
    return { run, snapshot }
  }

  assertOwnership(runId: string, learnerId: string): PracticeRun {
    const run = this.run(runId)
    if (run.learnerId !== learnerId) throw new LabError('forbidden', '无权访问该实践记录', 403)
    return run
  }

  history(learnerId: string, cursor?: string, limit = 20): PracticeHistoryPage {
    this.repository.ensureLearner(learnerId)
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 50)
    const records = this.repository.listPracticeHistory(learnerId, { cursor: decodeCursor(cursor), limit: safeLimit })
    const items = records.map(({ run, lastActivityAt, lastTutorProvider, lastTutorSourceStatus }) => ({
      id: run.id, caseId: run.caseId, stage: run.stage, status: run.status, createdAt: run.createdAt, updatedAt: run.updatedAt,
      lastActivityAt, lastTutorProvider, lastTutorSourceStatus,
      labState: run.labRunId ? (this.scheduler.isRunActive(run.labRunId) ? 'active' as const : 'reopen_required' as const) : 'none' as const,
    }))
    const last = records.at(-1)
    return { items, nextCursor: records.length === safeLimit && last ? encodeCursor(last.run.updatedAt, last.run.id) : null }
  }

  createIntake(input: { learnerId: string; goal: string; technology?: string; outcome?: string | null; weeklyMinutes?: number | null }): Intake {
    this.repository.ensureLearner(input.learnerId)
    return this.repository.createIntake({ ...input, technology: input.technology?.trim() || this.inferTechnology(input.goal) })
  }

  getIntake(learnerId: string, id: string): Intake { try { return this.repository.getIntakeForLearner(id, learnerId) } catch { throw new ProductNotFoundError(`Intake not found: ${id}`) } }

  onboardingState(learnerId: string) {
    this.repository.ensureLearner(learnerId)
    const state = this.repository.getOnboardingState(learnerId)
    return {
      status: state.currentPlan ? 'has_plan' as const : state.proposal ? 'proposal_ready' as const : state.session ? 'diagnostic_in_progress' as const : 'new' as const,
      currentPlan: state.currentPlan,
      diagnosticSession: state.session ? { id: state.session.id, status: state.session.status, revision: state.session.revision, updatedAt: state.session.updatedAt } : null,
      proposal: state.proposal ? { id: state.proposal.id, title: state.proposal.planSnapshot.title, revision: state.proposal.revision, updatedAt: state.proposal.updatedAt } : null,
    }
  }

  createDiagnosticSession(input: { learnerId: string; targetKey: DiagnosticTargetKey; goal: string; clientRequestId?: string | null }): DiagnosticSession {
    this.repository.ensureLearner(input.learnerId)
    if (!['mysql_performance', 'general'].includes(input.targetKey)) throw new LabError('invalid_request', '不支持的学习方向', 400)
    const goal = input.goal.trim()
    if (!goal) throw new LabError('invalid_request', '学习目标不能为空', 400)
    if (goal.length > 240) throw new LabError('invalid_request', '学习目标不能超过 240 个字符', 400)
    if (this.repository.getActivePlan(input.learnerId)) throw new LabError('plan_exists', '当前已经有一份学习计划', 409)
    return this.repository.createDiagnosticSession({ ...input, goal })
  }

  regeneratePlan(learnerId: string, clientRequestId?: string | null): DiagnosticSession {
    this.repository.ensureLearner(learnerId)
    if (clientRequestId) {
      const existing = this.repository.getDiagnosticSessionByRequestForLearner(learnerId, clientRequestId)
      if (existing) return existing
    }
    const currentPlan = this.repository.getActivePlan(learnerId)
    if (!currentPlan) throw new LabError('plan_not_found', '当前没有可重新生成的学习计划', 409)
    const targetKey: DiagnosticTargetKey = currentPlan.templateKey === 'mysql-performance-v1' ? 'mysql_performance' : 'general'
    try {
      return this.repository.regenerateDiagnosticSession({ learnerId, targetKey, goal: currentPlan.goal, clientRequestId })
    } catch (error) {
      if (error instanceof Error && error.message === 'PLAN_NOT_FOUND') throw new LabError('plan_not_found', '当前没有可重新生成的学习计划', 409)
      throw error
    }
  }

  getDiagnosticSession(learnerId: string, sessionId: string): DiagnosticSession {
    try { return this.repository.getDiagnosticSessionForLearner(sessionId, learnerId) } catch { throw new ProductNotFoundError(`Diagnostic session not found: ${sessionId}`) }
  }

  profileEvidence(learnerId: string) {
    this.repository.ensureLearner(learnerId)
    return this.repository.listProfileEvidence(learnerId)
  }

  saveDiagnosticAnswers(input: DiagnosticInput & { learnerId: string; sessionId: string; revision: number }): DiagnosticSession {
    const goal = input.goal.trim(); const contextNote = input.contextNote.trim()
    if (!goal || !input.experience.trim() || !input.selfAssessment.trim() || !input.outcome.trim()) throw new LabError('invalid_request', '请完成诊断表单后继续', 400)
    if (!Number.isInteger(input.weeklyMinutes) || input.weeklyMinutes <= 0 || input.weeklyMinutes > 1440) throw new LabError('invalid_request', '每周投入时间无效', 400)
    try { return this.repository.saveDiagnosticAnswers({ id: input.sessionId, ...input, goal, contextNote }) } catch (error) {
      if (error instanceof Error && error.message === 'DIAGNOSTIC_REVISION_CONFLICT') throw new LabError('revision_conflict', '诊断内容已在其他页面更新，请刷新后重试', 409)
      throw error
    }
  }

  createDiagnosticProposal(learnerId: string, sessionId: string): PlanProposal {
    const session = this.getDiagnosticSession(learnerId, sessionId)
    const answers = new Map(session.turns.map((turn) => [turn.questionKey, turn.answer]))
    const input: DiagnosticInput = {
      targetKey: session.targetKey,
      goal: this.getIntake(learnerId, session.intakeId).goal,
      experience: answers.get('experience') ?? '',
      selfAssessment: answers.get('self_assessment') ?? '',
      weeklyMinutes: Number(answers.get('weekly_minutes') ?? 0),
      outcome: answers.get('outcome') ?? '',
      contextNote: answers.get('context_note') ?? '',
    }
    if (!input.experience || !input.selfAssessment || !input.weeklyMinutes || !input.outcome) throw new LabError('diagnostic_incomplete', '请先完成诊断内容', 422)
    const spec = buildPlanProposal(input)
    return this.repository.createPlanProposal({ learnerId, sessionId, inputFingerprint: inputFingerprint(input), templateKey: spec.templateKey, targetKey: spec.targetKey, inputSnapshot: { ...input }, planSnapshot: { title: spec.title, goal: spec.goal, planState: spec.planState, units: spec.units }, rationale: spec.rationale, rulesVersion: DIAGNOSTIC_RULES_VERSION })
  }

  getDiagnosticProposal(learnerId: string, proposalId: string): PlanProposal {
    try { return this.repository.getPlanProposalForLearner(proposalId, learnerId) } catch { throw new ProductNotFoundError(`Plan proposal not found: ${proposalId}`) }
  }

  confirmDiagnosticProposal(learnerId: string, proposalId: string, revision: number) {
    try { return this.repository.confirmPlanProposalForLearner(proposalId, learnerId, revision) } catch (error) {
      if (error instanceof Error && ['PROPOSAL_REVISION_CONFLICT', 'PROPOSAL_ALREADY_CONFIRMED'].includes(error.message)) throw new LabError('revision_conflict', '计划草案已发生变化，请刷新后重试', 409)
      if (error instanceof Error && error.message === 'PLAN_PROPOSAL_NOT_READY') throw new LabError('proposal_not_ready', '当前草案不能确认', 409)
      if (error instanceof Error && error.message === 'PLAN_EXISTS') throw new LabError('plan_exists', '当前已经有一份学习计划', 409)
      throw error
    }
  }

  confirmPlan(learnerId: string, planId: string) {
    try { return this.repository.confirmPlanForLearner(planId, learnerId) } catch { throw new ProductNotFoundError(`Plan not found: ${planId}`) }
  }

  getActivePlan(learnerId: string) {
    this.repository.ensureLearner(learnerId)
    return this.repository.getActivePlan(learnerId, 'mysql-performance-v1')
  }

  getCurrentPlan(learnerId: string) {
    this.repository.ensureLearner(learnerId)
    return this.repository.getActivePlan(learnerId)
  }

  getPlan(learnerId: string, planId: string) {
    try { return this.repository.getPlanForLearner(planId, learnerId) } catch { throw new ProductNotFoundError(`Plan not found: ${planId}`) }
  }

  snapshot(runId: string): PracticeSnapshot {
    this.run(runId)
    return this.repository.snapshot(runId)
  }

  memories(learnerId: string) { this.repository.ensureLearner(learnerId); return this.repository.listMemories(learnerId) }

  createPin(learnerId: string, runId: string, input: { targetType: PracticePin['targetType']; targetId: string }): PracticePin {
    const run = this.run(runId)
    if (run.learnerId !== learnerId) throw new LabError('forbidden', '无权访问该实践', 403)
    let title = ''; let body = ''; let source = ''; let url: string | null = null
    if (input.targetType === 'artifact') {
      const artifact = this.repository.listArtifacts(runId).find((item) => item.id === input.targetId) as Artifact | undefined
      if (!artifact) throw new LabError('pin_target_not_found', '只能固定当前实践中的证据', 404)
      title = artifact.kind === 'tutor_reply' ? 'Tutor Agent 回答' : artifact.kind === 'user_message' ? '我的判断' : '实验室证据'
      body = artifact.content
      source = artifact.sourceKind === 'tutor' ? 'Tutor Agent' : artifact.sourceKind === 'lab' ? 'MySQL Lab' : '实践证据'
    } else {
      const sourceIds = this.repository.listArtifacts(runId)
        .filter((artifact) => artifact.kind === 'tutor_reply')
        .flatMap((artifact) => Array.isArray(artifact.metadata.sourceRefs) ? artifact.metadata.sourceRefs : [])
        .map((ref) => typeof ref === 'string' ? ref : (ref && typeof ref === 'object' && 'sourceId' in ref ? String(ref.sourceId) : ''))
        .filter(Boolean)
      if (!sourceIds.includes(input.targetId)) throw new LabError('pin_target_not_found', '只能固定当前实践中引用的知乎来源', 404)
      const item = this.repository.listSources([input.targetId])[0]
      if (!item) throw new LabError('pin_target_not_found', '知乎来源不存在', 404)
      title = item.title; body = item.excerpt; source = `知乎 · ${item.author ?? '来源'}`; url = item.url
    }
    return this.repository.createPracticePin({ learnerId, practiceRunId: runId, targetType: input.targetType, targetId: input.targetId, title, body, source, url })
  }

  deletePin(learnerId: string, runId: string, pinId: string): void {
    const run = this.run(runId)
    if (run.learnerId !== learnerId) throw new LabError('forbidden', '无权访问该实践', 403)
    if (!this.repository.deletePracticePin(pinId, learnerId, runId)) throw new ProductNotFoundError('固定内容不存在')
  }

  updateMemory(learnerId: string, memoryId: string, update: { statement?: string; userNote?: string | null; status?: 'active' | 'corrected' | 'deleted' }) {
    this.repository.ensureLearner(learnerId)
    return this.repository.updateMemory(memoryId, update)
  }

  private queryForTutor(run: PracticeRun, message: string, snapshot: PracticeSnapshot): string {
    const evidenceTerms = snapshot.artifacts.slice(-3).map((artifact) => artifact.content.slice(0, 120)).join(' ')
    return `MySQL ${run.caseId} ${run.stage} ${message.slice(0, 260)} ${evidenceTerms}`.trim().replace(/\s+/g, ' ')
  }

  private shouldRetrieve(message: string, snapshot: PracticeSnapshot): boolean {
    const hasStageSources = snapshot.artifacts.some((artifact) => artifact.kind === 'tutor_reply' && Array.isArray(artifact.metadata.sourceRefs) && artifact.metadata.sourceRefs.length > 0)
    return !hasStageSources || /知乎|来源|依据|文章|经验|原理|官方|参考/.test(message)
  }

  private tutorSources(items: SourceItem[]): TutorSource[] {
    return items.slice(0, 3).map((source) => ({ id: source.id, title: source.title, author: source.author, url: source.url, excerpt: source.excerpt, retrievedAt: source.retrievedAt, provider: source.provider, role: typeof source.metadata.role === 'string' ? source.metadata.role : '相关经验', reason: `用于补充当前阶段的 ${source.title}，不能替代 Lab 实验结论。` }))
  }

  private replayTutor(invocation: TutorInvocation): { tutor: TutorResponse; sources: TutorSource[] } | null {
    const turn = this.repository.findTutorTurnByUserArtifact(invocation.userArtifactId)
    if (!turn?.assistantArtifactId) return null
    const assistant = this.repository.getArtifact(turn.assistantArtifactId)
    const event = this.repository.snapshot(invocation.practiceRunId).events.find((item) => item.type === 'tutor_reply' && item.artifactRefs.includes(assistant.id))
    if (!event) return null
    const payload = event.payload as unknown as TutorResponse
    return { tutor: { ...payload, response: assistant.content, provider: 'model' }, sources: this.tutorSources(this.repository.listSources(invocation.sourceIds)) }
  }

  private async runTutor(
    input: { runId: string; message: string; clientRequestId: string; liveFile?: { path: string; content: string } },
    emit?: (event: TutorStreamEvent) => Promise<void> | void,
  ): Promise<TutorStreamResult> {
    const run = this.run(input.runId)
    if (run.status === 'resolved') throw new LabError('practice_resolved', '该实践已经完成，不能继续创建 Tutor 对话', 409)
    const existing = this.repository.getTutorInvocationByRequest(input.runId, input.clientRequestId)
    if (existing) {
      const replay = existing.status === 'succeeded' ? this.replayTutor(existing) : null
      if (replay) {
        const currentRun = this.repository.getPracticeRun(input.runId)
        const currentSnapshot = this.repository.snapshot(input.runId)
        await emit?.({ type: 'accepted', invocationId: existing.id })
        await emit?.({ type: 'completed', invocationId: existing.id, run: currentRun, tutor: replay.tutor, snapshot: currentSnapshot, sources: replay.sources })
        return { invocation: existing, run: currentRun, tutor: replay.tutor, snapshot: currentSnapshot, sources: replay.sources }
      }
      if (existing.status === 'running') {
        await emit?.({ type: 'accepted', invocationId: existing.id })
        await emit?.({ type: 'failed', invocationId: existing.id, code: 'invocation_in_progress', message: '相同请求正在处理中，请稍后查看结果', retryable: true })
        return { invocation: existing, run, snapshot: this.repository.snapshot(input.runId), sources: [] }
      }
      await emit?.({ type: 'accepted', invocationId: existing.id })
      await emit?.({ type: 'failed', invocationId: existing.id, code: existing.failureCode ?? 'invocation_failed', message: existing.failureMessage ?? '该请求未完成，请使用重试', retryable: true })
      return { invocation: existing, run, snapshot: this.repository.snapshot(input.runId), sources: [] }
    }

    const userArtifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: input.runId, kind: 'user_message', sourceKind: 'user', verificationStatus: 'not_applicable', content: input.message, metadata: { clientRequestId: input.clientRequestId } })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: input.runId, actor: 'user', type: 'user_message', stage: run.stage, payload: { message: input.message }, artifactRefs: [userArtifact.id], clientRequestId: input.clientRequestId })
    const invocation = this.repository.createTutorInvocation({ practiceRunId: input.runId, userArtifactId: userArtifact.id, clientRequestId: input.clientRequestId, provider: this.tutor.providerName, model: this.tutor.configuredModelName })
    await emit?.({ type: 'accepted', invocationId: invocation.id })
    const startedAt = Date.now()
    let sources: SourceItem[] = []
    try {
      const initialSnapshot = this.repository.snapshot(input.runId)
      await emit?.({ type: 'retrieval_started', invocationId: invocation.id })
      const retrieval = this.shouldRetrieve(input.message, initialSnapshot) ? await this.retrieval?.search(this.queryForTutor(run, input.message, initialSnapshot), 5) : { status: 'empty' as const, items: [], fromCache: false }
      const retrievalResult = retrieval ?? { status: 'unavailable' as const, items: [], fromCache: false, errorCode: 'zhihu_retrieval_not_configured' }
      sources = retrievalResult.items
      this.repository.updateTutorInvocation(invocation.id, { status: 'running', retrievalStatus: retrievalResult.status, sourceIds: sources.map((source) => source.id), failureCode: null, failureMessage: null, latencyMs: null })
      await emit?.({ type: 'sources', invocationId: invocation.id, status: retrievalResult.status, items: this.tutorSources(sources), errorCode: retrievalResult.errorCode })
      const contextSnapshot = this.repository.snapshot(input.runId)
      const artifactById = new Map(contextSnapshot.artifacts.map((a) => [a.id, a]))
      const historyTurns: Array<{ role: 'user' | 'assistant'; content: string }> = []
      for (const turn of this.repository.listTutorTurns(input.runId).slice(-10)) {
        const u = turn.userArtifactId ? artifactById.get(turn.userArtifactId) : undefined
        const a = turn.assistantArtifactId ? artifactById.get(turn.assistantArtifactId) : undefined
        if (u?.content) historyTurns.push({ role: 'user', content: u.content })
        if (a?.content) historyTurns.push({ role: 'assistant', content: a.content })
      }
      const context = run.practiceKind === 'code_workspace'
        ? buildWorkspaceTutorContext({
          goal: this.goalForRun(run), run, learningCase: this.repository.getLearningCaseForLearner(run.learningCaseId ?? '', run.learnerId),
          workspaceStatus: this.repository.getWorkspaceRunForPractice(run.learnerId, run.id)?.status ?? 'unknown',
          events: contextSnapshot.events, artifacts: contextSnapshot.artifacts, pathNodes: contextSnapshot.pathNodes,
          stageMemories: contextSnapshot.stageMemories, sourceIds: sources.map((source) => source.id),
          liveFile: input.liveFile,
        })
        : run.practiceKind === 'mysql_lab' && run.learningCaseId
          ? buildMySqlTutorContext({
            goal: this.goalForRun(run), run, learningCase: this.repository.getLearningCaseForLearner(run.learningCaseId, run.learnerId),
            events: contextSnapshot.events, artifacts: contextSnapshot.artifacts, pathNodes: contextSnapshot.pathNodes,
            stageMemories: contextSnapshot.stageMemories, sourceIds: sources.map((source) => source.id),
          })
          : buildTutorContext({ goal: this.goalForRun(run), run, events: contextSnapshot.events, artifacts: contextSnapshot.artifacts, pathNodes: contextSnapshot.pathNodes, stageMemories: contextSnapshot.stageMemories, sourceIds: sources.map((source) => source.id) })
      const generatedResponse = await this.tutor.generate(
        run,
        context,
        input.message,
        sources,
        async (delta) => { await emit?.({ type: 'answer_delta', invocationId: invocation.id, delta }) },
        historyTurns,
      )
      const tutor = tutorResponseFromGenerated(run, context, generatedResponse, sources, retrievalResult.status)
      const assistantArtifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: input.runId, kind: 'tutor_reply', sourceKind: 'tutor', verificationStatus: 'model_generated', content: tutor.response, metadata: { intent: tutor.intent, sourceRefs: tutor.sourceRefs, invocationId: invocation.id, solutionRevealed: Boolean(generatedResponse.solutionRevealed) } })
      if (generatedResponse.solutionRevealed) {
        this.repository.upsertStageMemory({
          practiceRunId: input.runId,
          stage: run.stage,
          memory: { solutionRevealed: true, revealedAt: new Date().toISOString() },
          sourceEventRefs: [],
        })
      }
      if (generatedResponse.judgmentShift) {
        this.repository.createArtifact({
          learnerId: run.learnerId,
          practiceRunId: input.runId,
          kind: 'judgment_shift',
          sourceKind: 'tutor',
          verificationStatus: 'model_generated',
          content: generatedResponse.judgmentShift,
          metadata: { stage: run.stage, invocationId: invocation.id },
        })
      } else if (
        run.practiceKind === 'code_workspace' &&
        input.message.trim().length >= 16 &&
        contextSnapshot.artifacts.some((a) => a.kind === 'file_diff' || a.kind === 'verifier_result')
      ) {
        this.repository.createArtifact({
          learnerId: run.learnerId,
          practiceRunId: input.runId,
          kind: 'judgment_shift',
          sourceKind: 'tutor',
          verificationStatus: 'model_generated',
          content: `排查追问：「${input.message.trim().slice(0, 90)}」→ 聚焦 ${tutor.nextQuestion.slice(0, 80)}`,
          metadata: { stage: run.stage, invocationId: invocation.id, inferred: true },
        })
      }
      this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: input.runId, actor: 'tutor', type: 'tutor_reply', stage: run.stage, payload: { ...tutor, provider: 'model' }, artifactRefs: [assistantArtifact.id] })
      this.repository.saveTutorTurn({ practiceRunId: input.runId, userArtifactId: userArtifact.id, assistantArtifactId: assistantArtifact.id, mode: tutor.intent, provider: 'model', sourceStatus: tutor.sourceStatus })
      const decision = decideAfterMessage(run, contextSnapshot.events)
      const nextCount = input.message.trim().length < 12 ? run.noProgressCount + 1 : 0
      const updated = this.repository.updatePracticeRun(input.runId, { stage: decision.nextStage, noProgressCount: nextCount, hintLevel: nextCount >= 3 ? Math.min(3, run.hintLevel + 1) : run.hintLevel })
      this.repository.upsertStageMemory({ practiceRunId: input.runId, stage: updated.stage, memory: { currentGap: tutor.currentGap, latestQuestion: tutor.nextQuestion, hintLevel: updated.hintLevel }, sourceEventRefs: this.repository.listEvents(input.runId).slice(-2).map((event) => event.id) })
      const completedInvocation = this.repository.updateTutorInvocation(invocation.id, { status: 'succeeded', retrievalStatus: retrievalResult.status, sourceIds: sources.map((source) => source.id), latencyMs: Date.now() - startedAt })
      const completion = this.refreshCompletion(input.runId)
      const result = { invocation: completedInvocation, run: completion.run, tutor, snapshot: completion.snapshot, sources: this.tutorSources(sources) }
      await emit?.({ type: 'completed', invocationId: completedInvocation.id, run: result.run, tutor, snapshot: result.snapshot, sources: result.sources })
      return result
    } catch (error) {
      const failure = error instanceof TutorProviderError ? error : new TutorProviderError('tutor_failed', error instanceof Error ? error.message : 'Tutor 调用失败')
      const failed = this.repository.updateTutorInvocation(invocation.id, { status: 'failed', retrievalStatus: sources.length > 0 ? 'retrieved' : 'unavailable', sourceIds: sources.map((source) => source.id), failureCode: failure.code, failureMessage: failure.message, latencyMs: Date.now() - startedAt })
      this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: input.runId, actor: 'tutor', type: 'tutor_failed', stage: run.stage, payload: { invocationId: invocation.id, code: failure.code, retryable: failure.retryable } })
      await emit?.({ type: 'failed', invocationId: failed.id, code: failure.code, message: failure.message, retryable: failure.retryable })
      throw failure
    }
  }

  async streamTutor(
    input: { runId: string; message: string; clientRequestId: string; liveFile?: { path: string; content: string } },
    emit: (event: TutorStreamEvent) => Promise<void> | void,
  ): Promise<TutorStreamResult> {
    return this.withRunLock(input.runId, () => this.runTutor(input, emit))
  }

  async retryTutor(runId: string, invocationId: string, emit: (event: TutorStreamEvent) => Promise<void> | void): Promise<TutorStreamResult> {
    const invocation = this.repository.getTutorInvocation(invocationId)
    if (invocation.practiceRunId !== runId) throw new LabError('not_found', 'Tutor 调用不存在', 404)
    const message = this.repository.getArtifact(invocation.userArtifactId).content
    return this.streamTutor({ runId, message, clientRequestId: randomUUID() }, emit)
  }

  revealReferenceSolution(runId: string, learnerId: string): { solutionRevealed: boolean; summary: string; files: Array<{ path: string; content: string }> } {
    this.assertOwnership(runId, learnerId)
    const run = this.run(runId)
    let refFiles: Array<{ path: string; content: string }> = []
    if (run.learningCaseId) {
      const row = this.repository.db
        .prepare('SELECT reference_solution_json FROM learning_cases WHERE id = ? AND learner_id = ? LIMIT 1')
        .get(run.learningCaseId, learnerId) as { reference_solution_json: string | null } | undefined
      if (row?.reference_solution_json) {
        try {
          const parsed = JSON.parse(row.reference_solution_json) as { files?: Array<{ path: string; content: string }> }
          if (Array.isArray(parsed.files)) refFiles = parsed.files
        } catch {
          refFiles = []
        }
      }
    }
    this.repository.upsertStageMemory({
      practiceRunId: runId,
      stage: run.stage,
      memory: { solutionRevealed: true, revealedAt: new Date().toISOString() },
      sourceEventRefs: [],
    })
    this.repository.createArtifact({
      learnerId,
      practiceRunId: runId,
      kind: 'external_text',
      sourceKind: 'system',
      verificationStatus: 'not_applicable',
      content: '学习者已解锁并查看参考解法（后续通过验证诚实记为 guided_completed）。',
      metadata: { stage: run.stage, solutionRevealed: true },
    })
    return {
      solutionRevealed: true,
      summary: '参考解法已解锁',
      files: refFiles,
    }
  }

  getTutorInvocation(runId: string, invocationId: string): TutorInvocation {
    const invocation = this.repository.getTutorInvocation(invocationId)
    if (invocation.practiceRunId !== runId) throw new LabError('not_found', 'Tutor 调用不存在', 404)
    return invocation
  }

  async ask(runId: string, message: string, clientRequestId?: string): Promise<{ run: PracticeRun; tutor: TutorResponse; snapshot: PracticeSnapshot }> {
    const result = await this.withRunLock(runId, () => this.runTutor({ runId, message, clientRequestId: clientRequestId ?? randomUUID() }))
    if (!result.tutor) throw new LabError('tutor_unavailable', 'Tutor 暂时不可用，请稍后重试', 503, true)
    return { run: result.run, tutor: result.tutor, snapshot: result.snapshot }
  }

  async executeLab(input: { runId: string; token: string; revision: number; sessionId: string; statement: string; clientRequestId: string }): Promise<{ execution: LabExecutionResult; run: PracticeRun; snapshot: PracticeSnapshot }> {
    const run = this.run(input.runId)
    if (run.practiceKind && run.practiceKind !== 'mysql_lab') throw new LabError('workspace_run_required', '该实践使用代码工作区，请在工作区执行命令', 409)
    if (run.status === 'resolved') throw new LabError('practice_resolved', '该实践已经完成，不能继续执行实验', 409)
    if (!run.labRunId) throw new LabError('lab_run_not_ready', '当前实践尚未获得可执行的 Lab 运行', 409, true)
    if (run.practiceKind !== 'mysql_lab') throw new LabError('workspace_run_required', '代码工作区实践不能执行 MySQL SQL', 409)
    validateStatement(input.statement, this.scheduler.manifestFor(run.caseId))
    const existingEvidence = this.repository.findEventByClientRequestId(run.id, `${input.clientRequestId}:evidence`)
    if (existingEvidence) {
      const evidenceId = existingEvidence.artifactRefs[0]
      const previous = evidenceId ? this.repository.getArtifact(evidenceId).metadata.execution : undefined
      if (previous && typeof previous === 'object') return { execution: previous as LabExecutionResult, run, snapshot: this.repository.snapshot(run.id) }
    }
    const execution = await this.scheduler.execute(run.labRunId, input.token, input.revision, input.sessionId, input.statement, input.clientRequestId)
    const outputKind = execution.status === 'succeeded' && /\bEXPLAIN\b/i.test(execution.statement) ? 'explain' : execution.status === 'succeeded' && execution.result?.kind === 'result_set' ? 'result_set' : execution.status === 'succeeded' ? 'sql' : 'error'
    const executionMetadata = { execution }
    const statementArtifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: run.id, kind: 'sql', sourceKind: 'lab', verificationStatus: 'verified_lab', content: execution.statement, metadata: { ...executionMetadata, executionId: execution.executionId, revision: execution.revision, status: execution.status } })
    const outputArtifact = outputKind === 'sql' ? statementArtifact : this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: run.id, kind: outputKind, sourceKind: 'lab', verificationStatus: 'verified_lab', content: execution.result?.rawOutput ?? execution.error?.message ?? '', metadata: { ...executionMetadata, executionId: execution.executionId, statement: execution.statement, revision: execution.revision, status: execution.status } })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: run.id, actor: 'user', type: 'attempt_submitted', stage: run.stage, payload: { statement: execution.statement }, artifactRefs: [statementArtifact.id], clientRequestId: `${input.clientRequestId}:attempt` })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: run.id, actor: 'lab', type: 'evidence_captured', stage: run.stage, payload: { artifactKind: outputKind, executionId: execution.executionId, status: execution.status }, artifactRefs: [outputArtifact.id, statementArtifact.id], clientRequestId: `${input.clientRequestId}:evidence` })
    const currentSnapshot = this.repository.snapshot(run.id)
    const decision = decideAfterLab(run, currentSnapshot.events, execution, outputKind)
    const updated = this.repository.updatePracticeRun(run.id, { stage: decision.nextStage })
    if (updated.stage !== run.stage) this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: run.id, actor: 'rule', type: 'stage_transitioned', stage: updated.stage, payload: { from: run.stage, to: updated.stage, reason: decision.reason } })
    this.repository.createPathNode({ practiceRunId: run.id, stage: updated.stage, title: decision.reason, judgment: decision.judgmentChange ?? '记录一次新的实验结果。', outcome: execution.status, judgmentChange: decision.judgmentChange, nextGap: decision.nextGap, importance: 'high', eventRefs: this.repository.listEvents(run.id).slice(-3).map((event) => event.id), artifactRefs: [outputArtifact.id, statementArtifact.id] })
    this.repository.upsertStageMemory({ practiceRunId: run.id, stage: updated.stage, memory: { currentGap: decision.nextGap, lastExecutionId: execution.executionId, lastArtifactId: outputArtifact.id }, sourceEventRefs: this.repository.listEvents(run.id).slice(-3).map((event) => event.id) })
    const completion = this.refreshCompletion(run.id)
    return { execution, run: completion.run, snapshot: completion.snapshot }
  }

  addExternalArtifact(runId: string, input: { kind?: 'external_text' | 'source_excerpt'; content: string; sourceKind?: 'user' | 'zhihu' | 'global_search'; metadata?: Record<string, unknown> }) {
    const run = this.run(runId)
    const artifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: runId, kind: input.kind ?? 'external_text', sourceKind: input.sourceKind ?? 'user', verificationStatus: input.sourceKind === 'zhihu' ? 'source_verified' : 'external_unverified', content: input.content, metadata: input.metadata })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: runId, actor: 'user', type: 'artifact_added', stage: run.stage, payload: { verificationStatus: artifact.verificationStatus, kind: artifact.kind }, artifactRefs: [artifact.id] })
    return artifact
  }

  verify(runId: string) {
    const run = this.run(runId)
    if (run.practiceKind === 'code_workspace') throw new LabError('workspace_completion_required', 'Python 工作区需要通过验证命令完成案例', 409)
    const snapshot = this.repository.snapshot(runId)
    const completion = evaluatePracticeCompletion(run, snapshot)
    const decision = decideAfterVerification(run, snapshot.events, completion.ready)
    if (run.status === 'resolved') return { run, decision, snapshot, completion }
    const updated = this.repository.updatePracticeRun(runId, { stage: decision.nextStage, status: decision.outcome === 'resolved' ? 'resolved' : run.status === 'ready_to_close' ? 'ready_to_close' : 'active' })
    if (updated.stage !== run.stage) this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: runId, actor: 'rule', type: 'stage_transitioned', stage: updated.stage, payload: { from: run.stage, to: updated.stage, reason: decision.reason } })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: runId, actor: 'rule', type: 'attempt_reviewed', stage: updated.stage, payload: { outcome: decision.outcome, reason: decision.reason, nextGap: decision.nextGap } })
    if (decision.outcome === 'resolved') {
      this.repository.upsertMemory({ learnerId: run.learnerId, category: 'capability', topic: 'mysql-query-optimization', status: 'active', statement: '能够基于执行计划、SQL 尝试和结果集证据验证一次 MySQL 查询优化。', scope: run.caseId, confidence: 0.7, evidenceRefs: snapshot.artifacts.filter((artifact) => artifact.verificationStatus === 'verified_lab').map((artifact) => artifact.id), userNote: null })
      this.curation?.prepareRun(runId)
      if (updated.planUnitId) this.repository.advancePlanForResolvedRun(updated)
      this.onPracticeResolved?.(runId)
    }
    const finalSnapshot = this.repository.snapshot(runId)
    return { run: updated, decision, snapshot: finalSnapshot, completion: evaluatePracticeCompletion(updated, finalSnapshot) }
  }

  generateNoteOutline(runId: string) {
    const run = this.run(runId); const snapshot = this.repository.snapshot(runId)
    const evidence = snapshot.artifacts.filter((artifact) => artifact.verificationStatus === 'verified_lab' || artifact.verificationStatus === 'external_unverified')
    const outline = [
      '# MySQL 工程问题复盘',
      '',
      '## 1. 问题与约束',
      `- 案例：${run.caseId}`,
      '- 待补：症状、业务语义和环境边界。',
      '',
      '## 2. 采取过的判断',
      ...snapshot.pathNodes.map((node) => `- ${node.judgment}${node.judgmentChange ? `（变化：${node.judgmentChange}）` : ''}`),
      (snapshot.pathNodes.length ? '' : '- 待补：用户假设和关键判断转折。'),
      '',
      '## 3. 执行与证据',
      ...evidence.map((artifact) => `- [${artifact.verificationStatus}] ${artifact.kind} · evidence:${artifact.id}`),
      (evidence.length ? '' : '- 待补：SQL、EXPLAIN、基准和结果集校验。'),
      '',
      '## 4. 失败尝试',
      '- 待补：尝试内容、不足之处和由此排除的方向。',
      '',
      '## 5. 最终方案与残余风险',
      `- 当前实践状态：${run.status}；只有 Lab 证据通过验证后才能写成“已解决”。`,
      '- 待补：根因、修复、索引代价、数据分布和后续风险。',
    ].join('\n')
    const artifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: runId, kind: 'note_outline', sourceKind: 'system', verificationStatus: 'model_generated', content: outline, metadata: { generationMethod: 'evidence_template', eventRefs: snapshot.events.map((event) => event.id), artifactRefs: evidence.map((item) => item.id), editable: true } })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: runId, actor: 'system', type: 'note_outline_generated', stage: run.stage, payload: { artifactId: artifact.id, generationMethod: 'evidence_template' }, artifactRefs: [artifact.id] })
    return { artifact, snapshot: this.repository.snapshot(runId) }
  }

  generateArticleDraft(runId: string, outline?: string) {
    const run = this.run(runId); const snapshot = this.repository.snapshot(runId)
    const sourceLines = snapshot.artifacts.filter((artifact) => artifact.kind === 'explain' || artifact.kind === 'result_set' || artifact.kind === 'benchmark').map((artifact) => `- ${artifact.kind}: evidence:${artifact.id}`)
    const article = [
      `# 一次 MySQL ${run.caseId.includes('order-list') ? '慢查询' : '工程问题'} 的证据化排查`,
      '',
      '## 背景',
      '这篇文章来自知行的一次受控实验。文中的实验结果只代表当前固定数据与环境，不等同于生产环境承诺。',
      '',
      '## 我的判断路径',
      outline?.trim() || snapshot.pathNodes.map((node) => node.judgment).join('\n') || '待补：从症状到假设，再到验证。',
      '',
      '## 实验与证据',
      sourceLines.length ? sourceLines.join('\n') : '待补：请先完成 EXPLAIN、基准和结果集验证。',
      '',
      '## 结论与边界',
      '当前初稿仍需人工核对 SQL、结果集、环境标签和来源。删除或修改证据后，相关断言必须重新确认。',
      '',
      '## 来源与证据索引',
      sourceLines.length ? sourceLines.join('\n') : '- 暂无已记录的实验型证据。',
    ].join('\n')
    const artifact = this.repository.createArtifact({ learnerId: run.learnerId, practiceRunId: runId, kind: 'article_draft', sourceKind: 'system', verificationStatus: 'model_generated', content: article, metadata: { generationMethod: 'evidence_template', editable: true, reviewStatus: 'needs_human_review' } })
    this.repository.appendEvent({ learnerId: run.learnerId, practiceRunId: runId, actor: 'system', type: 'article_draft_generated', stage: run.stage, payload: { artifactId: artifact.id, reviewStatus: 'needs_human_review' }, artifactRefs: [artifact.id] })
    return { artifact, snapshot: this.repository.snapshot(runId) }
  }

  private goalForRun(run: PracticeRun): string {
    if (run.practiceKind === 'code_workspace') return `完成代码工作区案例 ${run.learningCaseId ?? run.caseId}`
    return `完成动态 MySQL 案例 ${run.learningCaseId ?? run.caseId}`
  }
  private inferTechnology(goal: string): string { return /k8s|kubernetes/i.test(goal) ? 'Kubernetes' : /redis/i.test(goal) ? 'Redis' : /kafka/i.test(goal) ? 'Kafka' : 'MySQL 8' }
}
