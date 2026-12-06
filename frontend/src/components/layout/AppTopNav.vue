<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Sun, Moon, LogIn, LogOut } from 'lucide-vue-next'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()
const authStore = useAuthStore()

const routeName = computed(() => String(route.name ?? 'overview'))
const theme = ref<'light' | 'dark'>('light')
const oauthBusy = ref(false)
const oauthNotice = ref('')

const baseUrl = import.meta.env.BASE_URL || '/'
const logoSrc = computed(() =>
  theme.value === 'dark' ? `${baseUrl}logo-codelab-dark.png` : `${baseUrl}logo-codelab-light.png`,
)

const isZhihuLoggedIn = computed(() => Boolean(authStore.session?.auth.authenticated))
const zhihuDisplayName = computed(
  () => authStore.session?.auth.profile?.displayName || '知乎用户',
)
const zhihuAvatarUrl = computed(() => authStore.session?.auth.profile?.avatarUrl || null)

function applyTheme(next: 'light' | 'dark') {
  theme.value = next
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('zhixing-theme', next)
  }
}

function toggleTheme() {
  applyTheme(theme.value === 'dark' ? 'light' : 'dark')
}

onMounted(async () => {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('zhixing-theme') : null
  applyTheme(saved === 'dark' ? 'dark' : 'light')
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleNavResize)
  }
  void nextTick(() => syncNavPill())

  if (route.query.connection === 'zhihu') {
    const result = String(route.query.result ?? '')
    if (result === 'connected') {
      await authStore.refreshAfterOAuth()
      oauthNotice.value = '知乎账号已登录'
      setTimeout(() => { oauthNotice.value = '' }, 4000)
    } else if (result === 'failed') {
      oauthNotice.value = '知乎授权未完成，请重试'
      setTimeout(() => { oauthNotice.value = '' }, 4500)
    }
    const nextQuery = { ...route.query }
    delete nextQuery.connection
    delete nextQuery.result
    delete nextQuery.reason
    void router.replace({ query: nextQuery })
  }
})

watch(
  () => authStore.session?.learnerId,
  (nextLearnerId) => {
    if (nextLearnerId && typeof s3.switchLearner === 'function') {
      s3.switchLearner(nextLearnerId)
    }
  },
  { immediate: true },
)

const navRef = ref<HTMLElement | null>(null)
const pillReady = ref(false)
const pillStyle = ref<{ transform: string; width: string; height: string; opacity: string }>({
  transform: 'translateX(0px)',
  width: '0px',
  height: '0px',
  opacity: '0',
})

function syncNavPill() {
  const nav = navRef.value
  if (!nav) return
  const activeEl = nav.querySelector<HTMLElement>('.nav-tab.active')
  if (!activeEl) {
    pillStyle.value = { ...pillStyle.value, opacity: '0' }
    return
  }
  const left = activeEl.offsetLeft
  const width = activeEl.offsetWidth
  const height = activeEl.offsetHeight
  if (!width || !height) return
  pillStyle.value = {
    transform: `translateX(${left}px)`,
    width: `${width}px`,
    height: `${height}px`,
    opacity: '1',
  }
  pillReady.value = true
}

function handleNavResize() {
  syncNavPill()
}

const tabs = computed(() => [
  {
    key: 'lab',
    to: { name: 'overview' },
    label: '1. 真问题实测',
    badge: '第一幕',
    active: ['overview', 'code-workspace', 'lesson', 'case-setup', 'gym-build'].includes(routeName.value),
  },
  {
    key: 'writing',
    to: { name: 'writing' },
    label: '2. 实测写作',
    badge: `${s3.runs.length} 证据`,
    active: ['writing', 'notes'].includes(routeName.value),
  },
  {
    key: 'planning',
    to: { name: 'start' },
    label: '3. 测评规划',
    badge: '第二幕',
    active: ['start', 'planning', 'roadmap-preview'].includes(routeName.value),
  },
  {
    key: 'roadmap',
    to: { name: 'roadmap' },
    label: '4. 技能树',
    badge: `${s3.totalEarnedExp} EXP`,
    active: ['roadmap', 'roadmap-node', 'review', 'profile'].includes(routeName.value),
  },
])

watch(
  [routeName, () => s3.runs.length, () => s3.totalEarnedExp],
  () => {
    void nextTick(() => syncNavPill())
  },
)

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleNavResize)
  }
})

async function handleZhihuLogin() {
  oauthBusy.value = true
  try {
    const ok = await authStore.authorize('zhihu', route.fullPath)
    if (!ok) {
      oauthNotice.value = authStore.callbackMessage || '知乎 OAuth 暂不可用'
      setTimeout(() => { oauthNotice.value = '' }, 4000)
    }
  } finally {
    oauthBusy.value = false
  }
}

async function handleLogout() {
  oauthBusy.value = true
  try {
    await authStore.logout()
    await authStore.bootstrapSession(true)
    oauthNotice.value = '已退出知乎账号'
    setTimeout(() => { oauthNotice.value = '' }, 3000)
  } finally {
    oauthBusy.value = false
  }
}
</script>

<template>
  <header class="shell-header">
    <RouterLink :to="{ name: 'overview' }" class="brand">
      <img :src="logoSrc" alt="知行 CodeLab" class="brand-logo" />
      <span class="brand-text">
        <span class="brand-name">知行 CodeLab</span>
        <span class="brand-sub">工程实践平台</span>
      </span>
    </RouterLink>

    <nav ref="navRef" class="nav-tabs" :class="{ 'pill-ready': pillReady }" aria-label="主功能导航">
      <span class="nav-sliding-pill" :style="pillStyle" aria-hidden="true" />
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
      <span v-if="oauthNotice" class="oauth-notice">{{ oauthNotice }}</span>

      <button
        type="button"
        class="header-btn"
        :title="theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'"
        @click="toggleTheme"
      >
        <Sun v-if="theme === 'dark'" :size="14" aria-hidden="true" />
        <Moon v-else :size="14" aria-hidden="true" />
        <span class="hide-narrow">{{ theme === 'dark' ? '日间' : '夜间' }}</span>
      </button>

      <div v-if="isZhihuLoggedIn" class="user-pill">
        <img v-if="zhihuAvatarUrl" :src="zhihuAvatarUrl" :alt="zhihuDisplayName" class="user-avatar" />
        <span v-else class="user-avatar-fallback">{{ zhihuDisplayName.slice(0, 1) }}</span>
        <span class="user-name hide-narrow">{{ zhihuDisplayName }}</span>
        <button
          type="button"
          class="user-logout-btn"
          title="退出当前账号"
          :disabled="oauthBusy"
          @click="handleLogout"
        >
          <LogOut :size="12" aria-hidden="true" />
        </button>
      </div>
      <button
        v-else
        type="button"
        class="zhihu-login-btn"
        :disabled="oauthBusy"
        @click="handleZhihuLogin"
      >
        <LogIn :size="13" aria-hidden="true" />
        <span>知乎登录</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.shell-header {
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--nav-bg-1);
  color: var(--ink);
  padding: 0 20px;
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border-soft);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}

:root[data-theme="dark"] .shell-header {
  background: linear-gradient(90deg, var(--nav-bg-1) 0%, var(--nav-bg-2) 100%);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
  text-decoration: none;
  color: var(--ink);
  flex: none;
}

.brand-logo {
  height: 30px;
  width: auto;
  object-fit: contain;
  display: block;
}

.brand-text {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-name {
  font-weight: 800;
  font-size: 15.5px;
  letter-spacing: -0.3px;
  color: var(--ink);
}

.brand-sub {
  font-size: 11.5px;
  color: var(--muted);
  border-left: 1px solid var(--border-strong);
  padding-left: 9px;
}

@media (max-width: 1240px) {
  .brand-sub {
    display: none;
  }
}

.nav-tabs {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.045);
  border: 1px solid rgba(148, 163, 184, 0.22);
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.04);
  overflow-x: auto;
  scrollbar-width: none;
}

:root[data-theme="dark"] .nav-tabs {
  background: rgba(8, 12, 26, 0.56);
  border-color: rgba(148, 163, 184, 0.18);
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45);
}

.nav-tabs::-webkit-scrollbar {
  display: none;
}

.nav-sliding-pill {
  position: absolute;
  top: 4px;
  left: 0;
  border-radius: 999px;
  background: linear-gradient(135deg, #2563eb 0%, #4f46e5 55%, #6d28d9 100%);
  border: 1px solid rgba(255, 255, 255, 0.24);
  box-shadow:
    0 6px 16px -3px rgba(79, 70, 229, 0.48),
    inset 0 1px 0 rgba(255, 255, 255, 0.3);
  pointer-events: none;
  z-index: 0;
  transition:
    transform 0.34s cubic-bezier(0.34, 1.32, 0.64, 1),
    width 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.2s ease;
}

.nav-tab {
  position: relative;
  z-index: 1;
  background: transparent;
  color: var(--ink-soft);
  border: 1px solid transparent;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  flex: none;
  text-decoration: none;
  transition: background 0.16s ease, color 0.18s ease, border-color 0.16s ease;
}

.nav-tab:hover:not(.active) {
  background: rgba(99, 102, 241, 0.08);
  color: var(--ink);
}

.nav-tab.active {
  background: linear-gradient(135deg, #2563eb 0%, #4f46e5 55%, #6d28d9 100%);
  color: #ffffff;
  font-weight: 700;
  border-color: rgba(255, 255, 255, 0.22);
  box-shadow:
    0 6px 16px -3px rgba(79, 70, 229, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.28);
}

.nav-tabs.pill-ready .nav-tab.active {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.nav-badge {
  font-size: 11px;
  font-family: var(--sans);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: rgba(15, 23, 42, 0.07);
  color: var(--muted);
  padding: 1px 7px;
  border-radius: 999px;
}

:root[data-theme="dark"] .nav-badge {
  background: rgba(255, 255, 255, 0.11);
  color: #cbd5e1;
}

.nav-tab.active .nav-badge {
  background: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  flex: none;
}

.oauth-notice {
  font-size: 11.5px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--emerald-soft);
  color: var(--emerald-deep);
  border: 1px solid rgba(16, 185, 129, 0.35);
  font-weight: 600;
}

.status-chip {
  font-size: 11.5px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  color: var(--ink-soft);
  font-weight: 500;
}

.status-chip.verified {
  background: var(--emerald-soft);
  border-color: rgba(16, 185, 129, 0.45);
  color: var(--emerald-deep);
}

.status-chip.guided {
  background: var(--amber-soft);
  border-color: rgba(245, 158, 11, 0.45);
  color: #b45309;
}

:root[data-theme="dark"] .status-chip.guided {
  color: #fde68a;
}

.header-icon-btn,
.header-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  color: var(--ink-soft);
  border-radius: 999px;
  padding: 5px 10px;
  font-size: 12px;
  text-decoration: none;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.header-icon-btn {
  padding: 6px 8px;
}

.header-icon-btn:hover,
.header-btn:hover {
  background: var(--indigo-soft);
  border-color: var(--indigo);
  color: var(--indigo);
}

.zhihu-login-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--zhihu-soft);
  border: 1px solid rgba(0, 102, 255, 0.32);
  color: var(--zhihu);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 600;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.zhihu-login-btn:hover:not(:disabled) {
  background: var(--zhihu);
  color: #fff;
  border-color: var(--zhihu);
}

.user-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--card-tint);
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  padding: 3px 8px 3px 4px;
  font-size: 12px;
}

.user-avatar {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: cover;
}

.user-avatar-fallback {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--zhihu);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
}

.user-name {
  max-width: 84px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
  color: var(--ink);
}

.user-logout-btn {
  background: transparent;
  border: none;
  color: var(--muted);
  padding: 2px;
  display: inline-flex;
  align-items: center;
}

.user-logout-btn:hover {
  color: var(--coral);
}

@media (max-width: 1080px) {
  .status-chip,
  .hide-narrow {
    display: none;
  }
}
</style>
