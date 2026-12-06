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
  '原来光背概念没用，亲手看到并发/边界故障复现才真正理解根因',
  '边界清理与异常恢复逻辑最容易被忽略，必须靠 Verifier 硬断言兜底',
  '把实测前后数据写进复盘，比死记八股印象深太多',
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
      <div class="completion-top">
        <div>
          <strong class="completion-title">{{ completionTitle || '🎉 Verifier 断言全部通过！' }}</strong>
          <div class="completion-desc">{{ completionDesc }}</div>
        </div>
        <div class="completion-actions">
          <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" @click="submitReflection(true)">
            ✍ 带着 Diff 与感悟去写知乎复盘 →
          </button>
          <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="emit('go-roadmap')">
            ⚔️ 查看已点亮的职业技能树 →
          </button>
        </div>
      </div>

      <div class="reflection-box">
        <div class="reflection-head">
          <span>💬 记录一句你的破局感悟 / 体验反馈（将自动收集进右侧证据与写作复盘）</span>
          <span v-if="reflectionSaved" class="reflection-saved">✓ 已收录到本次实测证据</span>
        </div>
        <div class="reflection-chips">
          <button
            v-for="pill in QUICK_REFLECTIONS"
            :key="pill"
            type="button"
            class="reflection-chip"
            @click="reflectionText = pill"
          >
            {{ pill }}
          </button>
        </div>
        <form class="reflection-form" @submit.prevent="submitReflection(false)">
          <input
            v-model="reflectionText"
            type="text"
            placeholder="写下你刚刚踩坑最深的一点、或给本案例的反馈…"
            :disabled="savingReflection"
          />
          <button type="submit" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="savingReflection || !reflectionText.trim()">
            {{ savingReflection ? '收录中…' : '收录感悟' }}
          </button>
        </form>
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
  background: linear-gradient(180deg, #ffffff 0%, #f5f8ff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-radius: 15px;
  padding: 14px 15px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 112px;
  box-shadow:
    0 10px 22px -8px rgba(15, 23, 42, 0.1),
    0 2px 6px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
}

:root[data-theme="dark"] .metric-bento-card {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.94) 0%, rgba(18, 25, 48, 0.98) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.3);
  box-shadow:
    0 14px 28px -6px rgba(0, 0, 0, 0.52),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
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
  background: var(--card-solid);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-soft);
}

.assertion-pill.pass {
  background: var(--emerald-soft);
  border-color: rgba(16, 185, 129, 0.35);
  color: var(--emerald-deep);
  font-weight: 500;
}

.assertion-pill.fail {
  background: var(--coral-soft);
  border-color: rgba(239, 68, 68, 0.35);
  color: var(--coral);
}

.deep-telemetry-details {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--card-solid);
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
  border-top-color: rgba(255, 255, 255, 0.92);
  border-radius: 15px;
  padding: 15px 17px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow: 0 12px 26px -8px rgba(16, 185, 129, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

:root[data-theme="dark"] .completion-banner {
  background: linear-gradient(135deg, rgba(16, 56, 48, 0.92) 0%, rgba(15, 40, 62, 0.95) 100%);
  border-color: rgba(52, 211, 153, 0.42);
  border-top-color: rgba(110, 231, 183, 0.52);
  box-shadow: 0 16px 32px -6px rgba(0, 0, 0, 0.56), 0 0 22px rgba(16, 185, 129, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.completion-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.reflection-box {
  background: var(--card-solid);
  border: 1px solid rgba(16, 185, 129, 0.35);
  border-radius: 12px;
  padding: 10px 12px;
}

.reflection-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--emerald-deep);
  margin-bottom: 7px;
}

.reflection-saved {
  font-size: 11px;
  color: var(--emerald-deep);
  background: var(--emerald-soft);
  padding: 1px 8px;
  border-radius: 999px;
}

.reflection-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.reflection-chip {
  font-size: 11px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--emerald-soft);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: var(--emerald-deep);
}

.reflection-chip:hover {
  border-color: var(--emerald);
}

.reflection-form {
  display: flex;
  gap: 8px;
}

.reflection-form input {
  flex: 1;
  padding: 7px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--card-tint);
  color: var(--ink);
  font-size: 12.5px;
}

.completion-title {
  color: var(--emerald-deep);
  font-size: 14px;
}

.completion-desc {
  font-size: 12.5px;
  color: var(--ink-soft);
  margin-top: 2px;
}

.completion-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
