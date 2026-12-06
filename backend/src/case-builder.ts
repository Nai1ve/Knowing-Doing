import { createHash } from 'node:crypto'
import type { CaseRequest, CaseSourceSnapshot, CaseSpec, SourceItem } from './product-types.js'
import { parseCaseGenerationOutput, parseCaseSpec } from './case-schemas.js'
import type { LabConfig } from './config.js'
import { resolveEnvironmentCommand } from './environment-registry.js'
import type { CaseBlueprint, CaseIntent, ReferenceSolution } from './product-types.js'
import { matchZhihuShowcaseScenario } from './zhihu-showcase-cases.js'

export type CaseBuilderAttemptPhase = 'intent' | 'blueprint' | 'generate' | 'repair'
export type CaseBuilderAttemptStatus = 'running' | 'succeeded' | 'failed'
export interface CaseBuilderContext {
  roadmapNode: { id: string; title: string; summary: string; completionStandard: string; capabilityKey: string }
  roadmapRationale: Array<{ sourceType: string; sourceId: string; excerpt: string }>
  learnerProfile: { snapshotId: string | null; dimensions: Array<{ key: string; level: string; confidence: number; summary: string }> }
}

export interface CaseBuilderAttemptEvent {
  phase: CaseBuilderAttemptPhase
  status: CaseBuilderAttemptStatus
  modelName?: string
  promptVersion?: string
  contextFingerprint?: string
  responseFingerprint?: string
  diagnostics?: Record<string, unknown>
}

export interface CaseBuilderInput {
  request: CaseRequest
  source: SourceItem | null
  sourceSnapshot?: CaseSourceSnapshot | null
  context?: CaseBuilderContext
  onAttempt?: (event: CaseBuilderAttemptEvent) => void
  onReferenceSolution?: (solution: ReferenceSolution) => void
  preflightDiagnostics?: Record<string, unknown>
}

export interface CaseBuilderProvider {
  readonly providerName: 'fixture' | 'model'
  readonly modelName?: string
  readonly staged?: boolean
  build(input: CaseBuilderInput): Promise<CaseSpec>
}

export class CaseBuilderError extends Error {
  constructor(public readonly code: string, message = code) { super(message); this.name = 'CaseBuilderError' }
}

export class FixtureCaseBuilder implements CaseBuilderProvider {
  readonly providerName = 'fixture' as const

  async build(input: CaseBuilderInput): Promise<CaseSpec> {
    const context = input.request.input.kind === 'brief'
      ? input.request.input.brief ?? '完成一次 Python 测试修复实践。'
      : `参考材料：${input.source?.title ?? '已选知乎材料'}\n${input.sourceSnapshot?.contentMarkdown ?? input.source?.excerpt ?? ''}`
    const caseInputLabel = input.sourceSnapshot ? `参考材料“${input.source?.title ?? '已选知乎材料'}”的冻结正文已作为案例上下文读取。` : `本次输入：${context.slice(0, 1200)}`
    const isList = input.context?.roadmapNode.capabilityKey === 'python.collections.list' || /(python\s*list|python\s*列表|列表|切片|可变性)/i.test(context)
    const isGo = input.context?.roadmapNode.capabilityKey === 'go.testing'
    if (input.context?.roadmapNode.capabilityKey === 'linux.shell') {
      const spec = parseCaseSpec({
        title: 'Linux Shell 日志统计练习',
        scenario: '每日任务需要统计成功处理的记录。当前脚本把所有记录都计入成功数。请阅读日志、修改统计逻辑并验证结果。',
        learningGoal: '掌握文件查看、grep 和 Bash 脚本的基本使用。',
        difficulty: 'introductory',
        environment: { key: 'linux-shell-v1', version: '1', templateKey: 'linux-shell-v1', services: [] },
        starterFiles: [
          { path: 'events.log', content: 'OK order-01\nSKIP order-02\nOK order-03\n' },
          { path: 'report.sh', content: '#!/bin/bash\nwc -l < events.log\n' },
          { path: 'check.sh', content: '#!/bin/bash\nset -eu\nactual=$(bash report.sh)\nif [ "$actual" != "2" ]; then\n  printf "expected 2, got %s\\n" "$actual"\n  exit 1\nfi\nprintf "report passed\\n"\n' },
        ],
        tasks: [
          { key: 'observe', instruction: '查看 events.log，再运行检查脚本。', recommendedCommands: ['bash check.sh'], expectedObservation: '初始计数为 3，检查失败。' },
          { key: 'fix', instruction: '仅统计 OK 记录，再运行检查。', recommendedCommands: ['bash check.sh'], expectedObservation: '成功记录数为 2。' },
        ],
        verification: { commands: ['bash check.sh'], successSignals: ['report passed'] },
        tutorContext: { concepts: ['grep', '日志统计', '退出码'], likelyMisconceptions: ['把日志总行数当成成功次数'], evidenceToNotice: ['日志前缀', '检查脚本输出'] },
      })
      input.onReferenceSolution?.({ files: [{ path: 'report.sh', content: '#!/bin/bash\ngrep -c "^OK " events.log\n' }], verificationCommands: ['bash check.sh'] })
      return spec
    }
    if (isGo) {
      const spec = parseCaseSpec({
        title: 'Go 表格驱动测试中的边界条件修复',
        scenario: `你接手了一个处理订单状态的 Go 小模块。先运行 go test，观察边界测试，再用最小修改修复实现。\n\n${caseInputLabel}`,
        learningGoal: input.request.desiredOutcome?.trim() || '通过表格驱动测试理解 Go 函数边界、错误处理和测试反馈。',
        difficulty: input.request.difficulty ?? 'applied',
        environment: { key: 'go-test-v1', version: '1', templateKey: 'go-test-v1', services: [] },
        starterFiles: [
          { path: 'go.mod', content: 'module example.com/zhixing/orders\n\ngo 1.24\n' },
          { path: 'orders.go', content: 'package orders\n\nfunc NormalizeStatus(status string) string {\n    // zhixing-fixture: go-order-status-starter\n    return status\n}\n' },
          { path: 'orders_test.go', content: 'package orders\n\nimport "testing"\n\nfunc TestNormalizeStatus(t *testing.T) {\n    tests := []struct { input, want string }{\n        {" paid ", "PAID"},\n        {"pending", "PENDING"},\n        {"", "UNKNOWN"},\n    }\n    for _, test := range tests {\n        if got := NormalizeStatus(test.input); got != test.want { t.Errorf("NormalizeStatus(%q) = %q, want %q", test.input, got, test.want) }\n    }\n}\n' },
          { path: 'README.md', content: '# Go 测试实践\n\n运行 `go test ./...`，观察空白和大小写输入的失败结果。\n' },
        ],
        tasks: [
          { key: 'observe', instruction: '运行测试，记录失败输入和期望结果。', recommendedCommands: ['go test ./...'], expectedObservation: '空白和小写状态没有被规范化。' },
          { key: 'inspect', instruction: '阅读实现和表格驱动测试，说明边界输入为何暴露问题。', recommendedCommands: ['go test ./...'], expectedObservation: '实现直接返回原字符串，没有统一大小写或处理空值。' },
          { key: 'fix', instruction: '用最小修改规范化状态并重新验证。', recommendedCommands: ['go test ./...'], expectedObservation: '所有测试通过，空值返回 UNKNOWN。' },
        ],
        verification: { commands: ['go test ./...'], successSignals: ['ok'] },
        tutorContext: { concepts: ['Go table-driven tests', '字符串规范化', '边界条件'], likelyMisconceptions: ['只修复样例而不处理空值', '忽略测试表中输入与期望的关系'], evidenceToNotice: ['go test 输出', '测试表', '修改前后函数行为'] },
      })
      input.onReferenceSolution?.({ files: [{ path: 'orders.go', content: 'package orders\n\nimport "strings"\n\nfunc NormalizeStatus(status string) string {\n    normalized := strings.ToUpper(strings.TrimSpace(status))\n    if normalized == "" { return "UNKNOWN" }\n    return normalized\n}\n' }], verificationCommands: ['go test ./...'] })
      return spec
    }
    if (isList) {
      const spec = parseCaseSpec({
        title: 'Python list 的创建、索引、切片与可变性',
        scenario: `你需要维护一个处理待办标签的 Python 小模块。先运行测试，观察 list 的索引、切片和可变性行为，再用最小修改修复实现。\n\n${caseInputLabel}`,
        learningGoal: input.request.desiredOutcome?.trim() || '通过一个可运行案例理解 Python list 的创建、索引、切片和原地修改。',
        difficulty: input.request.difficulty ?? 'introductory',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          { path: 'README.md', content: '# Python list 实践\n\n先运行 `pytest -q`，观察创建、索引、切片与可变性相关的测试结果。\n' },
          { path: 'src/list_practice.py', content: "def mark_first_ready(items: list[str]) -> list[str]:\n    # zhixing-fixture: python-list-starter\n    copied = items[:]\n    copied[0] = 'ready'\n    return copied\n" },
          { path: 'tests/test_list_practice.py', content: "from src.list_practice import mark_first_ready\n\ndef test_list_creation_and_indexing():\n    items = ['todo', 'review']\n    assert items[0] == 'todo'\n    assert len(items) == 2\n\ndef test_list_slicing():\n    items = ['todo', 'review', 'done']\n    assert items[1:] == ['review', 'done']\n\ndef test_list_mutation_is_visible_to_caller():\n    items = ['todo', 'review']\n    result = mark_first_ready(items)\n    assert result is items\n    assert items[0] == 'ready'\n" },
        ],
        tasks: [
          { key: 'observe', instruction: '运行测试，记录通过项和失败项，不要先改代码。', recommendedCommands: ['pytest -q'], expectedObservation: '创建、索引和切片测试通过，可变性测试失败。' },
          { key: 'inspect', instruction: '阅读切片表达式和测试，说明 copied 与原列表的关系。', recommendedCommands: ['pytest -q'], expectedObservation: 'items[:] 创建了新列表，修改 copied 不会让调用方的 items 发生变化。' },
          { key: 'fix', instruction: '用最小修改保留调用方列表的原地修改行为，再运行测试验证。', recommendedCommands: ['pytest -q'], expectedObservation: '三个测试全部通过，且能解释索引、切片和可变性的差异。' },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['3 passed', 'passed'] },
        tutorContext: { concepts: ['list 创建', '索引', '切片', '可变性'], likelyMisconceptions: ['把切片得到的新列表当成原列表', '只看返回值而忽略对象身份'], evidenceToNotice: ['首次 pytest 输出', 'items[:] 的行为', 'result is items 的验证'] },
      })
      input.onReferenceSolution?.({ files: [{ path: 'src/list_practice.py', content: "def mark_first_ready(items: list[str]) -> list[str]:\n    items[0] = 'ready'\n    return items\n" }], verificationCommands: ['pytest -q'] })
      return spec
    }
    const showcaseMatch = matchZhihuShowcaseScenario(
      `${context}\n${input.context?.roadmapNode.title ?? ''}\n${input.source?.title ?? ''}`,
    )
    if (showcaseMatch) {
      input.onReferenceSolution?.(showcaseMatch.built.referenceSolution)
      return showcaseMatch.built.spec
    }
    const spec = parseCaseSpec({
      title: '订单汇总器中的边界条件修复',
      scenario: `你接手了一个负责汇总订单金额的 Python 小模块。当前实现可以处理大多数订单，但边界条件测试失败。请先运行测试、阅读已有实现，再用最小修改修复问题。\n\n${caseInputLabel}`,
      learningGoal: input.request.desiredOutcome?.trim() || '通过阅读代码、运行测试和小步修改，完成一次可验证的 Python 问题修复。',
      difficulty: input.request.difficulty ?? 'applied',
      environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
      starterFiles: [
        { path: 'README.md', content: '# 订单汇总器\n\n先运行 `pytest -q`，观察失败测试，再定位实现问题。\n' },
        { path: 'src/order_summary.py', content: "from decimal import Decimal\n\ndef summarize_orders(orders: list[dict]) -> dict:\n    # zhixing-fixture: order-starter\n    paid = [order for order in orders if order.get('status') == 'PAID']\n    total = sum(Decimal(str(order.get('amount', 0))) for order in paid)\n    return {'count': len(paid), 'total': str(total)}\n" },
        { path: 'tests/test_order_summary.py', content: "from src.order_summary import summarize_orders\n\ndef test_only_paid_orders_are_summarized():\n    assert summarize_orders([\n        {'status': 'PAID', 'amount': '10.50'},\n        {'status': 'PENDING', 'amount': '99.00'},\n    ]) == {'count': 1, 'total': '10.50'}\n\ndef test_missing_amount_is_not_silently_accepted():\n    assert summarize_orders([{'status': 'PAID'}]) == {'count': 0, 'total': '0'}\n" },
      ],
      tasks: [
        { key: 'observe', instruction: '运行测试并记录第一个失败现象，先不要修改代码。', recommendedCommands: ['pytest -q'], expectedObservation: '测试会指出缺少金额的 PAID 订单不应被计入。' },
        { key: 'inspect', instruction: '阅读实现与测试，说明输入缺失字段时当前逻辑如何计算。', recommendedCommands: ['pytest -q'], expectedObservation: '当前实现把缺失金额当成 0，但仍把订单计数为已支付。' },
        { key: 'fix', instruction: '用最小改动修复实现，并重新运行测试验证。', recommendedCommands: ['pytest -q'], expectedObservation: '所有测试通过，count 与 total 同时符合预期。' },
      ],
      verification: { commands: ['pytest -q'], successSignals: ['2 passed', 'passed'] },
      tutorContext: { concepts: ['边界条件', '测试驱动修复', 'Decimal 金额计算'], likelyMisconceptions: ['把测试通过当成无需理解原因', '只修 total 而忽略 count'], evidenceToNotice: ['首次失败输出', '修改前后文件差异', '最终 pytest 输出'] },
    })
    input.onReferenceSolution?.({ files: [{ path: 'src/order_summary.py', content: "from decimal import Decimal\n\ndef summarize_orders(orders: list[dict]) -> dict:\n    paid = [order for order in orders if order.get('status') == 'PAID' and order.get('amount') is not None]\n    total = sum(Decimal(str(order['amount'])) for order in paid)\n    return {'count': len(paid), 'total': str(total)}\n" }], verificationCommands: ['pytest -q'] })
    return spec
  }
}

function responseContent(payload: unknown): string {
  const choice = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]
  const value = choice?.message?.content
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((part) => part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '').join('')
  return ''
}

function cleanJson(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
}

function hash(value: unknown): string { return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex') }

export class ModelCaseBuilder implements CaseBuilderProvider {
  readonly providerName = 'model' as const
  private readonly promptVersion = 'case-builder-environment-v1'

  constructor(private readonly config: Pick<LabConfig, 'modelBaseUrl' | 'modelApiKey' | 'modelName' | 'modelTimeoutMs'>) {}

  private async call(messages: Array<{ role: 'system' | 'user'; content: string }>): Promise<{ raw: string; responseFingerprint: string }> {
    if (!this.config.modelBaseUrl || !this.config.modelApiKey) throw new CaseBuilderError('model_not_configured', '案例模型尚未配置')
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.config.modelTimeoutMs)
    try {
      const response = await fetch(`${this.config.modelBaseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.modelApiKey}` },
        body: JSON.stringify({ model: this.config.modelName, temperature: 0.2, stream: false, thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, messages }),
      })
      if (!response.ok) throw new CaseBuilderError(`model_http_${response.status}`, `案例模型返回 HTTP ${response.status}`)
      const rawResponse = await response.json()
      const raw = cleanJson(responseContent(rawResponse))
      if (!raw) throw new CaseBuilderError('model_empty_output', '案例模型没有返回内容')
      return { raw, responseFingerprint: hash(raw) }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new CaseBuilderError('model_timeout', '案例模型请求超时')
      throw error
    } finally { clearTimeout(timer) }
  }

  async build(input: CaseBuilderInput): Promise<CaseSpec> {
    const context = JSON.stringify({ request: input.request, source: input.source, sourceSnapshot: input.sourceSnapshot ?? null, context: input.context ?? null, preflightDiagnostics: input.preflightDiagnostics ?? null })
    const selected = input.context?.roadmapNode.capabilityKey ?? 'unknown'
    const environmentKey = input.context ? '已由服务端冻结' : 'python-pytest-v1'
    const system = `你是知行的案例构建器。只为服务端已经选定的运行环境构造真实可实践的工程案例。当前能力是 ${selected}，环境是 ${environmentKey}。只输出完整 CaseSpec JSON，不输出解释、Markdown、Dockerfile、Compose、shell、镜像、宿主机路径、网络配置、密钥或未经允许的命令。不得自行更换运行环境。案例必须能通过阅读代码、运行允许的测试命令、修改代码、再次验证完成。`
    const result = await this.call([{ role: 'system', content: system }, { role: 'user', content: context }])
    try {
      return parseCaseSpec(JSON.parse(result.raw))
    } catch (firstError) {
      const diagnostics = firstError instanceof Error ? firstError.message : 'invalid_case_spec'
      input.onAttempt?.({ phase: 'repair', status: 'running', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint: hash(context), responseFingerprint: result.responseFingerprint, diagnostics: { validationError: diagnostics } })
      try {
        const repair = await this.call([
          { role: 'system', content: `${system} 严格修复 JSON 结构，保持案例目标，不要添加任何环境权限。` },
          { role: 'user', content: JSON.stringify({ draft: result.raw, validationError: diagnostics }) },
        ])
        const spec = parseCaseSpec(JSON.parse(repair.raw))
        input.onAttempt?.({ phase: 'repair', status: 'succeeded', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint: hash(context), responseFingerprint: repair.responseFingerprint })
        return spec
      } catch (repairError) {
        input.onAttempt?.({ phase: 'repair', status: 'failed', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint: hash(context), responseFingerprint: result.responseFingerprint, diagnostics: { validationError: repairError instanceof Error ? repairError.message : 'invalid_case_spec' } })
        throw new CaseBuilderError('case_invalid_output', '案例模型输出无法通过结构校验')
      }
    }
  }
}

export class StagedModelCaseBuilder implements CaseBuilderProvider {
  readonly providerName = 'model' as const
  readonly staged = true as const
  private readonly promptVersion = 'case-builder-staged-v1'

  constructor(private readonly config: Pick<LabConfig, 'modelBaseUrl' | 'modelApiKey' | 'modelName' | 'modelTimeoutMs'>) {}

  private async call(messages: Array<{ role: 'system' | 'user'; content: string }>): Promise<{ raw: string; responseFingerprint: string }> {
    if (!this.config.modelBaseUrl || !this.config.modelApiKey) throw new CaseBuilderError('model_not_configured', '案例模型尚未配置')
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.config.modelTimeoutMs)
    try {
      const response = await fetch(`${this.config.modelBaseUrl.replace(/\/$/, '')}/chat/completions`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.modelApiKey}` }, body: JSON.stringify({ model: this.config.modelName, temperature: 0.2, stream: false, thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, messages }) })
      if (!response.ok) throw new CaseBuilderError(`model_http_${response.status}`, `案例模型返回 HTTP ${response.status}`)
      const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
      const value = payload.choices?.[0]?.message?.content
      const raw = typeof value === 'string' ? value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim() : ''
      if (!raw) throw new CaseBuilderError('model_empty_output', '案例模型没有返回内容')
      return { raw, responseFingerprint: hash(raw) }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new CaseBuilderError('model_timeout', '案例模型请求超时')
      throw error
    } finally { clearTimeout(timer) }
  }

  private async phase<T>(phase: 'intent' | 'blueprint' | 'generate', system: string, payload: unknown, parse: (value: unknown) => T, input: CaseBuilderInput, contextFingerprint: string, repair = false): Promise<T> {
    input.onAttempt?.({ phase, status: 'running', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint })
    let result: { raw: string; responseFingerprint: string }
    try {
      result = await this.call([{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(payload) }])
    } catch (error) {
      input.onAttempt?.({ phase, status: 'failed', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, diagnostics: { error: error instanceof Error ? error.message : 'phase_failed' } })
      throw error instanceof CaseBuilderError ? error : new CaseBuilderError(`case_${phase}_failed`, `${phase} 阶段请求失败`)
    }
    try {
      const parsed = parse(JSON.parse(result.raw))
      input.onAttempt?.({ phase, status: 'succeeded', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, responseFingerprint: result.responseFingerprint })
      return parsed
    } catch (error) {
      const validationError = error instanceof Error ? error.message : 'invalid_output'
      input.onAttempt?.({ phase, status: 'failed', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, responseFingerprint: result.responseFingerprint, diagnostics: { validationError } })
      if (!repair) throw new CaseBuilderError(`case_${phase}_invalid_output`, `${phase} 阶段输出无法通过结构校验`)
      input.onAttempt?.({ phase: 'repair', status: 'running', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, responseFingerprint: result.responseFingerprint, diagnostics: { validationError } })
      try {
        const repaired = await this.call([
          { role: 'system', content: `${system}\n\n你正在修复一次结构校验失败的输出。只输出完整 JSON，不要解释。完整合约：${CASE_GENERATION_CONTRACT}` },
          { role: 'user', content: JSON.stringify({ draft: result.raw, validationError }) },
        ])
        const parsed = parse(JSON.parse(repaired.raw))
        input.onAttempt?.({ phase: 'repair', status: 'succeeded', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, responseFingerprint: repaired.responseFingerprint })
        input.onAttempt?.({ phase, status: 'succeeded', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, responseFingerprint: repaired.responseFingerprint, diagnostics: { repaired: true } })
        return parsed
      } catch (repairError) {
        input.onAttempt?.({ phase: 'repair', status: 'failed', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint, diagnostics: { validationError: repairError instanceof Error ? repairError.message : 'repair_failed' } })
        throw new CaseBuilderError('case_invalid_output', '案例模型输出在一次修复后仍无法通过结构校验')
      }
    }
  }

  async build(input: CaseBuilderInput): Promise<CaseSpec> {
    const { compileCaseContext, contextForPrompt } = await import('./case-context.js')
    const { parseCaseBlueprint, parseCaseIntent } = await import('./case-agent-schemas.js')
    const context = compileCaseContext(input); const promptContext = JSON.stringify({ frozenContext: JSON.parse(contextForPrompt(context)), preflightDiagnostics: input.preflightDiagnostics ?? null })
    const intent = await this.phase<CaseIntent>('intent', '你是案例意图分析器。根据冻结上下文提炼一个可实践的工程问题。只输出 CaseIntent JSON，不选择或修改运行环境，不输出 Docker 或基础设施配置。若冻结上下文包含 sourceContent，只能引用其中的 snapshotId 和 segment，并在 sourceAnchors 中说明用途。', promptContext, parseCaseIntent, input, context.fingerprint)
    if (intent.targetCapability !== context.roadmapNode.capabilityKey) throw new CaseBuilderError('intent_capability_mismatch', '案例意图没有保持路线节点能力')
    if (context.roadmapNode.capabilityKey === 'python.collections.list' && !/(list|列表|索引|切片|可变性)/i.test(`${intent.scenario} ${intent.desiredObservation} ${intent.scope.join(' ')}`)) throw new CaseBuilderError('intent_scope_mismatch', 'Python list 案例意图没有覆盖当前学习范围')
    const blueprint = await this.phase<CaseBlueprint>('blueprint', '你是案例蓝图设计器。根据冻结上下文和 CaseIntent 设计任务顺序、案例资产和验证计划。只能使用服务端提供的运行环境能力，命令必须使用逻辑 command key。若使用 sourceContent，保留合法的 sourceAnchors。只输出 CaseBlueprint JSON。', { context: promptContext, intent }, parseCaseBlueprint, input, context.fingerprint)
    try {
      for (const commandKey of blueprint.verificationPlan.commandKeys) {
        if (!resolveEnvironmentCommand(context.environment.key, context.environment.version, commandKey)) throw new Error(`unsupported_command_key:${commandKey}`)
      }
      for (const asset of blueprint.assetPlan) {
        const supported = asset.kind === 'file' || asset.kind === 'fixture'
          ? context.environment.initializationContract.supportsStarterFiles
          : asset.kind === 'schema'
            ? context.environment.initializationContract.supportsSchemaSeed
            : asset.kind === 'dataset_seed'
              ? context.environment.initializationContract.supportsDatasetSeed
              : context.environment.initializationContract.supportsFaultSeed
        if (!supported) throw new Error(`unsupported_asset_kind:${asset.kind}`)
      }
    } catch (error) {
      input.onAttempt?.({ phase: 'blueprint', status: 'failed', modelName: this.config.modelName, promptVersion: this.promptVersion, contextFingerprint: context.fingerprint, diagnostics: { validationError: error instanceof Error ? error.message : 'invalid_blueprint_boundary' } })
      throw new CaseBuilderError('blueprint_boundary_violation', error instanceof Error ? error.message : '案例蓝图超出环境能力')
    }
    const generated = await this.phase<{ spec: CaseSpec; referenceSolution: ReferenceSolution | null }>('generate', '你是案例实现器。根据冻结上下文、CaseIntent 和 CaseBlueprint 生成案例。只输出包含 exerciseSpec 和可选 referenceSolution 的 JSON；referenceSolution 仅供服务端预检，不能写入 starterFiles，也不能包含 Docker 或宿主机配置。环境必须原样使用上下文中的 key 和 version；不得输出 Dockerfile、Compose、镜像、宿主机路径、网络配置、密钥或任意 shell。exerciseSpec 的命令使用环境允许的逻辑 command key；若使用 sourceContent，保留合法的 sourceAnchors。', { context: promptContext, intent, blueprint, outputContract: CASE_GENERATION_CONTRACT }, (value) => {
      const parsed = parseCaseGenerationOutput(value)
      if (parsed.spec.environment.key !== context.environment.key || parsed.spec.environment.version !== context.environment.version) throw new Error('environment_substitution_rejected')
      const anchors = parsed.spec.sourceAnchors ?? []
      if (anchors.length > 0 && !context.sourceContent) throw new Error('source_anchor_without_snapshot')
      if (context.sourceContent && anchors.some((anchor) => anchor.snapshotId !== context.sourceContent!.snapshotId || anchor.segment >= context.sourceContent!.segments.length)) throw new Error('source_anchor_out_of_range')
      return parsed
    }, input, context.fingerprint, true)
    if (generated.referenceSolution) input.onReferenceSolution?.(generated.referenceSolution)
    return generated.spec
  }
}

const CASE_GENERATION_CONTRACT = '{"exerciseSpec":{"title":"string","scenario":"string","learningGoal":"string","difficulty":"introductory|applied|advanced","environment":{"key":"string","version":"string","templateKey":"string","services":["string"]},"starterFiles":[{"path":"relative .py/.json/.md/.txt path","content":"string"}],"tasks":[{"key":"string","instruction":"string","recommendedCommands":["registered command key"],"expectedObservation":"string"}],"verification":{"commands":["registered command key"],"successSignals":["string"]},"tutorContext":{"concepts":["string"],"likelyMisconceptions":["string"],"evidenceToNotice":["string"]},"sourceAnchors":[{"snapshotId":"string","segment":0,"purpose":"string"}]},"referenceSolution":{"files":[{"path":"relative path","content":"private solution file"}],"verificationCommandKeys":["registered command key"]}}'
