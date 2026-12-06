<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WritingArticleWorkspace from '@/components/writing/WritingArticleWorkspace.vue'
import WritingDraftProgress from '@/components/writing/WritingDraftProgress.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { useWritingStore } from '@/stores/writing'
import { usePracticeStore } from '@/stores/practice'
import type { ProductWritingBlock } from '@/types/product'

interface S3ArticleBlock {
  id: string
  heading: string
  body: string
  rewritten: string
  showRewrite: boolean
}

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()
const writingStore = useWritingStore()
const practiceStore = usePracticeStore()

const broadcastText = ref('[Writing Agent 待命] 等待触发：将读取第一幕真实运行日志、手写代码变更与知乎参考源…')
const blocks = ref<S3ArticleBlock[]>([])
const highlightedEvidenceId = ref<string | null>(null)
const showBackendWorkspace = ref(false)
const copyFeedback = ref<string | null>(null)

const activeRunId = computed(
  () => (typeof route.query.runId === 'string' ? route.query.runId : null) ?? s3.lastPracticeRunId ?? writingStore.runId,
)

const honestyNote = computed(() => {
  if (s3.honestyStatus === 'independent_verified') return '独立验证完成 (independent_verified)'
  if (s3.honestyStatus === 'guided_completed') return '引导完成 (guided_completed)'
  return s3.runs.length ? '仅复现故障，尚未通关' : '待实验完成后写入'
})

function buildBlocksFromS3Runs(): S3ArticleBlock[] {
  const failRun = s3.runs.find((r) => !r.passedAll) ?? s3.runs[0]
  const passRun = [...s3.runs].reverse().find((r) => r.passedAll)
  const fRef = failRun ? `[${failRun.runNumber}]` : '[1]'
  const pRef = passRun ? `[${passRun.runNumber}]` : fRef
  const failStats = failRun
    ? `实测 ${failRun.metricBeforeLabel} 为 ${failRun.metricAfterValue}（延迟 ${failRun.latencyAfter}）`
    : '在高并发窗口期内触发穿透故障'
  const passStats = passRun
    ? `实测将 ${passRun.metricBeforeLabel} 压降至 ${passRun.metricAfterValue}（延迟 ${passRun.latencyAfter}）`
    : '完成核心并发合并与异常清理边界优化'
  const title = passRun?.scenarioTitle ?? failRun?.scenarioTitle ?? '高并发缓存击穿防御（Singleflight）'

  return [
    {
      id: 'blk-1',
      heading: `1. 为什么背过八股，线上还是踩了「${title}」的坑？`,
      body: `在真实沙箱复现中，面对突发并发窗口期，常规写法依然无法阻挡瞬时击穿：${failStats} ${fRef}。`,
      rewritten: `仅靠记忆概念无法覆盖异步并发窗口期。在真实沙箱压测中，初始基线直接暴露故障：${failStats} ${fRef}。`,
      showRewrite: false,
    },
    {
      id: 'blk-2',
      heading: '2. 工程级根治方案与真实压测对比',
      body: `结合知乎高赞专栏共识 [zhihu]，通过进程内并发请求合并与 try/finally 异常槽位清理，手写优化后${passStats} ${pRef}。`,
      rewritten: `参考知乎社区一线实践 [zhihu]，补齐并发合并与异常释放闭环后，复测结果显著收敛：${passStats} ${pRef}。`,
      showRewrite: false,
    },
    {
      id: 'blk-3',
      heading: '3. 工程边界复盘与能力沉淀',
      body: `八股的本质是对系统并发时序与资源边界的控制。本次实测证据已自动归档并同步点亮计算机基石技能，跨软件/AI/嵌入式转职流派共享生效。`,
      rewritten: `工程优化的核心在于把不可控的并发窗口变成可验证的确定性指标；本次真实压测日志已沉淀为可追溯的能力证据。`,
      showRewrite: false,
    },
  ]
}

async function generateReviewArticle() {
  broadcastText.value = '[Tool] reading real sandbox runs[] & zhihu_search references...'
  blocks.value = buildBlocksFromS3Runs()
  if (activeRunId.value) {
    try {
      await writingStore.initialize(activeRunId.value)
      broadcastText.value = `✓ [Writing Agent 完成] 已基于 ${s3.runs.length} 条真实压测日志生成复盘文稿，并同步连接后端写作工作区。`
      return
    } catch {
      // keep S3 structured draft ready even if backend writing job is pending
    }
  }
  broadcastText.value = `✓ [Writing Agent 完成] 已基于 ${s3.runs.length} 条实测日志与知乎出处生成结构化复盘文稿。`
}

function humanizeAll() {
  if (!blocks.value.length) return
  blocks.value = blocks.value.map((b) => ({ ...b, body: b.rewritten, showRewrite: false }))
  broadcastText.value = '✓ 已完成全篇去 AI 味工程化润色，保留全部真实实测引用锚点。'
}

function acceptRewrite(blockId: string) {
  blocks.value = blocks.value.map((b) => (b.id === blockId ? { ...b, body: b.rewritten, showRewrite: false } : b))
}

function focusEvidence(evId: string) {
  highlightedEvidenceId.value = evId
  const el = document.getElementById(evId)
  el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function copyZhihuMarkdown() {
  if (!blocks.value.length) return
  const md = blocks.value.map((b) => `## ${b.heading}\n\n${b.body}`).join('\n\n')
  try {
    await navigator.clipboard.writeText(md)
    copyFeedback.value = '已复制知乎 Markdown！'
    setTimeout(() => {
      copyFeedback.value = null
    }, 2200)
  } catch {
    copyFeedback.value = '请手动选择文本复制'
  }
}

function editBackendBlock(block: ProductWritingBlock, content: string, immediate = false) {
  writingStore.queueBlockSave(block, content, immediate)
}

function renderTokens(text: string): Array<{ type: 'text' | 'cite'; value: string; target?: string }> {
  const parts: Array<{ type: 'text' | 'cite'; value: string; target?: string }> = []
  const regex = /(\[\d+\]|\[zhihu\])/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    }
    const token = match[0]
    if (token === '[zhihu]') {
      parts.push({ type: 'cite', value: '[知乎源]', target: 'ev-card-zhihu' })
    } else {
      const num = token.slice(1, -1)
      parts.push({ type: 'cite', value: token, target: `ev-card-${num}` })
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) parts.push({ type: 'text', value: text.slice(lastIndex) })
  return parts
}

onMounted(async () => {
  void practiceStore.loadHistory()
  if (s3.runs.length && !blocks.value.length) {
    blocks.value = buildBlocksFromS3Runs()
    broadcastText.value = `✓ 已自动载入第一幕 ${s3.runs.length} 条真实压测证据，可随时点击引用核查或润色。`
  }
})

onBeforeUnmount(() => writingStore.dispose())
</script>

<template>
  <div id="writing-title" class="s3-main-wrap">
    <div class="s3-section-banner">
      <div>
        <strong class="banner-title">✍ 实测复盘写作台（Writing Agent · 社区反哺输出）</strong>
        <div class="banner-sub">直接读取第一幕真实沙箱运行日志、代码变更与知乎引用，拒绝 AI 编造指标。</div>
      </div>
      <div class="banner-actions">
        <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="generateReviewArticle">
          ✍ 生成实测复盘文章
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="!blocks.length" @click="humanizeAll">
          ✨ 一键去 AI 味润色
        </button>
        <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" :disabled="!blocks.length" @click="copyZhihuMarkdown">
          {{ copyFeedback || '📋 复制为知乎 Markdown' }}
        </button>
        <button
          v-if="writingStore.article && writingStore.project"
          type="button"
          class="s3-btn s3-btn-sm s3-btn-pill"
          @click="showBackendWorkspace = !showBackendWorkspace"
        >
          {{ showBackendWorkspace ? '返回 S3 写作视图' : '展开后端深度编辑器' }}
        </button>
      </div>
    </div>

    <div class="tool-broadcast">{{ broadcastText }}</div>

    <div v-if="showBackendWorkspace && writingStore.article && writingStore.project" class="s3-glass-card">
      <WritingDraftProgress v-if="writingStore.draftRun && writingStore.draftRun.phase !== 'ready'" :draft="writingStore.draftRun" @retry="writingStore.retry" />
      <WritingArticleWorkspace
        v-else
        :project="writingStore.project"
        :document="writingStore.article"
        :save-state="writingStore.saveState"
        :active-block-id="writingStore.activeBlockId"
        :evidence="writingStore.evidence"
        :evidence-loading="writingStore.evidenceLoading"
        @edit="editBackendBlock"
        @evidence="writingStore.openEvidence"
        @close-evidence="writingStore.closeEvidence"
        @regenerate="writingStore.regenerate"
        @copy="copyZhihuMarkdown"
      />
    </div>

    <div v-else class="writing-grid">
      <aside class="s3-glass-card">
        <h3 class="panel-title">文章大纲目录</h3>
        <div v-if="blocks.length" class="toc-list">
          <a v-for="b in blocks" :key="b.id" :href="`#${b.id}`" class="toc-link">{{ b.heading }}</a>
        </div>
        <p v-else class="muted-note">生成复盘文章后自动呈现可跳转目录。</p>
        <hr class="divider" />
        <div class="honesty-box">
          <strong>知乎回流诚实度：</strong>
          <div class="honesty-val">{{ honestyNote }}</div>
        </div>
      </aside>

      <section class="s3-glass-card">
        <h3 class="panel-title">结构化正文（点击 <code>[1]</code> 核查右侧实测证据 · 支持局部改写）</h3>
        <div v-if="!blocks.length" class="empty-writing">
          <p>请先在第一幕跑至少一次真实沙箱压测，再点击上方「生成实测复盘文章」。</p>
          <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="router.push({ name: 'overview' })">
            前往第一幕运行压测 →
          </button>
        </div>
        <article v-for="blk in blocks" :key="blk.id" :id="blk.id" class="doc-block">
          <div class="doc-block-head">
            <h4>{{ blk.heading }}</h4>
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="blk.showRewrite = !blk.showRewrite">
              ✦ 局部改写
            </button>
          </div>
          <p class="doc-body">
            <template v-for="(tok, idx) in renderTokens(blk.body)" :key="idx">
              <button
                v-if="tok.type === 'cite'"
                type="button"
                class="cite-btn"
                @click="tok.target && focusEvidence(tok.target)"
              >
                {{ tok.value }}
              </button>
              <span v-else>{{ tok.value }}</span>
            </template>
          </p>
          <div v-if="blk.showRewrite" class="rewrite-preview">
            <div class="rewrite-text">{{ blk.rewritten }}</div>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="acceptRewrite(blk.id)">
              采纳改写
            </button>
          </div>
        </article>
      </section>

      <aside class="s3-glass-card">
        <div class="drawer-head">
          <h3 class="panel-title">实测证据核查抽屉</h3>
          <span class="mono-count">{{ s3.runs.length }} 条</span>
        </div>

        <div v-if="!s3.runs.length" class="muted-note">尚无运行记录。请回到第一幕运行压测。</div>
        <template v-else>
          <div
            v-for="run in s3.runs"
            :key="run.runNumber"
            :id="`ev-card-${run.runNumber}`"
            class="evidence-card"
            :class="{ highlight: highlightedEvidenceId === `ev-card-${run.runNumber}` }"
          >
            <div class="ev-top">
              <strong>[证据 #{{ run.runNumber }}] ({{ run.timestamp }})</strong>
              <span :class="run.passedAll ? 'ev-pass' : 'ev-fail'">{{ run.passedAll ? 'PASS' : 'FAIL' }}</span>
            </div>
            <div class="ev-meta">{{ run.metricBeforeLabel }}: {{ run.metricAfterValue }} | 延迟: {{ run.latencyAfter }}</div>
          </div>

          <div
            id="ev-card-zhihu"
            class="evidence-card"
            :class="{ highlight: highlightedEvidenceId === 'ev-card-zhihu' }"
          >
            <strong>[知乎真实源]</strong>
            <a :href="s3.runs[0].zhihuSourceUrl" target="_blank" rel="noopener noreferrer" class="ev-link">
              {{ s3.runs[0].zhihuSourceTitle }} ↗
            </a>
          </div>
        </template>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.banner-title { font-size: 18px; color: var(--ink); }
.banner-sub { font-size: 12.5px; color: var(--muted); margin-top: 3px; }
.banner-actions { display: flex; flex-wrap: wrap; gap: 8px; }

.tool-broadcast {
  background: var(--ide-bg);
  color: #cbd5e1;
  font-family: var(--mono);
  font-size: 12px;
  padding: 10px 14px;
  border-radius: 12px;
  margin-bottom: 14px;
}

.writing-grid {
  display: grid;
  grid-template-columns: 245px minmax(0, 1fr) 320px;
  gap: 16px;
  align-items: start;
}

@media (max-width: 1120px) {
  .writing-grid {
    grid-template-columns: 1fr;
  }
}

.panel-title {
  margin: 0 0 12px;
  font-size: 14px;
  color: var(--ink);
}

.toc-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.toc-link {
  font-size: 12.5px;
  padding: 6px 9px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid var(--border-soft);
  color: var(--ink);
  text-decoration: none;
}

.toc-link:hover {
  border-color: var(--indigo);
  color: var(--indigo-deep);
}

.muted-note {
  font-size: 12px;
  color: var(--muted);
  margin: 0;
}

.divider {
  border: none;
  border-top: 1px solid var(--border-soft);
  margin: 14px 0;
}

.honesty-box {
  font-size: 12px;
  color: var(--ink-soft);
}

.honesty-val {
  color: var(--indigo-deep);
  font-weight: 600;
  margin-top: 4px;
}

.empty-writing {
  padding: 28px 12px;
  text-align: center;
  color: var(--muted);
}

.doc-block {
  background: #fff;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 15px 17px;
  margin-bottom: 12px;
}

.doc-block-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 7px;
}

.doc-block-head h4 {
  margin: 0;
  font-size: 15.5px;
  color: var(--ink);
}

.doc-body {
  margin: 0;
  color: var(--ink-soft);
  line-height: 1.65;
}

.cite-btn {
  display: inline-block;
  font-family: var(--mono);
  font-size: 11px;
  background: var(--indigo-soft);
  color: var(--indigo-deep);
  border: 1px solid #c5ceff;
  border-radius: 5px;
  padding: 0 5px;
  margin: 0 2px;
}

.rewrite-preview {
  margin-top: 10px;
  background: var(--card-tint);
  border: 1px dashed #aeb8ff;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12.5px;
}

.rewrite-text {
  margin-bottom: 8px;
  color: var(--ink-soft);
}

.drawer-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.mono-count {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--indigo);
}

.evidence-card {
  background: #fff;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
  margin-bottom: 9px;
  font-size: 12px;
  transition: border-color 0.16s, box-shadow 0.16s;
}

.evidence-card.highlight {
  border-color: var(--indigo);
  box-shadow: 0 0 0 3px var(--indigo-soft);
}

.ev-top {
  display: flex;
  justify-content: space-between;
  margin-bottom: 4px;
}

.ev-pass { color: var(--emerald-deep); font-weight: 700; }
.ev-fail { color: var(--coral); font-weight: 700; }
.ev-meta { font-family: var(--mono); font-size: 11px; color: var(--ink-soft); }
.ev-link { display: block; margin-top: 4px; color: var(--zhihu); text-decoration: none; font-weight: 600; }
.ev-link:hover { text-decoration: underline; }
</style>
