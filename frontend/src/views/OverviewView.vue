<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getZhihuShowcase,
  launchZhihuShowcaseCase,
  saveS3Reflection,
  saveS3ZhidaNote,
  streamZhidaAnswer,
  type DynamicSandboxLaunchResult,
  type S3HubWorkspaceItem,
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
import { useAuthStore } from '@/stores/auth'
import ZhidaModal from '@/components/s3/ZhidaModal.vue'
import EnvScenarioModal from '@/components/s3/EnvScenarioModal.vue'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from '@/components/s3/BentoTelemetryPanel.vue'
import LiveSensingTutor from '@/components/s3/LiveSensingTutor.vue'
import S3InteractiveTerminal from '@/components/s3/S3InteractiveTerminal.vue'
import CodeHighlightEditor from '@/components/s3/CodeHighlightEditor.vue'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import HoloCard from '@/components/ui/HoloCard.vue'
import PillActionNav, { type PillActionItem } from '@/components/ui/PillActionNav.vue'
import StarBorder from '@/components/ui/StarBorder.vue'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()
const authStore = useAuthStore()
const oauthBannerDismissed = ref(false)
const oauthStarting = ref(false)

async function startZhihuLoginFromIntro() {
  oauthStarting.value = true
  try {
    await authStore.authorize('zhihu', route.fullPath)
  } finally {
    oauthStarting.value = false
  }
}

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
const autoSaveState = ref<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle')
const autoSaveTime = ref('')
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

const rightDockTab = ref<'tutor' | 'zhida'>('tutor')
const zhidaInput = ref('')
const zhidaStreaming = ref(false)
const zhidaStreamingQuestion = ref('')
const zhidaStreamingText = ref('')
const zhidaError = ref('')
let zhidaAbort: AbortController | null = null

const langBadge = computed(() => {
  const path = selectedFilePath.value.toLowerCase()
  if (path.endsWith('.cpp') || path.endsWith('.cc') || path.endsWith('.hpp')) return 'C++17'
  if (path.endsWith('.c') || path.endsWith('.h')) return 'C11'
  if (path.endsWith('.java')) return 'JAVA 17'
  if (path.endsWith('.sql')) return 'SQL'
  if (path.endsWith('.sh')) return 'SH'
  return 'PY 3.10'
})

const distilledErrorLines = computed<string[]>(() => {
  if (latestPassedAll.value || !latestTerminalLog.value) return []
  const rawLines = latestTerminalLog.value.split(/\r?\n/)
  const focused: string[] = []
  for (const raw of rawLines) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    if (/^\/usr\/lib\/python|site-packages\/|_pytest\/|pluggy\//i.test(line)) continue
    if (/^(=+|-+)\s*(test session|short test summary|FAILURES)/i.test(line)) continue
    if (/^(platform |rootdir:|collected |cachedir:|plugins:)/i.test(line)) continue
    if (
      /^(E\s+|FAILED\s+|AssertionError|Traceback|File "|.+:\d+:\d*:\s*(?:fatal\s+)?error:|error:|Exception in thread|assert\s+)/i.test(
        line.trim(),
      )
    ) {
      focused.push(line)
    }
  }
  if (focused.length > 0) return focused.slice(0, 12)
  return rawLines.filter((l) => l.trim() && !/^(\$ |platform |rootdir:|collected )/.test(l.trim())).slice(-8)
})

const zhidaQuickQuestions = computed(() => [
  '为什么线上容易在这里踩坑？本质原理是什么？',
  '在真实工程代码里，最容易漏掉的边界条件或异常处理是什么？',
  '面试官围绕这道题最喜欢追问哪 2 个进阶问题？',
])

const zhidaModalRef = ref<InstanceType<typeof ZhidaModal> | null>(null)
const envModalRef = ref<InstanceType<typeof EnvScenarioModal> | null>(null)
const tutorRef = ref<InstanceType<typeof LiveSensingTutor> | null>(null)
const codeEditorRef = ref<InstanceType<typeof CodeHighlightEditor> | null>(null)

const activeScenario = computed<ZhihuShowcaseScenario>(
  () => scenarios.value.find((item) => item.scenarioId === s3.activeScenarioId) ?? scenarios.value[0] ?? FALLBACK_SCENARIO,
)

const visibleArticles = computed(() => activeScenario.value.articles.slice(0, 3))

const heroActionItems = computed<PillActionItem[]>(() => [
  {
    id: 'warmup',
    label: '🚀 接受挑战 · 先用直答吃透原理 →',
    tone: 'primary',
    starColor: '#7c3aed',
    starAltColor: '#f59e0b',
  },
  {
    id: 'workbench',
    label: '⚡ 跳过预热，直接写代码',
    tone: 'secondary',
    starColor: '#4f46e5',
    starAltColor: '#06b6d4',
  },
  {
    id: 'scenarios',
    label: `🔍 搜知乎问题 / 换案例 (${scenarios.value.length})`,
    tone: 'secondary',
    starColor: '#2563eb',
    starAltColor: '#a855f7',
  },
])

function handleHeroActionSelect(actionId: string) {
  if (actionId === 'warmup') {
    void enterWarmupAndPrelaunch()
  } else if (actionId === 'workbench') {
    void enterWorkbench()
  } else if (actionId === 'scenarios') {
    envModalRef.value?.open()
  }
}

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
    statusText.value = `真实沙箱已就绪 (${ws.workspace.templateKey}) · 点击右侧「运行实测验证」执行 ${ws.case.spec?.verification.commands[0] || 'pytest -q'}`
    void flushPendingZhidaNotes()
  } catch (err) {
    errorBanner.value = `工作区拉起提示：${err instanceof Error ? err.message : '后端沙箱暂不可用'}（请确认 3001 端口服务已启动）`
    statusText.value = '工作区待连接'
  } finally {
    launching.value = false
  }
}

async function flushPendingZhidaNotes() {
  const practiceId = workspace.value?.practice.id ?? s3.lastPracticeRunId
  if (!practiceId) return
  for (let i = 0; i < s3.zhidaWarmupTurns.length; i += 1) {
    const turn = s3.zhidaWarmupTurns[i]
    if (!turn || turn.saved || !turn.answer.trim()) continue
    try {
      await saveS3ZhidaNote(practiceId, turn.question, turn.answer)
      s3.markZhidaWarmupTurnSaved(i)
    } catch {
      // keep local copy cleanly
    }
  }
}

async function askZhidaInline(customQuestion?: string) {
  const q = (customQuestion ?? zhidaInput.value).trim()
  if (!q || zhidaStreaming.value) return
  if (!customQuestion) zhidaInput.value = ''
  zhidaError.value = ''
  zhidaStreaming.value = true
  zhidaStreamingQuestion.value = q
  zhidaStreamingText.value = ''
  if (zhidaAbort) zhidaAbort.abort()
  zhidaAbort = new AbortController()
  try {
    const full = await streamZhidaAnswer(
      q,
      scenarioContextForZhida.value,
      (delta) => {
        zhidaStreamingText.value += delta
      },
      zhidaAbort.signal,
    )
    const answerText = (full || zhidaStreamingText.value).trim()
    if (answerText) {
      const idx = s3.zhidaWarmupTurns.length
      s3.addZhidaWarmupTurn({ question: q, answer: answerText, saved: false })
      const practiceId = workspace.value?.practice.id ?? s3.lastPracticeRunId
      if (practiceId) {
        try {
          await saveS3ZhidaNote(practiceId, q, answerText)
          s3.markZhidaWarmupTurnSaved(idx)
        } catch {
          // will retry once practiceId is ready
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') {
      zhidaError.value = err instanceof Error ? err.message : '知乎直答暂时繁忙，可稍后重试或直接进入代码台'
    }
  } finally {
    zhidaStreaming.value = false
    zhidaStreamingQuestion.value = ''
    zhidaStreamingText.value = ''
  }
}

async function enterWarmupAndPrelaunch() {
  s3.setLabStage('warmup')
  latestTelemetry.value = null
  latestAssertions.value = []
  latestTerminalLog.value = ''
  latestPassedAll.value = false
  if (!workspace.value && !launching.value) {
    void provisionWorkspaceForActiveScenario()
  }
  if (s3.zhidaWarmupTurns.length === 0 && !zhidaStreaming.value) {
    void askZhidaInline(activeScenario.value.zhidaPrompt)
  }
}

async function resumeHubWorkspace(item: S3HubWorkspaceItem) {
  launching.value = true
  errorBanner.value = null
  s3.setLabStage('workbench')
  try {
    const ws = await getWorkspaceRun(item.workspaceRunId)
    workspace.value = ws
    customWorkspaceTitle.value = item.title
    const starter =
      ws.files.find((f) => !f.path.startsWith('tests/') && !f.path.endsWith('run_verify.sh')) ??
      ws.files[0]
    if (starter) {
      selectedFilePath.value = starter.path
      editorContent.value = starter.content
    }
    statusText.value = `已恢复未完成实验 · ${item.title}`
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '恢复上次工作区失败'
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
  if (!workspace.value && !launching.value) {
    await provisionWorkspaceForActiveScenario()
  }
}

function openZhidaDock() {
  rightDockTab.value = 'zhida'
  if (s3.zhidaWarmupTurns.length === 0 && !zhidaStreaming.value) {
    void askZhidaInline(activeScenario.value.zhidaPrompt)
  }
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
  scheduleAutoSave()
}

function scheduleAutoSave() {
  if (!workspace.value || launching.value || running.value) return
  autoSaveState.value = 'pending'
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    void flushAutoSave()
  }, 2500)
}

async function flushAutoSave() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
  if (!workspace.value || launching.value || running.value) return
  const file = workspace.value.files.find((f) => f.path === selectedFilePath.value)
  if (!file || editorContent.value === file.content) {
    if (autoSaveState.value === 'pending') autoSaveState.value = 'saved'
    return
  }
  autoSaveState.value = 'saving'
  try {
    workspace.value = await saveWorkspaceFile(
      workspace.value.workspace.id,
      file.path,
      editorContent.value,
      file.revision,
    )
    autoSaveState.value = 'saved'
    autoSaveTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  } catch {
    autoSaveState.value = 'error'
  }
}

onBeforeUnmount(() => {
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  if (zhidaAbort) zhidaAbort.abort()
})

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
  void s3.hydrateFromHub()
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
      <!-- Non-blocking Lightweight Zhihu OAuth Invite Strip -->
      <div v-if="!authStore.session?.auth.authenticated && !oauthBannerDismissed" class="oauth-invite-strip">
        <div class="oauth-invite-text">
          <span class="oauth-invite-tag">知乎账号同步</span>
          <span>绑定知乎账号，云端同步技能树进度与未完成沙箱</span>
        </div>
        <div class="oauth-invite-actions">
          <button
            type="button"
            class="s3-btn s3-btn-zhihu s3-btn-sm s3-btn-pill"
            :disabled="oauthStarting"
            @click="startZhihuLoginFromIntro"
          >
            {{ oauthStarting ? '正在跳转授权…' : '🔗 知乎一键授权' }}
          </button>
          <button type="button" class="oauth-dismiss-btn" @click="oauthBannerDismissed = true">
            暂不绑定 ✕
          </button>
        </div>
      </div>

      <!-- Returning User Personal Hub (only shown when user has unfinished workspaces or saved plan) -->
      <section v-if="s3.hubData?.isReturningUser" class="returning-hub-card">
        <div class="returning-hub-head">
          <div>
            <span class="returning-badge">欢迎回来 · 你的个人学习档案</span>
            <h3>继续未完成的实战沙箱，或查看你的职业觉醒计划</h3>
          </div>
          <div class="returning-hub-actions">
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="router.push({ name: 'roadmap' })">
              ⚔️ 查看技能树计划
            </button>
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="router.push({ name: 'start' })">
              🧭 更新简历与测评
            </button>
          </div>
        </div>
        <div v-if="s3.hubData.unfinishedWorkspaces.length" class="hub-ws-grid">
          <div v-for="ws in s3.hubData.unfinishedWorkspaces.slice(0, 3)" :key="ws.workspaceRunId" class="hub-ws-item">
            <div class="hub-ws-meta">
              <span class="hub-ws-lang">{{ ws.language.toUpperCase() }}</span>
              <span class="hub-ws-status">{{ ws.status === 'verified' ? '已通关' : '待完成（已自动保存）' }}</span>
            </div>
            <div class="hub-ws-title">{{ ws.title }}</div>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="resumeHubWorkspace(ws)">
              ▶ 继续此实验 →
            </button>
          </div>
        </div>
      </section>

      <!-- Step 1: Intro Hero Header (concise, zero preachy filler) -->
      <div class="intro-hero-head">
        <div class="intro-eyebrow">STAGE 01 · 真实工程故障实测</div>
        <h1>从 {{ visibleArticles.length }} 篇知乎一线事故实录，提炼一道可运行真题</h1>
      </div>

      <!-- Step 2: Curated Zhihu Source Articles FIRST -->
      <div class="intro-sources-grid">
        <HoloCard
          v-for="(art, idx) in visibleArticles"
          :key="art.externalId || idx"
          variant="article"
          :radius="16"
          class="intro-zhihu-holo"
        >
          <article class="intro-zhihu-card">
            <div class="intro-zhihu-meta">
              <span class="intro-zhihu-badge">知乎原帖 #{{ idx + 1 }}</span>
              <span class="intro-zhihu-author">{{ art.author || '知乎专栏' }} · {{ art.voteUpCount ? `${art.voteUpCount} 赞` : '高赞实录' }}</span>
            </div>
            <h3>
              <a :href="art.url" target="_blank" rel="noopener noreferrer">{{ art.title }} ↗</a>
            </h3>
            <p>{{ art.excerpt }}</p>
          </article>
        </HoloCard>
      </div>

      <!-- Step 3: Synthesis Bridge -->
      <div class="synthesis-bridge">
        <span class="synthesis-pill">✦ 知乎直答 × 知行 AI · 跨帖凝练共性故障与挑战目标</span>
        <span class="synthesis-arrow" aria-hidden="true">↓</span>
      </div>

      <!-- Step 4: Challenge Spotlight Card -->
      <HoloCard variant="hero" :radius="22" class="challenge-hero-holo">
        <section class="challenge-hero">
          <div class="challenge-hero-main">
            <div class="hero-badges">
              <span class="hero-domain-pill">{{ activeScenario.domain }}</span>
              <span class="hero-xp-pill">✦ 通关奖励 +150 EXP · 点亮技能树</span>
            </div>
            <h2 class="hero-title">{{ activeScenario.labTitle }}</h2>
            <p class="hero-desc">{{ activeScenario.baguEssence }}</p>
            <div class="hero-actions">
              <PillActionNav :items="heroActionItems" @select="handleHeroActionSelect" />
            </div>
          </div>

          <dl class="challenge-targets">
            <div class="target-row">
              <dt>核心验收红线</dt>
              <dd>{{ activeScenario.verifierTarget }}</dd>
            </div>
            <div class="target-row">
              <dt>手写目标文件</dt>
              <dd><code>{{ activeScenario.starterFilePath }}</code></dd>
            </div>
            <div class="target-row">
              <dt>实测验证方式</dt>
              <dd>真实沙箱压测（支持 Python / C++17 / C11 / Java 17）</dd>
            </div>
          </dl>
        </section>
      </HoloCard>

      <!-- Step 5: Compact 3-Step Flow Bar -->
      <div class="learning-steps" aria-label="三步实战闭环">
        <div class="lstep">
          <span class="lstep-num">01</span>
          <strong>知乎直答吃透原理</strong>
        </div>
        <div class="lstep">
          <span class="lstep-num">02</span>
          <strong>真实沙箱改码压测</strong>
        </div>
        <div class="lstep">
          <span class="lstep-num">03</span>
          <strong>一键生成技术复盘</strong>
        </div>
      </div>
    </div>

    <!-- BEAT 1.5: INLINE ZHIHU ZHIDA PRINCIPLE WARMUP -->
    <div v-else-if="s3.labStage === 'warmup'" class="warmup-stage">
      <StarBorder color="#7c3aed" alt-color="#f59e0b" :thickness="2.5" :radius="22" speed="3.8s" entry-burst>
        <div class="s3-glass-card warmup-card star-framed-card">
        <div class="warmup-head">
          <div>
            <span class="s3-preset-chip active">STEP 01 · 知乎直答原理预热</span>
            <h2>{{ activeScenario.labTitle }}</h2>
          </div>
          <div class="warmup-head-actions">
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="backToIntro">↩ 返回简介</button>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-pill" @click="enterWorkbench">
              ▶ 进入代码工作台 →
            </button>
          </div>
        </div>

        <div class="warmup-turns">
          <div v-for="(turn, idx) in s3.zhidaWarmupTurns" :key="idx" class="warmup-turn">
            <div class="warmup-q">
              <span class="warmup-q-tag">Q{{ idx + 1 }}</span>
              <span>{{ turn.question }}</span>
              <span v-if="turn.saved" class="warmup-saved-pill">✓ 已记为写作素材</span>
            </div>
            <div class="warmup-a">
              <MarkdownContent :content="turn.answer" />
            </div>
          </div>

          <div v-if="zhidaStreaming" class="warmup-turn streaming">
            <div class="warmup-q">
              <span class="warmup-q-tag">直答</span>
              <span>{{ zhidaStreamingQuestion }}</span>
            </div>
            <div class="warmup-a">
              <MarkdownContent :content="zhidaStreamingText || '知乎直答正在推演原理…'" />
            </div>
          </div>

          <div v-if="zhidaError" class="error-banner">{{ zhidaError }}</div>
        </div>

        <div class="warmup-chips">
          <button
            v-for="q in zhidaQuickQuestions"
            :key="q"
            type="button"
            class="s3-preset-chip"
            :disabled="zhidaStreaming"
            @click="askZhidaInline(q)"
          >
            + {{ q }}
          </button>
        </div>

        <form class="warmup-form" @submit.prevent="askZhidaInline()">
          <input
            v-model="zhidaInput"
            type="text"
            class="warmup-input"
            placeholder="针对这道题的原理或线上边界继续追问知乎直答（回车发送）…"
            :disabled="zhidaStreaming"
          />
          <button type="submit" class="s3-btn s3-btn-zhihu" :disabled="zhidaStreaming || !zhidaInput.trim()">
            {{ zhidaStreaming ? '回答中…' : '追问直答' }}
          </button>
        </form>

        <div class="warmup-footer">
          <span class="warmup-status">
            {{ launching ? '⏳ 后台正在预热沙箱工作区…' : '✓ 真实代码沙箱已在后台就绪，可随时开写' }}
          </span>
          <div class="warmup-footer-btns">
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="enterWorkbench">跳过预热</button>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-pill" @click="enterWorkbench">
              ▶ 进入代码工作台开始实测 →
            </button>
          </div>
        </div>
        </div>
      </StarBorder>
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
            <button type="button" class="s3-btn s3-btn-zhihu s3-btn-sm s3-btn-pill" @click="openZhidaDock">
              💡 切换知乎直答
            </button>
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="envModalRef?.open()">
              ✨ 切换知乎故障场景
            </button>
          </div>
        </div>

        <div v-if="errorBanner" class="error-banner" role="alert">{{ errorBanner }}</div>

        <StarBorder color="#4f46e5" alt-color="#06b6d4" :thickness="2.5" :radius="22" speed="4.2s" entry-burst>
          <section class="s3-glass-card star-framed-card">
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
                <span class="lang-badge">{{ langBadge }}</span>
                <span>{{ selectedFilePath }}</span>
              </span>
              <div class="ide-tools">
                <span v-if="autoSaveState === 'saving'" class="autosave-pill saving">保存中…</span>
                <span v-else-if="autoSaveState === 'saved'" class="autosave-pill saved">✓ 已自动保存 {{ autoSaveTime }}</span>
                <span v-else-if="autoSaveState === 'pending'" class="autosave-pill pending">● 待自动保存</span>
                <button type="button" class="ide-tool-btn" :disabled="running || launching" @click="handleResetStarter">
                  重置基线
                </button>
                <button type="button" class="ide-tool-btn" @click="handleCopyCode">复制</button>
              </div>
            </div>
            <CodeHighlightEditor
              ref="codeEditorRef"
              v-model="editorContent"
              :readonly="launching"
              :filename="selectedFilePath"
              @input="handleEditorInput"
              @run-shortcut="runVerification"
              @save-shortcut="flushAutoSave"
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
        </StarBorder>

        <S3InteractiveTerminal
          :workspace-run-id="workspace?.workspace.id ?? null"
          :default-command="verificationCommand"
        />

        <!-- BEAT 3: ON-DEMAND RESULTS (Hidden until first run!) -->
        <section v-if="latestTelemetry" class="s3-glass-card results-reveal">
          <div class="card-head">
            <h3 class="card-head-title"><span class="icon-badge">📊</span>实测结果 · 精炼诊断与沙箱遥测</h3>
            <span
              class="s3-preset-chip"
              :class="latestTelemetry.badgeTone === 'good' ? 'badge-good' : 'badge-bad'"
            >
              {{ latestTelemetry.badge }}
            </span>
          </div>

          <!-- Distilled Core Error Diagnostics Card (strips pytest/stdlib noise!) -->
          <div v-if="!latestPassedAll && distilledErrorLines.length" class="diag-card">
            <div class="diag-card-head">
              <strong>🚨 核心失败定位（已自动过滤框架噪声栈）</strong>
              <span class="diag-hint">可直接在右侧向实验助教追问该报错</span>
            </div>
            <pre class="diag-pre">{{ distilledErrorLines.join('\n') }}</pre>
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

      <!-- Right Dedicated Dual-Tab Dock: Live Tutor | Persistent Zhihu Zhida -->
      <aside class="right-dock-wrap">
        <div class="dock-tab-bar" role="tablist" aria-label="右侧智能助手切换">
          <button
            type="button"
            role="tab"
            class="dock-tab-btn"
            :class="{ active: rightDockTab === 'tutor' }"
            :aria-selected="rightDockTab === 'tutor'"
            @click="rightDockTab = 'tutor'"
          >
            🤖 实验助教
          </button>
          <button
            type="button"
            role="tab"
            class="dock-tab-btn"
            :class="{ active: rightDockTab === 'zhida' }"
            :aria-selected="rightDockTab === 'zhida'"
            @click="openZhidaDock"
          >
            💡 知乎直答
            <span v-if="s3.zhidaWarmupTurns.length" class="dock-tab-count">{{ s3.zhidaWarmupTurns.length }}</span>
          </button>
        </div>

        <div v-show="rightDockTab === 'tutor'">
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
            @open-zhida="openZhidaDock"
            @apply-code="handleTutorApplyCode"
            @focus-editor="focusEditor"
            @go-writing="router.push({ name: 'writing' })"
            @go-roadmap="router.push({ name: 'roadmap' })"
          />
        </div>

        <div v-show="rightDockTab === 'zhida'" class="s3-glass-card zhida-dock-panel">
          <div class="zhida-dock-head">
            <strong>💡 知乎直答 · 原理随身查</strong>
            <span class="zhida-dock-sub">问答自动记入写作素材</span>
          </div>
          <div class="zhida-dock-turns">
            <div v-if="!s3.zhidaWarmupTurns.length && !zhidaStreaming" class="zhida-dock-empty">
              点击下方快捷问题或输入你的疑问，实时调用知乎直答。
            </div>
            <div v-for="(turn, idx) in s3.zhidaWarmupTurns" :key="idx" class="zhida-dock-turn">
              <div class="zhida-dock-q">Q：{{ turn.question }}</div>
              <div class="zhida-dock-a"><MarkdownContent :content="turn.answer" /></div>
            </div>
            <div v-if="zhidaStreaming" class="zhida-dock-turn streaming">
              <div class="zhida-dock-q">Q：{{ zhidaStreamingQuestion }}</div>
              <div class="zhida-dock-a"><MarkdownContent :content="zhidaStreamingText || '知乎直答正在思考…'" /></div>
            </div>
            <div v-if="zhidaError" class="error-banner">{{ zhidaError }}</div>
          </div>
          <div class="zhida-dock-chips">
            <button
              v-for="q in zhidaQuickQuestions.slice(0, 2)"
              :key="q"
              type="button"
              class="s3-preset-chip"
              :disabled="zhidaStreaming"
              @click="askZhidaInline(q)"
            >
              {{ q }}
            </button>
          </div>
          <form class="zhida-dock-form" @submit.prevent="askZhidaInline()">
            <input
              v-model="zhidaInput"
              type="text"
              class="warmup-input"
              placeholder="继续向知乎直答追问原理…"
              :disabled="zhidaStreaming"
            />
            <button type="submit" class="s3-btn s3-btn-zhihu s3-btn-sm" :disabled="zhidaStreaming || !zhidaInput.trim()">
              发送
            </button>
          </form>
        </div>
      </aside>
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
  background: linear-gradient(180deg, #ffffff 0%, #ebf6ff 100%);
  border: 1px solid rgba(14, 165, 233, 0.3);
  border-top-color: rgba(255, 255, 255, 0.95);
  color: #0369a1;
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.05em;
  margin-bottom: 12px;
  box-shadow:
    0 6px 16px -4px rgba(14, 165, 233, 0.2),
    0 2px 4px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.92);
}

:root[data-theme="dark"] .intro-eyebrow {
  background: linear-gradient(180deg, rgba(30, 58, 95, 0.85) 0%, rgba(15, 34, 62, 0.92) 100%);
  border-color: rgba(56, 189, 248, 0.38);
  border-top-color: rgba(125, 211, 252, 0.5);
  color: #7dd3fc;
  box-shadow:
    0 8px 20px -4px rgba(0, 0, 0, 0.45),
    0 0 14px rgba(56, 189, 248, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.intro-hero-head h1 {
  margin: 0 0 8px;
  font-family: var(--display);
  font-size: clamp(25px, 3.1vw, 35px);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.26;
  color: var(--ink);
}

.intro-hero-head p {
  margin: 0 auto;
  max-width: 680px;
  color: var(--ink-soft);
  font-size: 14.5px;
  font-weight: 450;
}

.intro-sources-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 18px;
  align-items: stretch;
}

@media (max-width: 900px) {
  .intro-sources-grid {
    grid-template-columns: 1fr;
  }
}

.intro-zhihu-holo {
  height: 100%;
}

.intro-zhihu-card {
  position: relative;
  background: transparent;
  border: none;
  border-radius: 14px;
  padding: 16px 18px;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 9px;
  cursor: pointer;
}

.intro-zhihu-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #0369a1;
}

:root[data-theme="dark"] .intro-zhihu-meta {
  color: #7dd3fc;
}

.intro-zhihu-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(14, 165, 233, 0.11);
  border: 1px solid rgba(14, 165, 233, 0.28);
  color: #0369a1;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
}

:root[data-theme="dark"] .intro-zhihu-badge {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.34);
  color: #bae6fd;
}

.intro-zhihu-author {
  color: #0284c7;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

:root[data-theme="dark"] .intro-zhihu-author {
  color: #93c5fd;
}

.intro-zhihu-card h3 {
  margin: 0;
  font-family: var(--display);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.46;
  letter-spacing: -0.01em;
}

.intro-zhihu-card h3 a {
  color: var(--ink);
  text-decoration: none;
  transition: color 0.16s ease;
}

.intro-zhihu-card h3 a::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 14px;
}

.intro-zhihu-card h3 a:hover {
  color: #0284c7;
  text-decoration: underline;
  text-underline-offset: 3px;
}

:root[data-theme="dark"] .intro-zhihu-card h3 a:hover {
  color: #7dd3fc;
}

.intro-zhihu-card p {
  margin: 0;
  font-size: 13px;
  font-weight: 450;
  color: var(--ink-soft);
  line-height: 1.65;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.synthesis-bridge {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 6px 0 16px;
}

.synthesis-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 18px;
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(243, 238, 255, 0.94) 100%);
  border: 1px solid rgba(124, 58, 237, 0.28);
  border-top-color: rgba(255, 255, 255, 0.95);
  color: var(--hero-accent-deep);
  font-family: var(--sans);
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow:
    0 10px 24px -6px rgba(124, 58, 237, 0.2),
    0 3px 6px -1px rgba(15, 23, 42, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

:root[data-theme="dark"] .synthesis-pill {
  background: linear-gradient(180deg, rgba(42, 32, 82, 0.92) 0%, rgba(24, 21, 56, 0.96) 100%);
  border-color: rgba(167, 139, 250, 0.36);
  border-top-color: rgba(216, 180, 254, 0.5);
  box-shadow:
    0 12px 26px -6px rgba(0, 0, 0, 0.52),
    0 0 18px rgba(139, 92, 246, 0.2),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

.synthesis-arrow {
  color: var(--hero-accent);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.1;
  margin: 4px 0 0;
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
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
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
  background: var(--card-solid);
  border: 1px solid var(--border-strong);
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
  background: linear-gradient(180deg, #ffffff 0%, #f3f7ff 100%);
  border: 1px solid #d5e2f7;
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 18px;
  padding: 15px 20px;
  box-shadow:
    0 12px 26px -8px rgba(15, 23, 42, 0.1),
    0 3px 8px -2px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

:root[data-theme="dark"] .problem-strip {
  background: linear-gradient(135deg, rgba(25, 34, 66, 0.96) 0%, rgba(16, 23, 46, 0.98) 100%);
  border-color: rgba(129, 140, 248, 0.28);
  border-top-color: rgba(165, 180, 252, 0.42);
  box-shadow:
    0 16px 34px -6px rgba(0, 0, 0, 0.55),
    0 4px 12px rgba(0, 0, 0, 0.36),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.problem-strip h2 {
  margin: 0 0 4px;
  font-family: var(--display);
  font-size: 17px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.problem-strip p {
  margin: 0;
  font-size: 12.8px;
  color: var(--ink-soft);
}

.problem-strip p strong {
  color: var(--ink);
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

:root[data-theme="dark"] .error-banner {
  border-color: rgba(248, 113, 113, 0.42);
  color: #fecaca;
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

/* Returning User Hub */
.oauth-invite-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 18px;
  margin-bottom: 18px;
  border-radius: 15px;
  background: linear-gradient(180deg, #ffffff 0%, #eef5ff 100%);
  border: 1px solid rgba(0, 102, 255, 0.2);
  border-top-color: rgba(255, 255, 255, 0.95);
  box-shadow:
    0 10px 24px -8px rgba(0, 96, 229, 0.14),
    0 2px 6px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}
:root[data-theme="dark"] .oauth-invite-strip {
  background: linear-gradient(180deg, rgba(24, 38, 72, 0.92) 0%, rgba(16, 26, 52, 0.96) 100%);
  border-color: rgba(79, 156, 255, 0.28);
  border-top-color: rgba(147, 197, 253, 0.36);
  box-shadow:
    0 12px 26px -6px rgba(0, 0, 0, 0.5),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
}
.oauth-invite-text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.oauth-invite-tag {
  font-size: 11.5px;
  font-weight: 700;
  color: #fff;
  background: var(--zhihu);
  padding: 3px 9px;
  border-radius: 999px;
}
.oauth-invite-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.oauth-dismiss-btn {
  background: transparent;
  border: none;
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 500;
  padding: 4px 6px;
}
.oauth-dismiss-btn:hover {
  color: var(--ink);
}

.returning-hub-card {
  background: var(--card-solid);
  border: 1px solid var(--border-strong);
  border-left: 4px solid var(--indigo);
  border-radius: 16px;
  padding: 16px 20px;
  margin-bottom: 18px;
  box-shadow: var(--shadow-card);
}
.returning-hub-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.returning-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  color: var(--indigo);
  background: var(--indigo-soft);
  padding: 2px 9px;
  border-radius: 999px;
  margin-bottom: 4px;
}
.returning-hub-head h3 { margin: 0; font-size: 15px; color: var(--ink); }
.returning-hub-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.hub-ws-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
}
.hub-ws-item {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hub-ws-meta { display: flex; justify-content: space-between; font-size: 11px; }
.hub-ws-lang {
  font-family: var(--mono);
  font-weight: 700;
  color: var(--indigo);
  background: var(--indigo-soft);
  padding: 1px 6px;
  border-radius: 6px;
}
.hub-ws-status { color: var(--muted); }
.hub-ws-title { font-weight: 700; font-size: 13px; color: var(--ink); line-height: 1.4; }

/* Double-Column Challenge Hero (Royal Violet × Prismatic Gold HoloCard) */
.challenge-hero-holo {
  margin-bottom: 20px;
}
.challenge-hero {
  background: transparent;
  color: var(--ink);
  border: none;
  border-radius: 20px;
  padding: 28px 30px;
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(260px, 0.85fr);
  gap: 26px;
  align-items: center;
}
@media (max-width: 900px) {
  .challenge-hero {
    grid-template-columns: 1fr;
    padding: 22px 20px;
  }
}
.hero-badges { display: flex; flex-wrap: wrap; gap: 9px; margin-bottom: 13px; }
.hero-domain-pill {
  font-size: 12px;
  font-weight: 700;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--hero-accent-soft);
  border: 1px solid var(--hero-border);
  color: var(--hero-accent-deep);
  box-shadow:
    0 4px 10px -2px rgba(109, 40, 217, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.45);
}
:root[data-theme="dark"] .hero-domain-pill {
  box-shadow:
    0 6px 14px -2px rgba(0, 0, 0, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.hero-xp-pill {
  font-size: 12px;
  font-weight: 700;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--hero-gold-bg);
  border: 1px solid var(--hero-gold-border);
  color: var(--hero-gold-ink);
  box-shadow:
    0 4px 12px -2px rgba(217, 119, 6, 0.2),
    inset 0 1px 0 rgba(255, 255, 255, 0.6);
}
:root[data-theme="dark"] .hero-xp-pill {
  box-shadow:
    0 6px 14px -2px rgba(0, 0, 0, 0.45),
    0 0 12px rgba(251, 191, 36, 0.16),
    inset 0 1px 0 rgba(254, 243, 199, 0.2);
}
.hero-title {
  margin: 0 0 11px;
  font-family: var(--display);
  font-size: clamp(22px, 2.5vw, 29px);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.28;
  color: var(--ink);
}
.hero-desc {
  margin: 0 0 20px;
  font-size: 14px;
  font-weight: 450;
  color: var(--ink-soft);
  line-height: 1.7;
}
.hero-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.challenge-hero .enter-btn {
  background: linear-gradient(135deg, #6d28d9 0%, #4f46e5 52%, #2563eb 100%);
  box-shadow:
    0 8px 22px rgba(109, 40, 217, 0.34),
    0 2px 6px rgba(37, 99, 235, 0.24);
  letter-spacing: 0.01em;
}
.challenge-hero .enter-btn:hover:not(:disabled) {
  background: linear-gradient(135deg, #5b21b6 0%, #4338ca 52%, #1d4ed8 100%);
  box-shadow:
    0 10px 26px rgba(109, 40, 217, 0.44),
    0 0 16px rgba(245, 158, 11, 0.22);
}
.hero-ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 15px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid rgba(124, 58, 237, 0.24);
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}
:root[data-theme="dark"] .hero-ghost-btn {
  background: rgba(255, 255, 255, 0.07);
  border-color: rgba(167, 139, 250, 0.3);
  color: var(--ink);
}
.hero-ghost-btn:hover {
  background: var(--hero-accent-soft);
  border-color: var(--hero-accent);
  color: var(--hero-accent-deep);
}

.challenge-targets {
  margin: 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(246, 242, 255, 0.92) 100%);
  border: 1px solid rgba(124, 58, 237, 0.22);
  border-top-color: rgba(255, 255, 255, 0.95);
  border-bottom-color: rgba(124, 58, 237, 0.3);
  border-radius: 18px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow:
    0 16px 34px -8px rgba(76, 29, 149, 0.18),
    0 4px 12px -2px rgba(15, 23, 42, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.98),
    inset 0 -2px 0 rgba(124, 58, 237, 0.08);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease;
}
.challenge-targets:hover {
  transform: translateY(-2px);
  box-shadow:
    0 20px 40px -8px rgba(76, 29, 149, 0.22),
    0 6px 14px -2px rgba(15, 23, 42, 0.1),
    inset 0 1px 0 rgba(255, 255, 255, 1),
    inset 0 -2px 0 rgba(124, 58, 237, 0.12);
}
:root[data-theme="dark"] .challenge-targets {
  background: linear-gradient(180deg, rgba(35, 40, 82, 0.88) 0%, rgba(17, 21, 48, 0.94) 100%);
  border-color: rgba(167, 139, 250, 0.28);
  border-top-color: rgba(216, 180, 254, 0.44);
  border-bottom-color: rgba(15, 18, 42, 0.9);
  box-shadow:
    0 20px 40px -6px rgba(0, 0, 0, 0.62),
    0 6px 14px rgba(0, 0, 0, 0.42),
    0 0 24px rgba(124, 58, 237, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    inset 0 -2px 0 rgba(0, 0, 0, 0.42);
}
:root[data-theme="dark"] .challenge-targets:hover {
  border-top-color: rgba(233, 213, 255, 0.56);
  box-shadow:
    0 24px 46px -6px rgba(0, 0, 0, 0.72),
    0 8px 18px rgba(0, 0, 0, 0.48),
    0 0 28px rgba(139, 92, 246, 0.24),
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    inset 0 -2px 0 rgba(0, 0, 0, 0.45);
}
.target-row {
  padding-bottom: 11px;
  border-bottom: 1px solid rgba(124, 58, 237, 0.11);
}
.target-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
:root[data-theme="dark"] .target-row {
  border-bottom-color: rgba(167, 139, 250, 0.14);
}
.target-row dt {
  font-size: 12px;
  color: var(--hero-accent-deep);
  font-weight: 700;
  letter-spacing: 0.02em;
  margin-bottom: 5px;
}
.target-row dd {
  margin: 0;
  font-size: 13.2px;
  font-weight: 500;
  color: var(--ink);
  line-height: 1.55;
}
.target-row code {
  display: inline-block;
  font-family: var(--mono);
  font-size: 12.5px;
  font-weight: 600;
  background: linear-gradient(180deg, rgba(124, 58, 237, 0.12) 0%, rgba(124, 58, 237, 0.18) 100%);
  border: 1px solid rgba(124, 58, 237, 0.28);
  padding: 4px 10px;
  border-radius: 8px;
  color: var(--hero-accent-deep);
  box-shadow:
    0 3px 8px -2px rgba(109, 40, 217, 0.22),
    inset 0 1px 0 rgba(255, 255, 255, 0.55);
}
:root[data-theme="dark"] .target-row code {
  background: linear-gradient(180deg, rgba(139, 92, 246, 0.28) 0%, rgba(109, 40, 217, 0.34) 100%);
  border-color: rgba(196, 181, 253, 0.36);
  box-shadow:
    0 4px 12px rgba(0, 0, 0, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.2);
}

/* 3-Step Learning Flow Bar */
.learning-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 18px;
}
@media (max-width: 860px) {
  .learning-steps { grid-template-columns: 1fr; }
}
.lstep {
  background: linear-gradient(180deg, #ffffff 0%, #f5f8ff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-bottom-color: rgba(148, 163, 184, 0.42);
  border-radius: 15px;
  padding: 13px 17px;
  display: flex;
  gap: 12px;
  align-items: center;
  box-shadow:
    0 12px 26px -8px rgba(15, 23, 42, 0.13),
    0 3px 8px -2px rgba(15, 23, 42, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    inset 0 -2px 0 rgba(15, 23, 42, 0.035);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease;
}
.lstep:hover {
  transform: translateY(-2.5px);
  border-color: rgba(99, 102, 241, 0.36);
  box-shadow:
    0 16px 32px -8px rgba(79, 70, 229, 0.18),
    0 5px 12px -2px rgba(15, 23, 42, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 1),
    inset 0 -2px 0 rgba(79, 70, 229, 0.06);
}
:root[data-theme="dark"] .lstep {
  background: linear-gradient(180deg, rgba(29, 39, 70, 0.95) 0%, rgba(16, 23, 44, 0.98) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(167, 139, 250, 0.34);
  border-bottom-color: rgba(0, 0, 0, 0.65);
  box-shadow:
    0 16px 30px -6px rgba(0, 0, 0, 0.58),
    0 4px 10px rgba(0, 0, 0, 0.38),
    inset 0 1px 0 rgba(255, 255, 255, 0.15),
    inset 0 -2px 0 rgba(0, 0, 0, 0.42);
}
:root[data-theme="dark"] .lstep:hover {
  border-top-color: rgba(196, 181, 253, 0.5);
  box-shadow:
    0 20px 36px -6px rgba(0, 0, 0, 0.68),
    0 6px 14px rgba(0, 0, 0, 0.44),
    0 0 20px rgba(99, 102, 241, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.22),
    inset 0 -2px 0 rgba(0, 0, 0, 0.45);
}
.lstep-num {
  font-family: var(--mono);
  font-weight: 700;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--indigo-deep);
  background: linear-gradient(180deg, #f2f7ff 0%, #dcebff 100%);
  border: 1px solid rgba(0, 96, 229, 0.2);
  padding: 5px 10px;
  border-radius: 9px;
  flex: none;
  box-shadow:
    0 4px 10px -2px rgba(0, 96, 229, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
}
:root[data-theme="dark"] .lstep-num {
  color: #bae6fd;
  background: linear-gradient(180deg, rgba(56, 189, 248, 0.22) 0%, rgba(79, 70, 229, 0.28) 100%);
  border-color: rgba(125, 211, 252, 0.32);
  box-shadow:
    0 4px 12px rgba(0, 0, 0, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.lstep strong { display: block; font-size: 13.8px; font-weight: 700; color: var(--ink); }
.lstep span { font-size: 12.5px; color: var(--muted); line-height: 1.45; }
.intro-sources-header { margin-bottom: 12px; }

/* Beat 1.5 Inline Warmup Stage */
.warmup-stage { max-width: 960px; margin: 8px auto 0; animation: fadeSlideUp 0.25s ease; }
.warmup-card { display: flex; flex-direction: column; gap: 16px; }
.star-framed-card {
  border: none;
  box-shadow: none;
  border-radius: 19px;
}
.warmup-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px;
  border-bottom: 1px solid var(--border-soft);
  padding-bottom: 14px;
}
.warmup-head h2 { margin: 8px 0 4px; font-size: 20px; color: var(--ink); }
.warmup-sub { margin: 0; font-size: 13px; color: var(--muted); max-width: 580px; }
.warmup-head-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.warmup-turns { display: flex; flex-direction: column; gap: 12px; max-height: 420px; overflow-y: auto; padding-right: 4px; }
.warmup-turn {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 14px 16px;
}
.warmup-q {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-weight: 700;
  font-size: 13.5px;
  color: var(--ink);
  margin-bottom: 8px;
}
.warmup-q-tag {
  font-family: var(--mono);
  font-size: 11px;
  background: var(--zhihu-soft);
  color: var(--zhihu);
  padding: 2px 7px;
  border-radius: 6px;
}
.warmup-saved-pill {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  color: var(--emerald-deep);
  background: var(--emerald-soft);
  padding: 2px 8px;
  border-radius: 999px;
}
.warmup-a { font-size: 13.2px; color: var(--ink-soft); line-height: 1.72; }
.warmup-chips { display: flex; flex-wrap: wrap; gap: 7px; }
.warmup-form { display: flex; gap: 8px; }
.warmup-input {
  flex: 1;
  border: 1px solid var(--border-strong);
  background: var(--card-solid);
  color: var(--ink);
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 13px;
}
.warmup-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  border-top: 1px solid var(--border-soft);
  padding-top: 12px;
}
.warmup-status { font-size: 12px; color: var(--emerald-deep); font-weight: 600; }
.warmup-footer-btns { display: flex; gap: 8px; }

/* Auto-Save Pill */
.autosave-pill {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: var(--mono);
}
.autosave-pill.saved { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; }
.autosave-pill.saving { background: rgba(56, 189, 248, 0.18); color: #7dd3fc; }
.autosave-pill.pending { background: rgba(245, 158, 11, 0.18); color: #fcd34d; }

/* Distilled Error Diagnostics Card */
.diag-card {
  background: var(--coral-soft);
  border: 1px solid rgba(239, 68, 68, 0.35);
  border-radius: 12px;
  padding: 12px 14px;
  margin-bottom: 14px;
}
.diag-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12.5px;
  color: var(--coral);
}
.diag-hint { font-size: 11px; color: var(--muted); }
.diag-pre {
  margin: 0;
  background: #161b2e;
  color: #fecaca;
  padding: 10px 12px;
  border-radius: 8px;
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.55;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

/* Right Dual-Tab Dock */
.right-dock-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dock-tab-bar {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  background: linear-gradient(180deg, #ffffff 0%, #f5f8ff 100%);
  border: 1px solid var(--border-soft);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 15px;
  padding: 5px;
  box-shadow:
    0 10px 24px -8px rgba(15, 23, 42, 0.12),
    0 3px 6px -1px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
}
:root[data-theme="dark"] .dock-tab-bar {
  background: linear-gradient(180deg, rgba(24, 33, 62, 0.96) 0%, rgba(15, 22, 42, 0.98) 100%);
  border-color: rgba(148, 163, 184, 0.22);
  border-top-color: rgba(167, 139, 250, 0.34);
  box-shadow:
    0 14px 28px -6px rgba(0, 0, 0, 0.54),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.dock-tab-btn {
  border: none;
  background: transparent;
  color: var(--ink-soft);
  font-size: 12.8px;
  font-weight: 700;
  padding: 8px 10px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}
.dock-tab-btn:hover:not(.active) {
  color: var(--ink);
  background: rgba(99, 102, 241, 0.08);
}
.dock-tab-btn.active {
  background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%);
  color: #ffffff;
  box-shadow:
    0 6px 16px -3px rgba(79, 70, 229, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.26);
}
.dock-tab-count {
  font-family: var(--mono);
  font-size: 10.5px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
}
.zhida-dock-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 540px;
}
.zhida-dock-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border-soft);
  padding-bottom: 8px;
}
.zhida-dock-sub { font-size: 11px; color: var(--emerald-deep); }
.zhida-dock-turns {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 400px;
  overflow-y: auto;
}
.zhida-dock-empty { font-size: 12.5px; color: var(--muted); padding: 14px 4px; }
.zhida-dock-turn {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
}
.zhida-dock-q { font-size: 12.5px; font-weight: 700; color: var(--ink); margin-bottom: 5px; }
.zhida-dock-a { font-size: 12.5px; color: var(--ink-soft); line-height: 1.65; }
.zhida-dock-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.zhida-dock-form { display: flex; gap: 6px; }
</style>
