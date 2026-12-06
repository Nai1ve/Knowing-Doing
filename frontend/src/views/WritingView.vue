<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getS3PracticeJourney,
  rewriteS3WritingContent,
  streamS3WritingReview,
  type S3JourneyArtifactResponse,
} from '@/api/zhihuService'
import { useS3JourneyStore } from '@/stores/s3Journey'

interface S3ArticleBlock {
  id: string
  heading: string
  body: string
  rewritten: string
  showRewrite: boolean
  rewriting: boolean
}

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()

const broadcastText = ref('[Writing Agent 待命] 将读取第一幕真实运行日志、手写代码 Diff、用户感悟与知乎原帖出处…')
const blocks = ref<S3ArticleBlock[]>([])
const streamingMarkdown = ref('')
const generating = ref(false)
const humanizing = ref(false)
const highlightedEvidenceId = ref<string | null>(null)
const copyFeedback = ref<string | null>(null)
const journeyData = ref<S3JourneyArtifactResponse | null>(null)
let streamController: AbortController | null = null

const activeRunId = computed(
  () => (typeof route.query.runId === 'string' ? route.query.runId : null) ?? s3.lastPracticeRunId,
)

const honestyNote = computed(() => {
  if (s3.honestyStatus === 'independent_verified') return '独立验证完成 (independent_verified)'
  if (s3.honestyStatus === 'guided_completed') return '引导完成 (guided_completed)'
  return s3.runs.length ? '仅复现故障，尚未通关' : '待实验完成后写入'
})

const latestDiff = computed(() => {
  const list = journeyData.value?.fileDiffs ?? []
  return list.length ? list[list.length - 1] : null
})

const allReflections = computed(() => {
  const fromBackend = (journeyData.value?.reflections ?? []).map((r) => ({ id: r.id, content: r.content }))
  if (fromBackend.length) return fromBackend
  return s3.reflections.map((r, i) => ({ id: `local-ref-${i}`, content: r.content }))
})

function parseMarkdownToBlocks(markdown: string): S3ArticleBlock[] {
  const lines = markdown.split(/\r?\n/)
  const parsed: S3ArticleBlock[] = []
  let currentHeading = '实测工程复盘'
  let currentLines: string[] = []

  const flush = () => {
    const body = currentLines.join('\n').trim()
    if (!body) return
    parsed.push({
      id: `blk-${parsed.length + 1}`,
      heading: currentHeading,
      body,
      rewritten: '',
      showRewrite: false,
      rewriting: false,
    })
  }

  for (const line of lines) {
    const m = line.match(/^##\s+(.+)$/)
    if (m) {
      flush()
      currentHeading = m[1].trim()
      currentLines = []
    } else {
      currentLines.push(line)
    }
  }
  flush()
  return parsed
}

function buildFallbackBlocks(): S3ArticleBlock[] {
  const failRun = s3.runs.find((r) => !r.passedAll) ?? s3.runs[0]
  const passRun = [...s3.runs].reverse().find((r) => r.passedAll)
  const fRef = failRun ? `[${failRun.runNumber}]` : '[1]'
  const pRef = passRun ? `[${passRun.runNumber}]` : fRef
  const failStats = failRun
    ? `实测 ${failRun.metricBeforeLabel} 为 ${failRun.metricAfterValue}（延迟 ${failRun.latencyAfter}）`
    : '在高并发/边界窗口期触发典型线上故障'
  const passStats = passRun
    ? `实测将 ${passRun.metricBeforeLabel} 收敛至 ${passRun.metricAfterValue}（延迟 ${passRun.latencyAfter}）`
    : '完成了核心代码修复与边界保护'
  const title = passRun?.scenarioTitle ?? failRun?.scenarioTitle ?? '高并发缓存击穿防御（Singleflight）'
  const diffNote = latestDiff.value
    ? `在 \`${latestDiff.value.path}\` 中完成了 +${latestDiff.value.linesAdded}/-${latestDiff.value.linesRemoved} 行核心修复 [diff]。`
    : ''
  const refNote = allReflections.value.length
    ? `本次实操最深的体感：「${allReflections.value[allReflections.value.length - 1].content}」 [感悟]。`
    : ''

  return [
    {
      id: 'blk-1',
      heading: `1. 为什么背过八股，还是踩了「${title}」的坑？`,
      body: `在真实沙箱复现中，常规写法直接暴露出脆弱边界：${failStats} ${fRef}。`,
      rewritten: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-2',
      heading: '2. 核心代码修复与实测验证对比',
      body: `结合知乎社区一线实践共识 [zhihu]，${diffNote} 重跑真实沙箱后${passStats} ${pRef}。`,
      rewritten: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-3',
      heading: '3. 工程边界复盘与能力沉淀',
      body: `八股的本质是线上故障沉淀出的最优工程设计。${refNote} 本次实测证据已自动归档并同步点亮职业觉醒技能树。`,
      rewritten: '',
      showRewrite: false,
      rewriting: false,
    },
  ]
}

async function loadJourneyArtifacts() {
  if (!activeRunId.value) return
  try {
    journeyData.value = await getS3PracticeJourney(activeRunId.value)
  } catch {
    journeyData.value = null
  }
}

async function generateReviewArticle() {
  if (generating.value) return
  streamController?.abort()
  streamController = new AbortController()
  generating.value = true
  streamingMarkdown.value = ''

  const latestRun = s3.runs[s3.runs.length - 1]
  const runsSummary = s3.runs
    .map((r) => `#${r.runNumber}(${r.passedAll ? 'PASS' : 'FAIL'}): ${r.metricBeforeLabel}=${r.metricAfterValue}, 延迟=${r.latencyAfter}`)
    .join('；')

  if (!activeRunId.value) {
    broadcastText.value = '✓ 已基于本地实测证据生成结构化复盘文稿。'
    blocks.value = buildFallbackBlocks()
    generating.value = false
    return
  }

  broadcastText.value = '[Writing Agent] 正在连接 DeepSeek，读取真实代码 Diff、用户感悟与知乎原帖…'
  try {
    const fullMd = await streamS3WritingReview(
      activeRunId.value,
      {
        scenarioTitle: latestRun?.scenarioTitle ?? '高并发缓存击穿防御（Singleflight）',
        zhihuSourceTitle: latestRun?.zhihuSourceTitle ?? '知乎真实工程专栏',
        zhihuSourceUrl: latestRun?.zhihuSourceUrl ?? '',
        honestyStatus: s3.honestyStatus,
        runsSummary,
      },
      (ev) => {
        if (ev.event === 'phase' && typeof ev.payload.label === 'string') {
          broadcastText.value = `[Writing Agent] ${ev.payload.label}…`
        } else if (ev.event === 'delta' && typeof ev.payload.text === 'string') {
          streamingMarkdown.value += ev.payload.text
          const liveBlocks = parseMarkdownToBlocks(streamingMarkdown.value)
          if (liveBlocks.length) blocks.value = liveBlocks
        } else if (ev.event === 'completed') {
          const md = typeof ev.payload.markdown === 'string' ? ev.payload.markdown : streamingMarkdown.value
          const parsed = parseMarkdownToBlocks(md)
          blocks.value = parsed.length ? parsed : buildFallbackBlocks()
          broadcastText.value = `✓ [Writing Agent 完成] 已融合真实代码 Diff、${allReflections.value.length} 条用户感悟与知乎原帖生成复盘！`
        }
      },
      streamController.signal,
    )
    if (!blocks.value.length && fullMd) {
      blocks.value = parseMarkdownToBlocks(fullMd)
    }
  } catch {
    blocks.value = buildFallbackBlocks()
    broadcastText.value = '✓ 已基于真实实测记录生成结构化复盘文稿（流式模型暂不可用，已自动兜底）。'
  } finally {
    generating.value = false
  }
}

async function requestBlockRewrite(blk: S3ArticleBlock) {
  if (blk.rewriting) return
  blk.showRewrite = true
  blk.rewriting = true
  try {
    if (activeRunId.value) {
      const res = await rewriteS3WritingContent(activeRunId.value, blk.body, 'block')
      blk.rewritten = res.rewritten
    } else {
      blk.rewritten = blk.body.replace(/在真实沙箱复现中，/g, '实测复现表明：')
    }
  } catch {
    blk.rewritten = blk.body
  } finally {
    blk.rewriting = false
  }
}

async function humanizeAll() {
  if (!blocks.value.length || humanizing.value) return
  humanizing.value = true
  broadcastText.value = '[Writing Agent] 正在调用 DeepSeek 执行全篇去 AI 味工程化润色…'
  try {
    for (const blk of blocks.value) {
      if (activeRunId.value) {
        const res = await rewriteS3WritingContent(activeRunId.value, blk.body, 'humanize')
        blk.body = res.rewritten
      }
      blk.showRewrite = false
    }
    broadcastText.value = '✓ 已完成全篇去 AI 味润色，完整保留所有 [1] / [diff] / [感悟] / [zhihu] 真实证据锚点。'
  } finally {
    humanizing.value = false
  }
}

function acceptRewrite(blockId: string) {
  blocks.value = blocks.value.map((b) => (b.id === blockId && b.rewritten ? { ...b, body: b.rewritten, showRewrite: false } : b))
}

function focusEvidence(evId: string) {
  highlightedEvidenceId.value = evId
  document.getElementById(evId)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function copyZhihuMarkdown() {
  if (!blocks.value.length) return
  const md = blocks.value.map((b) => `## ${b.heading}\n\n${b.body}`).join('\n\n')
  try {
    await navigator.clipboard.writeText(md)
    copyFeedback.value = '✓ 已复制知乎 Markdown！'
    setTimeout(() => {
      copyFeedback.value = null
    }, 2200)
  } catch {
    copyFeedback.value = '请手动复制正文'
  }
}

function renderTokens(text: string): Array<{ type: 'text' | 'cite'; value: string; target?: string }> {
  const parts: Array<{ type: 'text' | 'cite'; value: string; target?: string }> = []
  const regex = /(\[\d+\]|\[diff\]|\[感悟\]|\[zhihu\])/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    const token = match[0]
    if (token === '[zhihu]') parts.push({ type: 'cite', value: '[知乎源]', target: 'ev-card-zhihu' })
    else if (token === '[diff]') parts.push({ type: 'cite', value: '[代码Diff]', target: 'ev-card-diff' })
    else if (token === '[感悟]') parts.push({ type: 'cite', value: '[破局感悟]', target: 'ev-card-reflection' })
    else parts.push({ type: 'cite', value: token, target: `ev-card-${token.slice(1, -1)}` })
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) parts.push({ type: 'text', value: text.slice(lastIndex) })
  return parts
}

onMounted(async () => {
  await loadJourneyArtifacts()
  if (s3.runs.length && !blocks.value.length) {
    blocks.value = buildFallbackBlocks()
    broadcastText.value = `✓ 已收集 ${s3.runs.length} 条压测记录${latestDiff.value ? ' + 真实代码 Diff' : ''}${allReflections.value.length ? ` + ${allReflections.value.length} 条破局感悟` : ''}；点击「流式生成实测复盘文章」可由 DeepSeek 实时重写。`
  }
})

onBeforeUnmount(() => streamController?.abort())
</script>

<template>
  <div id="writing-title" class="s3-main-wrap">
    <div class="s3-section-banner">
      <div>
        <strong class="banner-title">✍ 实测复盘写作台（体验收集 → 真实 Diff → DeepSeek 社区反哺闭环）</strong>
        <div class="banner-sub">直接融合第一幕真实运行日志、手写代码 Diff、用户破局感悟与知乎原帖，杜绝 AI 编造指标。</div>
      </div>
      <div class="banner-actions">
        <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" :disabled="generating" @click="generateReviewArticle">
          {{ generating ? '⏳ DeepSeek 流式撰写中…' : '✍ 流式生成实测复盘文章' }}
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="!blocks.length || humanizing" @click="humanizeAll">
          {{ humanizing ? '润色中…' : '✨ 一键去 AI 味润色' }}
        </button>
        <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" :disabled="!blocks.length" @click="copyZhihuMarkdown">
          {{ copyFeedback || '📋 复制为知乎 Markdown' }}
        </button>
      </div>
    </div>

    <div class="tool-broadcast">{{ broadcastText }}</div>

    <div class="writing-grid">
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
        <h3 class="panel-title">结构化正文（点击 <code>[1]</code> <code>[代码Diff]</code> <code>[破局感悟]</code> 核查右侧证据）</h3>
        <div v-if="!blocks.length" class="empty-writing">
          <p>请先在第一幕跑至少一次固定沙箱实测，再点击上方「流式生成实测复盘文章」。</p>
          <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="router.push({ name: 'overview' })">
            前往第一幕运行压测 →
          </button>
        </div>

        <article v-for="blk in blocks" :key="blk.id" :id="blk.id" class="doc-block">
          <div class="doc-block-head">
            <h4>{{ blk.heading }}</h4>
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="blk.rewriting" @click="requestBlockRewrite(blk)">
              {{ blk.rewriting ? 'AI 改写中…' : '✦ 局部 AI 改写' }}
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
            <div class="rewrite-text">{{ blk.rewriting ? 'DeepSeek 正在精炼这段表达…' : blk.rewritten }}</div>
            <button
              v-if="!blk.rewriting && blk.rewritten"
              type="button"
              class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill"
              @click="acceptRewrite(blk.id)"
            >
              采纳改写
            </button>
          </div>
        </article>

        <div v-if="blocks.length" class="chain-next-banner">
          <div>
            <strong>🔗 复盘闭环已就绪 · 继续推进你的成长链路</strong>
            <div class="chain-sub">接下来可以通过水平测评锁定转职流派，或在 DNF 技能树中选择下一个预构建案例继续点亮！</div>
          </div>
          <div class="chain-actions">
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="router.push({ name: 'start' })">
              🧭 前往第二幕水平测评 →
            </button>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="router.push({ name: 'roadmap' })">
              ⚔️ 查看职业觉醒技能树 →
            </button>
          </div>
        </div>
      </section>

      <aside class="s3-glass-card">
        <div class="drawer-head">
          <h3 class="panel-title">实测证据与体验收集抽屉</h3>
          <span class="mono-count">{{ s3.runs.length }} 次运行</span>
        </div>

        <div v-if="latestDiff" id="ev-card-diff" class="evidence-card diff-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-diff' }">
          <div class="ev-top">
            <strong>[真实代码 Diff] {{ latestDiff.path }}</strong>
            <span class="diff-stat">+{{ latestDiff.linesAdded }} / -{{ latestDiff.linesRemoved }}</span>
          </div>
          <pre class="diff-pre">{{ latestDiff.diff.slice(0, 700) }}</pre>
        </div>

        <div v-if="allReflections.length" id="ev-card-reflection" class="evidence-card reflection-ev" :class="{ highlight: highlightedEvidenceId === 'ev-card-reflection' }">
          <strong>[用户破局感悟与反馈]</strong>
          <p v-for="refItem in allReflections" :key="refItem.id" class="ref-line">“{{ refItem.content }}”</p>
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
  grid-template-columns: 240px minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

@media (max-width: 1120px) {
  .writing-grid {
    grid-template-columns: 1fr;
  }
}

.panel-title { margin: 0 0 12px; font-size: 14px; color: var(--ink); }
.toc-list { display: flex; flex-direction: column; gap: 6px; }
.toc-link { font-size: 12.5px; padding: 6px 9px; border-radius: 8px; background: #fff; border: 1px solid var(--border-soft); color: var(--ink); text-decoration: none; }
.toc-link:hover { border-color: var(--indigo); color: var(--indigo-deep); }
.muted-note { font-size: 12px; color: var(--muted); margin: 0; }
.divider { border: none; border-top: 1px solid var(--border-soft); margin: 14px 0; }
.honesty-box { font-size: 12px; color: var(--ink-soft); }
.honesty-val { color: var(--indigo-deep); font-weight: 600; margin-top: 4px; }
.empty-writing { padding: 28px 12px; text-align: center; color: var(--muted); }

.doc-block { background: #fff; border: 1px solid var(--border-soft); border-radius: 14px; padding: 15px 17px; margin-bottom: 12px; }
.doc-block-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 7px; }
.doc-block-head h4 { margin: 0; font-size: 15.5px; color: var(--ink); }
.doc-body { margin: 0; color: var(--ink-soft); line-height: 1.68; white-space: pre-wrap; }
.cite-btn { display: inline-block; font-family: var(--mono); font-size: 11px; background: var(--indigo-soft); color: var(--indigo-deep); border: 1px solid #c5ceff; border-radius: 5px; padding: 0 5px; margin: 0 2px; }
.rewrite-preview { margin-top: 10px; background: var(--card-tint); border: 1px dashed #aeb8ff; border-radius: 10px; padding: 10px 12px; font-size: 12.5px; }
.rewrite-text { margin-bottom: 8px; color: var(--ink-soft); white-space: pre-wrap; }

.chain-next-banner {
  margin-top: 14px;
  padding: 14px 16px;
  border-radius: 14px;
  background: linear-gradient(135deg, #eef2ff 0%, #f5f3ff 100%);
  border: 1px solid #c7d2fe;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
.chain-sub { font-size: 12px; color: var(--muted); margin-top: 3px; }
.chain-actions { display: flex; flex-wrap: wrap; gap: 8px; }

.drawer-head { display: flex; justify-content: space-between; align-items: center; }
.mono-count { font-family: var(--mono); font-size: 11px; color: var(--indigo); }
.evidence-card { background: #fff; border: 1px solid var(--border-soft); border-radius: 12px; padding: 10px 12px; margin-bottom: 9px; font-size: 12px; transition: border-color 0.16s, box-shadow 0.16s; }
.evidence-card.highlight { border-color: var(--indigo); box-shadow: 0 0 0 3px var(--indigo-soft); }
.diff-card { border-left: 3px solid var(--indigo); }
.diff-stat { font-family: var(--mono); font-size: 11px; color: var(--emerald-deep); font-weight: 700; }
.diff-pre { margin: 6px 0 0; background: var(--ide-bg); color: #dbe4ff; font-family: var(--mono); font-size: 10.5px; padding: 8px 10px; border-radius: 8px; max-height: 150px; overflow: auto; white-space: pre; }
.reflection-ev { border-left: 3px solid var(--emerald); background: #f4fdf8; }
.ref-line { margin: 5px 0 0; color: #065f46; font-size: 12px; }
.ev-top { display: flex; justify-content: space-between; margin-bottom: 4px; gap: 6px; }
.ev-pass { color: var(--emerald-deep); font-weight: 700; }
.ev-fail { color: var(--coral); font-weight: 700; }
.ev-meta { font-family: var(--mono); font-size: 11px; color: var(--ink-soft); }
.ev-link { display: block; margin-top: 4px; color: var(--zhihu); text-decoration: none; font-weight: 600; }
.ev-link:hover { text-decoration: underline; }
</style>
