import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { LabError } from '../errors.js'
import type { ProductRepository } from '../product-repository.js'
import type { LearningPlan } from '../product-types.js'
import type { PlanningContextCompiler } from '../planning-context.js'
import type { PracticeEnvironmentCatalog } from '../practice-environment-catalog.js'
import {
  adjustmentFrom,
  generationFrom,
  json,
  nullable,
  number,
  text,
  type AgentPlanAdjustment,
  type AgentPlanningState,
  type PlanAdjustmentProposal,
  type PlanningProvider,
  type Row,
} from './schemas.js'

export class PlanAdjustmentService {
  constructor(
    private readonly repository: ProductRepository,
    private readonly provider: PlanningProvider,
    private readonly contextCompiler: PlanningContextCompiler,
    private readonly practiceEnvironments: PracticeEnvironmentCatalog,
  ) {}

  private get db(): Database.Database {
    return this.repository.db
  }

  planningState(learnerId: string): AgentPlanningState {
    this.repository.ensureLearner(learnerId)
    const session = this.db
      .prepare(
        "SELECT id, goal, status, agent_status, revision, updated_at FROM planning_sessions WHERE learner_id = ? AND mode = 'agent' AND status IN ('draft', 'ready', 'proposed') ORDER BY updated_at DESC, id DESC LIMIT 1",
      )
      .get(learnerId) as Row | undefined
    const generation = session
      ? (this.db
          .prepare(
            'SELECT id, status, phase, attempt_count, roadmap_id, failure_code, failure_message, updated_at FROM roadmap_generation_runs WHERE planning_session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
          )
          .get(text(session, 'id')) as Row | undefined)
      : undefined
    const plan = this.repository.getActivePlan(learnerId)
    return {
      session: session
        ? {
            id: text(session, 'id'),
            goal: text(session, 'goal'),
            status: text(session, 'status'),
            agentStatus: text(session, 'agent_status'),
            revision: number(session, 'revision'),
            roadmapId: nullable(session, 'roadmap_id'),
            updatedAt: text(session, 'updated_at'),
          }
        : null,
      generation: generationFrom(generation),
      currentPlan: plan
        ? {
            id: plan.id,
            title: plan.title,
            goal: plan.goal,
            status: plan.status,
            planState: plan.planState,
            roadmapId: plan.roadmapId ?? null,
          }
        : null,
    }
  }

  async createPlanAdjustment(learnerId: string, planId: string, request: string, clientRequestId: string): Promise<AgentPlanAdjustment> {
    const plan = this.repository.getPlanForLearner(planId, learnerId)
    if (!plan || plan.status !== 'active' || !plan.roadmapId) {
      throw new LabError('plan_adjustment_not_allowed', '只有当前 Agent 计划可以请求调整', 409)
    }
    const existing = this.db
      .prepare('SELECT * FROM plan_adjustments WHERE plan_id = ? AND client_request_id = ?')
      .get(planId, clientRequestId) as Row | undefined
    if (existing) return adjustmentFrom(existing)!
    const cleanRequest = request.trim()
    if (!cleanRequest) throw new LabError('invalid_request', '调整内容不能为空', 400)
    const units = this.db
      .prepare(
        'SELECT u.id, u.status, n.node_key, n.title, EXISTS(SELECT 1 FROM practice_runs p WHERE p.plan_unit_id = u.id) AS has_practice FROM plan_units u INNER JOIN roadmap_nodes n ON n.id = u.roadmap_node_id WHERE u.plan_id = ? ORDER BY u.position',
      )
      .all(planId) as Row[]
    const current = units.find((unit) => text(unit, 'status') === 'current')
    if (!current) throw new LabError('plan_adjustment_no_current', '当前计划没有可调整的起点', 409)
    const candidates = this.db
      .prepare(
        "SELECT n.node_key, n.title, n.node_type, n.capability_key, n.case_id, COALESCE(p.status, 'locked') AS progress_status FROM roadmap_nodes n LEFT JOIN roadmap_node_progress p ON p.roadmap_id = n.roadmap_id AND p.node_id = n.id WHERE n.roadmap_id = ? AND n.node_type IN ('concept', 'lab', 'project') ORDER BY n.position",
      )
      .all(plan.roadmapId) as Row[]
    const requestedGym = this.practiceEnvironments.recommend(cleanRequest)
    const roadmapInput = json<{ sessionId?: string }>(
      (this.db.prepare('SELECT input_snapshot_json FROM learning_roadmaps WHERE id = ? AND learner_id = ?').get(plan.roadmapId, learnerId) as Row | undefined)
        ?.input_snapshot_json,
      {},
    )
    const context = roadmapInput.sessionId ? this.contextCompiler.current(learnerId, roadmapInput.sessionId) : null
    let proposal: PlanAdjustmentProposal
    if (this.provider.adjustPlan) {
      proposal = await this.provider.adjustPlan({
        request: cleanRequest,
        goal: plan.goal,
        currentUnitKey: text(current, 'node_key'),
        planUnits: units.map((unit) => ({ nodeKey: text(unit, 'node_key'), title: text(unit, 'title'), status: text(unit, 'status') })),
        candidateNodes: candidates.map((node) => ({
          nodeKey: text(node, 'node_key'),
          title: text(node, 'title'),
          nodeType: text(node, 'node_type'),
        })),
        context,
      })
    } else {
      const target = candidates.find((node) => cleanRequest.includes(text(node, 'node_key')) || cleanRequest.includes(text(node, 'title')))
      if (!target && !requestedGym) throw new LabError('plan_adjustment_provider_unavailable', '当前规划助手不支持生成这类调整', 503, true)
      const upcoming = units.filter((unit) => text(unit, 'status') === 'upcoming').map((unit) => text(unit, 'node_key'))
      const targetKey = target ? text(target, 'node_key') : requestedGym!.planningKey
      proposal = {
        unitKeys: [targetKey, ...upcoming.filter((key) => key !== targetKey)].slice(0, 4),
        rationale: ['根据用户提出的调整方向重新排序当前可执行单元。'],
      }
    }
    const existingGym = requestedGym ? candidates.find((node) => text(node, 'capability_key') === requestedGym.capabilityKey) : null
    if (requestedGym && !existingGym) {
      proposal = {
        ...proposal,
        unitKeys: [requestedGym.planningKey, ...proposal.unitKeys.filter((key) => key !== requestedGym.planningKey)].slice(0, 4),
        appendGym: { capabilityKey: requestedGym.planningKey },
      }
    }
    const candidateByKey = new Map(candidates.map((node) => [text(node, 'node_key'), node]))
    const selected = [...new Set(proposal.unitKeys)]
    if (selected.length !== proposal.unitKeys.length || selected.length === 0) {
      throw new LabError('plan_adjustment_invalid_output', '调整建议包含重复或空的学习单元', 409)
    }
    for (const [index, key] of selected.entries()) {
      const node = candidateByKey.get(key)
      const appendedGym = proposal.appendGym && proposal.appendGym.capabilityKey === requestedGym?.planningKey && key === requestedGym.planningKey
      if ((!node && !appendedGym) || (node && text(node, 'progress_status') === 'locked' && !units.some((unit) => text(unit, 'node_key') === key))) {
        throw new LabError('plan_adjustment_invalid_output', `调整建议包含不可执行节点：${key}`, 409)
      }
      if (index === 0 && Boolean(current.has_practice) && key !== text(current, 'node_key')) {
        throw new LabError('plan_adjustment_current_started', '当前单元已经有实践记录，不能更换起点', 409)
      }
    }
    const now = new Date().toISOString()
    const id = randomUUID()
    const diff = { before: units.map((unit) => text(unit, 'node_key')), after: selected, rationale: proposal.rationale }
    try {
      this.db
        .prepare(
          "INSERT INTO plan_adjustments(id, learner_id, plan_id, client_request_id, base_plan_revision, status, request_text, diff_json, proposal_json, provider, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          learnerId,
          planId,
          clientRequestId,
          plan.revision,
          cleanRequest,
          JSON.stringify(diff),
          JSON.stringify(proposal),
          this.provider.adjustPlan ? this.provider.providerName : 'rules',
          now,
          now,
        )
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE')) {
        const retry = this.db
          .prepare('SELECT * FROM plan_adjustments WHERE plan_id = ? AND client_request_id = ?')
          .get(planId, clientRequestId) as Row | undefined
        if (retry) return adjustmentFrom(retry)!
      }
      throw error
    }
    return adjustmentFrom(this.db.prepare('SELECT * FROM plan_adjustments WHERE id = ?').get(id) as Row)!
  }

  getPlanAdjustment(learnerId: string, id: string): AgentPlanAdjustment {
    const row = this.db.prepare('SELECT * FROM plan_adjustments WHERE id = ? AND learner_id = ?').get(id, learnerId) as Row | undefined
    const parsed = adjustmentFrom(row)
    if (!parsed) throw new LabError('plan_adjustment_not_found', '计划调整不存在', 404)
    return parsed
  }

  confirmPlanAdjustment(learnerId: string, id: string): LearningPlan {
    const adjustment = this.getPlanAdjustment(learnerId, id)
    if (adjustment.status === 'confirmed') return this.repository.getPlanForLearner(adjustment.planId, learnerId)
    if (adjustment.status !== 'ready') throw new LabError('plan_adjustment_not_ready', '调整草案不能确认', 409)
    const now = new Date().toISOString()
    const tx = this.db.transaction(() => {
      const plan = this.db
        .prepare("SELECT * FROM learning_plans WHERE id = ? AND learner_id = ? AND status = 'active'")
        .get(adjustment.planId, learnerId) as Row | undefined
      if (!plan) throw new LabError('plan_adjustment_not_allowed', '当前计划不存在或已经失效', 409)
      if (number(plan, 'revision') !== adjustment.basePlanRevision) {
        throw new LabError('plan_revision_conflict', '计划已经更新，请刷新后重新生成调整', 409)
      }
      const units = this.db
        .prepare(
          'SELECT u.*, n.node_key, n.title AS node_title, n.summary AS node_summary, n.learning_mode AS node_learning_mode, n.case_id AS node_case_id, n.estimated_minutes AS node_minutes, EXISTS(SELECT 1 FROM practice_runs p WHERE p.plan_unit_id = u.id) AS has_practice FROM plan_units u INNER JOIN roadmap_nodes n ON n.id = u.roadmap_node_id WHERE u.plan_id = ? ORDER BY u.position',
        )
        .all(adjustment.planId) as Row[]
      const current = units.find((unit) => text(unit, 'status') === 'current')
      const desired = adjustment.proposal.unitKeys
      if (!current) throw new LabError('plan_adjustment_no_current', '当前计划没有可调整的起点', 409)
      if (Boolean(current.has_practice) && text(current, 'node_key') !== desired[0]) {
        throw new LabError('plan_adjustment_current_started', '当前单元已经有实践记录，不能更换起点', 409)
      }
      if (adjustment.proposal.appendGym) {
        const capability = this.practiceEnvironments.get(adjustment.proposal.appendGym.capabilityKey)
        if (!capability || !desired.includes(capability.planningKey)) {
          throw new LabError('plan_adjustment_invalid_output', '调整草案包含不支持的实验能力', 409)
        }
        const existing = this.db
          .prepare('SELECT id FROM roadmap_nodes WHERE roadmap_id = ? AND node_key = ?')
          .get(plan.roadmap_id, capability.planningKey) as Row | undefined
        if (!existing) {
          const parent = this.db
            .prepare(
              "SELECT id FROM roadmap_nodes WHERE roadmap_id = ? AND node_type = 'capability' ORDER BY CASE WHEN lower(title) LIKE '%性能%' OR lower(title) LIKE '%数据%' OR lower(title) LIKE '%后端%' THEN 0 ELSE 1 END, position LIMIT 1",
            )
            .get(plan.roadmap_id) as Row | undefined
          if (!parent) throw new LabError('plan_adjustment_invalid_output', '当前路线没有可承载实验的能力分支', 409)
          const position = number(
            this.db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS position FROM roadmap_nodes WHERE roadmap_id = ?').get(plan.roadmap_id) as Row,
            'position',
          )
          const nodeId = randomUUID()
          this.db
            .prepare(
              'INSERT INTO roadmap_nodes(id, roadmap_id, parent_id, node_key, node_type, title, summary, knowledge_card_json, completion_standard, estimated_minutes, priority, position, learning_mode, capability_key, exercise_profile_key, case_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 120, 1, ?, ?, ?, ?, NULL, ?)',
            )
            .run(
              nodeId,
              plan.roadmap_id,
              text(parent, 'id'),
              capability.planningKey,
              capability.learningMode === 'lab' ? 'lab' : 'concept',
              capability.displayName,
              `由你请求并经规划助手确认后加入的${capability.displayName}。`,
              JSON.stringify({ keyPoints: [capability.displayName] }),
              '完成案例要求的观察、修改或验证。',
              position,
              capability.learningMode,
              capability.capabilityKey,
              capability.exerciseProfileKey,
              now,
            )
          this.db
            .prepare(
              "INSERT INTO roadmap_node_progress(roadmap_id, node_id, status, source, completed_at, verified_at, revision, updated_at) VALUES (?, ?, 'available', 'plan_adjustment', NULL, NULL, 1, ?)",
            )
            .run(plan.roadmap_id, nodeId, now)
          this.db
            .prepare(
              "INSERT INTO roadmap_events(id, learner_id, roadmap_id, node_id, type, payload_json, created_at) VALUES (?, ?, ?, ?, 'roadmap_adjusted', ?, ?)",
            )
            .run(randomUUID(), learnerId, plan.roadmap_id, nodeId, JSON.stringify({ adjustmentId: adjustment.id, capabilityKey: capability.planningKey }), now)
        }
      }
      const nodeRows = this.db
        .prepare(
          "SELECT n.*, COALESCE(p.status, 'locked') AS progress_status FROM roadmap_nodes n LEFT JOIN roadmap_node_progress p ON p.roadmap_id = n.roadmap_id AND p.node_id = n.id WHERE n.roadmap_id = ? AND n.node_key IN (" +
            desired.map(() => '?').join(',') +
            ')',
        )
        .all(plan.roadmap_id, ...desired) as Row[]
      const nodes = new Map(nodeRows.map((node) => [text(node, 'node_key'), node]))
      if (
        nodes.size !== desired.length ||
        [...nodes.values()].some(
          (node) =>
            !['concept', 'lab', 'project'].includes(text(node, 'node_type')) ||
            (text(node, 'progress_status') === 'locked' && !units.some((unit) => text(unit, 'node_key') === text(node, 'node_key'))),
        )
      ) {
        throw new LabError('plan_adjustment_invalid_output', '调整草案包含不可执行节点', 409)
      }
      const protectedUnits = units.filter((unit) => text(unit, 'status') === 'completed' || Boolean(unit.has_practice))
      const protectedKeys = new Set(protectedUnits.map((unit) => text(unit, 'node_key')))
      const missingProtected = [...protectedKeys].filter(
        (key) => !desired.includes(key) && !units.some((unit) => text(unit, 'status') === 'completed' && text(unit, 'node_key') === key),
      )
      if (missingProtected.length > 0) throw new LabError('plan_adjustment_protected_unit', '调整不能删除已完成或已有实践证据的单元', 409)
      const changed = this.db
        .prepare("UPDATE learning_plans SET revision = revision + 1, updated_at = ? WHERE id = ? AND learner_id = ? AND status = 'active' AND revision = ?")
        .run(now, adjustment.planId, learnerId, adjustment.basePlanRevision)
      if (changed.changes === 0) throw new LabError('plan_revision_conflict', '计划已经更新，请刷新后重新生成调整', 409)
      this.db
        .prepare(
          "UPDATE plan_units SET status = 'upcoming' WHERE plan_id = ? AND status = 'current' AND id NOT IN (SELECT id FROM plan_units WHERE plan_id = ? AND status = 'completed')",
        )
        .run(adjustment.planId, adjustment.planId)
      const desiredSet = new Set(desired)
      for (const unit of units) {
        if (!protectedKeys.has(text(unit, 'node_key')) && !desiredSet.has(text(unit, 'node_key'))) {
          this.db.prepare('UPDATE plan_start_decisions SET plan_unit_id = NULL WHERE plan_id = ? AND plan_unit_id = ?').run(adjustment.planId, text(unit, 'id'))
          this.db.prepare('DELETE FROM plan_units WHERE id = ? AND plan_id = ?').run(text(unit, 'id'), adjustment.planId)
        }
      }
      const refreshed = this.db
        .prepare('SELECT u.id, n.node_key FROM plan_units u INNER JOIN roadmap_nodes n ON n.id = u.roadmap_node_id WHERE u.plan_id = ?')
        .all(adjustment.planId) as Row[]
      const byKey = new Map(refreshed.map((unit) => [text(unit, 'node_key'), text(unit, 'id')]))
      const insert = this.db.prepare(
        "INSERT INTO plan_units(id, plan_id, roadmap_node_id, position, title, objective, case_id, status, availability, learning_mode, estimated_minutes, rationale, completed_at, source_refs_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '[]')",
      )
      desired.forEach((key, index) => {
        const node = nodes.get(key)!
        const existingId = byKey.get(key)
        if (existingId) {
          this.db
            .prepare(
              "UPDATE plan_units SET position = ?, title = ?, objective = ?, case_id = ?, status = ?, availability = 'available', learning_mode = ?, estimated_minutes = ?, rationale = ? WHERE id = ? AND plan_id = ?",
            )
            .run(
              index + 1,
              text(node, 'title'),
              text(node, 'summary'),
              node.case_id ?? null,
              index === 0 ? 'current' : 'upcoming',
              text(node, 'learning_mode'),
              number(node, 'estimated_minutes'),
              adjustment.proposal.rationale.join(' '),
              existingId,
              adjustment.planId,
            )
        } else {
          const unitId = randomUUID()
          insert.run(
            unitId,
            adjustment.planId,
            text(node, 'id'),
            index + 1,
            text(node, 'title'),
            text(node, 'summary'),
            node.case_id ?? null,
            index === 0 ? 'current' : 'upcoming',
            'available',
            text(node, 'learning_mode'),
            number(node, 'estimated_minutes'),
            adjustment.proposal.rationale.join(' '),
          )
          byKey.set(key, unitId)
        }
      })
      const startId = byKey.get(desired[0])
      const startNode = nodes.get(desired[0])!
      const decision = this.db.prepare('SELECT id FROM plan_start_decisions WHERE plan_id = ?').get(adjustment.planId) as Row | undefined
      if (decision) {
        this.db
          .prepare(
            "UPDATE plan_start_decisions SET roadmap_node_id = ?, plan_unit_id = ?, source = 'learner_selected', rationale_snapshot_json = ?, plan_revision = ?, created_at = ? WHERE plan_id = ?",
          )
          .run(text(startNode, 'id'), startId, JSON.stringify(adjustment.proposal), number(plan, 'revision') + 1, now, adjustment.planId)
      } else {
        this.db
          .prepare(
            "INSERT INTO plan_start_decisions(id, learner_id, plan_id, roadmap_id, roadmap_node_id, plan_unit_id, source, rationale_snapshot_json, plan_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, 'learner_selected', ?, ?, ?)",
          )
          .run(randomUUID(), learnerId, adjustment.planId, plan.roadmap_id, text(startNode, 'id'), startId, JSON.stringify(adjustment.proposal), number(plan, 'revision') + 1, now)
      }
      this.db
        .prepare("UPDATE plan_adjustments SET status = 'confirmed', confirmed_at = ?, updated_at = ? WHERE id = ? AND learner_id = ? AND status = 'ready'")
        .run(now, now, id, learnerId)
      this.db
        .prepare("INSERT INTO plan_events(id, learner_id, plan_id, plan_unit_id, practice_run_id, type, payload_json, created_at) VALUES (?, ?, ?, ?, NULL, 'plan_adjusted', ?, ?)")
        .run(randomUUID(), learnerId, adjustment.planId, startId, JSON.stringify({ adjustmentId: id, unitKeys: desired }), now)
    })
    tx()
    return this.repository.getPlanForLearner(adjustment.planId, learnerId)
  }

  markRoadmapConfirmed(learnerId: string, sessionId: string): void {
    this.db
      .prepare("UPDATE planning_sessions SET status = 'confirmed', agent_status = 'confirmed', stage = 'confirmed', updated_at = ? WHERE id = ? AND learner_id = ? AND mode = 'agent'")
      .run(new Date().toISOString(), sessionId, learnerId)
  }
}
