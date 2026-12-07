<script setup lang="ts">
import { useRouter } from 'vue-router'
import { Moon, Sun } from 'lucide-vue-next'
import { useTheme } from '@/composables/useTheme'
import { useAuthStore } from '@/stores/auth'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { markCoverSeen } from '@/utils/onboarding'

const router = useRouter()
const authStore = useAuthStore()
const s3 = useS3JourneyStore()
const { theme, logoSrc, toggleTheme } = useTheme()

const STEPS = [
  { title: '知乎真问题', example: '热点 key 一过期，数据库就被打挂？3 篇高赞排障帖' },
  { title: 'AI 提炼原理', example: '知乎直答讲清：为什么要合并并发回源' },
  { title: '沙箱写代码验证', example: '50 个并发请求只回源 1 次，测试全绿' },
  { title: '复盘 · 点亮技能树', example: '自动生成复盘文章，技能节点点亮' },
]

function startDemo() {
  markCoverSeen()
  if (authStore.session?.learnerId && typeof s3.switchLearner === 'function') {
    s3.switchLearner(authStore.session.learnerId)
  }
  // Every cover entry starts the case from step 1 so the full loop is visible.
  s3.setLabStage('intro')
  void router.push({ name: 'overview' })
}
</script>

<template>
  <div class="cover-root">
    <header class="cover-bar">
      <span class="cover-brand">
        <img :src="logoSrc" alt="" class="cover-logo" />
        <span>知行 CodeLab</span>
      </span>
      <button
        type="button"
        class="cover-theme-btn"
        :aria-label="theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'"
        @click="toggleTheme"
      >
        <Sun v-if="theme === 'dark'" :size="15" aria-hidden="true" />
        <Moon v-else :size="15" aria-hidden="true" />
      </button>
    </header>

    <main class="cover-main">
      <span class="cover-eyebrow"><span class="zh-mark" aria-hidden="true">知</span>从知乎真实讨论中学工程</span>
      <h1 class="cover-title">
        把知乎上的技术讨论<br />
        变成你能<em>亲手跑通</em>的工程题
      </h1>

      <ol class="cover-flow" aria-label="学习闭环">
        <li v-for="(step, idx) in STEPS" :key="step.title" class="flow-step">
          <span class="flow-num mono">{{ idx + 1 }}</span>
          <strong class="flow-title">{{ step.title }}</strong>
          <span class="flow-example">{{ step.example }}</span>
        </li>
      </ol>
      <p class="cover-case-note">以「高并发缓存击穿」为例</p>

      <div class="cover-actions">
        <button type="button" class="cover-cta" @click="startDemo">
          ▶ 用一个真实案例体验<span class="cta-time">约 3 分钟</span>
        </button>
        <RouterLink :to="{ name: 'start' }" class="cover-alt" @click="markCoverSeen">选择其他方向 →</RouterLink>
      </div>
    </main>
  </div>
</template>

<style scoped>
.cover-root {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(1200px 520px at 50% -10%, var(--indigo-soft), transparent 70%),
    var(--canvas);
  color: var(--ink);
}

.cover-bar {
  height: 56px;
  padding: 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cover-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.cover-logo {
  height: 24px;
}

.cover-theme-btn {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--border-soft);
  background: var(--card-bg);
  color: var(--ink-soft);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.cover-main {
  flex: 1;
  width: min(1040px, 100%);
  margin: 0 auto;
  padding: 24px 28px 56px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.cover-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px 5px 6px;
  border-radius: 980px;
  background: var(--card-bg);
  box-shadow: var(--shadow-card);
  font-size: 13px;
  color: var(--ink-soft);
}

.zh-mark {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--zhihu);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  display: grid;
  place-items: center;
}

.cover-title {
  margin: 22px 0 0;
  font-size: clamp(30px, 4.6vw, 48px);
  line-height: 1.22;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.cover-title em {
  font-style: normal;
  color: var(--indigo);
}

.cover-flow {
  list-style: none;
  margin: 44px 0 0;
  padding: 0;
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  counter-reset: none;
}

.flow-step {
  position: relative;
  padding: 18px 16px 16px;
  border-radius: 16px;
  background: var(--card-bg);
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  text-align: left;
}

/* Connector arrow between steps */
.flow-step:not(:last-child)::after {
  content: '→';
  position: absolute;
  right: -12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 13px;
  color: var(--muted);
  z-index: 1;
}

.flow-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--indigo-soft);
  color: var(--indigo);
  font-size: 12px;
  font-weight: 700;
  display: grid;
  place-items: center;
}

.flow-title {
  font-size: 15px;
  font-weight: 650;
}

.flow-example {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink-soft);
}

.cover-case-note {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.cover-actions {
  margin-top: 36px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.cover-cta {
  height: 50px;
  padding: 0 28px;
  border: none;
  border-radius: 980px;
  background: var(--indigo);
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 113, 227, 0.28);
  transition: transform 0.15s ease, background 0.15s ease;
}

.cover-cta:hover {
  background: var(--indigo-deep);
  transform: translateY(-1px);
}

.cta-time {
  padding: 2px 8px;
  border-radius: 980px;
  background: rgba(255, 255, 255, 0.2);
  font-size: 12px;
  font-weight: 500;
}

.cover-alt {
  font-size: 13.5px;
  color: var(--ink-soft);
  text-decoration: none;
}

.cover-alt:hover {
  color: var(--indigo);
}

@media (max-width: 860px) {
  .cover-flow {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .flow-step:nth-child(2)::after {
    display: none;
  }
}

@media (max-width: 520px) {
  .cover-flow {
    grid-template-columns: 1fr;
  }
  .flow-step::after {
    display: none;
  }
}
</style>
