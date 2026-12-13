<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  BASE_CLASS_RUNES,
  JOB_TREES,
  type DnfRuneNode,
  type JobTreeConfig,
  type S3JobKey,
} from '@/data/s3SkillTreeConfig'
import { RUNE_TO_SCENARIO_ID, useS3JourneyStore } from '@/stores/s3Journey'

type RuneVisualState = 'verified' | 'guided' | 'synergy' | 'mock-lit' | 'unlocked' | 'locked'

const router = useRouter()
const s3 = useS3JourneyStore()

const viewMode = ref<'tree' | 'panorama'>('tree')
const selectedRuneId = ref<string>('CS1')
const previewTermRun = ref<Record<string, boolean>>({})
const stageRef = ref<HTMLElement | null>(null)
const svgViewBox = ref('0 0 800 560')
const svgEdges = ref<Array<{ d: string; lit: boolean; stroke: string }>>([])
let resizeObserver: ResizeObserver | null = null

const jobList = computed<JobTreeConfig[]>(() => [JOB_TREES.software, JOB_TREES.ai, JOB_TREES.embedded])
const activeJobConfig = computed(() => JOB_TREES[s3.activeJob])
const allNodes = computed(() => [...BASE_CLASS_RUNES, ...activeJobConfig.value.nodes])

const COL_HEADS = ['通识底盘', '核心进阶', '架构突破', '深水攻坚', '终极试炼'] as const

const PANORAMA_STAGES: Array<{ col: 2 | 3 | 4 | 5; label: string }> = [
  { col: 2, label: '核心进阶' },
  { col: 3, label: '架构突破' },
  { col: 4, label: '深水攻坚' },
  { col: 5, label: '终极试炼' },
]

function getRuneStateInPool(node: DnfRuneNode, pool: DnfRuneNode[]): RuneVisualState {
  if (s3.verifiedRunes.includes(node.id)) return 'verified'
  if (s3.guidedRunes.includes(node.id)) return 'guided'
  if (
    node.synergyWith &&
    (s3.verifiedRunes.includes(node.synergyWith.partnerRuneId) || s3.guidedRunes.includes(node.synergyWith.partnerRuneId))
  ) {
    return 'synergy'
  }
  if (
    s3.mockLitRunes.includes(node.id) ||
    (node.synergyWith && s3.mockLitRunes.includes(node.synergyWith.partnerRuneId))
  ) {
    return 'mock-lit'
  }
  if (!node.deps.length) return 'unlocked'
  const depsMet = node.deps.every((depId) => {
    const dep = pool.find((n) => n.id === depId)
    if (!dep) return false
    const st = getRuneStateInPool(dep, pool)
    return st === 'verified' || st === 'guided' || st === 'synergy' || st === 'mock-lit'
  })
  return depsMet ? 'unlocked' : 'locked'
}

function getRuneState(node: DnfRuneNode): RuneVisualState {
  return getRuneStateInPool(node, allNodes.value)
}

function getPanoramaRuneState(node: DnfRuneNode, jobKey?: S3JobKey): RuneVisualState {
  const pool = jobKey ? [...BASE_CLASS_RUNES, ...JOB_TREES[jobKey].nodes] : BASE_CLASS_RUNES
  return getRuneStateInPool(node, pool)
}

const hudStats = computed(() => {
  let litCount = 0
  let earnedXp = 0
  let totalXp = 0
  for (const n of allNodes.value) {
    totalXp += n.xp
    const st = getRuneState(n)
    if (st === 'verified' || st === 'guided' || st === 'synergy' || st === 'mock-lit') {
      litCount += 1
      earnedXp += n.xp
    }
  }
  const pct = totalXp ? Math.round((earnedXp / totalXp) * 100) : 0
  return { litCount, earnedXp, totalXp, pct }
})

const selectedNode = computed(
  () => allNodes.value.find((n) => n.id === selectedRuneId.value) ?? allNodes.value[0],
)
const selectedState = computed(() => getRuneState(selectedNode.value))
const mappedScenarioId = computed(() => selectedNode.value.scenarioId ?? RUNE_TO_SCENARIO_ID[selectedNode.value.id] ?? null)

const selectedStatusPill = computed(() => {
  const st = selectedState.value
  if (st === 'verified') return { cls: 'green', text: `已独立验证 · +${selectedNode.value.xp} XP` }
  if (st === 'guided') return { cls: 'amber', text: `引导完成 · +${selectedNode.value.xp} XP` }
  if (st === 'synergy') return { cls: 'teal', text: '跨职共鸣已激活' }
  if (st === 'mock-lit') return { cls: 'blue', text: '演示已点亮' }
  if (st === 'unlocked') return { cls: 'blue', text: '可进入实测' }
  return { cls: '', text: `需先点亮 ${selectedNode.value.deps.join(', ')}` }
})

function dotClass(st: RuneVisualState) {
  if (st === 'verified') return 'green'
  if (st === 'synergy') return 'teal'
  if (st === 'guided') return 'amber'
  if (st === 'mock-lit' || st === 'unlocked') return 'blue'
  return 'muted'
}

function stateLabel(st: RuneVisualState) {
  if (st === 'verified') return '已通关'
  if (st === 'guided') return '已通关'
  if (st === 'synergy') return '共鸣'
  if (st === 'mock-lit') return '演示'
  if (st === 'unlocked') return '可挑战'
  return '未解锁'
}

function columnsForJob() {
  return ([1, 2, 3, 4, 5] as const).map((colIdx) => ({
    colIdx,
    title: COL_HEADS[colIdx - 1],
    nodes: allNodes.value.filter((n) => n.col === colIdx),
  }))
}

function redrawEdges() {
  if (viewMode.value !== 'tree') return
  const stage = stageRef.value
  if (!stage) return
  const stageRect = stage.getBoundingClientRect()
  if (stageRect.width === 0 || stageRect.height === 0) return

  svgViewBox.value = `0 0 ${stage.scrollWidth} ${stage.scrollHeight}`
  const nextEdges: Array<{ d: string; lit: boolean; stroke: string }> = []

  for (const node of allNodes.value) {
    const toSlot = stage.querySelector<HTMLElement>(`[data-rune-slot="${node.id}"]`)
    if (!toSlot) continue
    const toR = toSlot.getBoundingClientRect()
    const x2 = toR.left - stageRect.left + stage.scrollLeft
    const y2 = toR.top - stageRect.top + toR.height / 2

    for (const depId of node.deps) {
      const fromSlot = stage.querySelector<HTMLElement>(`[data-rune-slot="${depId}"]`)
      const depNode = allNodes.value.find((x) => x.id === depId)
      if (!fromSlot || !depNode) continue
      const fromR = fromSlot.getBoundingClientRect()
      const x1 = fromR.right - stageRect.left + stage.scrollLeft
      const y1 = fromR.top - stageRect.top + fromR.height / 2
      const cx = (x1 + x2) / 2
      const depSt = getRuneState(depNode)
      const lit = depSt === 'verified' || depSt === 'guided' || depSt === 'synergy' || depSt === 'mock-lit'
      const stroke =
        depSt === 'verified'
          ? '#30d158'
          : depSt === 'synergy'
            ? '#00c7be'
            : depSt === 'guided'
              ? '#ff9f0a'
              : lit
                ? '#0a84ff'
                : 'var(--st-edge-unlit)'
      nextEdges.push({ d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, lit, stroke })
    }
  }
  svgEdges.value = nextEdges
}

function bindResizeObserver() {
  resizeObserver?.disconnect()
  if (typeof ResizeObserver !== 'undefined' && stageRef.value) {
    resizeObserver = new ResizeObserver(() => scheduleRedraw())
    resizeObserver.observe(stageRef.value)
  }
}

function scheduleRedraw() {
  void nextTick(() => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(redrawEdges)
    else redrawEdges()
  })
}

function switchJob(job: S3JobKey) {
  s3.setActiveJob(job)
  if (!allNodes.value.some((n) => n.id === selectedRuneId.value)) {
    selectedRuneId.value = 'CS1'
  }
  scheduleRedraw()
}

function inspectFromPanorama(nodeId: string, jobKey?: S3JobKey) {
  if (jobKey && s3.activeJob !== jobKey) {
    s3.setActiveJob(jobKey)
  }
  selectedRuneId.value = nodeId
  viewMode.value = 'tree'
}

function launchMappedSandbox() {
  if (!mappedScenarioId.value) return
  s3.registerScenarioRune(mappedScenarioId.value, selectedNode.value.id)
  s3.selectScenarioAndEnterWorkbench(mappedScenarioId.value)
  void router.push({ name: 'overview', query: { sandbox: 'legacy' } })
}

function launchDynamicSandbox() {
  const node = selectedNode.value
  if (!node.dynamicQuery) return
  const jobTrack = node.col === 1 ? 'base' : s3.activeJob
  void router.push({
    name: 'overview',
    query: {
      dynamicTopic: node.dynamicQuery,
      jobTrack,
      runeId: node.id,
    },
  })
}

watch([() => s3.activeJob, () => s3.verifiedRunes, () => s3.guidedRunes, () => s3.mockLitRunes], scheduleRedraw, {
  deep: true,
})

watch(viewMode, (mode) => {
  if (mode === 'tree') {
    void nextTick(() => {
      bindResizeObserver()
      scheduleRedraw()
    })
  }
})

onMounted(() => {
  if (s3.recommendedRuneId && allNodes.value.some((n) => n.id === s3.recommendedRuneId)) {
    selectedRuneId.value = s3.recommendedRuneId
  }
  bindResizeObserver()
  scheduleRedraw()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})
</script>

<template>
  <section class="tree-panel" aria-label="技能树">
    <!-- Single-Row Clean Top Bar -->
    <div class="s3-glass-card tree-bar">
      <div class="tree-bar-left">
        <div class="apple-seg" role="tablist" aria-label="职业方向">
          <button
            v-for="job in jobList"
            :key="job.key"
            type="button"
            role="tab"
            class="apple-seg-item"
            :class="{ active: s3.activeJob === job.key }"
            :data-job="job.key"
            @click="switchJob(job.key)"
          >
            {{ job.shortName }}
          </button>
        </div>

        <div class="xp-inline">
          <span class="mono xp-nums">{{ hudStats.earnedXp }} / {{ hudStats.totalXp }} XP</span>
          <div class="xp-track">
            <div class="xp-fill" :style="{ width: `${hudStats.pct}%` }" />
          </div>
          <span class="xp-count">已点亮 {{ hudStats.litCount }} / {{ allNodes.length }}</span>
        </div>
      </div>

      <div class="apple-seg" role="tablist" aria-label="视图切换">
        <button
          type="button"
          role="tab"
          class="apple-seg-item"
          :class="{ active: viewMode === 'tree' }"
          :aria-selected="viewMode === 'tree'"
          data-view-mode="tree"
          @click="viewMode = 'tree'"
        >
          星轨图
        </button>
        <button
          type="button"
          role="tab"
          class="apple-seg-item"
          :class="{ active: viewMode === 'panorama' }"
          :aria-selected="viewMode === 'panorama'"
          data-view-mode="panorama"
          @click="viewMode = 'panorama'"
        >
          全景大纲
        </button>
      </div>
    </div>

    <!-- MODE 1: 5-Column Node Graph + Clean Inspector -->
    <div v-if="viewMode === 'tree'" class="tree-layout">
      <div class="s3-glass-card graph-card">
        <div class="graph-head">
          <strong>{{ activeJobConfig.shortName }} · 能力星轨</strong>
          <div class="graph-legend">
            <span><i class="apple-dot green" />已通关</span>
            <span><i class="apple-dot teal" />跨职共鸣</span>
            <span><i class="apple-dot blue" />可挑战</span>
            <span><i class="apple-dot muted" />未解锁</span>
          </div>
        </div>

        <div ref="stageRef" class="graph-stage">
          <svg class="graph-svg" :viewBox="svgViewBox" aria-hidden="true">
            <path
              v-for="(edge, i) in svgEdges"
              :key="i"
              :d="edge.d"
              fill="none"
              :stroke="edge.stroke"
              :stroke-width="edge.lit ? 2 : 1.3"
              :stroke-dasharray="edge.lit ? undefined : '4 4'"
              :opacity="edge.lit ? 0.85 : 1"
            />
          </svg>

          <div class="graph-cols">
            <div v-for="col in columnsForJob()" :key="col.colIdx" class="g-col">
              <div class="g-col-head">{{ col.title }}</div>
              <button
                v-for="node in col.nodes"
                :key="node.id"
                type="button"
                class="g-node"
                :class="[
                  `state-${getRuneState(node)}`,
                  { selected: selectedRuneId === node.id },
                ]"
                :data-rune-id="node.id"
                :data-rune-slot="node.id"
                @click="selectedRuneId = node.id"
              >
                <div class="g-node-top mono">
                  <span class="g-node-id">
                    <span class="apple-dot" :class="dotClass(getRuneState(node))" />
                    {{ node.id }}
                  </span>
                  <span>+{{ node.xp }} XP</span>
                </div>
                <div class="g-node-title">{{ node.label }}</div>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Right Inspector Sheet -->
      <aside class="s3-glass-card insp-card" aria-label="技能详情">
        <div>
          <div class="insp-meta mono">{{ selectedNode.id }} · {{ selectedNode.bookSource }}</div>
          <h3 class="insp-title">{{ selectedNode.label }}</h3>
          <div class="insp-pills">
            <span class="apple-pill" :class="selectedStatusPill.cls">{{ selectedStatusPill.text }}</span>
            <span v-if="selectedNode.synergyWith" class="apple-pill teal">{{ selectedNode.synergyWith.badge.replace(/^✦\s*/, '') }}</span>
          </div>
        </div>

        <div v-if="selectedNode.synergyWith" class="insp-section synergy-box">
          <strong>跨职共鸣</strong>
          <div>{{ selectedNode.synergyWith.description }}</div>
        </div>

        <div class="insp-section">
          <strong>核心原理</strong>
          <div>{{ selectedNode.cardConcept }}</div>
        </div>

        <div class="insp-section pitfall-box">
          <strong>常见误区</strong>
          <div>{{ selectedNode.pitfall }}</div>
        </div>

        <div class="insp-section">
          <strong>通关指标</strong>
          <ul class="insp-list">
            <li v-for="goal in selectedNode.verifierGoals" :key="goal">{{ goal }}</li>
          </ul>
        </div>

        <pre class="insp-term">$ {{ selectedNode.terminalCmd }}<template v-if="previewTermRun[selectedNode.id]">
{{ selectedNode.terminalOutput }}</template></pre>

        <div class="insp-actions">
          <button
            v-if="selectedNode.sandboxMode === 'showcase' && mappedScenarioId"
            type="button"
            class="s3-btn s3-btn-primary"
            style="width: 100%;"
            @click="launchMappedSandbox"
          >
            进入沙箱实测
          </button>
          <button
            v-else-if="selectedNode.sandboxMode === 'dynamic' && selectedNode.dynamicQuery"
            type="button"
            class="s3-btn s3-btn-primary"
            style="width: 100%;"
            @click="launchDynamicSandbox"
          >
            生成动态沙箱
          </button>
          <button
            v-else
            type="button"
            class="s3-btn"
            style="width: 100%;"
            @click="previewTermRun = { ...previewTermRun, [selectedNode.id]: true }"
          >
            预览验收输出
          </button>

          <button
            type="button"
            class="s3-btn s3-btn-ghost s3-btn-sm"
            style="width: 100%;"
            :disabled="selectedState === 'locked'"
            @click="s3.toggleMockRune(selectedNode.id)"
          >
            {{ s3.mockLitRunes.includes(selectedNode.id) ? '取消演示点亮' : '演示点亮此节点' }}
          </button>
        </div>
      </aside>
    </div>

    <!-- MODE 2: Panorama Matrix -->
    <div v-else class="panorama-wrap" data-testid="panorama-matrix">
      <section class="s3-glass-card pano-base-card">
        <div class="pano-head">
          <strong>计算机通识底盘（五大通识底盘 · 100% 共享）</strong>
          <span class="apple-pill blue">5 项基础 · 支持动态沙箱</span>
        </div>
        <div class="pano-base-grid">
          <button
            v-for="node in BASE_CLASS_RUNES"
            :key="node.id"
            type="button"
            class="g-node"
            :class="`state-${getPanoramaRuneState(node)}`"
            @click="inspectFromPanorama(node.id)"
          >
            <div class="g-node-top mono">
              <span class="g-node-id">
                <span class="apple-dot" :class="dotClass(getPanoramaRuneState(node))" />
                {{ node.id }}
              </span>
              <span>{{ stateLabel(getPanoramaRuneState(node)) }}</span>
            </div>
            <div class="g-node-title">{{ node.label }}</div>
          </button>
        </div>
      </section>

      <div class="pano-tracks-grid">
        <section
          v-for="job in jobList"
          :key="job.key"
          class="s3-glass-card pano-track-col"
          :class="{ active: s3.activeJob === job.key }"
        >
          <header class="pano-track-head">
            <strong>{{ job.shortName }}</strong>
            <span class="apple-pill">{{ job.nodes.length }} 项</span>
          </header>

          <div v-for="stage in PANORAMA_STAGES" :key="stage.col" class="pano-stage-group">
            <div class="pano-stage-label">{{ stage.label }}</div>
            <button
              v-for="node in job.nodes.filter((n) => n.col === stage.col)"
              :key="node.id"
              type="button"
              class="pano-item"
              :class="`state-${getPanoramaRuneState(node, job.key)}`"
              @click="inspectFromPanorama(node.id, job.key)"
            >
              <span class="pano-item-left">
                <span class="apple-dot" :class="dotClass(getPanoramaRuneState(node, job.key))" />
                <span class="mono pano-item-id">{{ node.id }}</span>
                <span>{{ node.label }}</span>
              </span>
              <span class="pano-item-state">{{ stateLabel(getPanoramaRuneState(node, job.key)) }}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.tree-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.tree-bar {
  padding: 12px 18px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.tree-bar-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.xp-inline {
  display: flex;
  align-items: center;
  gap: 10px;
}

.xp-nums {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}

.xp-track {
  width: 140px;
  height: 6px;
  border-radius: 980px;
  background: var(--st-xp-track-bg);
  overflow: hidden;
}

.xp-fill {
  height: 100%;
  border-radius: 980px;
  background: var(--indigo);
  transition: width 0.3s ease;
}

.xp-count {
  font-size: 12px;
  color: var(--muted);
}

.tree-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 330px;
  gap: 14px;
  align-items: stretch;
}

@media (max-width: 1100px) {
  .tree-layout {
    grid-template-columns: 1fr;
  }
}

.graph-card {
  padding: 16px 18px;
  overflow-x: auto;
}

.graph-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.graph-head strong {
  font-size: 14px;
  color: var(--ink);
}

.graph-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--ink-soft);
}

.graph-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.graph-stage {
  position: relative;
  min-width: 780px;
  min-height: 540px;
}

.graph-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

.graph-cols {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 18px;
  align-items: center;
  min-height: 530px;
}

.g-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.g-col-head {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--muted);
  text-align: center;
  margin-bottom: 2px;
}

.g-node {
  width: 100%;
  text-align: left;
  padding: 10px 11px;
  border-radius: 12px;
  border: 1.5px solid var(--st-border);
  background: var(--st-subcard-bg);
  color: var(--ink);
  transition: border-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
}

.g-node:hover {
  border-color: var(--border-strong);
  transform: translateY(-1px);
}

.g-node.state-verified {
  border-color: var(--st-node-verified-border);
  background: var(--emerald-soft);
}

.g-node.state-synergy {
  border-color: var(--st-node-synergy-border);
  background: var(--teal-soft);
}

.g-node.state-mock-lit,
.g-node.state-guided {
  border-color: var(--st-node-mock-border);
  background: var(--indigo-soft);
}

.g-node.state-locked {
  opacity: 0.56;
}

.g-node.selected {
  opacity: 1;
  border-color: var(--indigo);
  box-shadow: 0 0 0 3px var(--indigo-soft);
}

.g-node-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--muted);
  margin-bottom: 4px;
}

.g-node-id {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.g-node-title {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ink);
}

/* Inspector */
.insp-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.insp-meta {
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 4px;
}

.insp-title {
  margin: 0 0 8px;
  font-size: 17.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
}

.insp-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.insp-section {
  background: var(--card-tint);
  border-radius: 11px;
  padding: 11px 13px;
  font-size: 12.5px;
  color: var(--ink-soft);
  line-height: 1.6;
}

.insp-section strong {
  display: block;
  font-size: 11.5px;
  color: var(--ink);
  margin-bottom: 4px;
}

.synergy-box {
  background: var(--teal-soft);
}

.synergy-box strong {
  color: var(--teal);
}

.pitfall-box {
  background: var(--amber-soft);
  color: var(--ink);
}

.pitfall-box strong {
  color: var(--amber-deep);
}

.insp-list {
  margin: 0;
  padding-left: 16px;
}

.insp-term {
  margin: 0;
  background: var(--ide-bg);
  color: #30d158;
  border-radius: 10px;
  padding: 10px 12px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
}

.insp-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
}

/* Panorama */
.panorama-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pano-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.pano-base-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 960px) {
  .pano-base-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.pano-tracks-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 960px) {
  .pano-tracks-grid {
    grid-template-columns: 1fr;
  }
}

.pano-track-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pano-track-col.active {
  box-shadow: 0 0 0 1.5px var(--indigo), var(--shadow-card);
}

.pano-track-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pano-stage-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pano-stage-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}

.pano-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-soft);
  background: var(--card-tint);
  color: var(--ink);
  font-size: 12px;
  text-align: left;
}

.pano-item:hover {
  border-color: var(--indigo);
}

.pano-item-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pano-item-id {
  font-size: 10.5px;
  color: var(--muted);
}

.pano-item-state {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}
</style>
