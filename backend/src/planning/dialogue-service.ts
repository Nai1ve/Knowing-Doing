import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { LabError } from '../errors.js'
import type { ProductRepository } from '../product-repository.js'
import type { LearnerResumeContext } from '../product-types.js'
import type { PlanningContextCompiler, PlanningContextPacket } from '../planning-context.js'
import type { PracticeEnvironmentCatalog } from '../practice-environment-catalog.js'
import {
  fingerprint,
  json,
  normalizeProfileDelta,
  nullable,
  number,
  PlanningAgentError,
  REQUIRED_TOPICS,
  resumeEvidence,
  resumeSnippet,
  text,
  type AgentPlanningSession,
  type AgentPlanningTopic,
  type AgentProfile,
  type PlanningDiagnosticStage,
  type PlanningProvider,
  type PlanningReadiness,
  type ProfileDelta,
  type ResumeFactCard,
  type Row,
  type SendEvent,
  type SupportedRuntime,
} from './schemas.js'

const DOMAIN_DETECTORS: Array<{ runtime: SupportedRuntime; pattern: RegExp }> = [
  { runtime: 'mysql', pattern: /\bmysql\b|innodb|慢查询|执行计划|explain|sql\s*调优|索引优化/i },
  { runtime: 'redis', pattern: /\bredis\b|缓存穿透|缓存击穿|缓存雪崩|bigkey|hotkey|分布式锁/i },
  { runtime: 'python', pattern: /\bpython\b|pytest|fastapi|django|flask|asyncio|\bgil\b/i },
  { runtime: 'linux_shell', pattern: /\blinux\b|\bshell\b|\bbash\b|systemd|strace|lsof|inode|oom|容器排障/i },
  { runtime: 'kafka', pattern: /\bkafka\b|消息队列|消费积压|partition/i },
  { runtime: 'nginx', pattern: /\bnginx\b|反向代理|负载均衡|upstream/i },
  { runtime: 'go', pattern: /\bgolang\b|\bgo语言\b|\bgo\s+服务|\bgin\b/i },
  { runtime: 'postgresql', pattern: /\bpostgres(?:ql)?\b|\bpg\b/i },
]

const TECH_KEYWORD_REGEX =
  /\b(mysql|innodb|redis|python|pytest|asyncio|fastapi|django|linux|docker|kubernetes|k8s|nginx|kafka|golang|go|java|spring|typescript|node\.?js|postgresql|sql|grpc|rest|git|ci\/cd)\b|(慢查询|索引优化|事务|锁等待|死锁|缓存穿透|缓存击穿|高并发|微服务|分布式|性能调优|架构设计|容器化|日志分析)/gi

/**
 * Extracts a structured Resume Fact Card from a parsed learner resume so the planner
 * system prompt immediately knows the learner's concrete stack and projects without
 * re-asking facts already stated in the resume (TASK-BE-A.md Stage A3).
 */
export function extractResumeFactCard(resume: LearnerResumeContext | null): ResumeFactCard | null {
  if (!resume) return null
  const combined = resume.chunks.map((chunk) => chunk.content).join('\n').trim()
  if (!combined) return null

  const detectedDomains: SupportedRuntime[] = []
  for (const detector of DOMAIN_DETECTORS) {
    if (detector.pattern.test(combined)) detectedDomains.push(detector.runtime)
  }

  const keywordSet = new Set<string>()
  for (const match of combined.matchAll(TECH_KEYWORD_REGEX)) {
    const token = match[0].trim()
    if (token) keywordSet.add(token)
    if (keywordSet.size >= 16) break
  }

  const lines = combined
    .split(/\r?\n|[。；;]/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 10)

  const experienceHighlights = lines
    .filter((line) => /(负责|主导|设计|优化|实现|搭建|开发|上线|排查|系统|服务|平台|项目|架构)/.test(line))
    .slice(0, 5)
    .map((line) => line.slice(0, 180))

  if (experienceHighlights.length === 0) {
    experienceHighlights.push(...lines.slice(0, 3).map((line) => line.slice(0, 180)))
  }

  const knownTopics: string[] = []
  if (experienceHighlights.length > 0) knownTopics.push('projects')
  if (/(负责|主导|决策|架构|评审|带队|owner)/i.test(combined)) knownTopics.push('responsibility')
  if (keywordSet.size > 0) knownTopics.push('strengths_gaps')

  const domainSummary = detectedDomains.length > 0 ? detectedDomains.join(', ') : '通用软件工程'
  const summary = `简历文件：${resume.attachment.originalFilename}；识别技术域：${domainSummary}；核心关键词：${[...keywordSet].slice(0, 8).join(' / ') || '无显式关键词'}；关键经历：${experienceHighlights.slice(0, 2).join('；')}`

  return {
    filename: resume.attachment.originalFilename,
    detectedDomains,
    techKeywords: [...keywordSet],
    experienceHighlights,
    knownTopics,
    summary: summary.slice(0, 800),
  }
}

export interface PlanningDialogueHost {
  getSession(learnerId: string, sessionId: string): AgentPlanningSession
  sessionRow(learnerId: string, sessionId: string): Row
  topics(sessionId: string): AgentPlanningTopic[]
  profile(snapshotId: string | null): AgentProfile | null
  currentAssessment(sessionId: string): Row | undefined
  setStage(sessionId: string, stage: PlanningDiagnosticStage): void
  roadmapReadiness(learnerId: string, sessionId: string): PlanningReadiness
}

export class PlanningDialogueService {
  private readonly contextLocks = new Map<string, Promise<void>>()
  private readonly sessionLocks = new Map<string, Promise<void>>()

  constructor(
    private readonly repository: ProductRepository,
    private readonly provider: PlanningProvider,
    private readonly contextCompiler: PlanningContextCompiler,
    private readonly practiceEnvironments: PracticeEnvironmentCatalog,
    private readonly host: PlanningDialogueHost,
  ) {}

  private get db(): Database.Database {
    return this.repository.db
  }

  baselineReady(session: AgentPlanningSession): boolean {
    const userTurns = session.messages.filter((message) => message.role === 'user').length
    const evidence = session.profile?.dimensions ?? []
    const evidencedDimensions = new Set(
      evidence.filter((dimension) => dimension.level !== 'unknown' && dimension.confidence >= 0.35).map((dimension) => dimension.key),
    )
    const concreteSignal =
      Boolean(session.resume) ||
      Boolean(
        session.profile?.evidence.some(
          (item) =>
            item.sourceType === 'resume' ||
            item.topicKey === 'projects' ||
            item.topicKey === 'responsibility' ||
            item.excerpt.trim().length >= 30,
        ),
      )
    const directionClear = session.goal.trim().length >= 4
    return userTurns >= 3 || (userTurns >= 2 && directionClear && evidencedDimensions.size >= 2 && concreteSignal)
  }

  createSession(learnerId: string, input: { message: string; clientRequestId: string }): AgentPlanningSession {
    this.repository.ensureLearner(learnerId)
    if (!input.message.trim()) throw new LabError('invalid_request', '规划内容不能为空', 400)
    const existing = this.db
      .prepare("SELECT * FROM planning_sessions WHERE learner_id = ? AND mode = 'agent' AND client_request_id = ?")
      .get(learnerId, input.clientRequestId) as Row | undefined
    if (existing) return this.host.getSession(learnerId, text(existing, 'id'))
    const id = randomUUID()
    const now = new Date().toISOString()
    const goal = input.message.trim()
    const transaction = this.db.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO planning_sessions(id, learner_id, template_key, goal, status, current_step, answers_json, revision, client_request_id, created_at, updated_at, mode, agent_status, profile_snapshot_id) VALUES (?, ?, 'senior-backend-ai-v1', ?, 'draft', 0, ?, 1, ?, ?, ?, 'agent', 'active', NULL)",
        )
        .run(id, learnerId, goal, JSON.stringify({ goal }), input.clientRequestId, now, now)
      const insert = this.db.prepare(
        "INSERT INTO planning_required_topics(id, session_id, topic_key, label, priority, status, evidence_refs_json, updated_at) VALUES (?, ?, ?, ?, ?, 'unknown', '[]', ?)",
      )
      for (const [key, label, priority] of REQUIRED_TOPICS) insert.run(randomUUID(), id, key, label, priority, now)
      this.db
        .prepare(
          "INSERT INTO planning_messages(id, session_id, sequence, role, content, metadata_json, client_request_id, created_at) VALUES (?, ?, 1, 'user', ?, '{}', ?, ?)",
        )
        .run(randomUUID(), id, goal, input.clientRequestId, now)
    })
    try {
      transaction()
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE')) {
        const retry = this.db
          .prepare("SELECT * FROM planning_sessions WHERE learner_id = ? AND mode = 'agent' AND client_request_id = ?")
          .get(learnerId, input.clientRequestId) as Row
        return this.host.getSession(learnerId, text(retry, 'id'))
      }
      throw error
    }
    this.repository.linkCurrentResumeToSession(learnerId, id)
    return this.host.getSession(learnerId, id)
  }

  async attachResume(learnerId: string, sessionId: string): Promise<PlanningContextPacket | null> {
    const session = this.host.sessionRow(learnerId, sessionId)
    const resume = this.repository.getPlanningResumeContext(sessionId, learnerId)
    if (!resume) return this.contextCompiler.current(learnerId, sessionId)
    const excerpt = resumeSnippet(resume, text(session, 'goal'))
    const factCard = extractResumeFactCard(resume)
    const evidence = resumeEvidence(resume, text(session, 'goal'))
    const packet = await this.updateContext({
      learnerId,
      sessionId,
      goal: text(session, 'goal'),
      messageId: null,
      clientRequestId: `resume:${resume.attachment.id}:${resume.attachment.version}`,
      resumeText: excerpt,
      delta: {
        coveredTopics: factCard?.knownTopics ?? [],
        dimensions: [],
        followUpTopic: null,
        evidence,
      },
    })
    const now = new Date().toISOString()
    if (factCard && factCard.knownTopics.length > 0) {
      const updateTopic = this.db.prepare(
        "UPDATE planning_required_topics SET status = 'covered', evidence_refs_json = ?, updated_at = ? WHERE session_id = ? AND topic_key = ? AND status = 'unknown'",
      )
      for (const topicKey of factCard.knownTopics) {
        updateTopic.run(JSON.stringify([`resume:${resume.attachment.id}`]), now, sessionId, topicKey)
      }
    }
    this.db.prepare('UPDATE planning_sessions SET updated_at = ? WHERE id = ? AND learner_id = ?').run(now, sessionId, learnerId)
    const updated = this.host.getSession(learnerId, sessionId)
    if (updated.diagnosticStage === 'baseline' && this.baselineReady(updated)) {
      this.host.setStage(sessionId, 'assessment_preparing')
    }
    return packet
  }

  private invocation(sessionId: string, learnerId: string, clientRequestId: string, kind: 'planner' | 'profile_interpreter'): Row | undefined {
    return this.db
      .prepare('SELECT * FROM planning_agent_invocations WHERE session_id = ? AND learner_id = ? AND client_request_id = ? AND kind = ?')
      .get(sessionId, learnerId, clientRequestId, kind) as Row | undefined
  }

  async createAndStream(learnerId: string, message: string, clientRequestId: string, send: SendEvent): Promise<void> {
    const session = this.createSession(learnerId, { message, clientRequestId })
    await this.streamMessage(learnerId, session.id, message, clientRequestId, send)
  }

  async streamMessage(
    learnerId: string,
    sessionId: string,
    message: string,
    clientRequestId: string,
    send: SendEvent,
    retryInvocationId?: string,
    suppressUserMessage = false,
  ): Promise<void> {
    const key = `${learnerId}:${sessionId}`
    if (this.sessionLocks.has(key)) throw new LabError('planning_busy', '当前规划会话正在处理上一条消息，请稍后重试', 409, true)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    this.sessionLocks.set(key, gate)
    try {
      await this.streamMessageUnsafe(learnerId, sessionId, message, clientRequestId, send, retryInvocationId, suppressUserMessage)
    } finally {
      release()
      this.sessionLocks.delete(key)
    }
  }

  private async streamMessageUnsafe(
    learnerId: string,
    sessionId: string,
    message: string,
    clientRequestId: string,
    send: SendEvent,
    retryInvocationId?: string,
    suppressUserMessage = false,
  ): Promise<void> {
    const current = this.host.sessionRow(learnerId, sessionId)
    const content = message.trim()
    if (!content) throw new LabError('invalid_request', '规划内容不能为空', 400)
    const currentStage = (nullable(current, 'stage') ?? 'baseline') as PlanningDiagnosticStage
    const existing = this.invocation(sessionId, learnerId, clientRequestId, 'planner')
    if (existing?.status === 'running') {
      await send({ type: 'accepted', invocationId: text(existing, 'id'), sessionId })
      return
    }
    if (existing?.status === 'succeeded') {
      const last = this.db
        .prepare("SELECT content FROM planning_messages WHERE session_id = ? AND role = 'assistant' ORDER BY sequence DESC LIMIT 1")
        .get(sessionId) as Row | undefined
      const invocationId = text(existing, 'id')
      await send({ type: 'accepted', invocationId, sessionId })
      if (last) await send({ type: 'assistant_delta', invocationId, delta: text(last, 'content') })
      await send({ type: 'completed', invocationId, session: this.host.getSession(learnerId, sessionId) })
      return
    }
    const initialResumeTurn =
      currentStage === 'assessment_preparing' &&
      !this.host.currentAssessment(sessionId) &&
      Boolean(
        this.db
          .prepare("SELECT 1 FROM planning_messages WHERE session_id = ? AND client_request_id = ? AND role = 'user'")
          .get(sessionId, clientRequestId),
      )
    if (currentStage.startsWith('assessment_') && !suppressUserMessage && !initialResumeTurn) {
      throw new LabError('assessment_chat_disabled', '测评进行中，请先保存答案并完成或放弃测评', 409)
    }
    const invocationId = retryInvocationId ?? (existing ? text(existing, 'id') : randomUUID())
    const now = new Date().toISOString()
    const started = Date.now()
    const hasMessage =
      suppressUserMessage ||
      Boolean(this.db.prepare('SELECT 1 FROM planning_messages WHERE session_id = ? AND client_request_id = ?').get(sessionId, clientRequestId))
    const transaction = this.db.transaction(() => {
      const claimed = this.db
        .prepare(
          "UPDATE planning_sessions SET revision = revision + 1, updated_at = ?, agent_status = 'running' WHERE id = ? AND learner_id = ? AND mode = 'agent' AND agent_status NOT IN ('running', 'generating')",
        )
        .run(now, sessionId, learnerId)
      if (claimed.changes === 0) throw new LabError('planning_busy', '当前规划会话正在处理上一条消息，请稍后重试', 409, true)
      if (!existing) {
        this.db
          .prepare(
            "INSERT INTO planning_agent_invocations(id, session_id, learner_id, client_request_id, kind, provider, model, status, input_fingerprint, created_at) VALUES (?, ?, ?, ?, 'planner', ?, ?, 'running', ?, ?)",
          )
          .run(invocationId, sessionId, learnerId, clientRequestId, this.provider.providerName, this.provider.modelName, fingerprint({ sessionId, content }), now)
      } else {
        this.db
          .prepare("UPDATE planning_agent_invocations SET status = 'running', failure_code = NULL, failure_message = NULL, completed_at = NULL WHERE id = ?")
          .run(invocationId)
      }
      if (!hasMessage) {
        const next = this.db
          .prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM planning_messages WHERE session_id = ?')
          .get(sessionId) as Row
        this.db
          .prepare(
            "INSERT INTO planning_messages(id, session_id, sequence, role, content, metadata_json, client_request_id, created_at) VALUES (?, ?, ?, 'user', ?, '{}', ?, ?)",
          )
          .run(randomUUID(), sessionId, number(next, 'sequence'), content, clientRequestId, now)
      }
    })
    transaction()
    await send({ type: 'accepted', invocationId, sessionId })
    try {
      const messages = this.host.getSession(learnerId, sessionId).messages
      const topics = this.host.topics(sessionId)
      const attachedResume = this.repository.getPlanningResumeContext(sessionId, learnerId)
      const attachedResumeText = resumeSnippet(attachedResume, `${text(current, 'goal')} ${content}`)
      const resumeFactCard = extractResumeFactCard(attachedResume)
      const context = this.contextCompiler.current(learnerId, sessionId)
      const practiceEnvironments = this.practiceEnvironments.agentContext()
      const assistant = await this.provider.stream(
        {
          goal: text(current, 'goal'),
          messages,
          requiredTopics: topics,
          resumeText: attachedResumeText,
          resumeFactCard,
          context,
          practiceEnvironments,
        },
        async (delta) => {
          await send({ type: 'assistant_delta', invocationId, delta })
        },
      )
      const interpreted = normalizeProfileDelta(
        await this.provider.interpret({
          userMessage: content,
          assistantMessage: assistant,
          messages,
          resumeText: attachedResumeText,
          resumeFactCard,
          context,
          practiceEnvironments,
        }),
      )
      const delta: ProfileDelta = attachedResume
        ? {
            ...interpreted,
            coveredTopics: [...new Set([...interpreted.coveredTopics, ...(resumeFactCard?.knownTopics ?? [])])],
            evidence: [
              ...interpreted.evidence.filter((item) => item.sourceType !== 'resume'),
              ...resumeEvidence(attachedResume, `${text(current, 'goal')} ${content}`),
            ],
          }
        : interpreted
      const snapshotId = this.saveProfile(learnerId, sessionId, delta, content)
      const messageRow =
        (this.db
          .prepare("SELECT id FROM planning_messages WHERE session_id = ? AND client_request_id = ? AND role = 'user' ORDER BY sequence DESC LIMIT 1")
          .get(sessionId, clientRequestId) as Row | undefined) ??
        (suppressUserMessage
          ? (this.db.prepare("SELECT id FROM planning_messages WHERE session_id = ? AND role = 'user' ORDER BY sequence DESC LIMIT 1").get(sessionId) as Row | undefined)
          : undefined)
      await this.updateContext({
        learnerId,
        sessionId,
        goal: text(current, 'goal'),
        messageId: messageRow ? text(messageRow, 'id') : null,
        clientRequestId,
        delta,
        resumeText: attachedResumeText,
      })
      const completedTopics = new Set(delta.coveredTopics.filter((key) => REQUIRED_TOPICS.some(([topic]) => topic === key)))
      const updateTopic = this.db.prepare(
        'UPDATE planning_required_topics SET status = ?, evidence_refs_json = ?, updated_at = ? WHERE session_id = ? AND topic_key = ?',
      )
      for (const [key] of REQUIRED_TOPICS) {
        if (completedTopics.has(key)) {
          updateTopic.run(
            'covered',
            JSON.stringify(delta.evidence.filter((item) => item.topicKey === key).map((item) => item.sourceId)),
            now,
            sessionId,
            key,
          )
        }
      }
      const next = this.nextQuestion(sessionId, delta.followUpTopic ?? null)
      const sequence = this.db
        .prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM planning_messages WHERE session_id = ?')
        .get(sessionId) as Row
      this.db
        .prepare(
          "INSERT INTO planning_messages(id, session_id, sequence, role, content, metadata_json, created_at) VALUES (?, ?, ?, 'assistant', ?, ?, ?)",
        )
        .run(randomUUID(), sessionId, number(sequence, 'sequence'), assistant, JSON.stringify({ profileSnapshotId: snapshotId }), now)
      this.db
        .prepare(
          "UPDATE planning_sessions SET agent_status = 'idle', profile_snapshot_id = ?, status = 'draft', baseline_turn_count = CASE WHEN stage = 'baseline' THEN MIN(3, (SELECT COUNT(*) FROM planning_messages WHERE session_id = ? AND role = 'user')) ELSE baseline_turn_count END, updated_at = ? WHERE id = ?",
        )
        .run(snapshotId, sessionId, now, sessionId)
      const staged = this.host.getSession(learnerId, sessionId)
      if (staged.diagnosticStage === 'baseline' && this.baselineReady(staged)) {
        this.host.setStage(sessionId, 'assessment_preparing')
      }
      this.db
        .prepare("UPDATE planning_agent_invocations SET status = 'succeeded', latency_ms = ?, completed_at = ? WHERE id = ?")
        .run(Date.now() - started, new Date().toISOString(), invocationId)
      const result = this.host.getSession(learnerId, sessionId)
      const coveredTopics = result.requiredTopics.filter((topic) => topic.status === 'covered').map((topic) => topic.key)
      const pendingTopics = result.requiredTopics.filter((topic) => topic.status !== 'covered').map((topic) => topic.key)
      const readinessState = this.host.roadmapReadiness(learnerId, sessionId)
      await send({
        type: 'profile_updated',
        invocationId,
        profileSnapshotId: snapshotId,
        coveredTopics,
        pendingTopics,
        dimensions: result.profile?.dimensions ?? [],
      })
      await send({
        type: 'roadmap_readiness',
        invocationId,
        readiness: readinessState.ready ? 'ready' : 'blocked',
        coveredTopicCount: coveredTopics.length,
        pendingTopicCount: pendingTopics.length,
      })
      await send({
        type: 'stage_changed',
        invocationId,
        stage: result.diagnosticStage,
        progress: result.progress,
        readiness: readinessState,
        session: result,
      })
      await send({ type: 'readiness_changed', invocationId, readiness: readinessState })
      await send({
        type: 'next_question',
        invocationId,
        question: readinessState.nextAction ?? next.question,
        topicKey: next.topicKey,
        canGenerateRoadmap: readinessState.ready,
      })
      await send({ type: 'completed', invocationId, session: result })
    } catch (error) {
      const failure =
        error instanceof PlanningAgentError
          ? error
          : new PlanningAgentError('planning_failed', error instanceof Error ? error.message : '规划 Agent 调用失败')
      this.db
        .prepare(
          "UPDATE planning_agent_invocations SET status = 'failed', failure_code = ?, failure_message = ?, latency_ms = ?, completed_at = ? WHERE id = ?",
        )
        .run(failure.code, failure.message, Date.now() - started, new Date().toISOString(), invocationId)
      this.db.prepare("UPDATE planning_sessions SET agent_status = 'failed', updated_at = ? WHERE id = ?").run(new Date().toISOString(), sessionId)
      await send({ type: 'failed', invocationId, code: failure.code, message: failure.message, retryable: failure.retryable })
    }
  }

  retryInvocation(learnerId: string, invocationId: string, send: SendEvent): Promise<void> {
    const row = this.db
      .prepare(
        "SELECT i.*, m.content FROM planning_agent_invocations i INNER JOIN planning_messages m ON m.session_id = i.session_id AND m.client_request_id = i.client_request_id WHERE i.id = ? AND i.learner_id = ? AND i.kind = 'planner' AND m.role = 'user'",
      )
      .get(invocationId, learnerId) as Row | undefined
    if (!row) throw new LabError('planning_invocation_not_found', '规划调用不存在', 404)
    const requestId = `${text(row, 'client_request_id')}:retry:${Date.now()}`
    return this.streamMessage(learnerId, text(row, 'session_id'), text(row, 'content'), requestId, send, undefined, true)
  }

  async updateContext(input: Parameters<PlanningContextCompiler['update']>[0]): Promise<PlanningContextPacket> {
    const key = `${input.learnerId}:${input.sessionId}`
    const previous = this.contextLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const queued = previous.then(() => gate)
    this.contextLocks.set(key, queued)
    await previous
    try {
      return this.contextCompiler.update(input)
    } finally {
      release()
      if (this.contextLocks.get(key) === queued) this.contextLocks.delete(key)
    }
  }

  saveProfile(learnerId: string, sessionId: string, delta: ProfileDelta, message: string): string {
    const current = this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM learner_profile_snapshots WHERE learner_id = ?')
      .get(learnerId) as Row
    const version = number(current, 'version') + 1
    const id = randomUUID()
    const now = new Date().toISOString()
    const currentRow = this.db
      .prepare("SELECT id FROM learner_profile_snapshots WHERE learner_id = ? AND status = 'current' ORDER BY version DESC LIMIT 1")
      .get(learnerId) as Row | undefined
    const previous = currentRow ? this.host.profile(text(currentRow, 'id')) : null
    const rank: Record<ProfileDelta['dimensions'][number]['level'], number> = {
      unknown: 0,
      exposed: 1,
      applied: 2,
      independent: 3,
      advanced: 4,
    }
    const sourceRank: Record<string, number> = {
      user_message: 1,
      reading: 1,
      concept: 1,
      resume: 2,
      diagnostic_assessment: 3,
      lab: 4,
      workspace: 4,
      workspace_verification: 4,
    }
    const confidenceCap: Record<string, number> = {
      user_message: 0.45,
      reading: 0.45,
      concept: 0.45,
      resume: 0.65,
      diagnostic_assessment: 0.85,
      lab: 1,
      workspace: 1,
      workspace_verification: 1,
    }
    const dimensions = new Map((previous?.dimensions ?? []).map((item) => [item.key, item]))
    for (const dimension of delta.dimensions) {
      const incomingSources = delta.evidence.filter((item) => item.topicKey === dimension.key).map((item) => item.sourceType)
      const incomingSource = incomingSources.sort((a, b) => (sourceRank[b] ?? 0) - (sourceRank[a] ?? 0))[0] ?? 'user_message'
      const normalized = { ...dimension, confidence: Math.min(dimension.confidence, confidenceCap[incomingSource] ?? 0.45) }
      const prior = dimensions.get(dimension.key)
      const priorSources = (previous?.evidence ?? []).filter((item) => item.topicKey === dimension.key).map((item) => item.sourceType)
      const priorRank = Math.max(0, ...priorSources.map((source) => sourceRank[source] ?? 0))
      const incomingRank = sourceRank[incomingSource] ?? 0
      if (
        !prior ||
        incomingRank > priorRank ||
        (incomingRank === priorRank &&
          (rank[normalized.level] > rank[prior.level] ||
            (rank[normalized.level] === rank[prior.level] && normalized.confidence >= prior.confidence)))
      ) {
        dimensions.set(dimension.key, normalized)
      }
    }
    const evidence = [
      ...(previous?.evidence ?? []),
      ...(delta.evidence.length === 0
        ? [{ topicKey: null, sourceType: 'user_message', sourceId: sessionId, excerpt: message.slice(0, 500) }]
        : delta.evidence),
    ]
    const summary = previous?.summary ?? {}
    const previousCovered = Array.isArray(summary.coveredTopics)
      ? summary.coveredTopics.filter((item): item is string => typeof item === 'string')
      : []
    const transaction = this.db.transaction(() => {
      this.db
        .prepare("UPDATE learner_profile_snapshots SET status = 'superseded' WHERE learner_id = ? AND status = 'current'")
        .run(learnerId)
      const candidates = delta.supportedPracticeCandidates.filter((candidate) => this.practiceEnvironments.get(candidate.capabilityKey) != null)
      this.db
        .prepare(
          "INSERT INTO learner_profile_snapshots(id, learner_id, planning_session_id, version, status, input_fingerprint, summary_json, created_at) VALUES (?, ?, ?, ?, 'current', ?, ?, ?)",
        )
        .run(
          id,
          learnerId,
          sessionId,
          version,
          fingerprint(delta),
          JSON.stringify({
            ...summary,
            coveredTopics: [...new Set([...previousCovered, ...delta.coveredTopics])],
            followUpTopic: delta.followUpTopic,
            supportedPracticeCandidates: candidates,
          }),
          now,
        )
      const insertDimension = this.db.prepare(
        'INSERT INTO learner_profile_dimensions(id, snapshot_id, dimension_key, level, confidence, summary, next_validation) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      for (const dimension of dimensions.values()) {
        insertDimension.run(randomUUID(), id, dimension.key, dimension.level, dimension.confidence, dimension.summary, dimension.nextValidation)
      }
      const insertEvidence = this.db.prepare(
        'INSERT INTO learner_profile_evidence(id, snapshot_id, topic_key, source_type, source_id, excerpt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      for (const evidenceItem of evidence) {
        insertEvidence.run(
          randomUUID(),
          id,
          evidenceItem.topicKey ?? null,
          evidenceItem.sourceType,
          evidenceItem.sourceId,
          evidenceItem.excerpt.slice(0, 2000),
          now,
        )
      }
    })
    transaction()
    return id
  }

  nextQuestion(sessionId: string, followUpTopic: string | null): { topicKey: string | null; question: string } {
    const topics = this.host.topics(sessionId)
    const selected =
      topics.find((topic) => topic.key === followUpTopic && topic.status !== 'covered') ??
      topics.find((topic) => topic.status !== 'covered')
    if (!selected) {
      return {
        topicKey: null,
        question: '目前的目标、经历和投入已经有一份初步画像。你可以继续补充，也可以进入水平测评或生成路线图。',
      }
    }
    const questions: Record<string, string> = {
      goal_deadline: '为了让路线更具体，你希望在什么时间范围内达到什么结果？',
      projects: '说一个你真正参与过的项目：你负责了什么，最后做了什么取舍？',
      responsibility: '在项目里哪些决策由你独立做，哪些需要依赖他人或既有方案？',
      strengths_gaps: '你最有把握的能力是什么？最近一次明显卡住的地方又是什么？',
      time_constraints: '每周稳定能投入多少时间，有没有必须考虑的工作或生活约束？',
      outcome: '你希望这条路线最终留下什么可以展示或回看的产出？',
    }
    return {
      topicKey: selected.key,
      question: questions[selected.key] ?? `关于${selected.label}，你还愿意补充一个具体例子吗？`,
    }
  }
}
