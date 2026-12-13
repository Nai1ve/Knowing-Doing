<script setup lang="ts">
import { computed, ref } from 'vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { useRouter } from 'vue-router'
const s3 = useS3JourneyStore()
const router = useRouter()
const open = ref(false)
const pct = computed(() => s3.digestionByTrack[s3.activeTrack])
function status(seq: number) {
  if (seq === 9 || (seq === 8 && pct.value === 100)) return { kind: 'done', label: '已消化' }
  if (seq === 8) return { kind: 'current', label: pct.value ? '消化中 45%' : '当前试炼' }
  if (seq === 7 && pct.value === 100) return { kind: 'current', label: '已解锁' }
  return { kind: 'locked', label: '待开启' }
}
const nodes = computed(() => s3.pathway.sequences.map((node) => ({ ...node, state: status(node.seq) })))
</script>
<template>
  <section class="gallery">
    <div class="container">
      <header class="path-head path-head-left">
        <h1 class="path-title">{{ s3.pathway.pathwayName }}</h1>
        <span class="path-tag">✦ {{ s3.pathway.name }} · 序列晋升</span>
      </header>
      <div class="path-grid">
        <div class="spine-card">
          <div class="spine-list">
            <component
              :is="node.seq === 8 ? 'button' : 'div'"
              v-for="node in nodes"
              :key="node.seq"
              class="seq-node"
              :class="node.state.kind"
              @click="node.seq === 8 && router.push({ name: 'overview' })"
            >
              <div class="seq-orb mono">
                <span>{{ node.state.kind === 'done' ? '✓' : 'S' + node.seq }}</span>
              </div>
              <div class="seq-box">
                <div class="seq-box-top">
                  <div class="seq-name-wrap">
                    <span class="seq-code">序列 {{ node.seq }}</span
                    ><span class="seq-name">{{ node.name }}</span>
                  </div>
                  <span class="seq-status" :class="node.state.kind">{{ node.state.label }}</span>
                </div>
                <p class="seq-trial">{{ node.trial }}</p>
              </div>
            </component>
          </div>
        </div>
        <aside class="path-side">
          <div class="digest-card">
            <div class="digest-top">
              <div class="ring-wrap">
                <svg viewBox="0 0 80 80" aria-hidden="true">
                  <circle class="ring-bg" cx="40" cy="40" r="33" />
                  <circle
                    class="ring-fg"
                    :class="{ done: pct === 100 }"
                    cx="40"
                    cy="40"
                    r="33"
                    pathLength="100"
                    stroke-dasharray="100"
                    :stroke-dashoffset="100 - pct"
                  />
                </svg>
                <div class="ring-val">{{ pct }}%</div>
              </div>
              <div class="digest-info">
                <h3>序列 8 · {{ s3.pathway.sequences[1].name }}</h3>
                <p>扮演法 · 消化度</p>
              </div>
            </div>
            <div class="digest-law">知其然只是吞下知识，亲手走完弯路才算<strong>消化</strong>。</div>
            <button
              class="btn-primary"
              :class="{ ok: pct === 100 }"
              @click="router.push({ name: pct === 100 ? 'writing' : 'overview' })"
            >
              {{ pct === 100 ? '查看序列 8 实证复盘 →' : '进入序列 8 试炼 →' }}
            </button>
          </div>
          <button class="axiom-card" :class="{ awakened: open }" :aria-expanded="open" @click="open = !open">
            <div class="axiom-head">
              <span class="axiom-label">✦ 途径箴言</span
              ><span class="axiom-hint">{{ open ? '收起' : '轻点启示' }}</span>
            </div>
            <div v-if="open" class="axiom-body">
              <p class="axiom-quote">{{ s3.pathway.axiom }}</p>
              <p class="axiom-rule">{{ s3.pathway.axiomExtra }}</p>
            </div>
          </button>
        </aside>
      </div>
    </div>
  </section>
</template>
