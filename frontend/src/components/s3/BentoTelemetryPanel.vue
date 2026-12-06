<script setup lang="ts">
import { computed, useId } from 'vue'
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
  }>(),
  {
    assertions: () => [],
    terminalLog: '',
    passedAll: false,
    completionTitle: '',
    completionDesc: '',
    compact: false,
  },
)

const emit = defineEmits<{
  (e: 'go-writing'): void
  (e: 'go-roadmap'): void
}>()

const gradientId = useId()

const sparklinePaths = computed(() => {
  const pts = props.payload.curve.points.length ? props.payload.curve.points : [10, 20, 15]
  const w = 180
  const h = 54
  const px = 18
  const py = 6
  const coords = pts.map((v, idx) => [
    px + (idx / Math.max(1, pts.length - 1)) * (w - px - 4),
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
  return { line, area, w, h, px, py }
})

const maxSpanMs = computed(() =>
  Math.max(100, ...(props.payload.spans ?? []).map((s) => (s.startMs || 0) + (s.durationMs || 0))),
)

function spanStyle(startMs: number, durationMs: number, tone: 'bad' | 'blue' | 'good' | 'orange') {
  const l = Math.min(94, Math.max(0, (startMs / maxSpanMs.value) * 100))
  const w = Math.max(3, Math.min(100 - l, (durationMs / maxSpanMs.value) * 100))
  const bg = tone === 'bad' ? '#ef4444' : tone === 'blue' ? '#5a6dff' : tone === 'orange' ? '#f59e0b' : '#10b981'
  return { left: `${l.toFixed(1)}%`, width: `${w.toFixed(1)}%`, background: bg }
}
</script>

<template>
  <div class="bento-telemetry-root">
    <div class="bento-metrics-row">
      <div class="metric-bento-card">
        <div class="metric-label"><span>{{ payload.card1.icon }}</span><span>{{ payload.card1.label }}</span></div>
        <div class="metric-big">
          <span>{{ payload.card1.before }}</span>
          <span class="metric-arrow">→</span>
          <span :class="payload.card1.good ? 'val-good' : 'val-bad'">{{ payload.card1.after }}</span>
        </div>
        <div class="metric-sub">{{ payload.card1.sub }}</div>
      </div>

      <div class="metric-bento-card">
        <div class="metric-label"><span>{{ payload.card2.icon }}</span><span>{{ payload.card2.label }}</span></div>
        <div class="metric-big">
          <span>{{ payload.card2.before }}</span>
          <span class="metric-arrow">→</span>
          <span :class="payload.card2.good ? 'val-good' : 'val-bad'">{{ payload.card2.after }}</span>
        </div>
        <div class="metric-sub">{{ payload.card2.sub }}</div>
      </div>

      <div class="metric-bento-card">
        <div class="metric-label"><span>📈</span><span>{{ payload.curve.label }}</span></div>
        <svg
          class="sparkline-svg"
          :viewBox="`0 0 ${sparklinePaths.w} ${sparklinePaths.h + 12}`"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                :stop-color="payload.curve.tone === 'bad' ? 'rgba(239,68,68,0.32)' : 'rgba(98,116,255,0.34)'"
              />
              <stop
                offset="100%"
                :stop-color="payload.curve.tone === 'bad' ? 'rgba(239,68,68,0.02)' : 'rgba(139,92,246,0.03)'"
              />
            </linearGradient>
          </defs>
          <line :x1="sparklinePaths.px" :y1="sparklinePaths.py" :x2="sparklinePaths.w - 4" :y2="sparklinePaths.py" stroke="#e2e6f5" stroke-dasharray="2 2" />
          <line :x1="sparklinePaths.px" :y1="sparklinePaths.h / 2" :x2="sparklinePaths.w - 4" :y2="sparklinePaths.h / 2" stroke="#e2e6f5" stroke-dasharray="2 2" />
          <line :x1="sparklinePaths.px" :y1="sparklinePaths.h - sparklinePaths.py" :x2="sparklinePaths.w - 4" :y2="sparklinePaths.h - sparklinePaths.py" stroke="#d5dcf2" />
          <path :d="sparklinePaths.area" :fill="`url(#${gradientId})`" />
          <path
            :d="sparklinePaths.line"
            fill="none"
            :stroke="payload.curve.tone === 'bad' ? '#ef4444' : '#5a6dff'"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
      </div>
    </div>

    <div v-if="assertions.length" class="assertions-list">
      <div v-for="(item, idx) in assertions" :key="idx" class="assertion-pill" :class="item.pass ? 'pass' : 'fail'">
        <span>{{ item.pass ? '✓' : '✕' }}</span>
        <span>{{ item.label }}</span>
      </div>
    </div>

    <details v-if="payload.breakdown || (payload.spans && payload.spans.length)" class="deep-telemetry-details">
      <summary>
        <span>展开深度遥测（请求构成比例 + OpenTelemetry Span 瀑布图）</span>
        <span class="mono-caret">▾</span>
      </summary>
      <div class="deep-body">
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
          <div class="trace-axis">
            <span>0 ms</span>
            <span>采样执行链路 (OTel Span)</span>
            <span>{{ maxSpanMs }} ms</span>
          </div>
          <div v-for="sp in payload.spans" :key="sp.label" class="trace-row">
            <span class="trace-label">{{ sp.label }}</span>
            <div class="trace-lane">
              <span class="trace-span" :style="spanStyle(sp.startMs, sp.durationMs, sp.tone)" />
            </div>
            <span class="trace-time">{{ sp.tag }}</span>
          </div>
        </div>
      </div>
    </details>

    <details v-if="!compact && terminalLog" class="deep-telemetry-details" :open="!passedAll">
      <summary>
        <span>查看真实沙箱终端输出 (pytest)</span>
        <span class="mono-caret">▾</span>
      </summary>
      <pre class="terminal-log">{{ terminalLog }}</pre>
    </details>

    <div v-if="!compact && passedAll" class="completion-banner">
      <div>
        <strong class="completion-title">{{ completionTitle || '🎉 Verifier 断言全部通过！' }}</strong>
        <div class="completion-desc">{{ completionDesc }}</div>
      </div>
      <div class="completion-actions">
        <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" @click="emit('go-writing')">
          去生成实测复盘回馈知乎 →
        </button>
        <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="emit('go-roadmap')">
          查看已点亮的职业技能树 →
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bento-metrics-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 13px;
}

@media (max-width: 820px) {
  .bento-metrics-row {
    grid-template-columns: 1fr;
  }
}

.metric-bento-card {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 112px;
}

.metric-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  margin-bottom: 6px;
}

.metric-big {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: -0.4px;
  color: var(--ink);
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 5px;
}

.metric-arrow {
  color: var(--muted);
  font-weight: 600;
  font-size: 16px;
}

.val-good {
  color: var(--emerald-deep);
}

.val-bad {
  color: var(--coral);
}

.metric-sub {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
}

.sparkline-svg {
  width: 100%;
  height: 68px;
  display: block;
}

.assertions-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 11px;
}

@media (max-width: 680px) {
  .assertions-list {
    grid-template-columns: 1fr;
  }
}

.assertion-pill {
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  padding: 7px 10px;
  background: #fff;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-soft);
}

.assertion-pill.pass {
  background: var(--emerald-soft);
  border-color: #a7f3d0;
  color: #065f46;
  font-weight: 500;
}

.assertion-pill.fail {
  background: var(--coral-soft);
  border-color: #fecaca;
  color: #991b1b;
}

.deep-telemetry-details {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: #fff;
  padding: 8px 12px;
  margin-bottom: 10px;
}

.deep-telemetry-details summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  color: var(--indigo-deep);
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.deep-telemetry-details summary::-webkit-details-marker {
  display: none;
}

.mono-caret {
  font-family: var(--mono);
  font-size: 11px;
}

.deep-body {
  margin-top: 8px;
}

.dist-bar {
  height: 12px;
  border-radius: 999px;
  overflow: hidden;
  display: flex;
  background: var(--canvas);
  margin: 8px 0 6px;
}

.dist-seg {
  height: 100%;
}

.tone-bad {
  background: var(--coral);
}

.tone-blue {
  background: var(--indigo);
}

.tone-good {
  background: var(--emerald);
}

.tone-orange {
  background: var(--amber);
}

.dist-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 11.5px;
  color: var(--ink-soft);
  margin-bottom: 10px;
}

.legend-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
  margin-right: 4px;
}

.trace-box {
  background: var(--ide-bg);
  color: #dce3f5;
  border-radius: 10px;
  padding: 10px 12px;
  font-family: var(--mono);
  font-size: 11px;
}

.trace-axis {
  display: flex;
  justify-content: space-between;
  color: #8a96bd;
  border-bottom: 1px solid var(--ide-border);
  padding-bottom: 5px;
  margin-bottom: 7px;
  font-size: 10px;
}

.trace-row {
  display: grid;
  grid-template-columns: 145px 1fr 82px;
  align-items: center;
  gap: 8px;
  margin-bottom: 5px;
}

.trace-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trace-lane {
  position: relative;
  height: 12px;
  background: #232a45;
  border-radius: 4px;
  overflow: hidden;
}

.trace-span {
  position: absolute;
  top: 2px;
  height: 8px;
  border-radius: 3px;
}

.trace-time {
  text-align: right;
  color: #9fb0db;
}

.terminal-log {
  margin: 8px 0 0;
  background: var(--ide-bg);
  color: #dbe4ff;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.55;
  border-radius: 10px;
  padding: 10px 12px;
  max-height: 180px;
  overflow-y: auto;
  white-space: pre-wrap;
}

.completion-banner {
  margin-top: 12px;
  background: linear-gradient(135deg, #ecfdf5 0%, #e6f9ff 100%);
  border: 1px solid #6ee7b7;
  border-radius: 14px;
  padding: 14px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.completion-title {
  color: #065f46;
  font-size: 14px;
}

.completion-desc {
  font-size: 12.5px;
  color: #047857;
  margin-top: 2px;
}

.completion-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
