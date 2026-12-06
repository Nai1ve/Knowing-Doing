<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, BookOpen, CheckCircle2, FlaskConical, LockKeyhole } from 'lucide-vue-next'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import DnfSkillTreePanel from '@/components/roadmap/DnfSkillTreePanel.vue'
import RoadmapMindmap from '@/components/roadmap/RoadmapMindmap.vue'
import KnowledgeRoutePanel from '@/components/roadmap/KnowledgeRoutePanel.vue'
import { useRoadmapStore } from '@/stores/roadmap'
import type { RoadmapNode } from '@/types/product'
import { hasActivePractice, resolveLearningEntry } from '@/utils/learning-entry'

const route = useRoute()
const router = useRouter()
const roadmap = useRoadmapStore()
const selectedId = ref(String(route.params.nodeId ?? ''))
const openIds = ref<string[]>([])
const navigationToken = ref(0)

const current = computed(() => roadmap.current)
const roots = computed(() => current.value?.roots ?? [])
const visibleNodes = computed(() => {
  const result: RoadmapNode[] = []
  function append(nodes: RoadmapNode[]) {
    nodes.forEach((node) => {
      result.push(node)
      if (openIds.value.includes(node.id)) append(roadmap.children[node.id] ?? [])
    })
  }
  append(roots.value)
  return result
})
const currentNodeId = computed(
  () =>
    current.value?.currentLearning?.roadmapNodeId ??
    current.value?.currentPlan?.units.find((item) => item.status === 'current')?.roadmapNodeId ??
    null,
)
const selected = computed(() => {
  const node = selectedId.value ? roadmap.nodeById[selectedId.value] ?? null : roots.value[0] ?? null
  if (!node || !currentNodeId.value || node.id === currentNodeId.value || !['concept', 'lab', 'project'].includes(node.nodeType)) return node
  return { ...node, status: 'locked' as const }
})
const currentPlanUnit = computed(() => current.value?.currentPlan?.units.find((unit) => unit.roadmapNodeId === selected.value?.id) ?? null)
const currentGymEntry = computed(() => {
  const learning = current.value?.currentLearning
  if (!learning) return null
  const entry = resolveLearningEntry(learning)
  return entry === 'dynamic_gym' && hasActivePractice(learning) ? learning : null
})
const currentPracticeSetup = computed(() => {
  const learning = current.value?.currentLearning
  const entry = resolveLearningEntry(learning)
  return entry === 'practice_setup' || entry === 'workspace_setup' || (entry === 'dynamic_gym' && !hasActivePractice(learning))
    ? learning ?? null
    : null
})
const isCurrentLabNode = computed(() =>
  Boolean(selected.value && currentGymEntry.value && selected.value.id === currentGymEntry.value.roadmapNodeId && selected.value.learningMode === 'lab'),
)
const selectedKnowledgeRoute = computed(() => (selected.value ? roadmap.knowledgeRoutes[selected.value.id] : undefined))

async function syncRoute() {
  const token = ++navigationToken.value
  const requestedNodeId = typeof route.params.nodeId === 'string' ? route.params.nodeId : null
  selectedId.value = requestedNodeId ?? ''
  try {
    const active = current.value ?? (await roadmap.loadCurrent(requestedNodeId))
    if (token !== navigationToken.value || !active?.roadmap) return
    const next = requestedNodeId
      ? await roadmap.loadTree(active.roadmap.id, requestedNodeId)
      : roadmap.tree ?? (await roadmap.loadTree(active.roadmap.id, active.currentLearning?.roadmapNodeId ?? null))
    if (token !== navigationToken.value) return
    openIds.value = [...new Set([...openIds.value, ...next.defaultOpenNodeIds])]
    if (!requestedNodeId) selectedId.value = active.currentLearning?.roadmapNodeId ?? active.roots[0]?.id ?? ''
  } catch {
    // DnfSkillTreePanel remains fully interactive even if no custom roadmap exists yet
  }
}
watch(() => `${String(route.params.roadmapId ?? '')}:${String(route.params.nodeId ?? '')}`, () => { void syncRoute() }, { immediate: true })

async function selectNode(node: RoadmapNode) {
  selectedId.value = node.id
  if (current.value?.roadmap && route.params.nodeId !== node.id) {
    await router.push({ name: 'roadmap-node', params: { roadmapId: current.value.roadmap.id, nodeId: node.id } })
  }
}
async function toggleNode(node: RoadmapNode) {
  if (!current.value?.roadmap || !node.childCount) return
  if (openIds.value.includes(node.id)) openIds.value = openIds.value.filter((id) => id !== node.id)
  else {
    await roadmap.loadChildren(current.value.roadmap.id, node.id)
    openIds.value = [...openIds.value, node.id]
  }
}
function statusLabel(node: RoadmapNode) {
  if (node.status === 'verified') return '已验证'
  if (node.status === 'completed') return '已完成'
  if (node.status === 'self_reported') return '自报掌握'
  if (node.status === 'in_progress') return '学习中'
  if (node.status === 'available') return '可开始'
  return '后续开放'
}
function statusIcon(node: RoadmapNode) {
  return node.status === 'locked' ? LockKeyhole : node.learningMode === 'lab' ? FlaskConical : node.status === 'completed' || node.status === 'verified' ? CheckCircle2 : BookOpen
}
async function complete() {
  if (selected.value && current.value?.roadmap && selected.value.learningMode !== 'lab') {
    await roadmap.complete(current.value.roadmap.id, selected.value)
  }
}
async function loadKnowledge(refresh = false) {
  if (selected.value && current.value?.roadmap) {
    await roadmap.loadKnowledge(current.value.roadmap.id, selected.value.id, refresh)
  }
}
</script>

<template>
  <div class="s3-main-wrap">
    <DnfSkillTreePanel />

    <details v-if="current?.roadmap && selected" class="s3-glass-card custom-roadmap-details">
      <summary class="custom-roadmap-summary">
        <span>🗺 展开我的 AI 定制路线图（{{ current.roadmap.goal }} · {{ current.roadmap.progress.completed }}/{{ current.roadmap.progress.total }} 已完成）</span>
        <span class="mono-caret">▾</span>
      </summary>
      <div class="custom-roadmap-body">
        <RoadmapMindmap
          :goal="current.roadmap.goal"
          :nodes="visibleNodes"
          :selected-id="selected.id"
          :open-ids="openIds"
          :current-node-id="currentNodeId"
          @select="selectNode"
          @toggle="toggleNode"
        />
        <aside class="node-inspector" aria-labelledby="route-selected">
          <div class="inspector-heading">
            <div>
              <span class="node-eyebrow">
                <component :is="statusIcon(selected)" :size="14" aria-hidden="true" />
                {{ statusLabel(selected) }}
              </span>
              <h2 id="route-selected">{{ selected.title }}</h2>
            </div>
            <span v-if="selected.id === currentNodeId" class="current-tag">当前学习</span>
          </div>
          <p class="node-summary">{{ selected.summary }}</p>
          <div class="node-action">
            <RouterLink v-if="currentPlanUnit && selected.status === 'available'" class="s3-btn s3-btn-primary s3-btn-sm" :to="{ name: 'lesson', query: { planUnitId: currentPlanUnit.id } }">
              <FlaskConical :size="14" aria-hidden="true" />进入统一知行 Gym <ArrowRight :size="13" aria-hidden="true" />
            </RouterLink>
            <RouterLink v-else-if="isCurrentLabNode && currentGymEntry" class="s3-btn s3-btn-primary s3-btn-sm" :to="{ name: 'lesson', query: { planUnitId: currentGymEntry.planUnitId } }">
              <FlaskConical :size="14" aria-hidden="true" />进入知行 Gym <ArrowRight :size="13" aria-hidden="true" />
            </RouterLink>
            <RouterLink v-else-if="selected.id === currentPracticeSetup?.roadmapNodeId && currentPracticeSetup" class="s3-btn s3-btn-sm" :to="{ name: 'gym-build', query: { planId: currentPracticeSetup.planId, planUnitId: currentPracticeSetup.planUnitId } }">
              <FlaskConical :size="14" aria-hidden="true" />构建知行 Gym <ArrowRight :size="13" aria-hidden="true" />
            </RouterLink>
            <RouterLink v-else-if="selected.learningMode === 'workspace' && selected.status === 'available'" class="s3-btn s3-btn-sm" :to="{ name: 'case-setup', params: { roadmapId: current.roadmap.id, nodeId: selected.id } }">
              <BookOpen :size="14" aria-hidden="true" />构建一次代码实践 <ArrowRight :size="13" aria-hidden="true" />
            </RouterLink>
            <button v-else-if="['concept', 'project'].includes(selected.nodeType) && selected.learningMode !== 'lab' && selected.learningMode !== 'workspace' && selected.status === 'available'" class="s3-btn s3-btn-primary s3-btn-sm" type="button" @click="complete">
              <CheckCircle2 :size="14" aria-hidden="true" />确认我已完成
            </button>
          </div>
          <KnowledgeRoutePanel
            :route="selectedKnowledgeRoute"
            :loading="roadmap.knowledgeLoading"
            :error="roadmap.knowledgeError"
            @load="loadKnowledge(false)"
            @refresh="loadKnowledge(true)"
            @feedback="(sourceId, value) => selectedKnowledgeRoute && roadmap.feedback(selectedKnowledgeRoute.id, sourceId, value)"
          />
        </aside>
      </div>
    </details>
  </div>
</template>

<style scoped>
.custom-roadmap-details {
  margin-top: 20px;
}

.custom-roadmap-summary {
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 700;
  color: var(--indigo-deep);
  list-style: none;
}

.custom-roadmap-summary::-webkit-details-marker {
  display: none;
}

.mono-caret {
  font-family: var(--mono);
  font-size: 12px;
}

.custom-roadmap-body {
  margin-top: 16px;
}

.node-inspector {
  display: grid;
  gap: 12px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--border-soft);
}

.inspector-heading {
  display: flex;
  justify-content: space-between;
  align-items: start;
  gap: 12px;
}

.node-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--indigo);
  font: 11px var(--mono);
}

.node-inspector h2 {
  margin: 4px 0 0;
  font-size: 20px;
}

.current-tag {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--emerald-soft);
  color: var(--emerald-deep);
  font-size: 11px;
  font-weight: 600;
}

.node-summary {
  margin: 0;
  color: var(--ink-soft);
  font-size: 13px;
}

.node-action {
  display: flex;
  gap: 10px;
}
</style>
