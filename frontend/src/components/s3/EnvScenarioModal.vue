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
import StarBorder from '@/components/ui/StarBorder.vue'

const props = defineProps<{
  scenarios: ZhihuShowcaseScenario[]
  activeScenarioId: string
}>()

const emit = defineEmits<{
  (e: 'select', scenarioId: string): void
  (e: 'launched-dynamic', payload: DynamicSandboxLaunchResult): void
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const starBurstKey = ref(0)
const previewId = ref<string>(props.activeScenarioId || 'scenario-a-singleflight')
const activeTrack = ref<'all' | 'software' | 'ai' | 'embedded'>('all')
const phase = ref<'before' | 'after'>('before')

// Live Zhihu Search -> Dual-Track Sandbox state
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
  { key: 'auto', label: '自动识别' },
  { key: 'python', label: 'Python 3.10' },
  { key: 'cpp', label: 'C++17 (g++)' },
  { key: 'java', label: 'Java 17' },
  { key: 'c', label: 'C11 (gcc)' },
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
  { label: 'Python 哈希表装载因子与 O(1) 优化', dynamic: true },
  { label: '令牌桶限流突发毛刺', dynamic: true },
  { label: 'RTOS 优先级继承互斥量', dynamic: true },
  { label: '缓存击穿 Singleflight', dynamic: false },
]

const TRACK_TABS: Array<{ key: 'all' | 'software' | 'ai' | 'embedded'; label: string }> = [
  { key: 'all', label: '全部经典案例' },
  { key: 'software', label: '⚔️ 软件工程师' },
  { key: 'ai', label: '🤖 Agent 算法工程师' },
  { key: 'embedded', label: '🔧 嵌入式工程师' },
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
      badge: isAfter ? 'PASS · 验收通过' : 'FAIL · 故障复现',
      badgeTone: isAfter ? 'good' : 'bad',
      card1: {
        icon: '🗄',
        label: spec.card1Label,
        before: isAfter ? spec.failAfter : spec.failBefore,
        after: isAfter ? spec.passAfter : spec.failAfter,
        good: isAfter,
        sub: isAfter ? spec.passSub : spec.failSub,
      },
      card2: {
        icon: '⚡',
        label: spec.card2Label,
        before: isAfter ? spec.latFail : spec.latBefore,
        after: isAfter ? spec.latPass : spec.latFail,
        good: isAfter,
        sub: isAfter ? '满足工程验收红线' : '触发线上告警红线',
      },
      curve: {
        label: isAfter ? '优化后稳态曲线' : '优化前故障尖峰',
        points: isAfter ? [14, 24, 18, 16, 15, 14, 15, 13] : [20, 74, 92, 96, 90, 88, 94, 91],
        tone: isAfter ? 'good' : 'bad',
      },
    }
  }
  return {
    badge: isAfter ? 'PASS · 验收通过' : 'FAIL · 故障复现',
    badgeTone: isAfter ? 'good' : 'bad',
    card1: { icon: '🧪', label: 'Verifier 断言', before: 'FAIL', after: isAfter ? 'PASS' : 'FAIL', good: isAfter, sub: sc?.verifierTarget ?? '' },
    card2: { icon: '⚡', label: '系统指标', before: '异常', after: isAfter ? '稳态' : '毛刺', good: isAfter, sub: isAfter ? '验证达标' : '待修复' },
    curve: { label: '性能曲线', points: isAfter ? [15, 18, 14, 13, 14, 12] : [30, 80, 95, 92, 96, 90], tone: isAfter ? 'good' : 'bad' },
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
      searchError.value = '未检索到直接匹配的知乎帖子，可直接点击「⚡ 生成实战沙箱」由 AI 动态铸造微沙箱。'
    }
  } catch (err) {
    if (currentSeq !== searchSeq) return
    searchResults.value = []
    selectedUrls.value = []
    searchError.value = `知乎检索提示：${err instanceof Error ? err.message : '网络波动'}（可直接点击一键生成动态沙箱）`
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
  buildPhaseLabel.value = '正在连接知乎双轨沙箱铸造引擎...'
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
  starBurstKey.value += 1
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
    <StarBorder
      :key="starBurstKey"
      color="#2563eb"
      alt-color="#a855f7"
      :thickness="2.5"
      :radius="22"
      speed="3.8s"
      entry-burst
    >
      <div class="env-modal-content">
        <div class="env-head">
          <h3 id="env-modal-title">⚡ 实战沙箱入口：知乎实时搜题铸造 / {{ scenarios.length }} 大经典案例</h3>
          <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="close">✕ 关闭</button>
        </div>

    <!-- Live Zhihu Search -> Dual-Track Sandbox Generator -->
    <section class="zhihu-live-box">
      <div class="live-title-row">
        <strong>🔍 从知乎实时搜任意工程问题 → 多语言动态微沙箱</strong>
        <span class="live-hint">支持 Python 3.10 / C++17 (g++) / Java 17 (javac) / C11 (gcc) 真实编译与双阶段宿主机预检</span>
      </div>

      <div class="lang-picker-row">
        <span class="qt-label">目标语言：</span>
        <button
          v-for="lang in LANGUAGE_OPTIONS"
          :key="lang.key"
          type="button"
          class="s3-preset-chip qt-chip"
          :class="{ active: selectedLanguage === lang.key }"
          @click="selectedLanguage = lang.key"
        >
          {{ lang.label }}
        </button>
      </div>

      <div class="live-search-bar">
        <input
          v-model="searchQuery"
          type="text"
          class="live-input"
          placeholder="输入任意知乎技术问题，如：令牌桶限流突发毛刺、LRU 并发淘汰、重试风暴..."
          @keydown.enter.prevent="runZhihuSearch"
        />
        <button type="button" class="s3-btn s3-btn-sm" :disabled="searchingZhihu || !searchQuery.trim()" @click="runZhihuSearch">
          {{ searchingZhihu ? '检索中...' : '搜知乎热帖' }}
        </button>
        <button
          type="button"
          class="s3-btn s3-btn-primary s3-btn-sm"
          :disabled="buildingDynamic || !searchQuery.trim()"
          @click="launchFromZhihuSearch"
        >
          {{ buildingDynamic ? '铸造预检中...' : '⚡ 生成实战沙箱 →' }}
        </button>
      </div>

      <div class="quick-topics-row">
        <span class="qt-label">快速体验：</span>
        <button
          v-for="t in QUICK_TOPICS"
          :key="t.label"
          type="button"
          class="s3-preset-chip qt-chip"
          @click="pickQuickTopic(t)"
        >
          {{ t.dynamic ? '✨' : '⚡' }} {{ t.label }}
        </button>
        <label class="force-dyn-toggle">
          <input v-model="forceDynamic" type="checkbox" />
          <span>强制 AI 动态铸造新代码题</span>
        </label>
      </div>

      <div v-if="buildingDynamic" class="build-progress-box">
        <div class="bp-bar-head">
          <span>{{ buildPhaseLabel }}</span>
          <strong>{{ buildProgress }}%</strong>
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
              <span class="lr-author">{{ item.author || '知乎社区' }}</span>
            </div>
            <p class="lr-excerpt">{{ item.excerpt.slice(0, 110) }}...</p>
          </div>
        </label>
      </div>
    </section>

    <div class="divider-label">或直接切换 {{ scenarios.length }} 个预构建精调典型案例（&lt;150ms 零冷启动）</div>

    <div class="track-tabs">
      <button
        v-for="tab in TRACK_TABS"
        :key="tab.key"
        type="button"
        class="s3-preset-chip"
        :class="{ active: activeTrack === tab.key }"
        @click="activeTrack = tab.key; previewId = filteredScenarios[0]?.scenarioId ?? previewId"
      >
        {{ tab.label }}
      </button>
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
        {{ item.runeId ? `[${item.runeId}] ` : '' }}{{ item.domain }}
      </button>
    </div>

    <div v-if="selectedScenario" class="blueprint-box">
      <div class="bp-top">
        <strong>{{ selectedScenario.labTitle }}</strong>
        <span class="bp-env">预构建沙箱 · {{ selectedScenario.starterFilePath }}</span>
      </div>
      <p class="bp-essence">{{ selectedScenario.baguEssence }}</p>
      <div v-if="selectedScenario.articles[0]" class="bp-source">
        知乎真实出处：
        <a :href="selectedScenario.articles[0].url" target="_blank" rel="noopener noreferrer">
          《{{ selectedScenario.articles[0].title }}》 ↗
        </a>
        <span>（{{ selectedScenario.articles[0].author }}）</span>
      </div>
      <div class="bp-target">验收红线：<code>{{ selectedScenario.verifierTarget }}</code></div>
    </div>

    <div class="phase-row">
      <div class="phase-tabs">
        <button type="button" class="s3-preset-chip" :class="{ active: phase === 'before' }" @click="phase = 'before'">
          查看：优化前故障现场
        </button>
        <button type="button" class="s3-preset-chip" :class="{ active: phase === 'after' }" @click="phase = 'after'">
          查看：优化后通关状态
        </button>
      </div>
      <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="confirmSwitch">
        ⚡ 切换到该经典案例直接实测 →
      </button>
    </div>

        <BentoTelemetryPanel :payload="currentPreviewTelemetry" compact />
      </div>
    </StarBorder>
  </dialog>
</template>

<style scoped>
.env-modal {
  max-width: 860px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  overflow: visible;
}
.env-modal-content {
  padding: 22px 24px;
  max-height: 86vh;
  overflow-y: auto;
}
.env-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px; }
.env-head h3 { margin: 0; font-size: 17px; color: var(--ink); }

.zhihu-live-box {
  background: linear-gradient(180deg, rgba(244, 247, 255, 0.96) 0%, rgba(236, 242, 255, 0.94) 100%);
  border: 1px solid rgba(79, 70, 229, 0.24);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 15px;
  padding: 13px 15px;
  margin-bottom: 14px;
  box-shadow: 0 10px 22px -8px rgba(79, 70, 229, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95);
}
:root[data-theme="dark"] .zhihu-live-box {
  background: linear-gradient(180deg, rgba(28, 37, 70, 0.94) 0%, rgba(18, 25, 50, 0.98) 100%);
  border-color: rgba(129, 140, 248, 0.3);
  border-top-color: rgba(165, 180, 252, 0.44);
  box-shadow: 0 14px 28px -6px rgba(0, 0, 0, 0.54), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.live-title-row { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; font-size: 13px; color: var(--indigo-deep); }
.live-hint { font-size: 11.5px; color: var(--muted); }
.live-search-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.live-input { flex: 1; min-width: 240px; padding: 8px 12px; border-radius: 10px; border: 1px solid var(--border-strong); font-size: 12.8px; background: var(--card-solid); color: var(--ink); }
.live-input:focus { outline: none; border-color: var(--indigo); box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.16); }
.quick-topics-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; }
.qt-label { color: var(--muted); font-weight: 600; }
.qt-chip { font-size: 11px; padding: 3px 8px; }
.force-dyn-toggle { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--indigo-deep); cursor: pointer; font-weight: 600; }
.build-progress-box { margin-top: 10px; background: var(--card-tint); border-radius: 10px; padding: 9px 11px; border: 1px solid var(--border-soft); }
.bp-bar-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--indigo-deep); margin-bottom: 5px; }
.bp-bar-track { height: 7px; border-radius: 999px; background: rgba(79, 70, 229, 0.16); overflow: hidden; }
.bp-bar-fill { height: 100%; background: linear-gradient(90deg, #4f46e5, #059669); transition: width 0.25s ease; }
.live-error { margin: 8px 0 0; font-size: 11.5px; color: #b45309; }
:root[data-theme="dark"] .live-error { color: #fde68a; }
.live-results { display: grid; gap: 6px; margin-top: 9px; max-height: 165px; overflow-y: auto; }
.live-result-item { display: flex; align-items: flex-start; gap: 8px; padding: 7px 10px; background: var(--card-solid); border: 1px solid var(--border-soft); border-radius: 10px; cursor: pointer; font-size: 12px; color: var(--ink); }
.lr-body { flex: 1; min-width: 0; }
.lr-title { display: flex; justify-content: space-between; gap: 8px; color: var(--ink); }
.lr-author { font-size: 11px; color: var(--zhihu); white-space: nowrap; }
.lr-excerpt { margin: 3px 0 0; font-size: 11px; color: var(--muted); line-height: 1.4; }

.divider-label { font-size: 11.5px; font-weight: 700; color: var(--muted); margin: 4px 0 8px; }
.track-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; padding-bottom: 10px; border-bottom: 1px dashed var(--border-soft); }
.env-choices { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 12px; }
.blueprint-box {
  background: linear-gradient(180deg, #ffffff 0%, #f6f9ff 100%);
  border: 1px solid var(--border-soft);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 15px;
  padding: 14px 16px;
  margin-bottom: 12px;
  font-size: 12.8px;
  color: var(--ink);
  box-shadow: 0 10px 22px -8px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.94);
}
:root[data-theme="dark"] .blueprint-box {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.3);
  box-shadow: 0 12px 24px -6px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.12);
}
.bp-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 5px; flex-wrap: wrap; }
.bp-env { font-family: var(--mono); font-size: 11px; color: var(--indigo-deep); background: var(--indigo-soft); padding: 2px 8px; border-radius: 999px; }
.bp-essence { margin: 0 0 6px; color: var(--ink-soft); }
.bp-source { font-size: 12px; color: var(--muted); margin-bottom: 5px; }
.bp-source a { color: var(--zhihu); font-weight: 600; text-decoration: none; }
.bp-source a:hover { text-decoration: underline; }
.bp-target { font-size: 12px; color: var(--emerald-deep); }
.phase-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 12px; }
.phase-tabs { display: flex; gap: 7px; }
.lang-picker-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; }
</style>
