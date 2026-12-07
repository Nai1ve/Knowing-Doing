<script setup lang="ts">
import { computed } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppTopNav from './AppTopNav.vue'

const route = useRoute()
const currentPage = computed(() => String(route.name ?? 'overview'))
// Auth and cover are standalone screens without the top nav.
const isAuthPage = computed(() => currentPage.value === 'auth' || currentPage.value === 'cover')
const isFullBleedS3Page = computed(() => ['overview', 'writing', 'start', 'roadmap', 'roadmap-node'].includes(currentPage.value))
</script>

<template>
  <div class="app-window" aria-label="知行学习系统">
    <AppTopNav v-if="!isAuthPage" />
    <main class="s3-main-shell" :class="{ 'auth-shell': isAuthPage, 'legacy-padded': !isAuthPage && !isFullBleedS3Page }">
      <RouterView v-slot="{ Component, route: activeRoute }">
        <Transition name="page-fade" mode="out-in">
          <component :is="Component" :key="activeRoute.path" />
        </Transition>
      </RouterView>
    </main>
  </div>
</template>

<style scoped>
.app-window {
  width: 100%;
  min-height: 100dvh;
}

.s3-main-shell {
  min-width: 0;
  min-height: calc(100dvh - 52px);
}

.auth-shell {
  min-height: 100dvh;
}

.legacy-padded {
  max-width: 1320px;
  margin: 0 auto;
  padding: 24px 28px 48px;
}

.page-fade-enter-active,
.page-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.page-fade-enter-from {
  opacity: 0;
  transform: translateY(5px);
}

.page-fade-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

@media (max-width: 720px) {
  .legacy-padded {
    padding: 18px 14px 36px;
  }
}
</style>
