<script setup lang="ts">
import {
  ArrowRight,
  BookOpen,
  Compass,
  ExternalLink,
  Flame,
  Loader2,
  Play,
  Sparkles,
  Terminal,
} from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  getZhihuShowcase,
  launchZhihuShowcaseCase,
  streamZhidaAnswer,
  type ZhihuShowcaseScenario,
} from '@/api/zhihuService'
import { usePlanningAgentStore } from '@/stores/planningAgent'

const props = withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })

const router = useRouter()
const planning = usePlanningAgentStore()

const loading = ref(true)
const error = ref<string | null>(null)
const scenarios = ref<ZhihuShowcaseScenario[]>([])
const workspaceEnabled = ref(false)
const zhihuConfigured = ref(false)
const activeFilter = ref<'all' | 'redis' | 'mysql' | 'kafka' | 'linux_shell'>('all')
const launchingId = ref<string | null>(null)
const planningId = ref<string | null>(null)
const actionError = ref<string | null>(null)
const expandedExcerpts = ref<Record<string, boolean>>({})
const zhidaState = ref<Record<string, { loading: boolean; content: string; error: string | null }>>({})

const filterOptions: Array<{ key: 'all' | 'redis' | 'mysql' | 'kafka' | 'linux_shell'; label: string }> = [
  { key: 'all', label: '全部精选' },
  { key: 'redis', label: '缓存 & Redis' },
  { key: 'mysql', label: 'MySQL 索引与锁' },
  { key: 'kafka', label: 'Kafka 消息队列' },
  { key: 'linux_shell', label: 'Linux 排障' },
]

const filteredScenarios = computed(() => {
  const list =
    activeFilter.value === 'all'
      ? scenarios.value
      : scenarios.value.filter((item) => item.domainKey === activeFilter.value)
  return props.compact ? list.slice(0, 3) : list
})

async function loadShowcase() {
  loading.value = true
  error.value = null
  try {
    const res = await getZhihuShowcase()
    scenarios.value = res.scenarios ?? []
    workspaceEnabled.value = Boolean(res.workspaceEnabled)
    zhihuConfigured.value = Boolean(res.zhihuConfigured)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载知乎精选案例失败'
  } finally {
    loading.value = false
  }
}

async function handleLaunchWorkspace(scenario: ZhihuShowcaseScenario) {
  if (launchingId.value) return
  launchingId.value = scenario.scenarioId
  actionError.value = null
  try {
    const res = await launchZhihuShowcaseCase(scenario.scenarioId)
    await router.push({
      name: 'code-workspace',
      params: { workspaceRunId: res.workspaceRunId },
      query: { from: 'showcase' },
    })
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : '启动代码工作区失败，请稍后重试'
  } finally {
    launchingId.value = null
  }
}

async function handleStartPlanning(scenario: ZhihuShowcaseScenario) {
  if (planningId.value) return
  planningId.value = scenario.scenarioId
  actionError.value = null
  try {
    const session = await planning.start(scenario.planningGoal)
    if (session) {
      await router.push({ name: 'planning', params: { sessionId: session.id } })
    }
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : '创建规划对话失败'
  } finally {
    planningId.value = null
  }
}

async function handleAskZhida(scenario: ZhihuShowcaseScenario) {
  const current = zhidaState.value[scenario.scenarioId]
  if (current?.loading) return
  zhidaState.value = {
    ...zhidaState.value,
    [scenario.scenarioId]: { loading: true, content: '', error: null },
  }
  try {
    const context = scenario.articles
      .slice(0, 2)
      .map((a) => `《${a.title}》(${a.author}): ${a.excerpt.slice(0, 220)}`)
      .join('\n')
    await streamZhidaAnswer(scenario.zhidaPrompt, context, (delta) => {
      const state = zhidaState.value[scenario.scenarioId]
      if (!state) return
      zhidaState.value = {
        ...zhidaState.value,
        [scenario.scenarioId]: { ...state, content: state.content + delta },
      }
    })
    const finalState = zhidaState.value[scenario.scenarioId]
    if (finalState) {
      zhidaState.value = {
        ...zhidaState.value,
        [scenario.scenarioId]: { ...finalState, loading: false },
      }
    }
  } catch (err) {
    zhidaState.value = {
      ...zhidaState.value,
      [scenario.scenarioId]: {
        loading: false,
        content: zhidaState.value[scenario.scenarioId]?.content ?? '',
        error: err instanceof Error ? err.message : '知乎直答调用失败',
      },
    }
  }
}

function toggleExcerpt(key: string) {
  expandedExcerpts.value = {
    ...expandedExcerpts.value,
    [key]: !expandedExcerpts.value[key],
  }
}

onMounted(() => {
  void loadShowcase()
})
</script>

<template>
  <section class="zhihu-showcase" :class="{ compact }" aria-labelledby="zhihu-showcase-heading">
    <header class="showcase-head">
      <div>
        <div class="eyebrow">
          <Flame :size="12" aria-hidden="true" />
          <span>知乎真问题实战精选 · 八股背后的工程精华</span>
        </div>
        <h2 id="zhihu-showcase-heading">
          {{ compact ? '不想先填规划？直接挑一个知乎真实线上故障开练' : '从知乎真实工程事故切入：2 分钟碰壁实测，再定制你的晋升路线' }}
        </h2>
        <p class="head-desc">
          每个案例均绑定知乎开放平台真实抓取的高赞专栏与回答。点「立即动手实测」无需填写长问卷，直接进入沙箱代码工作区运行
          <code>pytest -q</code> 复现故障并用 Tutor 引导手写修复。
        </p>
      </div>
      <div class="head-badges">
        <span class="badge-live">知乎 OpenAPI · {{ scenarios.length }} 个真实场景</span>
        <span v-if="zhihuConfigured" class="badge-ok">直答已接通</span>
      </div>
    </header>

    <div v-if="!compact && scenarios.length > 0" class="filter-bar" role="tablist" aria-label="案例领域筛选">
      <button
        v-for="tab in filterOptions"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-selected="activeFilter === tab.key"
        class="filter-pill"
        :class="{ active: activeFilter === tab.key }"
        @click="activeFilter = tab.key"
      >
        {{ tab.label }}
      </button>
    </div>

    <div v-if="actionError" class="action-error" role="alert">{{ actionError }}</div>

    <div v-if="loading" class="showcase-loading">
      <Loader2 :size="15" class="spin" aria-hidden="true" />
      <span>正在加载知乎真实工程案例库…</span>
    </div>
    <div v-else-if="error" class="showcase-error">
      <span>{{ error }}</span>
      <button type="button" class="ghost-btn" @click="loadShowcase">重试</button>
    </div>

    <div v-else class="scenario-list">
      <article
        v-for="scenario in filteredScenarios"
        :key="scenario.scenarioId"
        class="scenario-card"
        :class="{ featured: scenario.featured && !compact }"
      >
        <div class="card-top">
          <div class="card-meta">
            <span class="act-tag" :class="{ hot: scenario.featured }">{{ scenario.act }}</span>
            <span class="domain-tag">{{ scenario.domain }}</span>
          </div>
          <h3>{{ scenario.labTitle }}</h3>
          <p class="bagu-essence"><strong>八股真义：</strong>{{ scenario.baguEssence }}</p>
          <div class="verifier-line">
            <Terminal :size="12" aria-hidden="true" />
            <span><strong>Verifier 验收红线：</strong>{{ scenario.verifierTarget }}</span>
          </div>
        </div>

        <div class="articles-block">
          <div class="articles-title">
            <BookOpen :size="12" aria-hidden="true" />
            <span>知乎真实出处（{{ scenario.articles.length }} 篇已入库）</span>
          </div>
          <ul class="article-list">
            <li v-for="article in scenario.articles" :key="article.externalId" class="article-item">
              <div class="article-row">
                <a :href="article.url" target="_blank" rel="noopener noreferrer" class="article-link">
                  <span class="type-pill">{{ article.contentType === 'Answer' ? '回答' : '专栏' }}</span>
                  <span class="article-title">{{ article.title }}</span>
                  <ExternalLink :size="11" aria-hidden="true" />
                </a>
                <span class="article-author">{{ article.author }}</span>
                <button
                  type="button"
                  class="excerpt-toggle"
                  @click="toggleExcerpt(`${scenario.scenarioId}:${article.externalId}`)"
                >
                  {{ expandedExcerpts[`${scenario.scenarioId}:${article.externalId}`] ? '收起摘录' : '看原摘录' }}
                </button>
              </div>
              <p
                v-if="expandedExcerpts[`${scenario.scenarioId}:${article.externalId}`]"
                class="article-excerpt"
              >
                {{ article.excerpt }}
              </p>
            </li>
          </ul>
        </div>

        <div v-if="zhidaState[scenario.scenarioId]" class="zhida-panel">
          <div class="zhida-head">
            <Sparkles :size="12" aria-hidden="true" />
            <span>知乎直答 · 工程原理共识</span>
            <Loader2 v-if="zhidaState[scenario.scenarioId]?.loading" :size="12" class="spin" aria-hidden="true" />
          </div>
          <p v-if="zhidaState[scenario.scenarioId]?.error" class="zhida-err">
            {{ zhidaState[scenario.scenarioId]?.error }}
          </p>
          <p v-else class="zhida-text">
            {{ zhidaState[scenario.scenarioId]?.content || '正在检索知乎直答…' }}
          </p>
        </div>

        <footer class="card-actions">
          <button
            type="button"
            class="primary-cta"
            :disabled="Boolean(launchingId) || !workspaceEnabled"
            @click="handleLaunchWorkspace(scenario)"
          >
            <Loader2 v-if="launchingId === scenario.scenarioId" :size="13" class="spin" aria-hidden="true" />
            <Play v-else :size="13" aria-hidden="true" />
            <span>{{ launchingId === scenario.scenarioId ? '正在拉起沙箱工作区…' : '立即动手实测（极速工作区）' }}</span>
          </button>

          <button
            type="button"
            class="secondary-cta"
            :disabled="Boolean(planningId)"
            @click="handleStartPlanning(scenario)"
          >
            <Compass :size="13" aria-hidden="true" />
            <span>{{ planningId === scenario.scenarioId ? '正在进入规划…' : '以此问题定制路线' }}</span>
            <ArrowRight :size="12" aria-hidden="true" />
          </button>

          <button
            type="button"
            class="ghost-cta"
            :disabled="Boolean(zhidaState[scenario.scenarioId]?.loading)"
            @click="handleAskZhida(scenario)"
          >
            <Sparkles :size="12" aria-hidden="true" />
            <span>问知乎直答</span>
          </button>
        </footer>
      </article>
    </div>
  </section>
</template>

<style scoped>
.zhihu-showcase {
  margin-top: 32px;
  padding-top: 22px;
  border-top: 2px solid var(--ink);
}
.zhihu-showcase.compact {
  margin-top: 28px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.showcase-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--orange);
  font: 600 10px var(--mono);
  letter-spacing: 0.4px;
  text-transform: uppercase;
}
.showcase-head h2 {
  margin: 8px 0 0;
  color: var(--ink);
  font: 400 clamp(20px, 2.4vw, 27px)/1.28 var(--serif);
}
.head-desc {
  max-width: 720px;
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.65;
}
.head-desc code {
  padding: 1px 4px;
  background: var(--paper-deep);
  border: 1px solid var(--line);
  font: 10px var(--mono);
  color: var(--ink);
}
.head-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 0 0 auto;
}
.badge-live,
.badge-ok {
  padding: 4px 8px;
  font: 9px var(--mono);
  border: 1px solid var(--line);
  background: var(--paper-deep);
  color: var(--ink);
  white-space: nowrap;
}
.badge-ok {
  border-color: #8dad99;
  background: var(--green-soft);
  color: #356947;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}
.filter-pill {
  padding: 5px 10px;
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--muted);
  font: 10px var(--mono);
  cursor: pointer;
}
.filter-pill.active {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--paper);
}
.action-error,
.showcase-error {
  margin-top: 12px;
  padding: 9px 12px;
  border-left: 3px solid var(--red);
  background: var(--red-soft);
  color: var(--red);
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.showcase-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 18px;
  color: var(--muted);
  font: 11px var(--mono);
}
.scenario-list {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
  margin-top: 16px;
}
.scenario-card {
  padding: 16px 18px;
  border: 1px solid var(--line);
  background: var(--paper);
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.scenario-card.featured {
  border-left: 4px solid var(--orange);
  background: linear-gradient(180deg, var(--orange-soft) 0%, var(--paper) 34%);
}
.card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.act-tag,
.domain-tag {
  padding: 2px 7px;
  font: 9px var(--mono);
  border: 1px solid var(--line);
  background: var(--paper-deep);
  color: var(--muted);
}
.act-tag.hot {
  border-color: #c57652;
  background: var(--orange-soft);
  color: #994d2c;
}
.card-top h3 {
  margin: 8px 0 0;
  color: var(--ink);
  font: 500 18px/1.3 var(--serif);
}
.bagu-essence {
  margin: 7px 0 0;
  color: #3d4743;
  font-size: 11.5px;
  line-height: 1.6;
}
.verifier-line {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 8px;
  padding: 6px 9px;
  background: var(--paper-deep);
  border-left: 2px solid var(--blue);
  color: #364552;
  font: 10px/1.5 var(--mono);
}
.verifier-line svg {
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--blue);
}
.articles-block {
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}
.articles-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font: 10px var(--mono);
}
.article-list {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.article-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
}
.article-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--blue);
  text-decoration: none;
}
.article-link:hover .article-title {
  text-decoration: underline;
}
.type-pill {
  padding: 1px 5px;
  border: 1px solid #b5c3db;
  background: #f0f4fa;
  color: var(--blue);
  font: 9px var(--mono);
}
.article-author {
  color: var(--muted);
  font: 9.5px var(--mono);
}
.excerpt-toggle {
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font: 9px var(--mono);
  cursor: pointer;
}
.article-excerpt {
  margin: 6px 0 0;
  padding: 8px 10px;
  background: var(--paper-deep);
  color: #46504c;
  font-size: 10.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  max-height: 160px;
  overflow-y: auto;
}
.zhida-panel {
  padding: 10px 12px;
  border-left: 3px solid var(--blue);
  background: #f4f7fb;
}
.zhida-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--blue);
  font: 600 10px var(--mono);
}
.zhida-text {
  margin: 6px 0 0;
  color: #2f3b44;
  font-size: 11px;
  line-height: 1.65;
  white-space: pre-wrap;
}
.zhida-err {
  margin: 6px 0 0;
  color: var(--red);
  font-size: 10.5px;
}
.card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 6px;
}
.primary-cta,
.secondary-cta,
.ghost-cta,
.ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 11px;
  font-size: 10.5px;
  cursor: pointer;
}
.primary-cta {
  border: 1px solid #b66844;
  background: var(--orange-soft);
  color: #964a2a;
  font-weight: 500;
}
.primary-cta:hover:not(:disabled) {
  background: #f5dfd2;
}
.secondary-cta {
  border: 1px solid #9db0d1;
  background: #f3f6fb;
  color: var(--blue);
}
.ghost-cta,
.ghost-btn {
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--muted);
}
.primary-cta:disabled,
.secondary-cta:disabled,
.ghost-cta:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 680px) {
  .showcase-head {
    flex-direction: column;
  }
  .excerpt-toggle {
    margin-left: 0;
  }
  .card-actions {
    flex-direction: column;
    align-items: stretch;
  }
  .primary-cta,
  .secondary-cta,
  .ghost-cta {
    justify-content: center;
  }
}
</style>
