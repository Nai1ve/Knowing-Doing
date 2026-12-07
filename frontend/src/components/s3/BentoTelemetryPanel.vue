<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { S3AssertionItem } from '@/stores/s3Journey'

export interface BentoTelemetryPayload {
  badge: string
  badgeTone: 'good' | 'bad'
  card1: { icon: string; label: string; before: string; after: string; good: boolean; sub: string }
  card2: { icon: string; label: string; before: string; after: string; good: boolean; sub: string }
  curve: { label: string; points: number[]; tone: 'good' | 'bad' }
  breakdown?: { title: string; segments: Array<{ label: string; pct: number; tone: 'bad' | 'blue' | 'good' | 'orange' }> }
  spans?: Array<{ label: string; startMs: number; durationMs: number; tone: 'bad' | 'blue' | 'good' | 'orange'; tag: string }>
}

const props = withDefaults(
  defineProps<{
    payload: BentoTelemetryPayload
    assertions?: S3AssertionItem[]
    terminalLog?: string
    passedAll?: boolean
    completionTitle?: string
    completionDesc?: string
    compact?: boolean
    mode?: 'summary' | 'trace' | 'full'
    savingReflection?: boolean
    reflectionSaved?: boolean
  }>(),
  {
    assertions: () => [],
    terminalLog: '',
    passedAll: false,
    completionTitle: '',
    completionDesc: '',
    compact: false,
    mode: 'full',
    savingReflection: false,
    reflectionSaved: false,
  },
)

const emit = defineEmits<{
  (e: 'go-writing'): void
  (e: 'go-roadmap'): void
  (e: 'save-reflection', content: string): void
}>()

const reflectionText = ref('')
const QUICK_REFLECTIONS = [
  '亲手看到并发窗口期穿透复现，才真正理解根因',
  '边界清理与异常恢复逻辑最容易遗漏',
  '把实测前后数据写进复盘更有说服力',
]

function submitReflection(andGoWriting = false) {
  const val = reflectionText.value.trim()
  if (val) {
    emit('save-reflection', val)
    reflectionText.value = ''
  }
  if (andGoWriting) emit('go-writing')
}

const gradientId = useId()

const sparklinePaths = computed(() => {
  const pts = props.payload.curve.points.length ? props.payload.curve.points : [10, 20, 15]
  const w = 180
  const h = 42
  const px = 6
  const py = 5
  const coords = pts.map((v, idx) => [
    px + (idx / Math.max(1, pts.length - 1)) * (w - px * 2),
    h - py - (Math.min(100, Math.max(2, v)) / 100) * (h - py * 2),
  ])
  let line = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`
  for (let i = 1; i < coords.length; i++) {
    const [x0, y0] = coords[i - 1]
    const [x1, y1] = coords[i]
    const cx = ((x0 + x1) / 2).toFixed(1)
    line += ` C ${cx} ${y0.toFixed(1)}, ${cx} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`
  }
  const area = `${line} L ${coords[coords.length - 1][0].toFixed(1)} ${h - py} L ${coords[0][0].toFixed(1)} ${h - py} Z`
  return { line, area, w, h }
})

const maxSpanMs = computed(() =>
  Math.max(100, ...(props.payload.spans ?? []).map((s) => (s.startMs || 0) + (s.durationMs || 0))),
)

function spanStyle(startMs: number, durationMs: number, tone: 'bad' | 'blue' | 'good' | 'orange') {
  const l = Math.min(94, Math.max(0, (startMs / maxSpanMs.value) * 100))
  const w = Math.max(3, Math.min(100 - l, (durationMs / maxSpanMs.value) * 100))
  const bg = tone === 'bad' ? '#ff3b30' : tone === 'blue' ? '#0071e3' : tone === 'orange' ? '#ff9f0a' : '#28cd41'
  return { left: `${l.toFixed(1)}%`, width: `${w.toFixed(1)}%`, background: bg }
}
</script>

<template>
  <div class="bento-telemetry-root">
    <!-- Summary / Full Metrics + Assertions -->
    <template v-if="mode === 'summary' || mode === 'full'">
      <div class="bento-metrics-row">
        <div class="metric-bento-card">
          <div class="metric-label">{{ payload.card1.label }}</div>
          <div class="metric-big mono">
            <span>{{ payload.card1.before }}</span>
            <span class="metric-arrow">→</span>
            <span :class="payload.card1.good ? 'val-good' : 'val-bad'">{{ payload.card1.after }}</span>
          </div>
          <div class="metric-sub">{{ payload.card1.sub }}</div>
        </div>

        <div class="metric-bento-card">
          <div class="metric-label">{{ payload.card2.label }}</div>
          <div class="metric-big mono">
            <span>{{ payload.card2.before }}</span>
            <span class="metric-arrow">→</span>
            <span :class="payload.card2.good ? 'val-good' : 'val-bad'">{{ payload.card2.after }}</span>
          </div>
          <div class="metric-sub">{{ payload.card2.sub }}</div>
        </div>

        <div class="metric-bento-card">
          <div class="metric-label">{{ payload.curve.label }}</div>
          <svg
            class="sparkline-svg"
            :viewBox="`0 0 ${sparklinePaths.w} ${sparklinePaths.h}`"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  :stop-color="payload.curve.tone === 'bad' ? 'rgba(255,59,48,0.22)' : 'rgba(40,205,65,0.22)'"
                />
                <stop
                  offset="100%"
                  :stop-color="payload.curve.tone === 'bad' ? 'rgba(255,59,48,0.01)' : 'rgba(40,205,65,0.01)'"
                />
              </linearGradient>
            </defs>
            <path :d="sparklinePaths.area" :fill="`url(#${gradientId})`" />
            <path
              :d="sparklinePaths.line"
              fill="none"
              :stroke="payload.curve.tone === 'bad' ? '#ff3b30' : '#28cd41'"
              stroke-width="2.2"
              stroke-linecap="round"
            />
          </svg>
        </div>
      </div>

      <div v-if="assertions.length" class="assertions-list">
        <div v-for="(item, idx) in assertions" :key="idx" class="assertion-pill" :class="item.pass ? 'pass' : 'fail'">
          <span>{{ item.pass ? '✓' : '✕' }}</span>
          <span class="assertion-text">{{ item.label }}</span>
        </div>
      </div>

      <div v-if="!compact && passedAll" class="completion-banner">
        <div class="completion-top">
          <div>
            <strong class="completion-title">{{ completionTitle || '全部断言通过' }}</strong>
            <div v-if="completionDesc" class="completion-desc">{{ completionDesc }}</div>
          </div>
          <div class="completion-actions">
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="submitReflection(true)">
              生成复盘 →
            </button>
            <button type="button" class="s3-btn s3-btn-sm" @click="emit('go-roadmap')">
              查看技能树
            </button>
          </div>
        </div>

        <div class="reflection-box">
          <div class="reflection-chips">
            <button
              v-for="pill in QUICK_REFLECTIONS"
              :key="pill"
              type="button"
              class="s3-preset-chip"
              @click="reflectionText = pill"
            >
              {{ pill }}
            </button>
            <span v-if="reflectionSaved" class="apple-pill green">已收录</span>
          </div>
          <form class="apple-input-bar" @submit.prevent="submitReflection(false)">
            <input
              v-model="reflectionText"
              type="text"
              placeholder="记录一句本次实测的破局感悟（自动带入写作复盘）…"
              :disabled="savingReflection"
            />
            <button type="submit" class="s3-btn s3-btn-sm" :disabled="savingReflection || !reflectionText.trim()">
              {{ savingReflection ? '保存中…' : '保存感悟' }}
            </button>
          </form>
        </div>
      </div>
    </template>

    <!-- Trace / Full Breakdown + Waterfall + Raw Log -->
    <template v-if="mode === 'trace' || mode === 'full'">
      <div v-if="payload.breakdown || (payload.spans && payload.spans.length)" class="trace-panel">
        <template v-if="payload.breakdown?.segments.length">
          <div class="dist-bar">
            <div
              v-for="seg in payload.breakdown.segments"
              :key="seg.label"
              class="dist-seg"
              :class="`tone-${seg.tone}`"
              :style="{ width: `${seg.pct}%` }"
            />
          </div>
          <div class="dist-legend">
            <span v-for="seg in payload.breakdown.segments" :key="seg.label">
              <i class="legend-dot" :class="`tone-${seg.tone}`" />{{ seg.label }}
            </span>
          </div>
        </template>

        <div v-if="payload.spans?.length" class="trace-box">
          <div class="trace-axis mono">
            <span>0 ms</span>
            <span>请求链路瀑布图</span>
            <span>{{ maxSpanMs }} ms</span>
          </div>
          <div v-for="sp in payload.spans" :key="sp.label" class="trace-row">
            <span class="trace-label">{{ sp.label }}</span>
            <div class="trace-lane">
              <span class="trace-span" :style="spanStyle(sp.startMs, sp.durationMs, sp.tone)" />
            </div>
            <span class="trace-time mono">{{ sp.tag }}</span>
          </div>
        </div>
      </div>

      <pre v-if="!compact && terminalLog && mode === 'trace'" class="terminal-log">{{ terminalLog }}</pre>
    </template>
  </div>
</template>

<style scoped>
.bento-telemetry-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bento-metrics-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 780px) {
  .bento-metrics-row {
    grid-template-columns: 1fr;
  }
}

.metric-bento-card {
  background: var(--card-tint);
  border-radius: 12px;
  padding: 10px 13px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 80px;
}

.metric-label {
  font-size: 11.5px;
  font-weight: 550;
  color: var(--muted);
  margin-bottom: 4px;
}

.metric-big {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 5px;
}

.metric-arrow {
  color: var(--muted);
  font-size: 13px;
}

.val-good {
  color: var(--emerald-deep);
}

.val-bad {
  color: var(--coral);
}

.metric-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted);
}

.sparkline-svg {
  width: 100%;
  height: 36px;
  display: block;
}

.assertions-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

@media (max-width: 680px) {
  .assertions-list {
    grid-template-columns: 1fr;
  }
}

.assertion-pill {
  border-radius: 9px;
  padding: 6px 10px;
  background: var(--card-tint);
  font-size: 11.5px;
  font-weight: 550;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-soft);
}

.assertion-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assertion-pill.pass {
  background: var(--emerald-soft);
  color: var(--emerald-deep);
}

.assertion-pill.fail {
  background: var(--coral-soft);
  color: var(--coral);
}

.completion-banner {
  background: var(--emerald-soft);
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.completion-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.completion-title {
  font-size: 13px;
  color: var(--emerald-deep);
}

.completion-desc {
  font-size: 12px;
  color: var(--ink-soft);
  margin-top: 2px;
}

.completion-actions {
  display: flex;
  gap: 7px;
}

.reflection-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.reflection-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.trace-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dist-bar {
  height: 8px;
  border-radius: 980px;
  overflow: hidden;
  display: flex;
  background: var(--card-tint);
}

.dist-seg.tone-bad { background: var(--coral); }
.dist-seg.tone-blue { background: var(--indigo); }
.dist-seg.tone-good { background: var(--emerald); }
.dist-seg.tone-orange { background: var(--amber); }

.dist-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 11.5px;
  color: var(--ink-soft);
}

.legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-right: 5px;
}
.legend-dot.tone-bad { background: var(--coral); }
.legend-dot.tone-blue { background: var(--indigo); }
.legend-dot.tone-good { background: var(--emerald); }
.legend-dot.tone-orange { background: var(--amber); }

.trace-box {
  background: var(--card-tint);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.trace-axis {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--muted);
}

.trace-row {
  display: grid;
  grid-template-columns: 150px 1fr 90px;
  gap: 10px;
  align-items: center;
  font-size: 11.5px;
}

.trace-label {
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trace-lane {
  position: relative;
  height: 8px;
  border-radius: 980px;
  background: var(--card-hover);
  overflow: hidden;
}

.trace-span {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 980px;
}

.trace-time {
  text-align: right;
  font-size: 11px;
  color: var(--muted);
}

.terminal-log {
  margin: 0;
  background: var(--ide-bg);
  color: #d1d5db;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.5;
  padding: 10px 12px;
  border-radius: 10px;
  max-height: 120px;
  overflow: auto;
  white-space: pre-wrap;
}
</style>
