<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  searchZhihuSources,
  streamLaunchZhihuDynamicSandbox,
  type DynamicSandboxLaunchResult,
  type ZhihuSearchItem,
  type ZhihuShowcaseScenario,
} from '@/api/zhihuService'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from './BentoTelemetryPanel.vue'

const props = defineProps<{
  scenarios: ZhihuShowcaseScenario[]
  activeScenarioId: string
}>()

const emit = defineEmits<{
  (e: 'select', scenarioId: string): void
  (e: 'launched-dynamic', payload: DynamicSandboxLaunchResult): void
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const previewId = ref<string>(props.activeScenarioId || 'scenario-a-singleflight')
const activeTrack = ref<'all' | 'software' | 'ai' | 'embedded'>('all')
const phase = ref<'before' | 'after'>('before')

const searchQuery = ref('')
const lastSearchedQuery = ref('')
const searchingZhihu = ref(false)
const searchError = ref<string | null>(null)
const searchResults = ref<ZhihuSearchItem[]>([])
const selectedUrls = ref<string[]>([])
const selectedLanguage = ref<'auto' | 'python' | 'cpp' | 'c' | 'java'>('auto')
const forceDynamic = ref(false)
const requestedJobTrack = ref<'base' | 'software' | 'ai' | 'embedded' | undefined>(undefined)
const requestedRuneId = ref<string | undefined>(undefined)
const buildingDynamic = ref(false)
const buildPhaseLabel = ref('')
const buildProgress = ref(0)
let searchSeq = 0

const LANGUAGE_OPTIONS: Array<{ key: 'auto' | 'python' | 'cpp' | 'c' | 'java'; label: string }> = [
  { key: 'auto', label: '自动' },
  { key: 'python', label: 'Python 3.10' },
  { key: 'cpp', label: 'C++17' },
  { key: 'java', label: 'Java 17' },
  { key: 'c', label: 'C11' },
]

watch(searchQuery, (nextVal) => {
  const trimmed = nextVal.trim()
  if (trimmed !== lastSearchedQuery.value) {
    searchResults.value = []
    selectedUrls.value = []
    searchError.value = null
  }
})

const QUICK_TOPICS = [
  { label: 'ReAct Agent 规划死循环熔断', dynamic: true },
  { label: 'Python 哈希表 O(1) 优化', dynamic: true },
  { label: '令牌桶限流突发毛刺', dynamic: true },
  { label: 'RTOS 优先级继承互斥量', dynamic: true },
  { label: '缓存击穿 Singleflight', dynamic: false },
]

const TRACK_TABS: Array<{ key: 'all' | 'software' | 'ai' | 'embedded'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'software', label: '软件工程' },
  { key: 'ai', label: 'Agent 算法' },
  { key: 'embedded', label: '嵌入式' },
]

const filteredScenarios = computed(() =>
  activeTrack.value === 'all'
    ? props.scenarios
    : props.scenarios.filter((s) => (s.jobTrack ?? 'software') === activeTrack.value),
)

const selectedScenario = computed(
  () =>
    filteredScenarios.value.find((s) => s.scenarioId === previewId.value) ??
    filteredScenarios.value[0] ??
    props.scenarios[0] ??
    null,
)

const currentPreviewTelemetry = computed<BentoTelemetryPayload>(() => {
  const sc = selectedScenario.value
  const spec = sc?.telemetrySpec
  const isAfter = phase.value === 'after'
  if (spec) {
    return {
      badge: isAfter ? '通过' : '故障复现',
      badgeTone: isAfter ? 'good' : 'bad',
      card1: {
        icon: '',
        label: spec.card1Label,
        before: isAfter ? spec.failAfter : spec.failBefore,
        after: isAfter ? spec.passAfter : spec.failAfter,
        good: isAfter,
        sub: isAfter ? spec.passSub : spec.failSub,
      },
      card2: {
        icon: '',
        label: spec.card2Label,
        before: isAfter ? spec.latFail : spec.latBefore,
        after: isAfter ? spec.latPass : spec.latFail,
        good: isAfter,
        sub: isAfter ? '达到验收标准' : '触发性能告警',
      },
      curve: {
        label: isAfter ? '优化后延迟' : '故障尖峰',
        points: isAfter ? [14, 24, 18, 16, 15, 14, 15, 13] : [20, 74, 92, 96, 90, 88, 94, 91],
        tone: isAfter ? 'good' : 'bad',
      },
    }
  }
  return {
    badge: isAfter ? '通过' : '故障复现',
    badgeTone: isAfter ? 'good' : 'bad',
    card1: { icon: '', label: '断言状态', before: 'FAIL', after: isAfter ? 'PASS' : 'FAIL', good: isAfter, sub: sc?.verifierTarget ?? '' },
    card2: { icon: '', label: '系统指标', before: '异常', after: isAfter ? '稳态' : '毛刺', good: isAfter, sub: isAfter ? '验证达标' : '待修复' },
    curve: { label: '性能走势', points: isAfter ? [15, 18, 14, 13, 14, 12] : [30, 80, 95, 92, 96, 90], tone: isAfter ? 'good' : 'bad' },
  }
})

async function runZhihuSearch() {
  const q = searchQuery.value.trim()
  if (!q) return
  const currentSeq = ++searchSeq
  searchingZhihu.value = true
  searchError.value = null
  searchResults.value = []
  selectedUrls.value = []
  try {
    const res = await searchZhihuSources(q, 'zhihu', 5)
    if (currentSeq !== searchSeq || searchQuery.value.trim() !== q) return
    lastSearchedQuery.value = q
    searchResults.value = res.items ?? []
    selectedUrls.value = searchResults.value.slice(0, 2).map((item) => item.url)
    if (searchResults.value.length === 0) {
      searchError.value = '未检索到直接匹配的知乎帖子，可直接点击「生成沙箱」实时构建。'
    }
  } catch (err) {
    if (currentSeq !== searchSeq) return
    searchResults.value = []
    selectedUrls.value = []
    searchError.value = `检索提示：${err instanceof Error ? err.message : '网络波动'}（可直接点击生成沙箱）`
  } finally {
    if (currentSeq === searchSeq) {
      searchingZhihu.value = false
    }
  }
}

function toggleSelectUrl(url: string) {
  if (selectedUrls.value.includes(url)) {
    selectedUrls.value = selectedUrls.value.filter((u) => u !== url)
  } else {
    selectedUrls.value = [...selectedUrls.value, url].slice(0, 3)
  }
}

function pickQuickTopic(topic: { label: string; dynamic: boolean }) {
  searchQuery.value = topic.label
  forceDynamic.value = topic.dynamic
  requestedJobTrack.value = undefined
  requestedRuneId.value = undefined
  void runZhihuSearch()
}

async function launchFromZhihuSearch() {
  const q = searchQuery.value.trim()
  if (!q || buildingDynamic.value) return
  buildingDynamic.value = true
  searchError.value = null
  buildPhaseLabel.value = '正在准备沙箱环境…'
  buildProgress.value = 12
  try {
    const chosenArticles =
      lastSearchedQuery.value === q
        ? searchResults.value
            .filter((item) => selectedUrls.value.includes(item.url))
            .map((item) => ({
              id: item.externalId,
              title: item.title,
              author: item.author,
              url: item.url,
              excerpt: item.excerpt,
            }))
        : []

    const result = await streamLaunchZhihuDynamicSandbox(
      {
        query: q,
        articles: chosenArticles.length ? chosenArticles : undefined,
        forceDynamic: forceDynamic.value || selectedLanguage.value !== 'auto',
        language: selectedLanguage.value,
        jobTrack: requestedJobTrack.value,
        runeId: requestedRuneId.value,
      },
      {
        onPhase: (p) => {
          buildPhaseLabel.value = p.label
          buildProgress.value = Math.min(98, Math.round((p.progress || 0.5) * 100))
        },
      },
    )
    buildProgress.value = 100
    emit('launched-dynamic', result)
    close()
  } catch (err) {
    searchError.value = err instanceof Error ? err.message : '动态沙箱构建失败，请重试'
  } finally {
    buildingDynamic.value = false
  }
}

function open(opts?: {
  dynamicTopic?: string
  jobTrack?: 'base' | 'software' | 'ai' | 'embedded'
  runeId?: string
}) {
  previewId.value = props.activeScenarioId || props.scenarios[0]?.scenarioId || 'scenario-a-singleflight'
  activeTrack.value = 'all'
  phase.value = 'before'
  searchError.value = null
  if (opts?.dynamicTopic) {
    searchQuery.value = opts.dynamicTopic
    forceDynamic.value = true
    requestedJobTrack.value = opts.jobTrack
    requestedRuneId.value = opts.runeId
  } else {
    requestedJobTrack.value = undefined
    requestedRuneId.value = undefined
  }
  const el = dialogRef.value
  if (!el) return
  if (typeof el.showModal === 'function') {
    if (!el.open) el.showModal()
  } else {
    el.setAttribute('open', '')
  }
  if (opts?.dynamicTopic) {
    void runZhihuSearch()
  }
}

function close() {
  const el = dialogRef.value
  if (!el) return
  if (typeof el.close === 'function') el.close()
  else el.removeAttribute('open')
}

function handleBackdropFallback(event: MouseEvent) {
  const dialog = dialogRef.value
  if (!dialog || event.target !== dialog) return
  const rect = dialog.getBoundingClientRect()
  const inside =
    rect.top <= event.clientY &&
    event.clientY <= rect.top + rect.height &&
    rect.left <= event.clientX &&
    event.clientX <= rect.left + rect.width
  if (!inside) close()
}

function confirmSwitch() {
  if (!selectedScenario.value) return
  emit('select', selectedScenario.value.scenarioId)
  close()
}

onMounted(() => {
  const dialog = dialogRef.value
  if (dialog && !('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', handleBackdropFallback)
  }
})

onBeforeUnmount(() => {
  const dialog = dialogRef.value
  if (dialog) dialog.removeEventListener('click', handleBackdropFallback)
})

defineExpose({ open, close })
</script>

<template>
  <dialog ref="dialogRef" v-bind="{ closedby: 'any' }" class="s3-dialog env-modal" aria-labelledby="env-modal-title">
    <div class="env-head">
      <h3 id="env-modal-title">切换场景或搜索知乎真题</h3>
      <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="close">关闭</button>
    </div>

    <section class="zhihu-live-box">
      <div class="apple-input-bar search-bar">
        <input
          v-model="searchQuery"
          type="text"
          placeholder="输入任意技术问题，实时生成可运行沙箱（如：Spring IoC、Java 锁升级）…"
          @keydown.enter.prevent="runZhihuSearch"
        />
        <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" :disabled="searchingZhihu || !searchQuery.trim()" @click="runZhihuSearch">
          {{ searchingZhihu ? '检索中…' : '搜知乎' }}
        </button>
        <button
          type="button"
          class="s3-btn s3-btn-primary s3-btn-sm"
          :disabled="buildingDynamic || !searchQuery.trim()"
          @click="launchFromZhihuSearch"
        >
          {{ buildingDynamic ? '构建中…' : '生成沙箱' }}
        </button>
      </div>

      <div class="lang-row">
        <div class="apple-seg">
          <button
            v-for="lang in LANGUAGE_OPTIONS"
            :key="lang.key"
            type="button"
            class="apple-seg-item"
            :class="{ active: selectedLanguage === lang.key }"
            @click="selectedLanguage = lang.key"
          >
            {{ lang.label }}
          </button>
        </div>
        <label class="force-dyn-toggle">
          <input v-model="forceDynamic" type="checkbox" />
          <span>动态生成新题</span>
        </label>
      </div>

      <div class="quick-topics-row">
        <button
          v-for="t in QUICK_TOPICS"
          :key="t.label"
          type="button"
          class="s3-preset-chip"
          @click="pickQuickTopic(t)"
        >
          {{ t.label }}
        </button>
      </div>

      <div v-if="buildingDynamic" class="build-progress-box">
        <div class="bp-bar-head">
          <span>{{ buildPhaseLabel }}</span>
          <strong class="mono">{{ buildProgress }}%</strong>
        </div>
        <div class="bp-bar-track">
          <div class="bp-bar-fill" :style="{ width: `${buildProgress}%` }"></div>
        </div>
      </div>

      <p v-if="searchError" class="live-error">{{ searchError }}</p>

      <div v-if="searchResults.length" class="live-results">
        <label v-for="item in searchResults" :key="item.url" class="live-result-item">
          <input type="checkbox" :checked="selectedUrls.includes(item.url)" @change="toggleSelectUrl(item.url)" />
          <div class="lr-body">
            <div class="lr-title">
              <strong>{{ item.title }}</strong>
              <span class="lr-author">{{ item.author || '知乎专栏' }}</span>
            </div>
            <p class="lr-excerpt">{{ item.excerpt.slice(0, 100) }}…</p>
          </div>
        </label>
      </div>
    </section>

    <div class="presets-head">
      <span class="presets-label">预置经典案例 ({{ scenarios.length }})</span>
      <div class="apple-seg">
        <button
          v-for="tab in TRACK_TABS"
          :key="tab.key"
          type="button"
          class="apple-seg-item"
          :class="{ active: activeTrack === tab.key }"
          @click="activeTrack = tab.key; previewId = filteredScenarios[0]?.scenarioId ?? previewId"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div class="env-choices">
      <button
        v-for="item in filteredScenarios"
        :key="item.scenarioId"
        type="button"
        class="s3-preset-chip"
        :class="{ active: selectedScenario?.scenarioId === item.scenarioId }"
        @click="previewId = item.scenarioId; phase = 'before'"
      >
        {{ item.domain }}
      </button>
    </div>

    <div v-if="selectedScenario" class="blueprint-box">
      <div class="bp-top">
        <strong>{{ selectedScenario.labTitle }}</strong>
        <span class="apple-pill blue mono">{{ selectedScenario.starterFilePath }}</span>
      </div>
      <p class="bp-essence">{{ selectedScenario.baguEssence }}</p>
      <div class="bp-target">验收标准：<code>{{ selectedScenario.verifierTarget }}</code></div>
    </div>

    <div class="phase-row">
      <div class="apple-seg">
        <button type="button" class="apple-seg-item" :class="{ active: phase === 'before' }" @click="phase = 'before'">
          优化前
        </button>
        <button type="button" class="apple-seg-item" :class="{ active: phase === 'after' }" @click="phase = 'after'">
          优化后
        </button>
      </div>
      <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="confirmSwitch">
        切换至此场景
      </button>
    </div>

    <BentoTelemetryPanel :payload="currentPreviewTelemetry" compact mode="summary" />
  </dialog>
</template>

<style scoped>
.env-modal {
  max-width: 800px;
}

.env-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
}

.env-head h3 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 650;
  color: var(--ink);
}

.zhihu-live-box {
  background: var(--card-tint);
  border-radius: 14px;
  padding: 14px;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.search-bar {
  background: var(--card-solid);
}

.lang-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.force-dyn-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-soft);
  cursor: pointer;
}

.quick-topics-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.build-progress-box {
  background: var(--card-solid);
  border-radius: 10px;
  padding: 10px 12px;
}

.bp-bar-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--ink);
  margin-bottom: 6px;
}

.bp-bar-track {
  height: 6px;
  border-radius: 980px;
  background: var(--card-tint);
  overflow: hidden;
}

.bp-bar-fill {
  height: 100%;
  background: var(--indigo);
  transition: width 0.25s ease;
}

.live-error {
  margin: 0;
  font-size: 12px;
  color: var(--amber-deep);
}

.live-results {
  display: grid;
  gap: 7px;
  max-height: 155px;
  overflow-y: auto;
}

.live-result-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  background: var(--card-solid);
  border-radius: 10px;
  cursor: pointer;
  font-size: 12px;
  color: var(--ink);
}

.lr-body { flex: 1; min-width: 0; }
.lr-title { display: flex; justify-content: space-between; gap: 8px; }
.lr-author { font-size: 11px; color: var(--indigo); white-space: nowrap; }
.lr-excerpt { margin: 3px 0 0; font-size: 11.5px; color: var(--muted); }

.presets-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.presets-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted);
}

.env-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.blueprint-box {
  background: var(--card-tint);
  border-radius: 12px;
  padding: 13px 15px;
  margin-bottom: 12px;
  font-size: 12.5px;
}

.bp-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
  flex-wrap: wrap;
}

.bp-essence {
  margin: 0 0 6px;
  color: var(--ink-soft);
}

.bp-target {
  font-size: 12px;
  color: var(--muted);
}

.phase-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
</style>
