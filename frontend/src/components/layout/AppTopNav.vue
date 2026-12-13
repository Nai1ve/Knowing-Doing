<script setup lang="ts">
import { isOfflineDemoMode } from '@/services/offlineDemo'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { TRACKS, type CareerTrackKey } from '@/data/pathwayConfig'
import { Sun, Moon, LogOut, Home } from 'lucide-vue-next'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { useAuthStore } from '@/stores/auth'
import { useTheme } from '@/composables/useTheme'

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()
const authStore = useAuthStore()

const routeName = computed(() => String(route.name ?? 'overview'))
const { theme, logoSrc, toggleTheme } = useTheme()
const roleMenu = ref<HTMLDetailsElement | null>(null)
function closeMenu(event: PointerEvent) {
  if (roleMenu.value && !roleMenu.value.contains(event.target as Node)) roleMenu.value.open = false
}
function dismissMenu() {
  if (!roleMenu.value) return
  roleMenu.value.open = false
  roleMenu.value.querySelector('summary')?.focus()
}
function changeRole(track: CareerTrackKey) {
  s3.selectTrack(track)
  dismissMenu()
  if (route.query.sandbox || route.query.dynamicTopic) void router.replace({ name: 'overview' })
}
const oauthBusy = ref(false)
const oauthNotice = ref('')

const isZhihuLoggedIn = computed(() => Boolean(authStore.session?.auth.authenticated))
const zhihuDisplayName = computed(() => authStore.session?.auth.profile?.displayName || '知乎用户')
const zhihuAvatarUrl = computed(() => authStore.session?.auth.profile?.avatarUrl || null)

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleNavResize)
    document.addEventListener('pointerdown', closeMenu)
  }
  void nextTick(() => syncNavPill())

  if (route.query.connection === 'zhihu') {
    const result = String(route.query.result ?? '')
    if (result === 'connected') {
      await authStore.refreshAfterOAuth()
      oauthNotice.value = '知乎账号已登录'
      setTimeout(() => {
        oauthNotice.value = ''
      }, 4000)
    } else if (result === 'failed') {
      oauthNotice.value = '知乎授权未完成，请重试'
      setTimeout(() => {
        oauthNotice.value = ''
      }, 4500)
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
  { key: 'roadmap', label: '成长地图', active: ['roadmap', 'roadmap-node'].includes(routeName.value) },
  { key: 'overview', label: '真题实操', active: ['overview', 'code-workspace'].includes(routeName.value) },
  { key: 'writing', label: '实证复盘', active: routeName.value === 'writing' },
])
watch([routeName, () => s3.digestionByTrack[s3.activeTrack]], () => {
  void nextTick(() => syncNavPill())
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleNavResize)
    document.removeEventListener('pointerdown', closeMenu)
  }
})

async function handleZhihuLogin() {
  oauthBusy.value = true
  try {
    const ok = await authStore.authorize('zhihu', route.fullPath)
    if (!ok) {
      oauthNotice.value = authStore.callbackMessage || '知乎 OAuth 暂不可用'
      setTimeout(() => {
        oauthNotice.value = ''
      }, 4000)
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
    setTimeout(() => {
      oauthNotice.value = ''
    }, 3000)
  } finally {
    oauthBusy.value = false
  }
}
</script>

<template>
  <header class="shell-header">
    <div class="brand-group">
      <RouterLink :to="{ name: 'cover', query: { stay: '1' } }" class="brand" title="回到首页">
        <img :src="logoSrc" alt="" class="brand-logo" />
        <span class="brand-name">知行</span>
      </RouterLink>

      <details ref="roleMenu" class="role-menu" @keydown.esc.prevent="dismissMenu">
        <summary class="role-select" :aria-label="'切换职业途径，当前为' + s3.pathway.pathwayName">
          <span class="long-name">{{ s3.pathway.pathwayName }}</span
          ><span class="short-name">{{ s3.pathway.shortName }}</span> ⇄
        </summary>
        <div class="role-options">
          <strong>切换职业途径</strong>
          <button
            v-for="(track, key) in TRACKS"
            :key="key"
            :aria-current="key === s3.activeTrack"
            @click="changeRole(key)"
          >
            {{ track.name }} <span>✦ {{ track.pathwayName }}</span> {{ key === s3.activeTrack ? '✓' : '' }}
          </button>
          <div class="role-divider" role="separator" />
          <RouterLink
            :to="{ name: 'cover', query: { stay: '1' } }"
            class="role-home-item"
            @click="roleMenu && (roleMenu.open = false)"
          >
            ← 返回首页封面
          </RouterLink>
        </div>
      </details>
    </div>
    <nav ref="navRef" class="nav-tabs" :class="{ 'pill-ready': pillReady }" aria-label="主功能导航">
      <span class="nav-sliding-pill" :style="pillStyle" aria-hidden="true" />
      <RouterLink
        v-for="tab in tabs"
        :key="tab.key"
        :to="{ name: tab.key }"
        class="nav-tab"
        :class="{ active: tab.active }"
        :aria-current="tab.active ? 'page' : undefined"
      >
        <span>{{ tab.label }}</span>
        <span v-if="tab.key === 'writing' && s3.verifiedAttempt" class="nav-meta">1</span>
      </RouterLink>
    </nav>

    <div class="header-actions">
      <small v-if="isOfflineDemoMode()" class="offline-mark">离线保底</small>
      <span v-if="oauthNotice" class="oauth-notice">{{ oauthNotice }}</span>

      <RouterLink
        :to="{ name: 'cover', query: { stay: '1' } }"
        class="home-nav-btn"
        title="返回首页封面"
        aria-label="返回首页封面"
      >
        <Home :size="14" aria-hidden="true" />
        <span>首页</span>
      </RouterLink>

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
        v-else-if="!isOfflineDemoMode()"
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
.offline-mark {
  color: var(--ink-soft);
  font-size: 11px;
}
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
  padding: 5px 10px 5px 6px;
  margin-left: -6px;
  border-radius: 980px;
  transition: background 0.15s ease;
}

.brand:hover {
  background: var(--surface-muted);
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
  transition:
    background 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease;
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
  transition:
    background 0.15s ease,
    color 0.15s ease;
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
  transition:
    background 0.15s ease,
    color 0.15s ease;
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
.brand-group {
  display: flex;
  gap: 12px;
  align-items: center;
}
.short-name {
  display: none;
}
.role-options strong {
  display: block;
  padding: 10px 12px;
  color: var(--ink-2);
  font-size: 13px;
}
.role-select:hover,
details[open] .role-select {
  background: var(--accent-soft);
  border-color: var(--accent);
}
.role-select:active {
  transform: scale(0.96);
}
.role-select {
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 24px;
  padding: 6px 10px;
}
.nav-tab .nav-meta,
.nav-tab.active .nav-meta {
  background: var(--ok-soft);
  color: var(--ok);
  padding: 0 6px;
  border-radius: 999px;
  font-size: 13px;
}
.role-menu {
  position: relative;
}
.role-select {
  list-style: none;
  cursor: pointer;
  font-weight: 550;
}
.role-select::-webkit-details-marker {
  display: none;
}
.role-options {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 5;
  width: max-content;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: var(--shadow-lg);
}
.role-options button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 9px 12px;
  border: 0;
  background: transparent;
  color: var(--ink);
  border-radius: 10px;
}
.role-options button:hover {
  background: var(--surface-muted);
}
.role-options span {
  color: var(--mystic);
  margin-left: 8px;
  font-size: 13px;
}
.role-divider {
  height: 1px;
  background: var(--border);
  margin: 5px 6px;
}
.role-options .role-home-item {
  display: block;
  width: 100%;
  box-sizing: border-box;
  text-align: left;
  padding: 9px 12px;
  border-radius: 10px;
  text-decoration: none;
  color: var(--ink-2);
  font-size: 13.5px;
  font-weight: 520;
}
.role-options .role-home-item:hover {
  background: var(--surface-muted);
  color: var(--ink);
}
.home-nav-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border-radius: 980px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink-2);
  font-size: 13px;
  font-weight: 560;
  text-decoration: none;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}
.home-nav-btn:hover {
  background: var(--surface-muted);
  border-color: var(--accent);
  color: var(--ink);
}
@media (min-width: 900px) {
  .shell-header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
  }
  .header-actions {
    justify-self: end;
  }
}
.shell-header {
  height: 62px;
}
@media (max-width: 760px) {
  .shell-header {
    flex-wrap: wrap;
    height: auto;
    padding: 10px;
    gap: 8px;
  }
  .nav-tabs {
    order: 3;
    justify-content: center;
    margin: auto;
  }
  .short-name {
    display: inline;
  }
  .role-options {
    left: -60px;
  }
  .nav-tabs {
    flex-basis: 100%;
  }
  .nav-tab {
    padding: 0 10px;
  }
  .long-name {
    display: none;
  }
}
</style>
