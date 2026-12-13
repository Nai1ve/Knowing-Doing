<script setup lang="ts">
import { isOfflineDemoMode } from '@/services/offlineDemo'
import { useRouter } from 'vue-router'
import { TRACKS, type CareerTrackKey } from '@/data/pathwayConfig'
import { useTheme } from '@/composables/useTheme'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { markCoverSeen } from '@/utils/onboarding'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const s3 = useS3JourneyStore()
const auth = useAuthStore()
const { theme, logoSrc, toggleTheme } = useTheme()
async function enter(track: CareerTrackKey) {
  markCoverSeen()
  const session = await auth.bootstrapSession()
  if (session) s3.switchLearner(session.learnerId)
  s3.selectTrack(track)
  await router.push({ name: 'roadmap' })
}
</script>
<template>
  <div class="gallery">
    <header class="cover-nav">
      <span><img :src="logoSrc" alt="" />知行</span>
      <small v-if="isOfflineDemoMode()" style="margin-left:auto;color:var(--ink-soft)">离线保底</small>
      <button class="theme-button" aria-label="切换日夜模式" @click="toggleTheme">
        {{ theme === 'dark' ? '☀' : '☾' }}
      </button>
    </header>
    <section class="cover-stage">
      <div class="cover-hero">
        <h1 class="cover-title">知其然问 AI，<br />知其所以然靠<em>知行</em></h1>
        <p class="cover-concept">借知乎前人的真实经验，亲手走完必经弯路，把你的实证回馈后来者。</p>
      </div>
      <div class="track-grid">
        <button v-for="(track, key) in TRACKS" :key="key" class="track-card" @click="enter(key)">
          <div>
            <span class="track-pathway">✦ {{ track.pathwayName }}</span>
            <h3>{{ track.name }}</h3>
            <p class="track-focus">{{ track.focus }}</p>
          </div>
          <div class="track-cta"><span>选择开始</span><span>→</span></div>
        </button>
      </div>
    </section>
  </div>
</template>
