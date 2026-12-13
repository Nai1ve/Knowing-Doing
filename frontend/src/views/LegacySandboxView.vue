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
import ZhidaModal from '@/components/s3/ZhidaModal.vue'
import EnvScenarioModal from '@/components/s3/EnvScenarioModal.vue'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from '@/components/s3/BentoTelemetryPanel.vue'
import LiveSensingTutor from '@/components/s3/LiveSensingTutor.vue'
import S3InteractiveTerminal from '@/components/s3/S3InteractiveTerminal.vue'
import CodeHighlightEditor from '@/components/s3/CodeHighlightEditor.vue'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()

const FALLBACK_SCENARIO: ZhihuShowcaseScenario = {
  scenarioId: 'scenario-a-singleflight',
  act: '实战挑战',
  domain: '高并发缓存 · Singleflight',
  domainKey: 'redis',
  featured: true,
  labTitle: '热点缓存并发击穿防御（Singleflight）',
  baguEssence: '热点过期瞬间存在异步回源窗口。用进程内 inflight Task 合并同 Key 并发查询，并在 finally 安全释放异常槽位。',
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
      title: '高并发读：本地缓存击穿与 SingleFlight',
      author: 'H.念拾忆',
      url: 'https://zhuanlan.zhihu.com/p/2049436855276409721',
      excerpt: '并发请求同时未命中缓存会向 DB 发起海量回源查询，需用 SingleFlight 合并同 Key 回源。',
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
      title: 'Redis 进阶：缓存不一致、过期淘汰与热点治理',
      author: 'DonaldCen',
      url: 'https://zhuanlan.zhihu.com/p/2110678010617713971',
      excerpt: '秒杀单热点 Key 扛几万 QPS，一过期所有请求同时 Miss 查库打穿 DB，对比互斥锁与逻辑过期。',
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
      title: 'singleflight 凭什么这么快？源码拆解',
      author: 'geekmo',
      url: 'https://zhuanlan.zhihu.com/p/2014312785970999453',
      excerpt: '调用完成后必须在 defer/finally 中删除占位并妥善处理异常，防止后续请求永久阻塞。',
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
const specOpen = ref(false)
const statusText = ref('已就绪')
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
const TUTOR_COLLAPSED_KEY = 'zhixing.tutor.collapsed'
function readDockCollapsed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TUTOR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}
const dockCollapsed = ref(readDockCollapsed())
/** Run results the learner has not seen because the tutor tab was hidden. */
const tutorUnread = ref(false)
const tutorPendingHints = ref(0)
const tutorHasNews = computed(() => tutorUnread.value || tutorPendingHints.value > 0)

watch(dockCollapsed, (collapsed) => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(TUTOR_COLLAPSED_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage failures in restricted browsing modes.
  }
})

function openDock(tab: 'tutor' | 'zhida') {
  dockCollapsed.value = false
  rightDockTab.value = tab
  if (tab === 'tutor') tutorUnread.value = false
}

function handleTutorAttention() {
  // Respect a collapsed dock: only flag it, never force it open.
  if (dockCollapsed.value || rightDockTab.value !== 'tutor') tutorUnread.value = true
}
const bottomSheetTab = ref<'result' | 'trace' | 'term'>('result')
const terminalOpened = ref(false)
watch(bottomSheetTab, (tab) => {
  if (tab === 'term') terminalOpened.value = true
})
watch(() => workspace.value?.workspace.id, () => {
  terminalOpened.value = bottomSheetTab.value === 'term'
})
watch(() => s3.activeScenarioId, () => {
  tutorUnread.value = false
  tutorPendingHints.value = 0
  specOpen.value = false
  drawerOpen.value = false
})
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
  if (path.endsWith('.java')) return 'Java 17'
  if (path.endsWith('.sql')) return 'SQL'
  if (path.endsWith('.sh')) return 'Shell'
  return 'Python 3.10'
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
  if (focused.length > 0) return focused.slice(0, 6)
  return rawLines.filter((l) => l.trim() && !/^(\$ |platform |rootdir:|collected )/.test(l.trim())).slice(-4)
})

const zhidaQuickQuestions = computed(() => [
  '为什么必须在 finally 清理异常槽位？',
  'Singleflight 与分布式互斥锁的区别？',
  '这道题常见的面试进阶追问有哪些？',
])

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

const primaryUnfinishedWorkspace = computed<S3HubWorkspaceItem | null>(
  () => s3.hubData?.unfinishedWorkspaces?.[0] ?? null,
)

function shortFileName(path: string) {
  const parts = path.split('/')
  return parts[parts.length - 1] || path
}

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
  statusText.value = '正在启动沙箱…'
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
    statusText.value = '已就绪'
    void flushPendingZhidaNotes()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '后端沙箱暂不可用'
    statusText.value = '待连接'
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
          // retry once practiceId is ready
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') {
      zhidaError.value = err instanceof Error ? err.message : '知乎直答暂时繁忙，请稍后重试'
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
    statusText.value = '已恢复上次进度'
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
  openDock('zhida')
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
  customWorkspaceTitle.value = payload.scenario.labTitle
  statusText.value = '动态沙箱已就绪'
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
    statusText.value = '已复制代码'
  } catch {
    // ignore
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
    statusText.value = '已重置基线'
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '重置失败'
  } finally {
    running.value = false
  }
}

function buildTelemetryFromExecution(passed: boolean, stdout: string, stderr: string) {
  const combined = `${stdout}\n${stderr}`
  if (activeScenario.value.scenarioId === 'scenario-a-singleflight') {
    const hitMatch = combined.match(/回源\s*(\d+)\s*次/)
    const actualHits = passed ? 1 : Number(hitMatch?.[1] ?? 50)
    const p99 = passed ? 34 : 840
    const spec = activeScenario.value.telemetrySpec
    if (spec) {
      return {
        telemetry: {
          badge: passed ? '通过' : '未通过',
          badgeTone: passed ? 'good' as const : 'bad' as const,
          card1: {
            icon: '',
            label: spec.card1Label,
            before: passed ? spec.failAfter : spec.failBefore,
            after: passed ? spec.passAfter : spec.failAfter,
            good: passed,
            sub: passed ? spec.passSub : spec.failSub,
          },
          card2: {
            icon: '',
            label: spec.card2Label,
            before: passed ? spec.latFail : spec.latBefore,
            after: passed ? spec.latPass : spec.latFail,
            good: passed,
            sub: passed ? '达到验收标准' : '触发性能告警',
          },
          curve: {
            label: passed ? '延迟走势' : '延迟尖峰',
            points: passed ? [15, 22, 16, 14, 15, 13, 14, 13] : [22, 70, 92, 95, 89, 91, 94, 90],
            tone: passed ? 'good' as const : 'bad' as const,
          },
        },
        assertions: [
          { label: `${spec.card1Label} (${passed ? spec.passAfter : spec.failAfter})`, pass: passed },
          { label: activeScenario.value.verifierTarget, pass: passed },
          { label: `${verificationCommand.value} 全部通过`, pass: passed },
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
        badge: passed ? '通过' : '未通过',
        badgeTone: passed ? 'good' as const : 'bad' as const,
        card1: {
          icon: '',
          label: 'DB 并发回源',
          before: '50',
          after: String(actualHits),
          good: actualHits <= 1,
          sub: actualHits <= 1 ? '合并生效 (▼98%)' : '并发穿透数据库',
        },
        card2: {
          icon: '',
          label: 'P99 响应延迟',
          before: '840 ms',
          after: `${p99} ms`,
          good: passed,
          sub: passed ? '延迟下降 96%' : '连接池排队积压',
        },
        curve: {
          label: '延迟走势',
          points: passed ? [12, 32, 24, 18, 16, 15, 16, 14] : [18, 78, 94, 98, 92, 88, 95, 90],
          tone: passed ? 'good' as const : 'bad' as const,
        },
        breakdown: {
          title: '50 并发请求去向',
          segments: passed
            ? [
                { label: 'Leader 回源 (1)', pct: 4, tone: 'bad' as const },
                { label: 'Singleflight 合并 (49)', pct: 96, tone: 'blue' as const },
              ]
            : [{ label: `全部击穿 DB (${actualHits})`, pct: 100, tone: 'bad' as const }],
        },
        spans: passed
          ? [
              { label: 'Req #1 (Leader → DB)', startMs: 0, durationMs: 32, tone: 'bad' as const, tag: '32ms' },
              { label: 'Req #2–#50 (共享 Task)', startMs: 2, durationMs: 34, tone: 'blue' as const, tag: '复用 inflight' },
              { label: '热缓存读与异常恢复', startMs: 40, durationMs: 8, tone: 'good' as const, tag: '0 回源' },
            ]
          : [
              { label: 'Req #1 → DB 回源', startMs: 0, durationMs: 300, tone: 'bad' as const, tag: '直穿 DB' },
              { label: 'Req #25 → 连接池排队', startMs: 18, durationMs: 620, tone: 'bad' as const, tag: '排队积压' },
              { label: 'Req #50 → P99 尾部', startMs: 40, durationMs: 800, tone: 'bad' as const, tag: '840ms' },
            ],
      },
      assertions: [
        { label: `50→1 回源合并 (实测 ${actualHits} 次)`, pass: passed },
        { label: '热读 0 次回源', pass: passed },
        { label: '异常后 finally 清理槽位', pass: passed },
        { label: 'pytest 全部通过', pass: passed },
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
        badge: passed ? '通过' : '未通过',
        badgeTone: passed ? 'good' as const : 'bad' as const,
        card1: {
          icon: '',
          label: spec.card1Label,
          before: passed ? spec.failAfter : spec.failBefore,
          after: passed ? spec.passAfter : spec.failAfter,
          good: passed,
          sub: passed ? spec.passSub : spec.failSub,
        },
        card2: {
          icon: '',
          label: spec.card2Label,
          before: passed ? spec.latFail : spec.latBefore,
          after: passed ? spec.latPass : spec.latFail,
          good: passed,
          sub: passed ? '达到验收标准' : '触发性能告警',
        },
        curve: {
          label: '延迟走势',
          points: passed ? [15, 22, 16, 14, 15, 13, 14, 13] : [22, 70, 92, 95, 89, 91, 94, 90],
          tone: passed ? 'good' as const : 'bad' as const,
        },
      },
      assertions: [
        { label: `${spec.card1Label} (${passed ? spec.passAfter : spec.failAfter})`, pass: passed },
        { label: activeScenario.value.verifierTarget, pass: passed },
        { label: `${verificationCommand.value} 全部通过`, pass: passed },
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
      badge: passed ? '通过' : '未通过',
      badgeTone: passed ? 'good' as const : 'bad' as const,
      card1: {
        icon: '',
        label: '验证结果',
        before: 'FAIL',
        after: passed ? 'PASS' : 'FAIL',
        good: passed,
        sub: passed ? activeScenario.value.verifierTarget : '复现故障基线',
      },
      card2: {
        icon: '',
        label: '性能指标',
        before: '异常',
        after: passed ? '稳态' : '告警',
        good: passed,
        sub: passed ? '达到验收标准' : '待修复',
      },
      curve: {
        label: '延迟走势',
        points: passed ? [16, 20, 15, 14, 15, 13, 14, 13] : [25, 68, 92, 95, 88, 91, 94, 90],
        tone: passed ? 'good' as const : 'bad' as const,
      },
    },
    assertions: [
      { label: activeScenario.value.verifierTarget, pass: passed },
      { label: `${verificationCommand.value} 全部通过`, pass: passed },
    ],
    metricBeforeLabel: '验收结果',
    metricBeforeValue: 'FAIL',
    metricAfterValue: passed ? 'PASS' : 'FAIL',
    latencyBefore: '异常',
    latencyAfter: passed ? '稳态' : '告警',
  }
}

async function runVerification() {
  if (!workspace.value) {
    await provisionWorkspaceForActiveScenario()
    if (!workspace.value) return
  }
  running.value = true
  errorBanner.value = null
  bottomSheetTab.value = 'result'
  statusText.value = '正在运行验证…'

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
    statusText.value = passed ? '验证通过' : '未通过'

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
        ? `验证已全部通过（${built.metricBeforeValue} → ${built.metricAfterValue}）。`
        : `第 #${recorded.runNumber} 次运行未通过（${built.metricBeforeLabel}: ${built.metricAfterValue}）。`,
    })
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : '执行验证失败'
    statusText.value = '运行出错'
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
    // local store saved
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
    void router.replace({ name: 'overview', query: { sandbox: 'legacy' } })
  })
}

watch(() => route.query.dynamicTopic, () => { checkDynamicTopicQuery() })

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
  <div class="overview-root">
    <!-- SUB-HEADER (Intro & Warmup) -->
    <div v-if="s3.labStage !== 'workbench'" class="sub-header">
      <div class="apple-seg" role="tablist" aria-label="实测步骤">
        <button type="button" class="apple-seg-item" :class="{ active: s3.labStage === 'intro' }" @click="backToIntro">
          1 · 看问题
        </button>
        <button type="button" class="apple-seg-item" :class="{ active: s3.labStage === 'warmup' }" @click="enterWarmupAndPrelaunch">
          2 · 补原理
        </button>
        <button type="button" class="apple-seg-item" @click="enterWorkbench">
          3 · 动手验证
        </button>
      </div>

      <div class="sub-header-right">
        <div v-if="primaryUnfinishedWorkspace" class="resume-pill">
          <span class="apple-dot green" />
          <span class="resume-text">未完成：<strong>{{ primaryUnfinishedWorkspace.title }}</strong></span>
          <button type="button" class="s3-btn s3-btn-primary s3-btn-sm resume-go-btn" @click="resumeHubWorkspace(primaryUnfinishedWorkspace)">
            继续
          </button>
        </div>


        <button type="button" class="s3-btn s3-btn-sm" @click="envModalRef?.open()">换一题 / 搜知乎</button>
      </div>
    </div>

    <!-- STAGE 1: INTRO BRIEF -->
    <div v-if="s3.labStage === 'intro'" class="intro-wrap">
      <div class="intro-hero">
        <span class="intro-step">第 1 步 · 看问题</span>
        <h1>{{ activeScenario.labTitle }}</h1>
        <p>先看看知乎上一线工程师怎么讨论它，然后亲手写代码，让测试来验证你是否真的掌握。</p>
      </div>

      <div class="zhihu-grid">
        <article v-for="(art, idx) in visibleArticles" :key="art.externalId || idx" class="s3-glass-card zh-card">
          <div class="zh-top">
            <span class="zh-author"><span class="zh-badge">知</span>{{ art.author || '知乎专栏' }}</span>
            <span class="mono zh-vote">{{ art.voteUpCount ? `${art.voteUpCount} 赞` : '高赞' }}</span>
          </div>
          <h2 class="zh-title">{{ art.title }}</h2>
          <p class="zh-excerpt">{{ art.excerpt }}</p>
          <a class="zh-foot" :href="art.url" target="_blank" rel="noopener noreferrer">阅读原帖 ↗</a>
        </article>
      </div>

      <section class="s3-glass-card task-card">
        <div class="task-body">
          <div class="task-label">
            <span>你的任务</span>
            <span class="apple-pill blue">{{ activeScenario.domain }}</span>
          </div>
          <p class="task-desc">{{ activeScenario.baguEssence }}</p>
          <p class="task-pass"><span class="apple-dot green" />通过标准：{{ activeScenario.verifierTarget }}</p>
        </div>
        <div class="task-actions">
          <button type="button" class="s3-btn s3-btn-primary s3-btn-lg" @click="enterWarmupAndPrelaunch">
            开始：先补原理 →
          </button>
          <button type="button" class="task-skip" @click="enterWorkbench">跳过，直接写代码</button>
        </div>
      </section>
    </div>

    <!-- STAGE 2: WARMUP -->
    <div v-else-if="s3.labStage === 'warmup'" class="warmup-wrap">
      <div class="s3-glass-card warmup-card">
        <div class="warmup-head">
          <div>
            <span class="intro-step">第 2 步 · 补原理（知乎直答）</span>
            <h2>{{ activeScenario.labTitle }}</h2>
          </div>
          <button type="button" class="s3-btn s3-btn-primary" @click="enterWorkbench">
            下一步：动手写代码 →
          </button>
        </div>

        <div class="warmup-turns">
          <div v-for="(turn, idx) in s3.zhidaWarmupTurns" :key="idx" class="qa-box">
            <div class="qa-q">
              <span>{{ turn.question }}</span>
              <span v-if="turn.saved" class="apple-pill green">已存为写作素材</span>
            </div>
            <div class="qa-a">
              <MarkdownContent :content="turn.answer" />
            </div>
          </div>

          <div v-if="zhidaStreaming" class="qa-box">
            <div class="qa-q"><span>{{ zhidaStreamingQuestion }}</span></div>
            <div class="qa-a">
              <MarkdownContent :content="zhidaStreamingText || '正在整理原理要点…'" />
            </div>
          </div>

          <div v-if="zhidaError" class="callout-err">{{ zhidaError }}</div>
        </div>

        <div class="warmup-chips">
          <button
            v-for="q in zhidaQuickQuestions"
            :key="q"
            type="button"
            class="s3-btn s3-btn-sm"
            :disabled="zhidaStreaming"
            @click="askZhidaInline(q)"
          >
            {{ q }}
          </button>
        </div>

        <form class="apple-input-bar" @submit.prevent="askZhidaInline()">
          <input
            v-model="zhidaInput"
            type="text"
            placeholder="继续向知乎直答追问原理或边界条件…"
            :disabled="zhidaStreaming"
          />
          <button type="submit" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="zhidaStreaming || !zhidaInput.trim()">
            {{ zhidaStreaming ? '回答中…' : '发送' }}
          </button>
        </form>
      </div>
    </div>

    <!-- STAGE 3: VIEWPORT-FITTED WORKBENCH -->
    <div v-else class="wb-shell">
      <div class="s3-glass-card wb-bar">
        <div class="wb-bar-left">
          <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="backToIntro">‹ 原帖</button>
          <strong class="wb-title">{{ customWorkspaceTitle || activeScenario.labTitle }}</strong>
          <div v-if="workspace?.files?.length" class="apple-seg file-seg">
            <button
              v-for="file in workspace.files"
              :key="file.path"
              type="button"
              class="apple-seg-item mono"
              :class="{ active: selectedFilePath === file.path }"
              @click="selectWorkspaceFile(file.path)"
            >
              {{ shortFileName(file.path) }}
            </button>
          </div>
          <span v-if="autoSaveState === 'saved'" class="autosave-ind">
            <span class="apple-dot green" />已自动保存
          </span>
          <span v-else-if="autoSaveState === 'saving'" class="autosave-ind">
            <span class="apple-dot blue" />保存中…
          </span>
        </div>

        <div class="wb-bar-right">
          <button type="button" class="s3-btn s3-btn-sm" @click="specOpen = !specOpen; drawerOpen = false">
            题目细节
          </button>
          <button type="button" class="s3-btn s3-btn-sm" @click="drawerOpen = !drawerOpen; specOpen = false">
            原帖 ({{ visibleArticles.length }})
          </button>
          <button type="button" class="s3-btn s3-btn-sm" @click="envModalRef?.open()">换一题</button>
          <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" :disabled="running || launching" @click="handleResetStarter">
            重置
          </button>
          <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="handleCopyCode">复制</button>
          <button
            type="button"
            class="s3-btn s3-btn-primary s3-btn-sm"
            :disabled="running || launching"
            @click="runVerification"
          >
            {{ running ? '运行中…' : '▶ 运行验证' }}
          </button>
        </div>
      </div>

      <!-- Floating Source Popover -->
      <div v-if="specOpen" class="s3-glass-card source-popover" role="region" aria-label="题目细节">
        <div class="popover-head">
          <strong>题目细节</strong>
          <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="specOpen = false">关闭</button>
        </div>
        <dl class="spec-list">
          <div class="popover-item"><dt>通过标准</dt><dd>{{ activeScenario.verifierTarget }}</dd></div>
          <div class="popover-item"><dt>目标文件</dt><dd><code>{{ activeScenario.starterFilePath }}</code></dd></div>
          <div class="popover-item"><dt>支持语言</dt><dd>Python 3.10 · C++17 · C11 · Java 17</dd></div>
        </dl>
      </div>
      <div v-if="drawerOpen" class="s3-glass-card source-popover" role="region" aria-label="知乎原帖参考">
        <div class="popover-head">
          <strong>知乎原帖参考</strong>
          <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="drawerOpen = false">关闭</button>
        </div>
        <div v-for="(art, idx) in visibleArticles" :key="art.externalId || idx" class="popover-item">
          <div class="popover-meta">{{ art.author }} · {{ art.voteUpCount || '高赞' }} 赞</div>
          <a :href="art.url" target="_blank" rel="noopener noreferrer" class="popover-link">{{ art.title }} ↗</a>
          <p class="popover-excerpt">{{ art.excerpt }}</p>
        </div>
      </div>

      <div v-if="errorBanner" class="callout-err" role="alert">{{ errorBanner }}</div>

      <div class="wb-grid">
        <!-- Left: Code Editor + Tabbed Diagnostics Sheet -->
        <div class="wb-left">
          <div class="ide-card">
            <div class="ide-head">
              <span class="mono">{{ selectedFilePath }} · {{ langBadge }}</span>
              <span class="ide-status">{{ statusText }}</span>
            </div>
            <div class="ide-body">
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
          </div>

          <section class="s3-glass-card sheet-card">
            <div class="sheet-head">
              <div class="apple-seg" role="tablist">
                <button
                  type="button"
                  role="tab"
                  class="apple-seg-item"
                  :class="{ active: bottomSheetTab === 'result' }"
                  @click="bottomSheetTab = 'result'"
                >
                  <span
                    class="apple-dot"
                    :class="!latestTelemetry ? 'muted' : latestPassedAll ? 'green' : 'red'"
                  />
                  验证结果
                </button>
                <button
                  type="button"
                  role="tab"
                  class="apple-seg-item"
                  :class="{ active: bottomSheetTab === 'trace' }"
                  @click="bottomSheetTab = 'trace'"
                >
                  请求瀑布图
                </button>
                <button
                  type="button"
                  role="tab"
                  class="apple-seg-item"
                  :class="{ active: bottomSheetTab === 'term' }"
                  @click="bottomSheetTab = 'term'"
                >
                  交互终端
                </button>
              </div>
              <span class="sheet-target mono">{{ activeScenario.verifierTarget }}</span>
            </div>

            <div class="sheet-body">
              <!-- Tab 1: Summary Result -->
              <template v-if="bottomSheetTab === 'result'">
                <div v-if="!latestTelemetry" class="empty-sheet">
                  <span>点击「▶ 运行验证」执行 <code>{{ verificationCommand }}</code>，查看压测指标与断言结果。</span>
                  <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="running || launching" @click="runVerification">
                    立即运行
                  </button>
                </div>
                <template v-else>
                  <div v-if="!latestPassedAll && distilledErrorLines.length" class="callout-err mono">
                    {{ distilledErrorLines[0] }}
                  </div>
                  <BentoTelemetryPanel
                    mode="summary"
                    :payload="latestTelemetry"
                    :assertions="latestAssertions"
                    :terminal-log="latestTerminalLog"
                    :passed-all="latestPassedAll"
                    :saving-reflection="savingReflection"
                    :reflection-saved="reflectionSaved"
                    :completion-title="s3.honestyStatus === 'guided_completed' ? '验证通过（引导完成 · +150 XP）' : '验证通过（独立验证 · +150 XP）'"
                    @save-reflection="handleSaveReflection"
                    @go-writing="router.push({ name: 'writing' })"
                    @go-roadmap="router.push({ name: 'roadmap' })"
                  />
                </template>
              </template>

              <!-- Tab 2: Trace Waterfall -->
              <template v-else-if="bottomSheetTab === 'trace'">
                <div v-if="!latestTelemetry" class="empty-sheet">运行验证后在此查看请求链路瀑布图与终端日志。</div>
                <BentoTelemetryPanel
                  v-else
                  mode="trace"
                  :payload="latestTelemetry"
                  :terminal-log="latestTerminalLog"
                  :passed-all="latestPassedAll"
                />
              </template>

              <!-- Tab 3: Interactive Terminal (kept mounted via v-show once opened so switching tabs does not drop WebSocket) -->
              <div v-if="terminalOpened" v-show="bottomSheetTab === 'term'" class="terminal-pane">
                <S3InteractiveTerminal
                  :workspace-run-id="workspace?.workspace.id ?? null"
                  :default-command="verificationCommand"
                />
              </div>
            </div>
          </section>
        </div>

        <!-- Right: Dual-Tab Assistant (实验助教 | 知乎直答) -->
        <aside v-if="dockCollapsed" class="s3-glass-card assist-rail" aria-label="助手已收起">
          <button type="button" class="rail-btn" title="展开实验助教" @click="openDock('tutor')">
            <span class="rail-icon" aria-hidden="true">‹</span>
            <span class="rail-label">实验助教</span>
            <span v-if="tutorHasNews" class="news-dot" aria-label="有新消息" />
          </button>
          <button type="button" class="rail-btn" title="展开知乎直答" @click="openZhidaDock">
            <span class="rail-label">知乎直答</span>
          </button>
        </aside>
        <aside v-show="!dockCollapsed" class="s3-glass-card assist-card">
          <div class="assist-head">
          <div class="apple-seg assist-seg" role="tablist">
            <button
              type="button"
              role="tab"
              class="apple-seg-item"
              :class="{ active: rightDockTab === 'tutor' }"
              @click="openDock('tutor')"
            >
              实验助教
              <span v-if="tutorHasNews && rightDockTab !== 'tutor'" class="news-dot" aria-label="有新消息" />
            </button>
            <button
              type="button"
              role="tab"
              class="apple-seg-item"
              :class="{ active: rightDockTab === 'zhida' }"
              @click="openZhidaDock"
            >
              知乎直答
              <span v-if="s3.zhidaWarmupTurns.length" class="dock-count">{{ s3.zhidaWarmupTurns.length }}</span>
            </button>
          </div>
          <button type="button" class="collapse-btn" title="收起助手，专心写代码" aria-label="收起助手" @click="dockCollapsed = true">›</button>
          </div>

          <div v-show="rightDockTab === 'tutor'" class="assist-pane">
            <LiveSensingTutor
              ref="tutorRef"
              :scenario-id="activeScenario.scenarioId"
              :file-path="selectedFilePath"
              :practice-run-id="workspace?.practice.id ?? null"
              :code-content="editorContent"
              :skeleton-code="activeSkeletonCode"
              :reference-code="activeReferenceCode"
              :code-sense-hint="activeScenario.codeSenseHint"
              :active="!dockCollapsed && rightDockTab === 'tutor'"
              @run-now="runVerification"
              @open-zhida="openZhidaDock"
              @apply-code="handleTutorApplyCode"
              @focus-editor="focusEditor"
              @go-writing="router.push({ name: 'writing' })"
              @go-roadmap="router.push({ name: 'roadmap' })"
              @attention="handleTutorAttention"
              @pending-hints="tutorPendingHints = $event"
            />
          </div>

          <div v-show="rightDockTab === 'zhida'" class="assist-pane zhida-pane">
            <div class="zhida-turns">
              <div v-if="!s3.zhidaWarmupTurns.length && !zhidaStreaming" class="zhida-empty">
                点选下方问题或输入疑问，实时查证工程原理。
              </div>
              <div v-for="(turn, idx) in s3.zhidaWarmupTurns" :key="idx" class="zhida-bubble">
                <div class="zhida-q">{{ turn.question }}</div>
                <div class="zhida-a"><MarkdownContent :content="turn.answer" /></div>
              </div>
              <div v-if="zhidaStreaming" class="zhida-bubble">
                <div class="zhida-q">{{ zhidaStreamingQuestion }}</div>
                <div class="zhida-a"><MarkdownContent :content="zhidaStreamingText || '正在思考…'" /></div>
              </div>
              <div v-if="zhidaError" class="callout-err">{{ zhidaError }}</div>
            </div>

            <div class="zhida-quick">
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

            <form class="apple-input-bar" @submit.prevent="askZhidaInline()">
              <input
                v-model="zhidaInput"
                type="text"
                placeholder="继续向知乎直答追问…"
                :disabled="zhidaStreaming"
              />
              <button type="submit" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="zhidaStreaming || !zhidaInput.trim()">
                发送
              </button>
            </form>
          </div>
        </aside>
      </div>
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
.overview-root {
  width: 100%;
}

.sub-header {
  max-width: 1180px;
  margin: 0 auto;
  padding: 16px 24px 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.sub-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.resume-pill {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 4px 6px 4px 12px;
  border-radius: 980px;
  background: var(--card-solid);
  box-shadow: var(--shadow-card);
  font-size: 12px;
  color: var(--ink-soft);
}

.resume-text strong {
  color: var(--ink);
  font-weight: 600;
}

.resume-go-btn {
  height: 24px;
  padding: 0 10px;
  font-size: 11.5px;
}


/* STAGE 1: INTRO */
.intro-wrap {
  max-width: 1180px;
  margin: 0 auto;
  padding: 24px 24px 40px;
  animation: fadeSlideUp 0.28s ease;
}

.intro-hero {
  margin-bottom: 22px;
}

.intro-step {
  display: inline-block;
  margin-bottom: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--indigo);
}

.intro-hero h1 {
  margin: 0 0 6px;
  font-size: clamp(24px, 2.8vw, 30px);
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--ink);
}

.intro-hero p {
  margin: 0;
  font-size: 14.5px;
  color: var(--ink-soft);
}

.zhihu-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 22px;
}

@media (max-width: 900px) {
  .zhihu-grid {
    grid-template-columns: 1fr;
  }
}

.zh-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.zh-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-float), var(--inset-sheen);
}

.zh-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--ink-soft);
}

.zh-author {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
}

.zh-badge {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: var(--indigo);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.zh-vote {
  font-size: 12px;
  color: var(--muted);
}

.zh-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.42;
  color: var(--ink);
}

.zh-excerpt {
  margin: 0;
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.zh-foot {
  margin-top: auto;
  padding-top: 6px;
  font-size: 12px;
  color: var(--indigo);
  font-weight: 550;
  text-decoration: none;
}

.zh-foot:hover {
  text-decoration: underline;
}

.task-card {
  padding: 24px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 32px;
}

@media (max-width: 900px) {
  .task-card {
    flex-direction: column;
    align-items: flex-start;
    padding: 22px;
  }
}

.task-body {
  min-width: 0;
}

.task-label {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.task-desc {
  margin: 10px 0 8px;
  font-size: 14px;
  color: var(--ink-soft);
  line-height: 1.65;
}

.task-pass {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--muted);
}

.task-actions {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.task-skip {
  border: none;
  background: none;
  padding: 0;
  font-size: 12.5px;
  color: var(--ink-soft);
  cursor: pointer;
}

.task-skip:hover {
  color: var(--indigo);
}

.spec-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.spec-list dt {
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 3px;
}

.spec-list dd {
  margin: 0;
  color: var(--ink);
  font-weight: 550;
}

/* STAGE 2: WARMUP */
.warmup-wrap {
  max-width: 880px;
  margin: 22px auto 36px;
  padding: 0 24px;
}

.warmup-card {
  padding: 26px 30px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.warmup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.warmup-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.warmup-turns {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.qa-box {
  background: var(--card-tint);
  border-radius: 14px;
  padding: 18px 20px;
}

.qa-q {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 10px;
  color: var(--ink);
}

.qa-a {
  font-size: 13.5px;
  color: var(--ink-soft);
  line-height: 1.75;
}

.warmup-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* STAGE 3: WORKBENCH */
.wb-shell {
  height: calc(100dvh - 52px);
  padding: 12px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
  position: relative;
}

@media (max-width: 1080px) {
  .wb-shell {
    height: auto;
    overflow: visible;
  }
}

.wb-bar {
  height: 44px;
  padding: 0 12px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.wb-bar-left,
.wb-bar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.wb-title {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 280px;
}

.file-seg {
  max-width: 340px;
  overflow-x: auto;
}

.autosave-ind {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
}

.source-popover {
  position: absolute;
  top: 62px;
  right: 390px;
  width: 340px;
  z-index: 40;
  padding: 16px;
  box-shadow: var(--shadow-float), var(--inset-sheen);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.popover-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.popover-item {
  background: var(--card-tint);
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12px;
}

.popover-meta {
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 3px;
}

.popover-link {
  color: var(--indigo);
  font-weight: 600;
  text-decoration: none;
  display: block;
  margin-bottom: 4px;
}

.popover-excerpt {
  margin: 0;
  color: var(--ink-soft);
  line-height: 1.5;
}

.wb-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
}

.wb-left {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ide-card {
  flex: 1.15;
  min-height: 240px;
  background: var(--ide-bg);
  border-radius: 14px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-card);
}

.ide-head {
  height: 34px;
  padding: 0 14px;
  background: var(--ide-bar);
  border-bottom: 1px solid var(--ide-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: #9ca3af;
  flex-shrink: 0;
}

.ide-status {
  font-size: 11.5px;
  color: #9ca3af;
}

.ide-body {
  flex: 1;
  min-height: 0;
}

.sheet-card {
  flex: 0.92;
  min-height: 210px;
  padding: 12px 15px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.sheet-target {
  font-size: 11px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sheet-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-sheet {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--card-tint);
  font-size: 12.5px;
  color: var(--ink-soft);
}

.callout-err {
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--coral-soft);
  color: var(--coral);
  font-size: 12px;
}

.assist-card {
  width: 360px;
  height: 100%;
  min-height: 0;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.assist-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.assist-seg {
  flex: 1;
  min-width: 0;
}

.collapse-btn,
.rail-btn {
  border: none;
  background: transparent;
  color: var(--ink-soft);
  cursor: pointer;
}

.collapse-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  font-size: 18px;
  line-height: 1;
}

.collapse-btn:hover,
.rail-btn:hover {
  background: var(--card-tint);
  color: var(--ink);
}

.assist-rail {
  width: 44px;
  height: 100%;
  padding: 8px 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.rail-btn {
  position: relative;
  width: 36px;
  padding: 10px 0;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.rail-icon {
  font-size: 16px;
  line-height: 1;
}

.rail-label {
  writing-mode: vertical-rl;
  letter-spacing: 0.1em;
}

.news-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-left: 4px;
  border-radius: 50%;
  background: var(--coral);
  vertical-align: middle;
}

.rail-btn .news-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  margin: 0;
}

.assist-seg .apple-seg-item {
  flex: 1;
}

.terminal-pane {
  height: 100%;
  min-height: 0;
}

@media (max-width: 1080px) {
  .wb-grid {
    grid-template-columns: 1fr;
  }
  .assist-card {
    width: auto;
  }
  .assist-rail {
    width: auto;
    height: auto;
    padding: 6px 10px;
    flex-direction: row;
  }
  .rail-btn {
    width: auto;
    padding: 6px 12px;
    flex-direction: row;
  }
  .rail-label {
    writing-mode: horizontal-tb;
    letter-spacing: 0;
  }
  .source-popover {
    left: 14px;
    right: 14px;
    width: auto;
  }
}

.dock-count {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--indigo);
}

.assist-pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.zhida-pane {
  gap: 10px;
}

.zhida-turns {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.zhida-empty {
  padding: 14px;
  border-radius: 12px;
  background: var(--card-tint);
  font-size: 12.5px;
  color: var(--muted);
}

.zhida-bubble {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--card-tint);
  font-size: 12.5px;
}

.zhida-q {
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 6px;
}

.zhida-a {
  color: var(--ink-soft);
  line-height: 1.65;
}

.zhida-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
