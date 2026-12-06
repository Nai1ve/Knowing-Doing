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
import GlowFrame from '@/components/ui/GlowFrame.vue'

type RuneVisualState = 'verified' | 'guided' | 'synergy' | 'mock-lit' | 'unlocked' | 'locked'

const router = useRouter()
const s3 = useS3JourneyStore()

const viewMode = ref<'tree' | 'panorama'>('tree')
const selectedRuneId = ref<string>('CS1')
const previewTermRun = ref<Record<string, boolean>>({})
const stageRef = ref<HTMLElement | null>(null)
const svgViewBox = ref('0 0 800 520')
const svgEdges = ref<Array<{ d: string; lit: boolean; stroke: string }>>([])
let resizeObserver: ResizeObserver | null = null

const jobList = computed<JobTreeConfig[]>(() => [JOB_TREES.software, JOB_TREES.ai, JOB_TREES.embedded])
const activeJobConfig = computed(() => JOB_TREES[s3.activeJob])
const allNodes = computed(() => [...BASE_CLASS_RUNES, ...activeJobConfig.value.nodes])

const PANORAMA_STAGES: Array<{ col: 2 | 3 | 4 | 5; label: string }> = [
  { col: 2, label: '⚡ 一转专精 Lv.20' },
  { col: 3, label: '🔥 一次觉醒 Lv.35' },
  { col: 4, label: '🌌 深水攻坚 Lv.50' },
  { col: 5, label: '👑 二次觉醒 Lv.70' },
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
  let realLit = 0
  let synergyLit = 0
  let mockLit = 0
  let earnedXp = 0
  let totalXp = 0
  for (const n of allNodes.value) {
    totalXp += n.xp
    const st = getRuneState(n)
    if (st === 'verified' || st === 'guided') {
      realLit += 1
      earnedXp += n.xp
    } else if (st === 'synergy') {
      synergyLit += 1
      earnedXp += n.xp
    } else if (st === 'mock-lit') {
      mockLit += 1
      earnedXp += n.xp
    }
  }
  const pct = totalXp ? Math.round((earnedXp / totalXp) * 100) : 0
  let rank = 'Lv.1 计算机初心者'
  if (pct >= 100) rank = 'Lv.70 二次觉醒·传奇宗师 🏆'
  else if (pct >= 65) rank = 'Lv.50 深水区觉醒者'
  else if (pct >= 30) rank = 'Lv.35 一次觉醒突破'
  else if (earnedXp > 0) rank = 'Lv.18 基石初成'
  return { realLit, synergyLit, mockLit, earnedXp, totalXp, pct, rank }
})

const selectedNode = computed(
  () => allNodes.value.find((n) => n.id === selectedRuneId.value) ?? allNodes.value[0],
)
const selectedState = computed(() => getRuneState(selectedNode.value))
const mappedScenarioId = computed(() => selectedNode.value.scenarioId ?? RUNE_TO_SCENARIO_ID[selectedNode.value.id] ?? null)

const selectedStatusText = computed(() => {
  const st = selectedState.value
  if (st === 'verified') return '🟢 已实测点亮（独立验证 · 永久生效）'
  if (st === 'guided') return '🟡 已实测点亮（引导完成 · 永久生效）'
  if (st === 'synergy') return '💠 跨职共鸣已激活（由关联职业实测点亮 · 已解锁下游）'
  if (st === 'mock-lit') return '🟣 演示加点已点亮（已解锁下游流光导管）'
  if (st === 'unlocked') return '🔵 前置已满足 · 随时可进入试炼点亮'
  return `🔒 尚未解锁 · 需先点亮前置：${selectedNode.value.deps.join(', ')}`
})

function sandboxModeBadge(mode: DnfRuneNode['sandboxMode']) {
  if (mode === 'showcase') return '🟢 预置秒开沙箱'
  if (mode === 'dynamic') return '⚡ 支持 AI 动态沙箱'
  return '🔮 二觉终极蓝图'
}

function columnsForJob() {
  return ([1, 2, 3, 4, 5] as const).map((colIdx) => ({
    colIdx,
    title: activeJobConfig.value.colHeaders[colIdx - 1],
    nodes: allNodes.value.filter((n) => n.col === colIdx),
  }))
}

function lvBadgeText(st: RuneVisualState) {
  if (st === 'verified') return 'MAX ✓'
  if (st === 'guided') return 'MAX'
  if (st === 'synergy') return '✦ 共鸣'
  if (st === 'mock-lit') return 'LV.1 ⚡'
  if (st === 'unlocked') return 'LV.0'
  return '🔒'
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
          ? '#34d399'
          : depSt === 'synergy'
            ? '#22d3ee'
            : depSt === 'guided'
              ? '#fbbf24'
              : lit
                ? '#818cf8'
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
  void router.push({ name: 'overview' })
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
  <section class="dnf-skill-tree-panel" aria-label="职业觉醒技能树">
    <!-- Top Class Awakening Altar HUD -->
    <div class="dnf-altar-hud">
      <div class="dnf-top-row">
        <div>
          <div class="altar-eyebrow">CLASS AWAKENING ALTAR · 计算机通识初心者 → 职业分化觉醒圣殿</div>
          <div class="altar-title-row">
            <span class="hud-rank-pill">{{ hudStats.rank }}</span>
            <strong class="altar-role-title">当前转职：{{ activeJobConfig.name }}</strong>
          </div>
          <div class="altar-honest">
            实测点亮 {{ hudStats.realLit }} · 跨职共鸣 {{ hudStats.synergyLit }} · 演示加点 {{ hudStats.mockLit }}
          </div>
        </div>

        <div>
          <div class="xp-head">
            <span>当前流派觉醒进度 / EXP</span>
            <span>{{ hudStats.earnedXp }} / {{ hudStats.totalXp }} EXP ({{ hudStats.pct }}%)</span>
          </div>
          <div class="hud-xp-track">
            <div class="hud-xp-fill" :style="{ width: `${hudStats.pct}%` }" />
          </div>
        </div>

        <div class="altar-badge-col">
          <div class="view-mode-switch" role="tablist" aria-label="路线图视图切换">
            <button
              type="button"
              role="tab"
              class="mode-btn"
              :class="{ active: viewMode === 'tree' }"
              :aria-selected="viewMode === 'tree'"
              data-view-mode="tree"
              @click="viewMode = 'tree'"
            >
              🌟 星轨觉醒树
            </button>
            <button
              type="button"
              role="tab"
              class="mode-btn"
              :class="{ active: viewMode === 'panorama' }"
              :aria-selected="viewMode === 'panorama'"
              data-view-mode="panorama"
              @click="viewMode = 'panorama'"
            >
              🗺 全景能力大纲
            </button>
          </div>
        </div>
      </div>

      <!-- 3 Selectable Job Awakening Cards -->
      <div class="job-switcher-grid">
        <button
          v-for="job in jobList"
          :key="job.key"
          type="button"
          class="job-card"
          :class="{ active: s3.activeJob === job.key }"
          :data-job="job.key"
          @click="switchJob(job.key)"
        >
          <span class="job-emblem" aria-hidden="true">{{ job.emblem }}</span>
          <div>
            <div class="job-name">
              <span>{{ job.shortName }}</span>
              <span class="job-tag" :class="{ current: s3.activeJob === job.key }">
                {{ s3.activeJob === job.key ? '当前主修' : '可转职预览' }}
              </span>
            </div>
            <div class="job-sub">{{ job.awakeningTitle }}</div>
          </div>
        </button>
      </div>
    </div>

    <!-- MODE 1: Interactive DNF Starlight Tree + Right Skill Tome Inspector -->
    <div v-if="viewMode === 'tree'" class="dnf-layout">
      <GlowFrame tone="emerald" :radius="22" :thickness="2.2" class="dnf-core-frame">
        <div class="dnf-canvas-wrap">
        <div class="dnf-canvas-head">
          <div>
            <strong class="canvas-title">{{ activeJobConfig.name }} · 职业觉醒星轨树</strong>
          </div>
          <div class="canvas-legend">
            <span>🟢 实测通关</span>
            <span>💠 跨职共鸣</span>
            <span>🟣 演示加点</span>
            <span>🔵 可挑战</span>
            <span>🔒 未解锁</span>
          </div>
        </div>

        <div ref="stageRef" class="dnf-tree-stage">
          <svg class="dnf-svg-edges" :viewBox="svgViewBox" aria-hidden="true">
            <template v-for="(edge, i) in svgEdges" :key="i">
              <path v-if="edge.lit" :d="edge.d" fill="none" :stroke="edge.stroke" stroke-opacity="0.28" stroke-width="6" />
              <path
                v-if="edge.lit"
                class="edge-lit"
                :d="edge.d"
                fill="none"
                :stroke="edge.stroke"
                stroke-width="2.5"
              />
              <path
                v-else
                :d="edge.d"
                fill="none"
                :stroke="edge.stroke"
                stroke-width="1.6"
                stroke-dasharray="4 4"
              />
            </template>
          </svg>

          <div class="dnf-columns">
            <div
              v-for="col in columnsForJob()"
              :key="col.colIdx"
              class="dnf-col"
              :class="{ 'dnf-col-base': col.colIdx === 1 }"
            >
              <div class="dnf-col-title" :class="{ gold: col.colIdx === 5 }">{{ col.title }}</div>
              <button
                v-for="node in col.nodes"
                :key="node.id"
                type="button"
                class="rune-node"
                :class="[
                  `tier-${node.tier}`,
                  `state-${getRuneState(node)}`,
                  {
                    selected: selectedRuneId === node.id,
                    recommended: s3.recommendedRuneId === node.id,
                    'has-synergy': Boolean(node.synergyWith),
                  },
                ]"
                :data-rune-id="node.id"
                @click="selectedRuneId = node.id"
              >
                <div class="rune-slot" :data-rune-slot="node.id">
                  <span v-if="s3.recommendedRuneId === node.id" class="rune-recommend-tag">🎯 测评推荐</span>
                  <span v-else-if="node.tier === 'boss'" class="rune-tier-tag">一觉 BOSS</span>
                  <span v-else-if="node.tier === 'ultimate'" class="rune-tier-tag">★ 二觉终极</span>
                  <span v-else-if="node.synergyWith" class="rune-synergy-tag">✦ 共鸣</span>
                  <span aria-hidden="true">{{ node.icon }}</span>
                  <span class="rune-lv-badge">{{ lvBadgeText(getRuneState(node)) }}</span>
                </div>
                <div class="rune-label">{{ node.label }}</div>
                <div class="rune-sp">
                  <span>+{{ node.xp }} EXP</span>
                  <span v-if="node.sandboxMode === 'showcase'" class="rune-mode-dot showcase" title="预置秒开沙箱">🟢</span>
                  <span v-else-if="node.sandboxMode === 'dynamic'" class="rune-mode-dot dynamic" title="支持 AI 动态沙箱">⚡</span>
                  <span v-else class="rune-mode-dot preview" title="二觉终极蓝图">🔮</span>
                </div>
              </button>
            </div>
          </div>
        </div>
        </div>
      </GlowFrame>

      <!-- Right DNF Skill Tome Inspector -->
      <GlowFrame tone="violet" :radius="22" :thickness="1.8" :prominent="false" class="dnf-tome-frame">
        <aside class="skill-tome-card" aria-label="技能书详情检视器">
        <div class="tome-head">
          <div
            class="rune-slot tome-slot"
            :class="{ verified: selectedState === 'verified', synergy: selectedState === 'synergy' }"
          >
            {{ selectedNode.icon }}
          </div>
          <div>
            <div class="tome-meta">{{ selectedNode.id }} · {{ selectedNode.tech }} · +{{ selectedNode.xp }} EXP</div>
            <h3 class="tome-title">{{ selectedNode.label }}</h3>
            <div class="tome-pill-row">
              <span class="tome-mode-pill" :class="`mode-${selectedNode.sandboxMode}`">
                {{ sandboxModeBadge(selectedNode.sandboxMode) }}
              </span>
              <span v-if="selectedNode.synergyWith" class="tome-synergy-pill">
                {{ selectedNode.synergyWith.badge }}
              </span>
            </div>
          </div>
        </div>

        <div class="tome-block tome-status">{{ selectedStatusText }}</div>

        <div v-if="selectedNode.synergyWith" class="tome-block tome-synergy-box">
          <div class="tome-label cyan">✦ 跨职共鸣桥梁（转职后局部交叉）</div>
          <div>{{ selectedNode.synergyWith.description }}</div>
        </div>

        <div class="tome-block">
          <div class="tome-label blue">📚 权威教材与工程本质</div>
          <div class="tome-source">出处：{{ selectedNode.bookSource }}</div>
          <div>{{ selectedNode.cardConcept }}</div>
        </div>

        <div class="tome-block tome-pitfall">
          <strong>⚠ 常见八股误区：</strong>{{ selectedNode.pitfall }}
        </div>

        <div class="tome-block">
          <div class="tome-label green">✓ Verifier 试炼通关指标</div>
          <ul class="tome-list">
            <li v-for="goal in selectedNode.verifierGoals" :key="goal">{{ goal }}</li>
          </ul>
        </div>

        <pre class="tome-terminal">$ {{ selectedNode.terminalCmd }}<template v-if="previewTermRun[selectedNode.id]">
{{ selectedNode.terminalOutput }}
[verifier] 试炼指标通过！</template></pre>

        <div class="tome-actions">
          <button
            v-if="selectedNode.sandboxMode === 'showcase' && mappedScenarioId"
            type="button"
            class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill"
            @click="launchMappedSandbox"
          >
            🟢 进入秒开真实沙箱实测 →
          </button>
          <button
            v-else-if="selectedNode.sandboxMode === 'dynamic' && selectedNode.dynamicQuery"
            type="button"
            class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill"
            @click="launchDynamicSandbox"
          >
            ⚡ AI 动态铸造实战沙箱 →
          </button>

          <button
            v-if="selectedNode.sandboxMode !== 'showcase'"
            type="button"
            class="s3-btn s3-btn-sm s3-btn-pill"
            @click="previewTermRun = { ...previewTermRun, [selectedNode.id]: true }"
          >
            ▶ 预览验收终端
          </button>

          <button
            type="button"
            class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill"
            :disabled="selectedState === 'locked'"
            @click="s3.toggleMockRune(selectedNode.id)"
          >
            {{ s3.mockLitRunes.includes(selectedNode.id) ? '取消演示加点' : '✦ 演示注入 SP 点亮技能' }}
          </button>
        </div>
        </aside>
      </GlowFrame>
    </div>

    <!-- MODE 2: Full Cross-Track Panorama Matrix -->
    <div v-else class="panorama-wrap" data-testid="panorama-matrix">
      <!-- Shared Stage 0 CS Foundation -->
      <GlowFrame tone="cyan" :radius="20" :thickness="1.8" :prominent="false">
        <section class="panorama-base-card">
        <div class="panorama-section-head">
          <div>
            <strong>🎓 阶段 0 · 计算机初心者（五大通识底盘 · 共享）</strong>
          </div>
          <span class="shared-pill">5 项通识基石 · 支持动态沙箱</span>
        </div>
        <div class="panorama-base-grid">
          <button
            v-for="node in BASE_CLASS_RUNES"
            :key="node.id"
            type="button"
            class="pano-node-card"
            :class="`state-${getPanoramaRuneState(node)}`"
            @click="inspectFromPanorama(node.id)"
          >
            <div class="pano-node-top">
              <span class="pano-icon">{{ node.icon }}</span>
              <span class="pano-id">{{ node.id }}</span>
              <span class="pano-badge">{{ lvBadgeText(getPanoramaRuneState(node)) }}</span>
            </div>
            <div class="pano-title">{{ node.label }}</div>
            <div class="pano-meta">{{ sandboxModeBadge(node.sandboxMode) }}</div>
          </button>
        </div>
        </section>
      </GlowFrame>

      <!-- 3 Divergent Class Tracks Side-by-Side -->
      <div class="panorama-tracks-grid">
        <section
          v-for="job in jobList"
          :key="job.key"
          class="panorama-track-col"
          :class="{ active: s3.activeJob === job.key }"
        >
          <header class="pano-track-head">
            <div class="pano-track-title">
              <span>{{ job.emblem }}</span>
              <strong>{{ job.shortName }}</strong>
              <span class="pano-track-count">{{ job.nodes.length }} 项专精</span>
            </div>
            <p class="pano-track-sub">{{ job.awakeningTitle }}</p>
          </header>

          <div v-for="stage in PANORAMA_STAGES" :key="stage.col" class="pano-stage-group">
            <div class="pano-stage-label">{{ stage.label }}</div>
            <button
              v-for="node in job.nodes.filter((n) => n.col === stage.col)"
              :key="node.id"
              type="button"
              class="pano-item"
              :class="[`state-${getPanoramaRuneState(node, job.key)}`, { 'is-synergy': Boolean(node.synergyWith) }]"
              @click="inspectFromPanorama(node.id, job.key)"
            >
              <div class="pano-item-row">
                <span class="pano-item-name">{{ node.icon }} [{{ node.id }}] {{ node.label }}</span>
                <span class="pano-badge">{{ lvBadgeText(getPanoramaRuneState(node, job.key)) }}</span>
              </div>
              <div class="pano-item-tags">
                <span class="pano-tag" :class="`mode-${node.sandboxMode}`">{{ sandboxModeBadge(node.sandboxMode) }}</span>
                <span v-if="node.synergyWith" class="pano-tag synergy">{{ node.synergyWith.badge }}</span>
                <span v-if="node.tier === 'boss'" class="pano-tag boss">一觉 BOSS</span>
                <span v-else-if="node.tier === 'ultimate'" class="pano-tag ultimate">★ 二觉终极</span>
              </div>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.dnf-altar-hud {
  background: var(--st-hud-bg);
  color: var(--st-ink);
  border: 1px solid var(--st-hud-border);
  border-top-color: rgba(255, 255, 255, 0.72);
  border-radius: 22px;
  padding: 18px 22px;
  margin-bottom: 18px;
  box-shadow:
    0 14px 32px -10px rgba(15, 23, 42, 0.13),
    0 3px 8px -2px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

:root[data-theme="dark"] .dnf-altar-hud {
  border-top-color: rgba(165, 180, 252, 0.36);
  box-shadow:
    0 18px 40px -8px rgba(0, 0, 0, 0.56),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.dnf-top-row {
  display: grid;
  grid-template-columns: 1.2fr 1.1fr auto;
  gap: 18px;
  align-items: center;
  margin-bottom: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--st-divider);
}

@media (max-width: 960px) {
  .dnf-top-row {
    grid-template-columns: 1fr;
  }
}

.altar-eyebrow { font-family: var(--sans); font-size: 11.5px; color: var(--st-accent); font-weight: 700; letter-spacing: 0.05em; margin-bottom: 5px; }
.altar-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.altar-role-title { font-family: var(--display); font-size: 18.5px; font-weight: 800; color: var(--st-ink); }
.altar-honest { font-size: 12.2px; color: var(--st-ink-soft); margin-top: 5px; line-height: 1.48; }

.hud-rank-pill {
  display: inline-block;
  background: linear-gradient(135deg, #fbbf24, #d97706);
  color: #161b33;
  font-family: var(--sans);
  font-size: 11.5px;
  font-weight: 800;
  padding: 3px 11px;
  border-radius: 999px;
  box-shadow: 0 4px 10px -2px rgba(217, 119, 6, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.5);
}

.xp-head { display: flex; justify-content: space-between; font-size: 12px; font-family: var(--sans); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--st-ink); }
.hud-xp-track {
  height: 12px;
  background: var(--st-xp-track-bg);
  border-radius: 999px;
  overflow: hidden;
  margin: 6px 0 5px;
  border: 1px solid var(--st-border);
}
.hud-xp-fill {
  height: 100%;
  background: linear-gradient(90deg, #10b981, #06b6d4, #0060e5);
  transition: width 0.45s ease;
}
.xp-tip { font-size: 11px; color: var(--st-muted); }
.altar-badge-col { display: flex; justify-content: flex-end; }

.view-mode-switch {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: var(--st-switch-bg);
  border: 1px solid var(--st-border);
}

.mode-btn {
  border: none;
  background: transparent;
  color: var(--st-ink-soft);
  font-size: 12px;
  font-weight: 700;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.mode-btn.active {
  background: linear-gradient(135deg, #4f46e5 0%, #6d28d9 100%);
  color: #fff;
  box-shadow: 0 5px 14px -2px rgba(79, 70, 229, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.25);
}

.shared-pill {
  font-family: var(--sans);
  font-size: 11.5px;
  font-weight: 700;
  color: var(--emerald-deep);
  background: var(--emerald-soft);
  border: 1px solid rgba(16, 185, 129, 0.35);
  padding: 3px 10px;
  border-radius: 999px;
}

.job-switcher-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 860px) {
  .job-switcher-grid {
    grid-template-columns: 1fr;
  }
}

.job-card {
  text-align: left;
  background: var(--st-job-bg);
  border: 1px solid var(--st-border);
  border-radius: 14px;
  padding: 12px 14px;
  color: var(--st-ink);
  display: flex;
  align-items: center;
  gap: 12px;
  box-shadow: 0 8px 18px -8px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.16);
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}

.job-card:hover {
  background: var(--st-job-hover-bg);
  border-color: var(--indigo);
  box-shadow: 0 10px 22px -6px rgba(79, 70, 229, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2);
}

.job-card.active {
  background: var(--st-job-active-bg);
  border-color: var(--indigo);
  box-shadow: 0 8px 22px -4px rgba(79, 70, 229, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.24);
  color: var(--st-ink);
}

.job-emblem {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 20px;
  background: var(--st-job-emblem-bg);
  border: 1px solid var(--st-border);
}

.job-card.active .job-emblem {
  background: var(--indigo);
  border-color: var(--indigo);
  color: #fff;
}

.job-name { font-size: 14px; font-weight: 800; display: flex; align-items: center; gap: 6px; color: var(--st-ink); }
.job-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--st-badge-bg); color: var(--st-badge-ink); }
.job-tag.current { background: var(--emerald-soft); color: var(--emerald-deep); }
.job-sub { font-size: 11.2px; color: var(--st-muted); margin-top: 2px; }

.dnf-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.38fr) 365px;
  gap: 18px;
  align-items: start;
}

@media (max-width: 1120px) {
  .dnf-layout {
    grid-template-columns: 1fr;
  }
}

.dnf-core-frame,
.dnf-tome-frame {
  min-width: 0;
}

.dnf-canvas-wrap {
  background: var(--st-canvas-bg);
  background-size: auto, 26px 26px, 26px 26px, auto;
  border: none;
  border-radius: 20px;
  padding: 18px;
  color: var(--st-ink);
  overflow-x: auto;
}

.dnf-canvas-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--st-divider);
}

.canvas-title { font-family: var(--display); font-size: 15px; font-weight: 800; color: var(--st-ink); }
.canvas-hint { font-size: 11.5px; color: var(--st-muted); margin-left: 10px; }
.canvas-legend { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: var(--st-ink-soft); }

.dnf-tree-stage {
  position: relative;
  min-width: 780px;
  padding: 6px 4px 10px;
}

.dnf-svg-edges {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

.dnf-svg-edges .edge-lit {
  stroke-dasharray: 9 5;
  animation: energyFlow 1.2s linear infinite;
}

.dnf-columns {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: 1.05fr 1fr 1fr 1fr 1.02fr;
  gap: 16px;
  align-items: center;
}

.dnf-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.dnf-col-base {
  background: rgba(56, 189, 248, 0.06);
  border: 1px dashed rgba(56, 189, 248, 0.32);
  border-radius: 16px;
  padding: 10px 6px 14px;
}

.dnf-col-title {
  font-size: 11px;
  font-family: var(--sans);
  font-weight: 700;
  text-align: center;
  color: var(--st-col-title-color);
  background: var(--st-col-title-bg);
  border: 1px solid var(--st-border);
  padding: 4px 10px;
  border-radius: 999px;
  white-space: nowrap;
  box-shadow: 0 4px 10px -4px rgba(15, 23, 42, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.dnf-col-title.gold {
  color: var(--st-col-gold-color);
  border-color: rgba(245, 158, 11, 0.5);
  background: var(--st-col-gold-bg);
}

.rune-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 126px;
  text-align: center;
  background: transparent;
  border: none;
  padding: 3px;
  color: var(--st-ink);
  cursor: pointer;
}

.rune-slot {
  position: relative;
  width: 58px;
  height: 58px;
  border-radius: 15px;
  background: var(--st-slot-bg);
  border: 2px solid var(--st-slot-border);
  display: grid;
  place-items: center;
  font-size: 24px;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}

.rune-node:hover .rune-slot {
  transform: translateY(-3px) scale(1.04);
  border-color: var(--indigo);
}

.rune-node.selected .rune-slot {
  box-shadow: 0 0 0 3px rgba(0, 96, 229, 0.35), 0 6px 18px rgba(0, 96, 229, 0.28);
  border-color: var(--indigo);
}

.rune-node.tier-boss .rune-slot {
  border-radius: 17px;
  border-color: #8b5cf6;
  background: var(--st-slot-boss-bg);
}

.rune-node.tier-ultimate .rune-slot {
  width: 72px;
  height: 72px;
  border-radius: 20px;
  font-size: 29px;
  border: 2.5px solid #f59e0b;
  background: var(--st-slot-ult-bg);
  animation: ultAura 2.4s ease-in-out infinite;
}

.rune-node.state-locked .rune-slot {
  opacity: 0.56;
  filter: grayscale(0.6);
  border-style: dashed;
}

.rune-node.state-unlocked .rune-slot {
  border-color: var(--indigo);
  box-shadow: 0 4px 14px rgba(0, 96, 229, 0.18);
}

.rune-node.state-verified .rune-slot {
  border-color: #10b981;
  background: var(--st-slot-verified-bg);
  box-shadow: 0 4px 18px rgba(16, 185, 129, 0.32);
}

.rune-node.state-synergy .rune-slot {
  border-color: #06b6d4;
  background: var(--st-slot-synergy-bg);
  box-shadow: 0 4px 18px rgba(6, 182, 212, 0.32);
}

.rune-node.state-guided .rune-slot {
  border-color: #f59e0b;
  box-shadow: 0 4px 18px rgba(245, 158, 11, 0.32);
}

.rune-node.state-mock-lit .rune-slot {
  border-color: #6366f1;
  background: var(--st-slot-mock-bg);
  box-shadow: 0 4px 18px rgba(99, 102, 241, 0.32);
}

.rune-lv-badge {
  position: absolute;
  bottom: -7px;
  right: -7px;
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--st-lv-bg);
  border: 1px solid var(--st-lv-border);
  color: var(--st-lv-ink);
}

.rune-node.state-verified .rune-lv-badge { background: #059669; border-color: #6ee7b7; color: #fff; }
.rune-node.state-synergy .rune-lv-badge { background: #0891b2; border-color: #67e8f9; color: #fff; }
.rune-node.state-mock-lit .rune-lv-badge { background: #4f46e5; border-color: #a5b4fc; color: #fff; }
.rune-node.state-guided .rune-lv-badge { background: #d97706; border-color: #fde68a; color: #fff; }

.rune-tier-tag,
.rune-synergy-tag {
  position: absolute;
  top: -9px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 8.8px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  white-space: nowrap;
  color: #fff;
}

.rune-tier-tag {
  background: #7c3aed;
  border: 1px solid #c4b5fd;
}

.rune-synergy-tag {
  background: linear-gradient(90deg, #0891b2, #6366f1);
  border: 1px solid #67e8f9;
}

.rune-node.tier-ultimate .rune-tier-tag {
  background: linear-gradient(90deg, #f59e0b, #ef4444);
  border-color: #fef08a;
}

.rune-label { font-size: 11.4px; font-weight: 700; line-height: 1.28; color: var(--st-ink); }
.rune-node.state-locked .rune-label { color: var(--st-muted); }
.rune-sp {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--mono);
  font-size: 9.8px;
  font-weight: 600;
  color: var(--st-accent);
}

.skill-tome-card {
  background: transparent;
  color: var(--st-ink);
  border: none;
  border-radius: 20px;
  padding: 18px;
}

.tome-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--st-divider);
}

.tome-slot {
  width: 54px;
  height: 54px;
  font-size: 24px;
  flex: none;
  border-color: var(--indigo);
}

.tome-slot.verified { border-color: #10b981; }
.tome-slot.synergy { border-color: #06b6d4; }
.tome-meta { font-size: 11px; font-family: var(--mono); font-weight: 600; color: var(--st-accent); }
.tome-title { margin: 3px 0 0; font-size: 16.5px; color: var(--st-ink); }
.tome-pill-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.tome-mode-pill,
.tome-synergy-pill {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
}
.tome-mode-pill.mode-showcase { background: var(--emerald-soft); color: var(--emerald-deep); border: 1px solid rgba(16, 185, 129, 0.35); }
.tome-mode-pill.mode-dynamic { background: var(--indigo-soft); color: var(--indigo-deep); border: 1px solid rgba(0, 96, 229, 0.3); }
.tome-mode-pill.mode-preview { background: var(--amber-soft); color: var(--st-tome-pitfall-ink); border: 1px solid rgba(245, 158, 11, 0.35); }
.tome-synergy-pill { background: var(--st-tome-synergy-bg); color: var(--st-tome-synergy-ink); border: 1px solid rgba(6, 182, 212, 0.35); }

.tome-block {
  background: var(--st-subcard-bg);
  border: 1px solid var(--st-border);
  border-radius: 13px;
  padding: 11px 13px;
  margin-bottom: 10px;
  font-size: 12.6px;
  line-height: 1.56;
  color: var(--st-ink-soft);
  box-shadow: 0 6px 14px -6px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.tome-status {
  background: var(--st-tome-status-bg);
  border-color: rgba(0, 96, 229, 0.28);
  color: var(--st-tome-status-ink);
  font-weight: 600;
}

.tome-synergy-box {
  background: var(--st-tome-synergy-bg);
  border-color: rgba(6, 182, 212, 0.35);
  color: var(--st-tome-synergy-ink);
}

.tome-pitfall {
  background: var(--st-tome-pitfall-bg);
  border-color: rgba(245, 158, 11, 0.35);
  color: var(--st-tome-pitfall-ink);
}

.tome-label { font-weight: 700; margin-bottom: 4px; }
.tome-label.blue { color: var(--st-accent); }
.tome-label.green { color: var(--emerald-deep); }
.tome-label.cyan { color: var(--st-tome-synergy-ink); }
.tome-source { color: var(--st-ink-soft); font-size: 12px; margin-bottom: 4px; }
.tome-list { margin: 0; padding-left: 18px; color: var(--st-ink-soft); }

.tome-terminal {
  margin: 0 0 12px;
  background: #0d1126;
  color: #dbe4ff;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.55;
  border-radius: 10px;
  padding: 10px 12px;
  border: 1px solid #283366;
  white-space: pre-wrap;
  overflow-x: auto;
}

.tome-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rune-node.recommended .rune-slot {
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.55), 0 0 22px rgba(245, 158, 11, 0.72);
  border-color: #fbbf24;
  animation: recommendedPulse 1.8s infinite ease-in-out;
}
.rune-recommend-tag {
  position: absolute;
  top: -11px;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fff;
  font-size: 9.5px;
  font-weight: 800;
  box-shadow: 0 2px 8px rgba(217, 119, 6, 0.45);
}

/* Panorama Comparison View */
.panorama-wrap {
  display: grid;
  gap: 16px;
}

.panorama-base-card {
  background: transparent;
  border: none;
  border-radius: 18px;
  padding: 16px 18px;
  color: var(--st-ink);
}

.panorama-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.panorama-sub {
  display: block;
  font-size: 12px;
  color: var(--st-accent);
  margin-top: 3px;
}

.panorama-base-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 1020px) {
  .panorama-base-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.pano-node-card {
  text-align: left;
  background: var(--st-subcard-bg);
  border: 1px solid var(--st-border);
  border-radius: 14px;
  padding: 10px 12px;
  color: var(--st-ink);
  cursor: pointer;
  box-shadow: 0 6px 14px -6px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.12);
  transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
}

.pano-node-card:hover {
  border-color: var(--indigo);
  background: var(--indigo-soft);
  box-shadow: 0 10px 20px -6px rgba(79, 70, 229, 0.2);
}

.pano-node-card.state-verified { border-color: #10b981; background: var(--emerald-soft); }
.pano-node-top { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.pano-icon { font-size: 17px; }
.pano-id { font-family: var(--mono); font-size: 11px; color: var(--st-accent); font-weight: 700; }
.pano-badge {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 9.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--st-badge-bg);
  color: var(--st-badge-ink);
}
.pano-title { font-size: 12.6px; font-weight: 700; margin-bottom: 4px; color: var(--st-ink); }
.pano-meta { font-size: 10.5px; color: var(--st-muted); }

.panorama-tracks-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 1080px) {
  .panorama-tracks-grid {
    grid-template-columns: 1fr;
  }
}

.panorama-track-col {
  background: var(--st-card-bg);
  border: 1px solid var(--st-border);
  border-radius: 20px;
  padding: 15px;
  color: var(--st-ink);
  box-shadow: var(--st-hud-shadow);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.panorama-track-col.active {
  border-color: var(--indigo);
  box-shadow: 0 8px 24px rgba(0, 96, 229, 0.14);
}

.pano-track-head {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--st-divider);
}

.pano-track-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  color: var(--st-ink);
}

.pano-track-count {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--st-muted);
}

.pano-track-sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: var(--st-muted);
}

.pano-stage-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.pano-stage-label {
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 700;
  color: var(--st-accent);
}

.pano-item {
  text-align: left;
  background: var(--st-subcard-bg);
  border: 1px solid var(--st-border);
  border-radius: 12px;
  padding: 9px 10px;
  color: var(--st-ink);
  cursor: pointer;
  transition: border-color 0.14s, background 0.14s;
}

.pano-item:hover {
  border-color: var(--indigo);
  background: var(--indigo-soft);
}

.pano-item.state-verified { border-color: rgba(16, 185, 129, 0.5); background: var(--emerald-soft); }
.pano-item.state-synergy { border-color: rgba(6, 182, 212, 0.5); background: var(--st-tome-synergy-bg); }

.pano-item-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pano-item-name {
  font-size: 12.2px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--st-ink);
}

.pano-item-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.pano-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
}

.pano-tag.mode-showcase { background: var(--emerald-soft); color: var(--emerald-deep); }
.pano-tag.mode-dynamic { background: var(--indigo-soft); color: var(--indigo-deep); }
.pano-tag.mode-preview { background: var(--amber-soft); color: var(--st-tome-pitfall-ink); }
.pano-tag.synergy { background: var(--st-tome-synergy-bg); color: var(--st-tome-synergy-ink); }
.pano-tag.boss { background: rgba(124, 58, 237, 0.15); color: var(--violet); }
.pano-tag.ultimate { background: var(--amber-soft); color: var(--st-tome-pitfall-ink); }

@keyframes recommendedPulse {
  0%, 100% { box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.48), 0 0 18px rgba(245, 158, 11, 0.65); }
  50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.25), 0 0 28px rgba(245, 158, 11, 0.92); }
}
</style>
