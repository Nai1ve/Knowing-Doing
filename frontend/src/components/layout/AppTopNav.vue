<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Settings2, RotateCcw } from 'lucide-vue-next'
import { useS3JourneyStore } from '@/stores/s3Journey'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()

const routeName = computed(() => String(route.name ?? 'overview'))

const tabs = computed(() => [
  {
    key: 'lab',
    to: { name: 'overview' },
    label: '🏆 1. 真问题实测',
    badge: '第一幕',
    active: ['overview', 'code-workspace', 'lesson', 'case-setup', 'gym-build'].includes(routeName.value),
  },
  {
    key: 'writing',
    to: { name: 'writing' },
    label: '✍ 2. 实测写作沉淀',
    badge: `${s3.runs.length} 证据`,
    active: ['writing', 'notes'].includes(routeName.value),
  },
  {
    key: 'planning',
    to: { name: 'start' },
    label: '🧭 3. 水平测评与规划',
    badge: '第二幕',
    active: ['start', 'planning', 'roadmap-preview'].includes(routeName.value),
  },
  {
    key: 'roadmap',
    to: { name: 'roadmap' },
    label: '⚔️ 4. 职业觉醒技能树',
    badge: `${s3.totalEarnedExp} EXP`,
    active: ['roadmap', 'roadmap-node', 'review', 'profile'].includes(routeName.value),
  },
])

function handleReset() {
  s3.resetJourney()
  if (routeName.value !== 'overview') {
    void router.push({ name: 'overview' })
  }
}
</script>

<template>
  <header class="shell-header">
    <RouterLink :to="{ name: 'overview' }" class="brand">
      <span class="brand-mark" aria-hidden="true">知</span>
      <span class="brand-name">知行 Knowing-Doing</span>
      <span class="brand-sub">AI 工程实践与职业觉醒平台</span>
    </RouterLink>

    <nav class="nav-tabs" aria-label="主功能导航">
      <RouterLink
        v-for="tab in tabs"
        :key="tab.key"
        :to="tab.to"
        class="nav-tab"
        :class="{ active: tab.active }"
        :aria-current="tab.active ? 'page' : undefined"
      >
        <span>{{ tab.label }}</span>
        <span class="nav-badge">{{ tab.badge }}</span>
      </RouterLink>
    </nav>

    <div class="header-actions">
      <span
        class="status-chip"
        :class="{
          verified: s3.honestyStatus === 'independent_verified',
          guided: s3.honestyStatus === 'guided_completed',
        }"
      >
        {{ s3.honestyLabel }}
      </span>
      <RouterLink :to="{ name: 'settings' }" class="header-icon-btn" title="连接与设置" aria-label="连接与设置">
        <Settings2 :size="14" aria-hidden="true" />
      </RouterLink>
      <button type="button" class="header-reset" title="重置当前演示状态" @click="handleReset">
        <RotateCcw :size="12" aria-hidden="true" />
        <span>重置</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.shell-header {
  position: sticky;
  top: 0;
  z-index: 40;
  background: linear-gradient(90deg, var(--nav-bg-1) 0%, var(--nav-bg-2) 55%, #161e47 100%);
  color: #fff;
  padding: 0 22px;
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  box-shadow: 0 6px 24px rgba(10, 14, 38, 0.28);
  border-bottom: 1px solid rgba(140, 160, 255, 0.16);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
  text-decoration: none;
  color: #fff;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: linear-gradient(135deg, #6274ff 0%, #4453e8 100%);
  box-shadow: 0 0 16px rgba(98, 116, 255, 0.55);
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 16px;
  color: #fff;
}

.brand-name {
  font-weight: 700;
  font-size: 15.5px;
  letter-spacing: -0.2px;
}

.brand-sub {
  font-size: 12px;
  color: rgba(214, 222, 255, 0.72);
  border-left: 1px solid rgba(255, 255, 255, 0.16);
  padding-left: 12px;
}

@media (max-width: 1180px) {
  .brand-sub {
    display: none;
  }
}

.nav-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.nav-tabs::-webkit-scrollbar {
  display: none;
}

.nav-tab {
  position: relative;
  background: transparent;
  color: rgba(226, 232, 255, 0.82);
  border: 1px solid transparent;
  padding: 7px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  flex: none;
  text-decoration: none;
  transition: background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.nav-tab:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}

.nav-tab.active {
  background: linear-gradient(135deg, #6072ff 0%, #4655ea 100%);
  color: #fff;
  border-color: rgba(255, 255, 255, 0.22);
  box-shadow: 0 4px 16px rgba(92, 109, 255, 0.5);
}

.nav-tab.active::after {
  content: '';
  position: absolute;
  inset: auto 18px -2px;
  border-bottom: 2px solid rgba(255, 255, 255, 0.88);
  border-radius: 999px;
}

.nav-badge {
  font-size: 11px;
  font-family: var(--mono);
  background: rgba(255, 255, 255, 0.16);
  padding: 1px 7px;
  border-radius: 999px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.status-chip {
  font-size: 12px;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #dbe4ff;
}

.status-chip.verified {
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(16, 185, 129, 0.65);
  color: #a7f3d0;
}

.status-chip.guided {
  background: rgba(245, 158, 11, 0.22);
  border-color: rgba(245, 158, 11, 0.6);
  color: #fde68a;
}

@media (max-width: 900px) {
  .status-chip {
    display: none;
  }
}

.header-icon-btn,
.header-reset {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: rgba(255, 255, 255, 0.09);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #eef2ff;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  text-decoration: none;
}

.header-icon-btn {
  padding: 6px 8px;
}

.header-icon-btn:hover,
.header-reset:hover {
  background: rgba(255, 255, 255, 0.17);
}
</style>
