<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ZhihuShowcaseScenario } from '@/api/zhihuService'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from './BentoTelemetryPanel.vue'

const props = defineProps<{
  scenarios: ZhihuShowcaseScenario[]
  activeScenarioId: string
}>()

const emit = defineEmits<{
  (e: 'select', scenarioId: string): void
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const previewId = ref<string>(props.activeScenarioId || 'scenario-a-singleflight')
const activeTrack = ref<'all' | 'base' | 'software' | 'ai' | 'embedded'>('all')
const phase = ref<'before' | 'after'>('before')

const TRACK_TABS: Array<{ key: 'all' | 'base' | 'software' | 'ai' | 'embedded'; label: string }> = [
  { key: 'all', label: '全部经典案例' },
  { key: 'base', label: '🎓 计算机基石' },
  { key: 'software', label: '⚔️ 软件工程师' },
  { key: 'ai', label: '🤖 AI 工程师' },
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

function open() {
  previewId.value = props.activeScenarioId || props.scenarios[0]?.scenarioId || 'scenario-a-singleflight'
  activeTrack.value = 'all'
  phase.value = 'before'
  const el = dialogRef.value
  if (!el) return
  if (typeof el.showModal === 'function') {
    if (!el.open) el.showModal()
  } else {
    el.setAttribute('open', '')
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
      <h3 id="env-modal-title">✨ 切换精选预构建实战案例（{{ scenarios.length }} 个经典场景）</h3>
      <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="close">✕ 关闭</button>
    </div>

    <p class="env-desc">
      以下 <strong>{{ scenarios.length }} 个典型工程案例</strong>均已预构建轻量化沙箱（&lt;150ms 即点即跑，零冷启动；高配主机可无缝切换 Docker 容器隔离），覆盖计算机基石与软件 / AI / 嵌入式三大转职流派。
    </p>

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
  </dialog>
</template>

<style scoped>
.env-modal { max-width: 820px; }
.env-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
.env-head h3 { margin: 0; font-size: 17px; color: var(--ink); }
.env-desc { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }
.track-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; padding-bottom: 10px; border-bottom: 1px dashed var(--border-soft); }
.env-choices { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 12px; }
.blueprint-box { background: #fff; border: 1px solid var(--border-soft); border-radius: 14px; padding: 13px 15px; margin-bottom: 12px; font-size: 12.5px; }
.bp-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 5px; flex-wrap: wrap; }
.bp-env { font-family: var(--mono); font-size: 11px; color: var(--indigo-deep); background: var(--indigo-soft); padding: 2px 8px; border-radius: 999px; }
.bp-essence { margin: 0 0 6px; color: var(--ink-soft); }
.bp-source { font-size: 12px; color: var(--muted); margin-bottom: 5px; }
.bp-source a { color: var(--zhihu); font-weight: 600; text-decoration: none; }
.bp-source a:hover { text-decoration: underline; }
.bp-target { font-size: 12px; color: var(--emerald-deep); }
.phase-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 12px; }
.phase-tabs { display: flex; gap: 7px; }
</style>
