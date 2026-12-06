<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ZhihuShowcaseScenario } from '@/api/zhihuService'
import { createEnvBuild, streamEnvBuild } from '@/api/caseWorkspaceService'
import BentoTelemetryPanel, { type BentoTelemetryPayload } from './BentoTelemetryPanel.vue'

const props = defineProps<{
  scenarios: ZhihuShowcaseScenario[]
  activeScenarioId: string
}>()

const emit = defineEmits<{
  (e: 'select', scenarioId: string): void
  (e: 'launched-custom', payload: { workspaceRunId: string; title: string }): void
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const previewId = ref<string>(props.activeScenarioId || 'scenario-a-singleflight')
const phase = ref<'before' | 'after'>('before')
const customGoalInput = ref('')
const buildingCustom = ref(false)
const customBuildPhases = ref<string[]>([])
const customBuildError = ref<string | null>(null)
let buildAbort: AbortController | null = null

const selectedScenario = computed(
  () => props.scenarios.find((s) => s.scenarioId === previewId.value) ?? props.scenarios[0] ?? null,
)

const PREVIEW_TELEMETRY: Record<string, { before: BentoTelemetryPayload; after: BentoTelemetryPayload }> = {
  'scenario-a-singleflight': {
    before: {
      badge: 'FAIL · 50 并发击穿',
      badgeTone: 'bad',
      card1: { icon: '🗄', label: 'DB 查询次数', before: '50', after: '50', good: false, sub: '普通缓存失效瞬间全部穿透' },
      card2: { icon: '⚡', label: 'P99 延迟', before: '36 ms', after: '840 ms', good: false, sub: '连接池排队告警' },
      curve: { label: '并发延迟（击穿尖峰）', points: [18, 76, 94, 98, 92, 88, 95, 90], tone: 'bad' },
      breakdown: { title: '50 并发请求去向', segments: [{ label: '穿透 DB (100%)', pct: 100, tone: 'bad' }] },
      spans: [{ label: '50 concurrent -> DB', startMs: 0, durationMs: 840, tone: 'bad', tag: '840ms 积压' }],
    },
    after: {
      badge: 'PASS · Singleflight 生效',
      badgeTone: 'good',
      card1: { icon: '🗄', label: 'DB 查询次数', before: '50', after: '1', good: true, sub: '请求合并生效（▼ 98%）' },
      card2: { icon: '⚡', label: 'P99 延迟', before: '840 ms', after: '34 ms', good: true, sub: '性能提升 96.0%' },
      curve: { label: '并发延迟（合并稳态）', points: [14, 30, 22, 18, 16, 15, 16, 14], tone: 'good' },
      breakdown: {
        title: '50 并发请求去向',
        segments: [
          { label: 'Leader 回源 (2%)', pct: 4, tone: 'bad' },
          { label: 'Singleflight 合并 (98%)', pct: 96, tone: 'blue' },
        ],
      },
      spans: [
        { label: 'Req #1 (Leader → DB)', startMs: 0, durationMs: 32, tone: 'bad', tag: '1 次回源' },
        { label: 'Req #2–#50 (共享 Task)', startMs: 2, durationMs: 34, tone: 'blue', tag: '零锁合并' },
      ],
    },
  },
  'case-redis-bigkey': {
    before: {
      badge: 'FAIL · 主线程阻塞',
      badgeTone: 'bad',
      card1: { icon: '🗄', label: '单命令阻塞时长', before: '0.2ms', after: '162 ms', good: false, sub: '同步 DEL 卡死事件循环' },
      card2: { icon: '⚡', label: '小 Key P99 延迟', before: '4 ms', after: '185 ms', good: false, sub: '排队毛刺飙升 46x' },
      curve: { label: '并发延迟毛刺 (0s–10s)', points: [12, 18, 92, 96, 88, 74, 42, 30], tone: 'bad' },
      breakdown: {
        title: '请求时间构成',
        segments: [
          { label: '同步释放大 Hash (87%)', pct: 87, tone: 'bad' },
          { label: '小 Key 排队 (10%)', pct: 10, tone: 'orange' },
          { label: '正常读写 (3%)', pct: 3, tone: 'good' },
        ],
      },
      spans: [
        { label: 'DEL hash:user_8mb', startMs: 0, durationMs: 162, tone: 'bad', tag: '162ms 阻塞' },
        { label: 'GET session:101', startMs: 15, durationMs: 152, tone: 'orange', tag: '排队 152ms' },
      ],
    },
    after: {
      badge: 'PASS · UNLINK 生效',
      badgeTone: 'good',
      card1: { icon: '🗄', label: '单命令阻塞时长', before: '162 ms', after: '0.2 ms', good: true, sub: 'BIO 后台异步回收' },
      card2: { icon: '⚡', label: '小 Key P99 延迟', before: '185 ms', after: '4 ms', good: true, sub: '性能提升 97.8%' },
      curve: { label: '并发延迟平稳 (0s–10s)', points: [18, 22, 16, 15, 17, 14, 15, 14], tone: 'good' },
      breakdown: {
        title: '请求时间构成',
        segments: [
          { label: '微秒级正常读写 (98%)', pct: 98, tone: 'good' },
          { label: '主线程解绑 (2%)', pct: 2, tone: 'blue' },
        ],
      },
      spans: [
        { label: 'UNLINK hash:user_8mb', startMs: 0, durationMs: 2, tone: 'blue', tag: '0.2ms 解绑' },
        { label: 'BIO 后台异步回收', startMs: 3, durationMs: 140, tone: 'good', tag: '不阻塞主线程' },
      ],
    },
  },
  'case-mysql-index': {
    before: {
      badge: 'FAIL · type=ALL 全表扫',
      badgeTone: 'bad',
      card1: { icon: '🗄', label: 'EXPLAIN 扫描行数', before: '320', after: '100 万', good: false, sub: '函数破坏最左前缀' },
      card2: { icon: '⚡', label: 'SQL 执行耗时', before: '6 ms', after: '940 ms', good: false, sub: '回表随机 I/O 爆炸' },
      curve: { label: '查询耗时曲线', points: [45, 78, 86, 94, 91, 95, 89, 92], tone: 'bad' },
      breakdown: {
        title: '查询代价分布',
        segments: [
          { label: '全表顺序扫 (82%)', pct: 82, tone: 'bad' },
          { label: '回表排序 (18%)', pct: 18, tone: 'orange' },
        ],
      },
      spans: [{ label: 'Table Scan (1M rows)', startMs: 0, durationMs: 780, tone: 'bad', tag: '780ms 全表扫' }],
    },
    after: {
      badge: 'PASS · Using index',
      badgeTone: 'good',
      card1: { icon: '🗄', label: 'EXPLAIN 扫描行数', before: '100 万', after: '320', good: true, sub: '联合覆盖索引零回表' },
      card2: { icon: '⚡', label: 'SQL 执行耗时', before: '940 ms', after: '6 ms', good: true, sub: '性能提升 99.3%' },
      curve: { label: '查询耗时曲线', points: [16, 14, 15, 13, 14, 12, 13, 12], tone: 'good' },
      breakdown: { title: '查询代价分布', segments: [{ label: 'B+ 树覆盖索引直出 (100%)', pct: 100, tone: 'good' }] },
      spans: [{ label: 'Covering Index Seek', startMs: 0, durationMs: 6, tone: 'good', tag: '6ms 零回表' }],
    },
  },
}

const currentPreviewTelemetry = computed<BentoTelemetryPayload>(() => {
  const entry = PREVIEW_TELEMETRY[previewId.value] ?? PREVIEW_TELEMETRY['scenario-a-singleflight']
  return entry[phase.value]
})

function open() {
  previewId.value = props.activeScenarioId || props.scenarios[0]?.scenarioId || 'scenario-a-singleflight'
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

async function handleCustomEnvBuild() {
  const text = customGoalInput.value.trim()
  if (!text || buildingCustom.value) return
  buildAbort?.abort()
  buildAbort = new AbortController()
  buildingCustom.value = true
  customBuildError.value = null
  customBuildPhases.value = ['正在提交自定义目标至 be/env-tutor 模板构建服务…']
  try {
    const created = await createEnvBuild({
      customSource: { kind: 'pasted_markdown', title: text.slice(0, 48), content: text },
    })
    await streamEnvBuild(
      created.buildJobId,
      (envelope) => {
        if (envelope.event === 'phase' && typeof envelope.payload.label === 'string') {
          customBuildPhases.value = [...customBuildPhases.value, `✓ ${envelope.payload.label}`]
        } else if (envelope.event === 'completed' && typeof envelope.payload.workspaceRunId === 'string') {
          const selection = envelope.payload.selection as { title?: string } | undefined
          emit('launched-custom', {
            workspaceRunId: envelope.payload.workspaceRunId,
            title: selection?.title || text.slice(0, 40),
          })
          close()
        } else if (envelope.event === 'failed') {
          customBuildError.value = typeof envelope.payload.message === 'string' ? envelope.payload.message : '模板构建失败'
        }
      },
      buildAbort.signal,
    )
  } catch (err) {
    if (!buildAbort.signal.aborted) {
      customBuildError.value = err instanceof Error ? err.message : '构建请求失败'
    }
  } finally {
    buildingCustom.value = false
  }
}

onBeforeUnmount(() => {
  buildAbort?.abort()
  const dialog = dialogRef.value
  if (dialog) dialog.removeEventListener('click', handleBackdropFallback)
})

defineExpose({ open, close })
</script>

<template>
  <dialog ref="dialogRef" v-bind="{ closedby: 'any' }" class="s3-dialog env-modal" aria-labelledby="env-modal-title">
    <div class="env-head">
      <h3 id="env-modal-title">✨ Env Builder · 切换知乎真实故障场景（复用通用遥测）</h3>
      <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="close">✕ 关闭</button>
    </div>

    <p class="env-desc">
      以下 6 个场景均绑定知乎开放平台真实抓取的高赞文章，并配有独立 Python <code>pytest</code> 沙箱套件。选择任意场景可预览前后对比遥测，或一键切入代码现场。
    </p>

    <div class="env-choices">
      <button
        v-for="item in scenarios"
        :key="item.scenarioId"
        type="button"
        class="s3-preset-chip"
        :class="{ active: previewId === item.scenarioId }"
        @click="previewId = item.scenarioId; phase = 'before'"
      >
        {{ item.domain }}
      </button>
    </div>

    <div v-if="selectedScenario" class="blueprint-box">
      <div class="bp-top">
        <strong>{{ selectedScenario.labTitle }}</strong>
        <span class="bp-env">{{ selectedScenario.environmentKey }}</span>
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
        ⚡ 切换到该故障场景直接实测 →
      </button>
    </div>

    <BentoTelemetryPanel :payload="currentPreviewTelemetry" compact />

    <div class="custom-build-box">
      <div class="cb-head">
        <strong>🎯 自定义学习目标动态构建（已接入 <code>be/env-tutor</code> 模板引擎）</strong>
        <span class="cb-hint">支持 Python 测试 / Python 列表 / Go 表格驱动测试 / Linux Bash 日志统计</span>
      </div>
      <form class="cb-form" @submit.prevent="handleCustomEnvBuild">
        <input
          v-model="customGoalInput"
          type="text"
          placeholder="输入目标，例如：学习 Linux bash 日志文件统计与 grep，或 Python 列表切片可变性…"
          :disabled="buildingCustom"
        />
        <button type="submit" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" :disabled="buildingCustom || !customGoalInput.trim()">
          {{ buildingCustom ? '构建预检中…' : '🚀 动态构建并进入沙箱' }}
        </button>
      </form>
      <div v-if="customBuildPhases.length" class="cb-phases">
        <span v-for="(p, idx) in customBuildPhases" :key="idx" class="cb-phase-pill">{{ p }}</span>
      </div>
      <div v-if="customBuildError" class="cb-error">{{ customBuildError }}</div>
    </div>
  </dialog>
</template>

<style scoped>
.env-modal {
  max-width: 820px;
}

.env-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.env-head h3 {
  margin: 0;
  font-size: 17px;
  color: var(--ink);
}

.env-desc {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--muted);
}

.env-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-bottom: 12px;
}

.blueprint-box {
  background: #fff;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 13px 15px;
  margin-bottom: 12px;
  font-size: 12.5px;
}

.bp-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 5px;
}

.bp-env {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--indigo-deep);
  background: var(--indigo-soft);
  padding: 2px 8px;
  border-radius: 999px;
}

.bp-essence {
  margin: 0 0 6px;
  color: var(--ink-soft);
}

.bp-source {
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 5px;
}

.bp-source a {
  color: var(--zhihu);
  font-weight: 600;
  text-decoration: none;
}

.bp-source a:hover {
  text-decoration: underline;
}

.bp-target {
  font-size: 12px;
  color: var(--emerald-deep);
}

.phase-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.phase-tabs {
  display: flex;
  gap: 7px;
}

.custom-build-box {
  margin-top: 14px;
  padding: 13px 15px;
  border-radius: 14px;
  background: linear-gradient(135deg, #f3f6ff 0%, #eefaf5 100%);
  border: 1px solid #cdd8ff;
}

.cb-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  margin-bottom: 8px;
}

.cb-hint {
  font-size: 11px;
  color: var(--muted);
}

.cb-form {
  display: flex;
  gap: 8px;
}

.cb-form input {
  flex: 1;
  padding: 8px 11px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: #fff;
  font-size: 12.5px;
}

.cb-phases {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.cb-phase-pill {
  font-size: 11px;
  font-family: var(--mono);
  padding: 2px 8px;
  border-radius: 999px;
  background: #fff;
  border: 1px solid #c5ceff;
  color: var(--indigo-deep);
}

.cb-error {
  margin-top: 7px;
  font-size: 12px;
  color: var(--coral);
}
</style>
