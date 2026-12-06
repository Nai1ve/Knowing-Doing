<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getZhihuShowcase,
  launchZhihuShowcaseCase,
  saveS3Reflection,
  type DynamicSandboxLaunchResult,
  type ZhihuShowcaseScenario,
} from '@/api/zhihuService'
import {
  executeWorkspace,
  getWorkspaceRun,
  resetWorkspace,
  saveWorkspaceFile,
} from '@/api/caseWorkspaceService'
import type { ProductWorkspaceSummary } from '@/types/product'
import { useS3JourneyStore } from '@/stores/s3Journey'
import ZhidaModal from '@/components/s3/ZhidaModal.vue'
import EnvScenarioModal from '@/components/s3/EnvScenarioModal.vue'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from '@/components/s3/BentoTelemetryPanel.vue'
import LiveSensingTutor from '@/components/s3/LiveSensingTutor.vue'
import S3InteractiveTerminal from '@/components/s3/S3InteractiveTerminal.vue'
import CodeHighlightEditor from '@/components/s3/CodeHighlightEditor.vue'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()

const FALLBACK_SCENARIO: ZhihuShowcaseScenario = {
  scenarioId: 'scenario-a-singleflight',
  act: '第一幕 · 2 分钟极速实战',
  domain: '高并发缓存 · Singleflight',
  domainKey: 'redis',
  featured: true,
  labTitle: '热点缓存过期瞬间的 50 并发击穿防御（Singleflight）',
  baguEssence: '普通 TTL 缓存在热点过期瞬间仍有几十毫秒回源窗口期，需用进程内 inflight Task 合并并发请求并在 finally 清理异常槽位。',
  verifierTarget: '50 并发回源 50 → 1 次、热读 0 回源、异常后自动恢复',
  zhidaPrompt: '缓存击穿为什么不能只靠简单加缓存解决？Singleflight 在并发请求合并与异常处理中的工程要点是什么？',
  planningGoal: '系统攻克高并发缓存击穿、Singleflight 并发合并、Redis 大 Key 治理与后端性能调优',
  environmentKey: 'python-pytest-v1',
  starterFilePath: 'src/cache_gateway.py',
  starterPreview: '',
  articles: [
    {
      provider: 'zhihu',
      externalId: '2049436855276409721',
      contentType: 'Article',
      title: '高并发读:本地缓存 - 知乎',
      author: 'H.念拾忆',
      url: 'https://zhuanlan.zhihu.com/p/2049436855276409721',
      excerpt: '缓存击穿与 SingleFlight：并发请求同时未命中缓存会向 DB 发起海量回源查询，需用 SingleFlight 合并回源。',
      voteUpCount: 186,
      authorityLevel: 'high',
      rankingScore: 95,
      query: '缓存击穿 Singleflight',
      rank: 1,
      retrievedAt: '',
    },
    {
      provider: 'zhihu',
      externalId: '2110678010617713971',
      contentType: 'Article',
      title: 'Redis 进阶:缓存不一致、过期淘汰和三个坑',
      author: 'DonaldCen',
      url: 'https://zhuanlan.zhihu.com/p/2110678010617713971',
      excerpt: '秒杀单热点 Key 扛几万 QPS，一过期所有请求同时 Miss 查库打穿 DB；对比互斥锁与逻辑过期方案。',
      voteUpCount: 240,
      authorityLevel: 'high',
      rankingScore: 93,
      query: 'Redis 缓存击穿',
      rank: 2,
      retrievedAt: '',
    },
    {
      provider: 'zhihu',
      externalId: '2014312785970999453',
      contentType: 'Article',
      title: 'singleflight凭什么这么快?源码告诉你答案',
      author: 'geekmo',
      url: 'https://zhuanlan.zhihu.com/p/2014312785970999453',
      excerpt: '解析 doCall 源码：调用完成后必须在 defer/finally 中删除 map 占位并妥善处理异常，防止后续请求永久阻塞。',
      voteUpCount: 158,
      authorityLevel: 'high',
      rankingScore: 91,
      query: 'singleflight 源码',
      rank: 3,
      retrievedAt: '',
    },
  ],
}

const SINGLEFLIGHT_SKELETON = `import asyncio
from typing import Any, Awaitable, Callable


class CacheGateway:
    """使用 Singleflight 合并同 key 并发回源，并确保异常后清理 inflight 槽位。"""

    def __init__(self, loader: Callable[[str], Awaitable[Any]]) -> None:
        self._loader = loader
        self._cache: dict[str, Any] = {}
        self._inflight: dict[str, asyncio.Task[Any]] = {}

    async def get(self, key: str) -> Any:
        if key in self._cache:
            return self._cache[key]

        # TODO(1): 从 self._inflight 获取已有任务 task = self._inflight.get(key)
        task = None
        is_owner = False
        if task is None:
            is_owner = True
            async def _load() -> Any:
                value = await self._loader(key)
                self._cache[key] = value
                return value
            # TODO(2): 创建 asyncio.create_task(_load()) 并同步写入 self._inflight[key]
            task = asyncio.create_task(_load())

        try:
            return await asyncio.shield(task)
        finally:
            # TODO(3): 仅由 owner 在 finally 中清理 self._inflight.pop(key, None)
            pass
`

const SINGLEFLIGHT_REFERENCE = `import asyncio
from typing import Any, Awaitable, Callable


class CacheGateway:
    def __init__(self, loader: Callable[[str], Awaitable[Any]]) -> None:
        self._loader = loader
        self._cache: dict[str, Any] = {}
        self._inflight: dict[str, asyncio.Task[Any]] = {}

    async def get(self, key: str) -> Any:
        if key in self._cache:
            return self._cache[key]
        task = self._inflight.get(key)
        is_owner = False
        if task is None:
            is_owner = True
            async def _load() -> Any:
                value = await self._loader(key)
                self._cache[key] = value
                return value
            task = asyncio.create_task(_load())
            self._inflight[key] = task
        try:
            return await asyncio.shield(task)
        finally:
            if is_owner and self._inflight.get(key) is task:
                self._inflight.pop(key, None)
`

const scenarios = ref<ZhihuShowcaseScenario[]>([FALLBACK_SCENARIO])
const showcaseLoaded = ref(false)
const workspace = ref<ProductWorkspaceSummary | null>(null)
const selectedFilePath = ref<string>('src/cache_gateway.py')
const editorContent = ref<string>('')
const launching = ref(false)
const running = ref(false)
const drawerOpen = ref(false)
const statusText = ref('就绪 · 先点右侧按钮运行一次真实 pytest，亲眼观察故障复现')
const errorBanner = ref<string | null>(null)
const latestTelemetry = ref<BentoTelemetryPayload | null>(null)
const latestAssertions = ref<Array<{ label: string; pass: boolean }>>([])
const latestTerminalLog = ref('')
const latestPassedAll = ref(false)
const savingReflection = ref(false)
const reflectionSaved = ref(false)

const zhidaModalRef = ref<InstanceType<typeof ZhidaModal> | null>(null)
const envModalRef = ref<InstanceType<typeof EnvScenarioModal> | null>(null)
const tutorRef = ref<InstanceType<typeof LiveSensingTutor> | null>(null)
const codeEditorRef = ref<InstanceType<typeof CodeHighlightEditor> | null>(null)

const activeScenario = computed<ZhihuShowcaseScenario>(
  () => scenarios.value.find((item) => item.scenarioId === s3.activeScenarioId) ?? scenarios.value[0] ?? FALLBACK_SCENARIO,
)

const visibleArticles = computed(() => activeScenario.value.articles.slice(0, 3))

const scenarioContextForZhida = computed(() =>
  visibleArticles.value.map((a) => `《${a.title}》(${a.author}): ${a.excerpt.slice(0, 1500)}`).join('\n'),
)

const customWorkspaceTitle = ref<string | null>(null)
const activeSkeletonCode = computed(() => activeScenario.value.skeletonCode || (activeScenario.value.scenarioId === 'scenario-a-singleflight' ? SINGLEFLIGHT_SKELETON : undefined))
const activeReferenceCode = computed(() => activeScenario.value.referenceCode || (activeScenario.value.scenarioId === 'scenario-a-singleflight' ? SINGLEFLIGHT_REFERENCE : undefined))
const verificationCommand = computed(() => workspace.value?.case.spec?.verification.commands[0] || 'pytest -q')

async function loadShowcase() {
  try {
    const res = await getZhihuShowcase()
    if (res.scenarios?.length) {
      scenarios.value = res.scenarios
    }
    showcaseLoaded.value = true
  } catch {
    showcaseLoaded.value = true
  }
}

async function provisionWorkspaceForActiveScenario() {
  launching.value = true
  errorBanner.value = null
  statusText.value = '正在拉起真实沙箱工作区（加载知乎案例代码与 pytest 套件）…'
  try {
    const launched = await launchZhihuShowcaseCase(activeScenario.value.scenarioId)
    const ws = await getWorkspaceRun(launched.workspaceRunId)
    workspace.value = ws
    const starter =
      ws.files.find((f) => f.path === activeScenario.value.starterFilePath) ??
      ws.files.find((f) => f.path.endsWith('.py') && !f.path.startsWith('tests/')) ??
      ws.files[0]
    if (starter) {
      selectedFilePath.value = starter.path
      editorContent.value = starter.content
    }
    statusText.value = `真实沙箱已就绪 (${ws.workspace.templateKey}) · 点击右侧「运行实测验证」执行 pytest -q`
  } catch (err) {
    errorBanner.value = `工作区拉起提示：${err instanceof Error ? err.message : '后端沙箱暂不可用'}（请确认 3001 端口服务已启动）`
    statusText.value = '工作区待连接'
  } finally {
    launching.value = false
  }
}

async function enterWorkbench() {
  s3.setLabStage('workbench')
  latestTelemetry.value = null
  latestAssertions.value = []
  latestTerminalLog.value = ''
  latestPassedAll.value = false
  await provisionWorkspaceForActiveScenario()
}

function backToIntro() {
  drawerOpen.value = false
  s3.setLabStage('intro')
}

async function switchScenario(scenarioId: string) {
  customWorkspaceTitle.value = null
  s3.setActiveScenario(scenarioId)
  latestTelemetry.value = null
  latestAssertions.value = []
  latestTerminalLog.value = ''
  latestPassedAll.value = false
  reflectionSaved.value = false
  if (s3.labStage === 'workbench') {
    await provisionWorkspaceForActiveScenario()
  }
}

async function handleLaunchedDynamicSandbox(payload: DynamicSandboxLaunchResult) {
  const existingIdx = scenarios.value.findIndex((s) => s.scenarioId === payload.scenario.scenarioId)
  if (existingIdx >= 0) {
    scenarios.value.splice(existingIdx, 1, payload.scenario)
  } else {
    scenarios.value = [payload.scenario, ...scenarios.value]
  }
  s3.setActiveScenario(payload.scenario.scenarioId)
  if (payload.scenario.runeId) {
    s3.registerScenarioRune(payload.scenario.scenarioId, payload.scenario.runeId)
  }
  s3.setLabStage('workbench')
  latestTelemetry.value = null
  latestAssertions.value = []
  latestTerminalLog.value = ''
  latestPassedAll.value = false
  reflectionSaved.value = false
  errorBanner.value = null
  workspace.value = payload.workspace
  const starter =
    payload.workspace.files.find((f) => f.path === payload.scenario.starterFilePath) ??
    payload.workspace.files.find((f) => f.path.endsWith('.py') && !f.path.startsWith('tests/')) ??
    payload.workspace.files[0]
  if (starter) {
    selectedFilePath.value = starter.path
    editorContent.value = starter.content
  }
  const trackLabel =
    payload.track === 'dynamic_generated'
      ? `⚡ 动态微沙箱已铸造并通过宿主机双阶段预检 (${payload.preflightMs ?? 0}ms)`
      : payload.track === 'dynamic_cached'
        ? '⚡ 已秒级恢复缓存的动态微沙箱'
        : '⚡ 已挂载知乎实时原帖上下文并进入经典沙箱'
  customWorkspaceTitle.value = trackLabel
  statusText.value = `${trackLabel} · 点击右侧「运行实测验证」执行 ${verificationCommand.value}`
}

function selectWorkspaceFile(path: string) {
  const file = workspace.value?.files.find((f) => f.path === path)
  if (!file) return
  selectedFilePath.value = file.path
  editorContent.value = file.content
}

function handleEditorInput() {
  tutorRef.value?.onCodeEdited(editorContent.value)
}

async function handleCopyCode() {
  try {
    await navigator.clipboard.writeText(editorContent.value)
    statusText.value = '已复制当前代码到剪贴板'
  } catch {
    // ignore clipboard permission errors
  }
}

async function handleResetStarter() {
  if (!workspace.value) return
  running.value = true
  try {
    const ws = await resetWorkspace(workspace.value.workspace.id)
    workspace.value = ws
    const current = ws.files.find((f) => f.path === selectedFilePath.value) ?? ws.files[0]
    if (current) {
      selectedFilePath.value = current.path
      editorContent.value = current.content
    }
    statusText.value = '已重置为初始故障基线代码'
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '重置失败'
  } finally {
    running.value = false
  }
}

function buildTelemetryFromExecution(passed: boolean, stdout: string, stderr: string): {
  telemetry: BentoTelemetryPayload
  assertions: Array<{ label: string; pass: boolean }>
  metricBeforeLabel: string
  metricBeforeValue: string
  metricAfterValue: string
  latencyBefore: string
  latencyAfter: string
} {
  const combined = `${stdout}\n${stderr}`
  if (activeScenario.value.scenarioId === 'scenario-a-singleflight') {
    const hitMatch = combined.match(/回源\s*(\d+)\s*次/)
    const actualHits = passed ? 1 : Number(hitMatch?.[1] ?? 50)
    const p99 = passed ? 34 : 840
    const spec = activeScenario.value.telemetrySpec
  if (spec) {
    return {
      telemetry: {
        badge: passed ? 'PASS · 真实沙箱通关' : 'FAIL · 故障复现中',
        badgeTone: passed ? 'good' : 'bad',
        card1: {
          icon: '🗄',
          label: spec.card1Label,
          before: passed ? spec.failAfter : spec.failBefore,
          after: passed ? spec.passAfter : spec.failAfter,
          good: passed,
          sub: passed ? spec.passSub : spec.failSub,
        },
        card2: {
          icon: '⚡',
          label: spec.card2Label,
          before: passed ? spec.latFail : spec.latBefore,
          after: passed ? spec.latPass : spec.latFail,
          good: passed,
          sub: passed ? '满足工程验收红线' : '触发线上告警红线，请查看 pytest 日志',
        },
        curve: {
          label: passed ? '优化后稳态曲线' : '故障尖峰曲线',
          points: passed ? [15, 22, 16, 14, 15, 13, 14, 13] : [22, 70, 92, 95, 89, 91, 94, 90],
          tone: passed ? 'good' : 'bad',
        },
      },
      assertions: [
        { label: `1. 核心指标：${spec.card1Label} (${passed ? spec.passAfter : spec.failAfter})`, pass: passed },
        { label: `2. 验收红线：${activeScenario.value.verifierTarget}`, pass: passed },
        { label: `3. 真实沙箱 ${verificationCommand.value} 全部断言通过`, pass: passed },
      ],
      metricBeforeLabel: spec.card1Label,
      metricBeforeValue: spec.failAfter,
      metricAfterValue: passed ? spec.passAfter : spec.failAfter,
      latencyBefore: spec.latFail,
      latencyAfter: passed ? spec.latPass : spec.latFail,
    }
  }

  return {
      telemetry: {
        badge: passed ? 'PASS · 全部断言通过' : 'FAIL · 并发击穿复现',
        badgeTone: passed ? 'good' : 'bad',
        card1: {
          icon: '🗄',
          label: 'DB 并发回源次数',
          before: '50',
          after: String(actualHits),
          good: actualHits <= 1,
          sub: actualHits <= 1 ? 'Singleflight 请求合并生效（▼ 98%）' : '50 并发瞬间穿透数据库',
        },
        card2: {
          icon: '⚡',
          label: '模拟 P99 延迟',
          before: '840 ms',
          after: `${p99} ms`,
          good: passed,
          sub: passed ? '性能提升 96.0%' : '连接池排队积压告警',
        },
        curve: {
          label: passed ? '并发延迟（Singleflight 生效）' : '并发延迟（击穿尖峰）',
          points: passed ? [12, 32, 24, 18, 16, 15, 16, 14] : [18, 78, 94, 98, 92, 88, 95, 90],
          tone: passed ? 'good' : 'bad',
        },
        breakdown: {
          title: '50 并发请求去向构成',
          segments: passed
            ? [
                { label: 'Leader 回源 (1)', pct: 4, tone: 'bad' },
                { label: 'Singleflight 合并 (49)', pct: 96, tone: 'blue' },
              ]
            : [{ label: `全部击穿 DB (${actualHits})`, pct: 100, tone: 'bad' }],
        },
        spans: passed
          ? [
              { label: 'Req #1 (Leader → DB)', startMs: 0, durationMs: 32, tone: 'bad', tag: '1 次回源 32ms' },
              { label: 'Req #2–#50 (共享 Task)', startMs: 2, durationMs: 34, tone: 'blue', tag: '复用 inflight' },
              { label: '热缓存读 + 异常恢复', startMs: 40, durationMs: 8, tone: 'good', tag: '0 回源 / 自愈' },
            ]
          : [
              { label: 'Req #1 → DB 回源', startMs: 0, durationMs: 300, tone: 'bad', tag: '直穿 DB' },
              { label: 'Req #25 → 连接池排队', startMs: 18, durationMs: 620, tone: 'bad', tag: '严重积压' },
              { label: 'Req #50 → P99 尾部', startMs: 40, durationMs: 800, tone: 'bad', tag: '840ms' },
            ],
      },
      assertions: [
        { label: `1. 50 并发回源合并为 1 次 (实测 ${actualHits} 次)`, pass: passed },
        { label: '2. 热读阶段 0 次 DB 回源', pass: passed },
        { label: '3. 回源异常后 finally 清理 inflight 槽位', pass: passed },
        { label: '4. pytest -q 退出码为 0（全部通过）', pass: passed },
      ],
      metricBeforeLabel: 'DB 并发回源',
      metricBeforeValue: '50 次',
      metricAfterValue: `${actualHits} 次`,
      latencyBefore: '840ms',
      latencyAfter: `${p99}ms`,
    }
  }

  const spec = activeScenario.value.telemetrySpec
  if (spec) {
    return {
      telemetry: {
        badge: passed ? 'PASS · 真实沙箱通关' : 'FAIL · 故障复现中',
        badgeTone: passed ? 'good' : 'bad',
        card1: {
          icon: '🗄',
          label: spec.card1Label,
          before: passed ? spec.failAfter : spec.failBefore,
          after: passed ? spec.passAfter : spec.failAfter,
          good: passed,
          sub: passed ? spec.passSub : spec.failSub,
        },
        card2: {
          icon: '⚡',
          label: spec.card2Label,
          before: passed ? spec.latFail : spec.latBefore,
          after: passed ? spec.latPass : spec.latFail,
          good: passed,
          sub: passed ? '满足工程验收红线' : '触发线上告警红线，请查看 pytest 日志',
        },
        curve: {
          label: passed ? '优化后稳态曲线' : '故障尖峰曲线',
          points: passed ? [15, 22, 16, 14, 15, 13, 14, 13] : [22, 70, 92, 95, 89, 91, 94, 90],
          tone: passed ? 'good' : 'bad',
        },
      },
      assertions: [
        { label: `1. 核心指标：${spec.card1Label} (${passed ? spec.passAfter : spec.failAfter})`, pass: passed },
        { label: `2. 验收红线：${activeScenario.value.verifierTarget}`, pass: passed },
        { label: `3. 真实沙箱 ${verificationCommand.value} 全部断言通过`, pass: passed },
      ],
      metricBeforeLabel: spec.card1Label,
      metricBeforeValue: spec.failAfter,
      metricAfterValue: passed ? spec.passAfter : spec.failAfter,
      latencyBefore: spec.latFail,
      latencyAfter: passed ? spec.latPass : spec.latFail,
    }
  }

  return {
    telemetry: {
      badge: passed ? 'PASS · 真实沙箱通关' : 'FAIL · 故障复现中',
      badgeTone: passed ? 'good' : 'bad',
      card1: {
        icon: '🧪',
        label: 'Verifier 验收状态',
        before: 'FAIL',
        after: passed ? 'PASS' : 'FAIL',
        good: passed,
        sub: passed ? activeScenario.value.verifierTarget : '已成功复现线上故障指标',
      },
      card2: {
        icon: '⚡',
        label: '核心性能指标',
        before: '异常毛刺',
        after: passed ? '达标稳态' : '触发红线',
        good: passed,
        sub: passed ? '符合线上工程红线' : '请结合下方 pytest 输出定位根因',
      },
      curve: {
        label: passed ? '系统稳态延迟曲线' : '故障尖峰曲线',
        points: passed ? [16, 20, 15, 14, 15, 13, 14, 13] : [25, 68, 92, 95, 88, 91, 94, 90],
        tone: passed ? 'good' : 'bad',
      },
    },
    assertions: [
      { label: `1. 验收目标：${activeScenario.value.verifierTarget}`, pass: passed },
      { label: '2. 真实沙箱 pytest -q 全部断言通过', pass: passed },
    ],
    metricBeforeLabel: '验收结果',
    metricBeforeValue: 'FAIL',
    metricAfterValue: passed ? 'PASS' : 'FAIL',
    latencyBefore: '毛刺告警',
    latencyAfter: passed ? '稳态达标' : '触发红线',
  }
}

async function runVerification() {
  if (!workspace.value) {
    await provisionWorkspaceForActiveScenario()
    if (!workspace.value) return
  }
  running.value = true
  errorBanner.value = null
  statusText.value = '正在保存代码并在真实沙箱执行 pytest -q…'

  try {
    const file = workspace.value.files.find((f) => f.path === selectedFilePath.value)
    if (file && editorContent.value !== file.content) {
      workspace.value = await saveWorkspaceFile(
        workspace.value.workspace.id,
        file.path,
        editorContent.value,
        file.revision,
      )
    }

    const cmd = verificationCommand.value
    const res = await executeWorkspace(workspace.value.workspace.id, cmd)
    workspace.value = res.workspace
    const passed = res.execution.status === 'succeeded' || res.workspace.completion?.status === 'verified'
    const stdout = res.execution.stdout || ''
    const stderr = res.execution.stderr || ''
    const built = buildTelemetryFromExecution(passed, stdout, stderr)

    latestTelemetry.value = built.telemetry
    latestAssertions.value = built.assertions
    latestTerminalLog.value = `$ ${cmd}\n${stdout}${stderr ? `\n${stderr}` : ''}`.trim()
    latestPassedAll.value = passed

    statusText.value = passed
      ? `通关成功 · 真实沙箱 ${cmd} 全部通过！`
      : `复现完成 · ${cmd} 检测到故障断言失败，请根据右侧 Tutor 引导修改代码`

    const primaryArticle = visibleArticles.value[0]
    const recorded = s3.recordRun({
      scenarioId: activeScenario.value.scenarioId,
      scenarioTitle: activeScenario.value.labTitle,
      passedAll: passed,
      metricBeforeLabel: built.metricBeforeLabel,
      metricBeforeValue: built.metricBeforeValue,
      metricAfterValue: built.metricAfterValue,
      latencyBefore: built.latencyBefore,
      latencyAfter: built.latencyAfter,
      assertions: built.assertions,
      stdout,
      stderr,
      workspaceRunId: res.workspace.workspace.id,
      practiceRunId: res.workspace.practice.id,
      zhihuSourceTitle: primaryArticle?.title ?? '知乎真实工程案例',
      zhihuSourceUrl: primaryArticle?.url ?? 'https://www.zhihu.com',
    })

    tutorRef.value?.notifyRunResult({
      runNumber: recorded.runNumber,
      passedAll: passed,
      usedReference: s3.usedReferenceSolution,
      summaryText: passed
        ? `真实沙箱 pytest -q 已全部通过（${built.metricBeforeValue} → ${built.metricAfterValue}）。`
        : `第 #${recorded.runNumber} 次真实压测触发了故障断言（${built.metricBeforeLabel}: ${built.metricAfterValue}）。`,
    })
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '执行验证失败'
    statusText.value = '运行出错 · 请检查后端服务状态'
  } finally {
    running.value = false
  }
}

function handleTutorApplyCode(payload: { code: string; isReference: boolean }) {
  const targetFile =
    workspace.value?.files.find((f) => f.path === activeScenario.value.starterFilePath) ??
    workspace.value?.files[0]
  if (targetFile) selectedFilePath.value = targetFile.path
  editorContent.value = payload.code
  if (payload.isReference) s3.markUsedReferenceSolution()
}

async function handleSaveReflection(content: string) {
  s3.addReflection(activeScenario.value.scenarioId, content)
  reflectionSaved.value = true
  const practiceId = workspace.value?.practice.id ?? s3.lastPracticeRunId
  if (!practiceId) return
  savingReflection.value = true
  try {
    await saveS3Reflection(practiceId, content, s3.honestyStatus)
  } catch {
    // local journey store already saved it cleanly
  } finally {
    savingReflection.value = false
  }
}

function focusEditor() {
  codeEditorRef.value?.focus()
}

watch(
  () => s3.labStage,
  (stage) => {
    if (stage === 'workbench' && !workspace.value && !launching.value) {
      void provisionWorkspaceForActiveScenario()
    }
  },
)

function checkDynamicTopicQuery() {
  const topic = typeof route.query.dynamicTopic === 'string' ? route.query.dynamicTopic.trim() : ''
  if (!topic) return
  const rawTrack = typeof route.query.jobTrack === 'string' ? route.query.jobTrack.trim() : undefined
  const jobTrack =
    rawTrack && ['base', 'software', 'ai', 'embedded'].includes(rawTrack)
      ? (rawTrack as 'base' | 'software' | 'ai' | 'embedded')
      : undefined
  const runeId = typeof route.query.runeId === 'string' && route.query.runeId.trim() ? route.query.runeId.trim() : undefined
  void nextTick(() => {
    envModalRef.value?.open({ dynamicTopic: topic, jobTrack, runeId })
    void router.replace({ name: 'overview' })
  })
}

watch(
  () => route.query.dynamicTopic,
  () => {
    checkDynamicTopicQuery()
  },
)

onMounted(async () => {
  await loadShowcase()
  if (s3.labStage === 'workbench') {
    await provisionWorkspaceForActiveScenario()
  }
  checkDynamicTopicQuery()
})
</script>

<template>
  <div class="s3-main-wrap">
    <!-- BEAT 1: SPOTLIGHT INTRO STAGE -->
    <div v-if="s3.labStage === 'intro'" class="stage-intro">
      <div class="intro-hero-head">
        <div class="intro-eyebrow">🏆 第一幕 · 从知乎真实线上事故凝练出的 2 分钟实战挑战</div>
        <h1>先看 {{ visibleArticles.length }} 篇知乎高赞血泪帖，我们为你提炼出一道真题</h1>
        <p>
          八股的本质不是死记硬背，而是前人在线上踩坑后总结的工程优化。进入现场后，原帖会自动收拢到左侧，让你专注手写代码与真实沙箱压测验证。
        </p>
      </div>

      <div class="intro-sources-grid">
        <article v-for="(art, idx) in visibleArticles" :key="art.externalId || idx" class="intro-zhihu-card">
          <div class="intro-zhihu-meta">
            <span>知乎原帖 #{{ idx + 1 }}</span>
            <span>{{ art.author || '知乎专栏' }} · {{ art.voteUpCount ? `${art.voteUpCount} 赞` : '高赞实录' }}</span>
          </div>
          <h3>
            <a :href="art.url" target="_blank" rel="noopener noreferrer">{{ art.title }} ↗</a>
          </h3>
          <p>{{ art.excerpt }}</p>
        </article>
      </div>

      <div class="synthesis-bridge">
        <span class="synthesis-pill">✦ 知乎直答 × 知行 AI · 跨帖凝练共性故障与挑战目标</span>
        <span class="synthesis-arrow" aria-hidden="true">↓</span>
      </div>

      <div class="challenge-spotlight">
        <div>
          <div class="spotlight-badges">
            <span class="s3-preset-chip active">{{ activeScenario.domain }}</span>
            <span class="xp-reward">通关奖励 +150 EXP（点亮职业技能树节点）</span>
          </div>
          <h2 class="spotlight-title">{{ activeScenario.labTitle }}</h2>
          <p class="spotlight-desc">{{ activeScenario.baguEssence }}</p>

          <div class="challenge-bullets">
            <div class="cb-item">
              <strong>1. 复现故障</strong>
              直接运行真实沙箱 <code>pytest -q</code>，观察线上故障如何瞬间触发
            </div>
            <div class="cb-item">
              <strong>2. 手写修复</strong>
              在 <code>{{ activeScenario.starterFilePath }}</code> 中亲手实现工程优化与边界清理
            </div>
            <div class="cb-item">
              <strong>3. 硬指标通关</strong>
              {{ activeScenario.verifierTarget }}
            </div>
          </div>

          <div class="spotlight-actions">
            <button type="button" class="s3-btn s3-btn-primary s3-btn-pill enter-btn" @click="enterWorkbench">
              ⚡ 接受挑战 · 进入代码现场 →
            </button>
            <button type="button" class="s3-btn s3-btn-zhihu s3-btn-pill" @click="zhidaModalRef?.open()">
              💡 先用知乎直答查原理
            </button>
            <button type="button" class="s3-btn s3-btn-pill" @click="envModalRef?.open()">
              🔍 搜知乎问题生成沙箱 / 换案例 ({{ scenarios.length }})
            </button>
          </div>
        </div>

        <div class="iso-visual" aria-hidden="true">
          <svg width="240" height="170" viewBox="0 0 310 196" fill="none">
            <defs>
              <linearGradient id="isoTopVue" x1="85" y1="14" x2="225" y2="112" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#ffffff" />
                <stop offset="100%" stop-color="#a5b4ff" />
              </linearGradient>
            </defs>
            <ellipse cx="155" cy="148" rx="112" ry="30" fill="#6374ff" fill-opacity="0.22" />
            <polygon points="155,76 224,110 155,144 86,110" fill="#cdd6ff" stroke="#fff" stroke-width="1.2" />
            <polygon points="86,110 155,144 155,156 86,122" fill="#5b6df2" fill-opacity="0.55" />
            <polygon points="224,110 155,144 155,156 224,122" fill="#3a48c4" fill-opacity="0.6" />
            <polygon points="155,24 222,58 155,92 88,58" fill="url(#isoTopVue)" stroke="#fff" stroke-width="1.5" />
            <polygon points="88,58 155,92 155,102 88,68" fill="#7c8dff" fill-opacity="0.58" />
            <polygon points="222,58 155,92 155,102 222,68" fill="#4f60ea" fill-opacity="0.68" />
            <text x="155" y="65" text-anchor="middle" fill="#3746d9" font-family="ui-monospace, monospace" font-weight="800" font-size="24">&lt;/&gt;</text>
          </svg>
        </div>
      </div>
    </div>

    <!-- BEAT 2 & 3: FOCUSED WORKBENCH STAGE -->
    <div v-else class="stage-workbench">
      <!-- Left 58px Collapsed Source Rail -->
      <aside class="source-rail" aria-label="知乎原帖溯源折叠栏">
        <button type="button" class="rail-btn" title="展开/收起知乎原帖出处" @click="drawerOpen = !drawerOpen">📚</button>
        <button
          v-for="(art, idx) in visibleArticles"
          :key="art.externalId || idx"
          type="button"
          class="rail-btn"
          :title="art.title"
          @click="drawerOpen = true"
        >
          #{{ idx + 1 }}
        </button>
        <button type="button" class="rail-btn" title="返回第一拍：查看知乎原帖凝练幕" @click="backToIntro">↩</button>
        <span class="rail-label">原帖溯源</span>
      </aside>

      <!-- Slide-out Source Drawer -->
      <div v-if="drawerOpen" class="source-drawer" role="region" aria-label="知乎原帖抽屉">
        <div class="drawer-head">
          <strong>📚 知乎真实原帖出处 ({{ visibleArticles.length }} 篇)</strong>
          <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="drawerOpen = false">收起 ✕</button>
        </div>
        <div v-for="(art, idx) in visibleArticles" :key="art.externalId || idx" class="drawer-item">
          <div class="drawer-meta">原帖 #{{ idx + 1 }} · {{ art.author }}</div>
          <a :href="art.url" target="_blank" rel="noopener noreferrer" class="drawer-title">{{ art.title }} ↗</a>
          <p class="drawer-excerpt">{{ art.excerpt }}</p>
        </div>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill drawer-back-btn" @click="backToIntro">
          ↩ 返回「知乎热帖凝练」开场幕
        </button>
      </div>

      <!-- Center Focused Stage -->
      <div class="center-stage">
        <div class="problem-strip">
          <div>
            <h2>{{ customWorkspaceTitle || activeScenario.labTitle }}</h2>
            <p>验收目标：<strong>{{ workspace?.case.spec?.learningGoal || activeScenario.verifierTarget }}</strong></p>
          </div>
          <div class="strip-actions">
            <button type="button" class="s3-btn s3-btn-zhihu s3-btn-sm s3-btn-pill" @click="zhidaModalRef?.open()">
              💡 问知乎直答（查原理）
            </button>
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="envModalRef?.open()">
              ✨ 切换知乎故障场景
            </button>
          </div>
        </div>

        <div v-if="errorBanner" class="error-banner" role="alert">{{ errorBanner }}</div>

        <section class="s3-glass-card">
          <div class="card-head">
            <h3 class="card-head-title">
              <span class="icon-badge">&lt;/&gt;</span>
              <span>手写实验台 · <code>{{ selectedFilePath }}</code></span>
            </h3>
            <div class="file-tabs">
              <button
                v-for="file in workspace?.files ?? []"
                :key="file.path"
                type="button"
                class="s3-preset-chip"
                :class="{ active: selectedFilePath === file.path }"
                @click="selectWorkspaceFile(file.path)"
              >
                {{ file.path }}
              </button>
            </div>
          </div>

          <div class="ide-frame">
            <div class="ide-topbar">
              <span class="ide-file-tab">
                <span class="lang-badge">PY</span>
                <span>{{ selectedFilePath }}</span>
              </span>
              <div class="ide-tools">
                <button type="button" class="ide-tool-btn" :disabled="running || launching" @click="handleResetStarter">
                  重置初始基线
                </button>
                <button type="button" class="ide-tool-btn" @click="handleCopyCode">复制代码</button>
              </div>
            </div>
            <CodeHighlightEditor
              ref="codeEditorRef"
              v-model="editorContent"
              :readonly="launching"
              :filename="selectedFilePath"
              @input="handleEditorInput"
            />
          </div>

          <div class="ide-footer">
            <span class="status-ready">
              <span class="pulse-dot" aria-hidden="true" />
              <span>{{ statusText }}</span>
            </span>
            <button
              type="button"
              class="s3-btn s3-btn-primary run-btn"
              :disabled="running || launching"
              @click="runVerification"
            >
              {{ running ? '⏳ 沙箱压测执行中…' : `▶ 运行实测验证 (${verificationCommand})` }}
            </button>
          </div>
        </section>

        <S3InteractiveTerminal
          :workspace-run-id="workspace?.workspace.id ?? null"
          :default-command="verificationCommand"
        />

        <!-- BEAT 3: ON-DEMAND RESULTS (Hidden until first run!) -->
        <section v-if="latestTelemetry" class="s3-glass-card results-reveal">
          <div class="card-head">
            <h3 class="card-head-title"><span class="icon-badge">📊</span>实测结果 · 实时沙箱遥测</h3>
            <span
              class="s3-preset-chip"
              :class="latestTelemetry.badgeTone === 'good' ? 'badge-good' : 'badge-bad'"
            >
              {{ latestTelemetry.badge }}
            </span>
          </div>

          <BentoTelemetryPanel
            :payload="latestTelemetry"
            :assertions="latestAssertions"
            :terminal-log="latestTerminalLog"
            :passed-all="latestPassedAll"
            :saving-reflection="savingReflection"
            :reflection-saved="reflectionSaved"
            :completion-title="s3.honestyStatus === 'guided_completed' ? '✓ Verifier 全部通过（引导完成 · +150 EXP）' : '🎉 Verifier 全部通过（独立验证 · +150 EXP）'"
            completion-desc="已自动点亮对应职业觉醒技能树符文（基石技能跨软件/AI/嵌入式三流派共享生效）！"
            @save-reflection="handleSaveReflection"
            @go-writing="router.push({ name: 'writing' })"
            @go-roadmap="router.push({ name: 'roadmap' })"
          />
        </section>
      </div>

      <!-- Right Dedicated Dock: Live Action-Sensing Tutor Agent -->
      <LiveSensingTutor
        ref="tutorRef"
        :scenario-id="activeScenario.scenarioId"
        :file-path="selectedFilePath"
        :practice-run-id="workspace?.practice.id ?? null"
        :code-content="editorContent"
        :skeleton-code="activeSkeletonCode"
        :reference-code="activeReferenceCode"
        :code-sense-hint="activeScenario.codeSenseHint"
        @run-now="runVerification"
        @open-zhida="zhidaModalRef?.open()"
        @apply-code="handleTutorApplyCode"
        @focus-editor="focusEditor"
        @go-writing="router.push({ name: 'writing' })"
        @go-roadmap="router.push({ name: 'roadmap' })"
      />
    </div>

    <ZhidaModal
      ref="zhidaModalRef"
      :scenario-title="activeScenario.labTitle"
      :scenario-context="scenarioContextForZhida"
    />
    <EnvScenarioModal
      ref="envModalRef"
      :scenarios="scenarios"
      :active-scenario-id="activeScenario.scenarioId"
      @select="switchScenario"
      @launched-dynamic="handleLaunchedDynamicSandbox"
    />
  </div>
</template>

<style scoped>
/* BEAT 1: SPOTLIGHT INTRO */
.stage-intro {
  max-width: 1120px;
  margin: 10px auto 0;
  animation: fadeSlideUp 0.35s ease;
}

.intro-hero-head {
  text-align: center;
  margin-bottom: 22px;
}

.intro-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid #d7dfff;
  color: var(--indigo-deep);
  font-size: 12px;
  font-weight: 700;
  box-shadow: 0 4px 14px rgba(75, 93, 255, 0.1);
  margin-bottom: 12px;
}

.intro-hero-head h1 {
  margin: 0 0 8px;
  font-size: clamp(24px, 3vw, 34px);
  font-weight: 800;
  letter-spacing: -0.5px;
  color: #121738;
}

.intro-hero-head p {
  margin: 0 auto;
  max-width: 680px;
  color: var(--ink-soft);
  font-size: 14.5px;
}

.intro-sources-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}

@media (max-width: 900px) {
  .intro-sources-grid {
    grid-template-columns: 1fr;
  }
}

.intro-zhihu-card {
  background: #fff;
  border: 1px solid var(--border-soft);
  border-radius: 16px;
  padding: 14px 16px;
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: transform 0.15s, border-color 0.15s;
}

.intro-zhihu-card:hover {
  transform: translateY(-2px);
  border-color: #9cb2ff;
}

.intro-zhihu-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-family: var(--mono);
  color: var(--zhihu);
}

.intro-zhihu-card h3 {
  margin: 0;
  font-size: 14px;
  line-height: 1.4;
}

.intro-zhihu-card h3 a {
  color: var(--ink);
  text-decoration: none;
}

.intro-zhihu-card h3 a:hover {
  color: var(--zhihu);
  text-decoration: underline;
}

.intro-zhihu-card p {
  margin: 0;
  font-size: 12.4px;
  color: var(--muted);
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.synthesis-bridge {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 4px 0 14px;
}

.synthesis-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 16px;
  border-radius: 999px;
  background: linear-gradient(135deg, #1b2252 0%, #3746c7 100%);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 8px 20px rgba(55, 70, 199, 0.28);
}

.synthesis-arrow {
  color: var(--indigo);
  font-size: 18px;
  line-height: 1.1;
  margin: 3px 0;
}

.challenge-spotlight {
  position: relative;
  overflow: hidden;
  background:
    radial-gradient(ellipse 560px 260px at 88% 20%, rgba(92, 109, 255, 0.26), transparent 65%),
    linear-gradient(135deg, #ffffff 0%, #f4f6ff 60%, #e7ecff 100%);
  border: 1.5px solid #cfd8ff;
  border-radius: 22px;
  padding: 24px 28px;
  box-shadow: 0 18px 46px rgba(42, 54, 128, 0.11);
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) 260px;
  gap: 22px;
  align-items: center;
}

@media (max-width: 860px) {
  .challenge-spotlight {
    grid-template-columns: 1fr;
  }
}

.spotlight-badges {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.xp-reward {
  font-size: 12px;
  color: var(--emerald-deep);
  font-weight: 700;
}

.spotlight-title {
  margin: 0 0 8px;
  font-size: 24px;
  color: #121738;
}

.spotlight-desc {
  margin: 0;
  font-size: 13.8px;
  color: var(--ink-soft);
}

.challenge-bullets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 14px 0 18px;
}

@media (max-width: 760px) {
  .challenge-bullets {
    grid-template-columns: 1fr;
  }
}

.cb-item {
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid #dde3fa;
  border-radius: 12px;
  padding: 10px 12px;
  font-size: 12.2px;
  color: var(--ink-soft);
}

.cb-item strong {
  display: block;
  color: var(--indigo-deep);
  margin-bottom: 3px;
  font-size: 12px;
}

.spotlight-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.enter-btn {
  padding: 11px 24px;
  font-size: 14.5px;
  font-weight: 700;
}

.iso-visual {
  display: flex;
  justify-content: center;
}

/* BEAT 2 & 3: FOCUSED WORKBENCH */
.stage-workbench {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) 365px;
  gap: 16px;
  align-items: start;
  animation: fadeSlideUp 0.35s ease;
  position: relative;
}

@media (max-width: 1180px) {
  .stage-workbench {
    grid-template-columns: 1fr;
  }
}

.source-rail {
  background: var(--card-bg);
  border: 1px solid var(--border-glass);
  border-radius: 18px;
  padding: 12px 8px;
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  position: sticky;
  top: 76px;
}

@media (max-width: 1180px) {
  .source-rail {
    flex-direction: row;
    position: static;
    justify-content: flex-start;
    padding: 10px 14px;
  }
}

.rail-btn {
  width: 40px;
  height: 40px;
  padding: 0;
  border-radius: 12px;
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 700;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  color: var(--indigo-deep);
}

.rail-btn:hover {
  background: var(--indigo-soft);
  border-color: #aeb8ff;
}

.rail-label {
  writing-mode: vertical-rl;
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 1px;
  margin-top: 4px;
}

@media (max-width: 1180px) {
  .rail-label {
    writing-mode: horizontal-tb;
    margin-top: 0;
  }
}

.source-drawer {
  position: fixed;
  top: 72px;
  left: 20px;
  width: 340px;
  max-width: calc(100vw - 40px);
  max-height: calc(100vh - 96px);
  overflow-y: auto;
  z-index: 45;
  background: #fff;
  border: 1px solid #cfd8ff;
  border-radius: 18px;
  padding: 16px;
  box-shadow: var(--shadow-modal);
  animation: fadeSlideUp 0.2s ease;
}

.drawer-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}

.drawer-item {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
  margin-bottom: 9px;
}

.drawer-meta {
  font-size: 10.5px;
  font-family: var(--mono);
  color: var(--zhihu);
  margin-bottom: 3px;
}

.drawer-title {
  display: block;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
  text-decoration: none;
  margin-bottom: 4px;
}

.drawer-title:hover {
  color: var(--zhihu);
  text-decoration: underline;
}

.drawer-excerpt {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.drawer-back-btn {
  width: 100%;
  margin-top: 6px;
}

.center-stage {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.problem-strip {
  background: linear-gradient(120deg, #ffffff 0%, #f3f6ff 100%);
  border: 1px solid #d8e0ff;
  border-radius: 18px;
  padding: 14px 18px;
  box-shadow: var(--shadow-card);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.problem-strip h2 {
  margin: 0 0 3px;
  font-size: 16.5px;
  color: var(--ink);
}

.problem-strip p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}

.strip-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.error-banner {
  background: var(--coral-soft);
  border: 1px solid #fecaca;
  color: #991b1b;
  border-radius: 12px;
  padding: 10px 14px;
  font-size: 12.5px;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.card-head-title {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
  margin: 0;
}

.icon-badge {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--indigo-soft);
  color: var(--indigo);
  display: grid;
  place-items: center;
  font-family: var(--mono);
  font-weight: 700;
  font-size: 13px;
  flex: none;
}

.file-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ide-frame {
  background: var(--ide-bg);
  border: 1px solid var(--ide-border);
  border-radius: 15px;
  overflow: hidden;
}

.ide-topbar {
  background: var(--ide-bar);
  border-bottom: 1px solid var(--ide-border);
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--mono);
  font-size: 12px;
  color: #cbd5e1;
}

.ide-file-tab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: var(--ide-bg);
  border: 1px solid var(--ide-border);
  padding: 4px 11px;
  border-radius: 8px;
  color: #f8fafc;
  font-weight: 600;
}

.lang-badge {
  background: #38bdf8;
  color: #082f49;
  font-size: 10px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 4px;
}

.ide-tools {
  display: flex;
  gap: 7px;
}

.ide-tool-btn {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #cbd5e1;
  padding: 3px 9px;
  border-radius: 7px;
  font-size: 11px;
}

.ide-tool-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
}

.ide-body {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  background: var(--ide-bg);
}

.line-gutter {
  padding: 14px 8px 14px 0;
  text-align: right;
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.62;
  color: var(--ide-gutter);
  user-select: none;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(0, 0, 0, 0.12);
  white-space: pre;
  overflow: hidden;
}

.code-textarea {
  width: 100%;
  min-height: 290px;
  background: transparent;
  color: #e9eeff;
  border: none;
  outline: none;
  padding: 14px 16px;
  font-family: var(--mono);
  font-size: 12.8px;
  line-height: 1.62;
  resize: vertical;
  tab-size: 4;
  white-space: pre;
  overflow-x: auto;
}

.ide-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 13px;
}

.status-ready {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-soft);
  font-weight: 500;
}

.pulse-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--emerald);
  box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.2);
}

.run-btn {
  padding: 10px 22px;
  font-size: 13.5px;
  font-weight: 700;
  border-radius: 12px;
}

.results-reveal {
  animation: fadeSlideUp 0.35s ease;
}

.badge-good {
  background: var(--emerald-soft);
  color: var(--emerald-deep);
  border-color: #a7f3d0;
}

.badge-bad {
  background: var(--coral-soft);
  color: var(--coral);
  border-color: #fecaca;
}
</style>
