<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Sun, Moon, LogOut } from 'lucide-vue-next'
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
    label: '真问题实测',
    meta: '',
    active: ['overview', 'code-workspace', 'lesson', 'case-setup', 'gym-build'].includes(routeName.value),
  },
  {
    key: 'writing',
    to: { name: 'writing' },
    label: '实测写作',
    meta: s3.runs.length > 0 ? String(s3.runs.length) : '',
    active: ['writing', 'notes'].includes(routeName.value),
  },
  {
    key: 'planning',
    to: { name: 'start' },
    label: '测评规划',
    meta: '',
    active: ['start', 'planning', 'roadmap-preview'].includes(routeName.value),
  },
  {
    key: 'roadmap',
    to: { name: 'roadmap' },
    label: '技能树',
    meta: s3.totalEarnedExp > 0 ? `${s3.totalEarnedExp} XP` : '',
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
      <span class="brand-name">知行 CodeLab</span>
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
        <span v-if="tab.meta" class="nav-meta">{{ tab.meta }}</span>
      </RouterLink>
    </nav>

    <div class="header-actions">
      <span v-if="oauthNotice" class="oauth-notice">{{ oauthNotice }}</span>

      <button
        type="button"
        class="theme-icon-btn"
        :title="theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'"
        :aria-label="theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'"
        @click="toggleTheme"
      >
        <Sun v-if="theme === 'dark'" :size="15" aria-hidden="true" />
        <Moon v-else :size="15" aria-hidden="true" />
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
        <span class="zh-monogram" aria-hidden="true">知</span>
        <span>知乎登录</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.shell-header {
  position: sticky;
  top: 0;
  z-index: 50;
  background: var(--nav-glass);
  backdrop-filter: saturate(180%) blur(20px);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  color: var(--ink);
  padding: 0 24px;
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid var(--border-soft);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  white-space: nowrap;
  text-decoration: none;
  color: var(--ink);
  flex: none;
}

.brand-logo {
  height: 24px;
  width: auto;
  object-fit: contain;
  display: block;
}

.brand-name {
  font-weight: 650;
  font-size: 14.5px;
  letter-spacing: -0.02em;
  color: var(--ink);
}

.nav-tabs {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 980px;
  background: var(--seg-bg);
  overflow-x: auto;
  scrollbar-width: none;
}

.nav-tabs::-webkit-scrollbar {
  display: none;
}

.nav-sliding-pill {
  position: absolute;
  top: 3px;
  left: 0;
  border-radius: 980px;
  background: var(--seg-active);
  box-shadow: var(--seg-shadow);
  pointer-events: none;
  z-index: 0;
  transition:
    transform 0.3s cubic-bezier(0.32, 1.2, 0.56, 1),
    width 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.16s ease;
}

.nav-tab {
  position: relative;
  z-index: 1;
  height: 30px;
  padding: 0 15px;
  border-radius: 980px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  flex: none;
  text-decoration: none;
  transition: background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.nav-tab:hover {
  color: var(--ink);
}

.nav-tab.active {
  background: var(--seg-active);
  color: var(--ink);
  font-weight: 600;
  box-shadow: var(--seg-shadow);
}

.nav-tabs.pill-ready .nav-tab.active {
  background: transparent;
  box-shadow: none;
}

.nav-meta {
  font-size: 10.5px;
  font-family: var(--mono);
  color: var(--muted);
}

.nav-tab.active .nav-meta {
  color: var(--indigo);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  flex: none;
}

.oauth-notice {
  font-size: 11.5px;
  padding: 4px 10px;
  border-radius: 980px;
  background: var(--emerald-soft);
  color: var(--emerald-deep);
  font-weight: 550;
}

.theme-icon-btn {
  width: 32px;
  height: 32px;
  border-radius: 980px;
  border: 1px solid var(--border-soft);
  background: var(--card-solid);
  color: var(--ink-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease, color 0.15s ease;
}

.theme-icon-btn:hover {
  background: var(--card-tint);
  color: var(--ink);
}

.zhihu-login-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  background: var(--indigo-soft);
  border: none;
  color: var(--indigo);
  border-radius: 980px;
  padding: 0 12px 0 8px;
  font-size: 12px;
  font-weight: 600;
  transition: background 0.15s ease, color 0.15s ease;
}

.zhihu-login-btn:hover:not(:disabled) {
  background: var(--indigo);
  color: #ffffff;
}

.zh-monogram {
  width: 17px;
  height: 17px;
  border-radius: 5px;
  background: var(--indigo);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.user-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  background: var(--card-solid);
  border: 1px solid var(--border-strong);
  border-radius: 980px;
  padding: 0 8px 0 4px;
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
  background: var(--indigo);
  color: #ffffff;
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

@media (max-width: 960px) {
  .shell-header {
    padding: 0 14px;
  }
  .hide-narrow {
    display: none;
  }
}
</style>
