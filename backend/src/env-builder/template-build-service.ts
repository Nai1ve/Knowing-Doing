import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { CaseWorkspaceService } from '../case-workspace-service.js'
import { LabError } from '../errors.js'
import type { UnifiedSseWriter } from '../llm/sse.js'
import { TemplateSelector } from './template-selector.js'
import { z } from 'zod'

const inputSchema = z.object({
  planUnitId: z.string().min(1).optional(),
  experimentIntent: z.object({
    nodeId: z.string().min(1),
    title: z.string().min(1),
    objective: z.string().min(1),
    suggestedRuntime: z.string().optional(),
  }).optional(),
  customSource: z.object({ kind: z.literal('pasted_markdown'), title: z.string().optional(), content: z.string().trim().min(1).max(4000) }).optional(),
}).refine((input) => input.planUnitId || input.experimentIntent || input.customSource)

type BuildEvent = { type: 'phase' | 'artifact' | 'completed' | 'failed'; payload: Record<string, unknown> }
type Build = { learnerId: string; events: BuildEvent[]; finished: boolean }

export class TemplateBuildService {
  private readonly jobs = new Map<string, Build>()

  constructor(private readonly workspace: CaseWorkspaceService, private readonly selector = new TemplateSelector()) {}

  create(learnerId: string, raw: unknown) {
    const parsed = inputSchema.safeParse(raw)
    if (!parsed.success) throw new LabError('invalid_request', '请选择学习节点，或输入编程学习目标', 400)
    const input = parsed.data
    const stored = this.workspace.templateLearningInput(learnerId, input.experimentIntent?.nodeId, input.planUnitId)
    const goal = [stored?.goal, input.experimentIntent?.title, input.experimentIntent?.objective, input.customSource?.title, input.customSource?.content]
      .filter(Boolean).join('\n').slice(0, 4000)
    const suggestedRuntime = typeof stored?.intent.suggestedRuntime === 'string' ? stored.intent.suggestedRuntime : input.experimentIntent?.suggestedRuntime
    const buildJobId = randomUUID()
    const build: Build = { learnerId, events: [], finished: false }
    this.jobs.set(buildJobId, build)
    void this.run(buildJobId, build, goal, suggestedRuntime, stored?.nodeId)
    return { buildJobId, cacheHit: false }
  }

  private async run(id: string, build: Build, goal: string, suggestedRuntime?: string, nodeId?: string) {
    const phase = (name: string, label: string) => build.events.push({ type: 'phase', payload: { phase: name, label } })
    try {
      phase('normalizing_doc', '正在识别学习目标')
      const selection = await this.selector.select(goal, suggestedRuntime)
      phase('generating_blueprint', '已选择练习模板')
      build.events.push({ type: 'artifact', payload: { kind: 'template_selection', data: selection } })
      phase('provisioning', '正在准备模板并验证练习')
      const result = this.workspace.createTemplatePracticeRequest(build.learnerId, { capabilityKey: selection.id, goal, nodeId, buildId: id })
      const deadline = Date.now() + 120_000
      while (Date.now() < deadline) {
        const current = this.workspace.getCaseGenerationJob(build.learnerId, result.job.id)
        if (current.job.status === 'failed') throw new LabError('template_preflight_failed', current.job.failureMessage || '练习预检失败', 503, true)
        if (current.job.status === 'succeeded' && current.case.preflightStatus === 'passed') {
          phase('preflight_initial_fail', '初始练习状态已验证')
          phase('preflight_solution_pass', '参考解已通过验证')
          const workspace = await this.workspace.startPractice(build.learnerId, current.case.id)
          phase('ready', '实验工作区已就绪')
          build.events.push({ type: 'completed', payload: { buildJobId: id, selection, workspaceRunId: workspace.workspace.id, learningCaseId: current.case.id } })
          return
        }
        await delay(250)
      }
      throw new LabError('template_build_timeout', '练习准备超时', 503, true)
    } catch (error) {
      const failure = error instanceof LabError ? error : new LabError('template_build_failed', '练习准备失败', 503, true)
      build.events.push({ type: 'failed', payload: { code: failure.code, message: failure.message, retryable: failure.retryable } })
    } finally {
      build.finished = true
    }
  }

  get(learnerId: string, id: string): Build {
    const build = this.jobs.get(id)
    if (!build || build.learnerId !== learnerId) throw new LabError('not_found', '环境构建任务不存在', 404)
    return build
  }

  async stream(build: Build, writer: UnifiedSseWriter) {
    let index = 0
    while (writer.isOpen) {
      for (; index < build.events.length && writer.isOpen; index++) {
        const event = build.events[index]
        writer.send(event.type, event.payload)
      }
      if (build.finished) break
      await delay(200)
    }
    writer.close()
  }
}
