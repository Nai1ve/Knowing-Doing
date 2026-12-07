<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getS3PracticeJourney,
  rewriteS3WritingContent,
  streamS3WritingReview,
  type S3JourneyArtifactResponse,
  type S3WritingArticleStyle,
  type S3WritingRewriteMode,
} from '@/api/zhihuService'
import { useS3JourneyStore } from '@/stores/s3Journey'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import { renderSafeMarkdown } from '@/components/learning/markdownRenderer'

interface S3ArticleBlock {
  id: string
  heading: string
  body: string
  rewritten: string
  rewriteModeLabel: string
  showRewrite: boolean
  rewriting: boolean
}

const route = useRoute()
const router = useRouter()
const s3 = useS3JourneyStore()

const statusMessage = ref('')
const blocks = ref<S3ArticleBlock[]>([])
const streamingMarkdown = ref('')
const generating = ref(false)
const humanizing = ref(false)
const cleanPreviewMode = ref(false)
const highlightedEvidenceId = ref<string | null>(null)
const copyFeedback = ref<string | null>(null)
const journeyData = ref<S3JourneyArtifactResponse | null>(null)
const selectedEvidenceIds = ref<string[]>([])
const articleStyle = ref<S3WritingArticleStyle>('incident_postmortem')
let streamController: AbortController | null = null

const ARTICLE_STYLES: Array<{ key: S3WritingArticleStyle; label: string; hint: string }> = [
  { key: 'incident_postmortem', label: '故障复盘', hint: '事故现场→压测数据→根因→代码Diff' },
  { key: 'principle_deepdive', label: '源码深潜', hint: '底层机制→边界陷阱→工程权衡' },
  { key: 'interview_counter', label: '面试破局', hint: '跳出八股→用实测数据作答' },
]

const activeRunId = computed(
  () => (typeof route.query.runId === 'string' ? route.query.runId : null) ?? s3.lastPracticeRunId,
)

const activeScenarioTitle = computed(() => {
  const latestRun = s3.runs[s3.runs.length - 1]
  return latestRun?.scenarioTitle ?? '热点缓存并发击穿防御（Singleflight）'
})

const honestyLabel = computed(() => {
  if (s3.honestyStatus === 'independent_verified') return '独立验证通过'
  if (s3.honestyStatus === 'guided_completed') return '引导完成'
  return s3.runs.length ? '尚未通关' : '待验证'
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

const terminalCommands = computed(() => journeyData.value?.terminalCommands ?? [])
const judgmentShifts = computed(() => journeyData.value?.judgmentShifts ?? [])
const knowledgeCards = computed(() => journeyData.value?.knowledgeCards ?? [])
const zhidaNotes = computed(() => {
  const fromBackend = journeyData.value?.zhidaNotes ?? []
  if (fromBackend.length) return fromBackend
  return s3.zhidaWarmupTurns.map((t, i) => ({
    id: `local-zhida-${i}`,
    question: t.question,
    answer: t.answer,
    createdAt: t.timestamp ?? '',
  }))
})

interface EvidenceChecklistItem {
  id: string
  group: 'diff' | 'terminal' | 'shift' | 'reflection' | 'zhida' | 'book'
  label: string
  targetId: string
}

const checklistItems = computed<EvidenceChecklistItem[]>(() => {
  const items: EvidenceChecklistItem[] = []
  for (const d of journeyData.value?.fileDiffs ?? []) {
    items.push({
      id: d.id,
      group: 'diff',
      label: `代码改动 +${d.linesAdded}/-${d.linesRemoved}`,
      targetId: 'ev-card-diff',
    })
  }
  for (const cmd of terminalCommands.value.slice(-3)) {
    items.push({
      id: cmd.id,
      group: 'terminal',
      label: `${cmd.command} (${cmd.exitCode === 0 ? '通过' : '失败'})`,
      targetId: 'ev-card-terminal',
    })
  }
  for (const shift of judgmentShifts.value) {
    items.push({
      id: shift.id,
      group: 'shift',
      label: shift.content.slice(0, 26),
      targetId: 'ev-card-shift',
    })
  }
  for (const r of allReflections.value) {
    items.push({
      id: r.id,
      group: 'reflection',
      label: `破局感悟 · ${r.content.slice(0, 18)}`,
      targetId: 'ev-card-reflection',
    })
  }
  for (const zn of zhidaNotes.value) {
    items.push({
      id: zn.id,
      group: 'zhida',
      label: `直答笔记 · ${zn.question.slice(0, 18)}`,
      targetId: 'ev-card-zhida',
    })
  }
  for (const c of knowledgeCards.value) {
    items.push({
      id: c.id,
      group: 'book',
      label: `《${c.bookTitle}》`,
      targetId: 'ev-card-books',
    })
  }
  return items
})

function toggleEvidence(id: string) {
  if (selectedEvidenceIds.value.includes(id)) {
    selectedEvidenceIds.value = selectedEvidenceIds.value.filter((v) => v !== id)
  } else {
    selectedEvidenceIds.value = [...selectedEvidenceIds.value, id]
  }
}

function selectAllEvidence() {
  selectedEvidenceIds.value = checklistItems.value.map((item) => item.id)
}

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
      rewriteModeLabel: '',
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
  const failStats = failRun
    ? `实测 ${failRun.metricBeforeLabel} 为 ${failRun.metricAfterValue}（延迟 ${failRun.latencyAfter}）`
    : '在高并发窗口期暴露典型穿透故障'
  const passStats = passRun
    ? `实测将 ${passRun.metricBeforeLabel} 收敛至 ${passRun.metricAfterValue}（延迟 ${passRun.latencyAfter}）`
    : '完成了核心代码修复与边界保护'
  const title = activeScenarioTitle.value
  const diffNote = latestDiff.value
    ? `在 \`${latestDiff.value.path}\` 中完成了 +${latestDiff.value.linesAdded}/-${latestDiff.value.linesRemoved} 行核心修复。`
    : ''
  const refNote = allReflections.value.length
    ? `本次实操体会：「${allReflections.value[allReflections.value.length - 1].content}」。`
    : ''

  return [
    {
      id: 'blk-1',
      heading: `1. ${title}的故障根因`,
      body: `在真实沙箱复现中，常规写法直接暴露出异步窗口期边界问题：${failStats}。`,
      rewritten: '',
      rewriteModeLabel: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-2',
      heading: '2. 核心修复与压测对比',
      body: `${diffNote} 重跑真实沙箱后${passStats}。`,
      rewritten: '',
      rewriteModeLabel: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-3',
      heading: '3. 工程边界复盘',
      body: `${refNote || '通过沙箱实测验证了并发合并与异常恢复边界。'}相关记录已归档至技能树。`,
      rewritten: '',
      rewriteModeLabel: '',
      showRewrite: false,
      rewriting: false,
    },
  ]
}

async function loadJourneyArtifacts() {
  if (!activeRunId.value) return
  try {
    journeyData.value = await getS3PracticeJourney(activeRunId.value, activeScenarioTitle.value)
    selectAllEvidence()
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
    blocks.value = buildFallbackBlocks()
    generating.value = false
    return
  }

  statusMessage.value = '正在撰写复盘…'
  try {
    const fullMd = await streamS3WritingReview(
      activeRunId.value,
      {
        scenarioTitle: activeScenarioTitle.value,
        zhihuSourceTitle: latestRun?.zhihuSourceTitle ?? '知乎真实工程专栏',
        zhihuSourceUrl: latestRun?.zhihuSourceUrl ?? '',
        honestyStatus: s3.honestyStatus,
        runsSummary,
        articleStyle: articleStyle.value,
        selectedEvidenceIds: selectedEvidenceIds.value,
      },
      (ev) => {
        if (ev.event === 'phase' && typeof ev.payload.label === 'string') {
          statusMessage.value = ev.payload.label
        } else if (ev.event === 'delta' && typeof ev.payload.text === 'string') {
          streamingMarkdown.value += ev.payload.text
          const liveBlocks = parseMarkdownToBlocks(streamingMarkdown.value)
          if (liveBlocks.length) blocks.value = liveBlocks
        } else if (ev.event === 'completed') {
          const md = typeof ev.payload.markdown === 'string' ? ev.payload.markdown : streamingMarkdown.value
          const parsed = parseMarkdownToBlocks(md)
          blocks.value = parsed.length ? parsed : buildFallbackBlocks()
          statusMessage.value = ''
        }
      },
      streamController.signal,
    )
    if (!blocks.value.length && fullMd) {
      blocks.value = parseMarkdownToBlocks(fullMd)
    }
  } catch {
    blocks.value = buildFallbackBlocks()
    statusMessage.value = ''
  } finally {
    generating.value = false
    statusMessage.value = ''
  }
}

const REWRITE_LABELS: Record<S3WritingRewriteMode, string> = {
  deepen_principle: '补原理建议',
  add_evidence: '补数据建议',
  concise: '精简建议',
  humanize: '润色建议',
  block: '改写建议',
}

async function requestBlockRewrite(blk: S3ArticleBlock, mode: S3WritingRewriteMode) {
  if (blk.rewriting) return
  blk.showRewrite = true
  blk.rewriting = true
  blk.rewriteModeLabel = REWRITE_LABELS[mode]
  try {
    if (activeRunId.value) {
      const res = await rewriteS3WritingContent(activeRunId.value, blk.body, mode, {
        scenarioTitle: activeScenarioTitle.value,
        selectedEvidenceIds: selectedEvidenceIds.value,
      })
      blk.rewritten = res.rewritten
    } else {
      blk.rewritten = blk.body.replace(/综上所述[，,]?/g, '').replace(/在真实沙箱复现中，/g, '实测复现表明：')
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
  statusMessage.value = '正在全篇润色…'
  try {
    for (const blk of blocks.value) {
      if (activeRunId.value) {
        const res = await rewriteS3WritingContent(activeRunId.value, blk.body, 'humanize')
        blk.body = res.rewritten
      }
      blk.showRewrite = false
    }
  } finally {
    humanizing.value = false
    statusMessage.value = ''
  }
}

function acceptRewrite(blockId: string) {
  blocks.value = blocks.value.map((b) => (b.id === blockId && b.rewritten ? { ...b, body: b.rewritten, showRewrite: false } : b))
}

function focusEvidence(evId: string) {
  highlightedEvidenceId.value = evId
  document.getElementById(evId)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

function stripInternalMarkers(text: string): string {
  return text
    .replace(/\s*(\[\d+\]|\[diff\]|\[感悟\]|\[zhihu\])/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

const cleanZhihuMarkdown = computed(() => {
  if (!blocks.value.length) return ''
  const mainBody = blocks.value
    .map((b) => `## ${b.heading}\n\n${stripInternalMarkers(b.body)}`)
    .join('\n\n')

  const appendix: string[] = ['---', '### 附：实测环境与关键改动']
  appendix.push(`- **实测场景**：${activeScenarioTitle.value}`)
  appendix.push(`- **验证方式**：${honestyLabel.value}`)
  if (s3.runs.length) {
    const last = s3.runs[s3.runs.length - 1]
    appendix.push(`- **验证结果**：${last.metricBeforeLabel} → ${last.metricAfterValue}（延迟 ${last.latencyAfter}）`)
    if (last.zhihuSourceUrl) {
      appendix.push(`- **参考原帖**：[${last.zhihuSourceTitle}](${last.zhihuSourceUrl})`)
    }
  }
  if (latestDiff.value) {
    appendix.push(`\n\`\`\`diff\n${latestDiff.value.diff.slice(0, 8000)}\n\`\`\``)
  }
  return `${mainBody}\n\n${appendix.join('\n')}`
})

function stripMarkdownSyntaxToPlain(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/g, (_, code: string) => `\n${code.trimEnd()}\n`)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1（$2）')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/^---$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function copyZhihuMarkdown() {
  if (!blocks.value.length) return
  const plainText = stripMarkdownSyntaxToPlain(cleanZhihuMarkdown.value)
  const htmlContent = renderSafeMarkdown(cleanZhihuMarkdown.value)
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([htmlContent], { type: 'text/html' }),
          'text/plain': new Blob([plainText], { type: 'text/plain' }),
        }),
      ])
    } else {
      await navigator.clipboard.writeText(plainText)
    }
    copyFeedback.value = '已复制'
    setTimeout(() => { copyFeedback.value = null }, 2200)
  } catch {
    try {
      await navigator.clipboard.writeText(plainText)
      copyFeedback.value = '已复制'
      setTimeout(() => { copyFeedback.value = null }, 2200)
    } catch {
      copyFeedback.value = '请手动复制'
    }
  }
}

function downloadMarkdownFile() {
  if (!cleanZhihuMarkdown.value) return
  const blob = new Blob([cleanZhihuMarkdown.value], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `zhixing-review-${Date.now()}.md`
  a.click()
  URL.revokeObjectURL(url)
}

onMounted(async () => {
  await loadJourneyArtifacts()
  if (s3.runs.length && !blocks.value.length) {
    blocks.value = buildFallbackBlocks()
  }
})

onBeforeUnmount(() => streamController?.abort())
</script>

<template>
  <div id="writing-title" class="studio-wrap">
    <div class="studio-bar">
      <div class="studio-bar-left">
        <h1>实测复盘</h1>
        <div class="apple-seg" role="tablist" aria-label="文风选择">
          <button
            v-for="st in ARTICLE_STYLES"
            :key="st.key"
            type="button"
            class="apple-seg-item"
            :class="{ active: articleStyle === st.key }"
            :title="st.hint"
            @click="articleStyle = st.key"
          >
            {{ st.label }}
          </button>
        </div>
        <span v-if="statusMessage" class="apple-pill blue">{{ statusMessage }}</span>
      </div>

      <div class="studio-bar-right">
        <div class="apple-seg" role="tablist" aria-label="编辑模式">
          <button type="button" class="apple-seg-item" :class="{ active: !cleanPreviewMode }" @click="cleanPreviewMode = false">
            分块精修
          </button>
          <button
            type="button"
            class="apple-seg-item"
            :class="{ active: cleanPreviewMode }"
            :disabled="!blocks.length"
            @click="cleanPreviewMode = true"
          >
            成品预览
          </button>
        </div>
        <button type="button" class="s3-btn s3-btn-sm" :disabled="generating" @click="generateReviewArticle">
          {{ generating ? '生成中…' : blocks.length ? '重新生成' : '生成复盘' }}
        </button>
        <button type="button" class="s3-btn s3-btn-sm" :disabled="!blocks.length || humanizing" @click="humanizeAll">
          {{ humanizing ? '润色中…' : '全篇润色' }}
        </button>
        <button type="button" class="s3-btn s3-btn-sm" :disabled="!blocks.length" @click="downloadMarkdownFile">
          导出 .md
        </button>
        <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="!blocks.length" @click="copyZhihuMarkdown">
          {{ copyFeedback || '复制文稿' }}
        </button>
      </div>
    </div>

    <div class="studio-grid">
      <!-- Left: Evidence Checklist + Outline + Honesty -->
      <aside class="s3-glass-card side-card">
        <div class="side-head">
          <span class="side-label">实测素材</span>
          <span class="mono side-count">{{ selectedEvidenceIds.length }}/{{ checklistItems.length }}</span>
        </div>

        <div v-if="checklistItems.length" class="checklist-wrap">
          <label v-for="item in checklistItems" :key="item.id" class="ev-toggle">
            <input type="checkbox" :checked="selectedEvidenceIds.includes(item.id)" @change="toggleEvidence(item.id)" />
            <span class="ev-label" @click.prevent="focusEvidence(item.targetId)">{{ item.label }}</span>
          </label>
        </div>
        <p v-else class="muted-note">在「真问题练习」运行验证后，素材会自动同步到此处。</p>

        <div class="side-divider" />
        <div class="side-label">目录</div>
        <div v-if="blocks.length" class="toc-list">
          <a v-for="b in blocks" :key="b.id" :href="`#${b.id}`" class="toc-link">{{ b.heading }}</a>
        </div>
        <p v-else class="muted-note">生成文稿后自动显示目录。</p>

        <div class="honesty-row">
          <span class="apple-pill" :class="s3.honestyStatus === 'independent_verified' ? 'green' : 'amber'">
            <span class="apple-dot" :class="s3.honestyStatus === 'independent_verified' ? 'green' : 'amber'" />
            {{ honestyLabel }}
          </span>
        </div>
      </aside>

      <!-- Center: Paper Canvas -->
      <article class="s3-glass-card paper-card">
        <template v-if="cleanPreviewMode && blocks.length">
          <div class="clean-preview">
            <MarkdownContent :content="cleanZhihuMarkdown" />
          </div>
        </template>

        <template v-else>
          <div v-if="!blocks.length" class="empty-writing">
            <p>先在「真问题练习」运行一次沙箱验证，再点击右上角「生成复盘」。</p>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="router.push({ name: 'overview' })">
              前往真问题练习 →
            </button>
          </div>

          <section v-for="blk in blocks" :key="blk.id" :id="blk.id" class="doc-section">
            <div class="sec-head">
              <h2>{{ blk.heading }}</h2>
              <div class="sec-actions">
                <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'deepen_principle')">补原理</button>
                <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'add_evidence')">补数据</button>
                <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'concise')">精简</button>
                <button type="button" class="s3-btn s3-btn-zhihu s3-btn-sm" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'humanize')">润色</button>
              </div>
            </div>
            <div class="sec-body">
              <MarkdownContent :content="stripInternalMarkers(blk.body)" />
            </div>

            <div v-if="blk.showRewrite" class="suggest-card">
              <div class="suggest-head">
                <strong>{{ blk.rewriteModeLabel }}</strong>
                <div v-if="!blk.rewriting && blk.rewritten" class="suggest-actions">
                  <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="acceptRewrite(blk.id)">采纳</button>
                  <button type="button" class="s3-btn s3-btn-ghost s3-btn-sm" @click="blk.showRewrite = false">忽略</button>
                </div>
              </div>
              <div class="suggest-body">
                <MarkdownContent :content="blk.rewriting ? '正在生成建议…' : stripInternalMarkers(blk.rewritten)" />
              </div>
            </div>
          </section>
        </template>

        <div v-if="blocks.length" class="paper-footer">
          <button type="button" class="s3-btn s3-btn-sm" @click="router.push({ name: 'start' })">前往方向测评 →</button>
          <button type="button" class="s3-btn s3-btn-primary s3-btn-sm" @click="router.push({ name: 'roadmap' })">查看技能树 →</button>
        </div>
      </article>

      <!-- Right: Clean Evidence Inspector -->
      <aside class="s3-glass-card side-card">
        <div class="side-head">
          <span class="side-label">实测证据</span>
          <span class="mono side-count">{{ s3.runs.length }} 次运行</span>
        </div>

        <div v-if="latestDiff" id="ev-card-diff" class="ev-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-diff' }">
          <div class="ev-head">
            <strong>代码改动</strong>
            <span class="mono ev-stat">+{{ latestDiff.linesAdded }} / -{{ latestDiff.linesRemoved }}</span>
          </div>
          <pre class="diff-block">{{ latestDiff.diff.slice(0, 2000) }}</pre>
        </div>

        <div v-if="terminalCommands.length" id="ev-card-terminal" class="ev-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-terminal' }">
          <strong>终端记录</strong>
          <div v-for="cmd in terminalCommands.slice(-4)" :key="cmd.id" class="cmd-row mono">
            <span>$ {{ cmd.command }}</span>
            <span :class="cmd.exitCode === 0 ? 'tone-good' : 'tone-bad'">{{ cmd.exitCode === 0 ? '通过' : '失败' }}</span>
          </div>
        </div>

        <div v-if="allReflections.length" id="ev-card-reflection" class="ev-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-reflection' }">
          <strong>破局感悟</strong>
          <p v-for="r in allReflections" :key="r.id" class="ev-text">{{ r.content }}</p>
        </div>

        <div v-if="zhidaNotes.length" id="ev-card-zhida" class="ev-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-zhida' }">
          <strong>直答笔记</strong>
          <div v-for="zn in zhidaNotes.slice(0, 2)" :key="zn.id" class="ev-sub">
            <div class="ev-q">{{ zn.question }}</div>
            <p class="ev-text">{{ zn.answer.slice(0, 90) }}…</p>
          </div>
        </div>

        <div v-if="knowledgeCards.length" id="ev-card-books" class="ev-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-books' }">
          <strong>权威书卡</strong>
          <div v-for="card in knowledgeCards.slice(0, 2)" :key="card.id" class="ev-sub">
            <div class="ev-q">《{{ card.bookTitle }}》</div>
            <p class="ev-text">{{ card.summary.slice(0, 80) }}…</p>
          </div>
        </div>

        <div v-if="s3.runs.length" class="ev-card">
          <strong>压测对比</strong>
          <div v-for="run in s3.runs" :key="run.runNumber" class="cmd-row mono">
            <span>#{{ run.runNumber }}</span>
            <span :class="run.passedAll ? 'tone-good' : 'tone-bad'">{{ run.metricAfterValue }} · {{ run.latencyAfter }}</span>
          </div>
        </div>
        <p v-else class="muted-note">暂无压测记录。</p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.studio-wrap {
  max-width: 1340px;
  margin: 0 auto;
  padding: 18px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.studio-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.studio-bar-left,
.studio-bar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.studio-bar h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.studio-grid {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr) 280px;
  gap: 16px;
  align-items: start;
}

@media (max-width: 1060px) {
  .studio-grid {
    grid-template-columns: 1fr;
  }
}

.side-card {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.side-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}

.side-count {
  font-size: 11.5px;
  color: var(--muted);
}

.checklist-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ev-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--card-tint);
  font-size: 12px;
  color: var(--ink);
  cursor: pointer;
}

.ev-toggle input {
  accent-color: var(--indigo);
}

.ev-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-divider {
  height: 1px;
  background: var(--border-soft);
  margin: 4px 0;
}

.toc-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.toc-link {
  font-size: 12.5px;
  color: var(--ink-soft);
  text-decoration: none;
}

.toc-link:hover {
  color: var(--indigo);
}

.honesty-row {
  margin-top: 4px;
}

.muted-note {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.paper-card {
  padding: 28px 32px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.empty-writing {
  padding: 36px 20px;
  text-align: center;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.doc-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sec-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sec-head h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 650;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.sec-actions {
  display: flex;
  gap: 4px;
}

.sec-body,
.clean-preview {
  font-size: 14px;
  color: var(--ink-soft);
  line-height: 1.8;
}

.suggest-card {
  margin-top: 8px;
  padding: 13px 15px;
  border-radius: 12px;
  background: var(--indigo-soft);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.suggest-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--indigo);
}

.suggest-actions {
  display: flex;
  gap: 6px;
}

.suggest-body {
  font-size: 13px;
  color: var(--ink);
}

.paper-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--border-soft);
}

.ev-card {
  background: var(--card-tint);
  border-radius: 11px;
  padding: 11px 12px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ev-card.highlight {
  box-shadow: 0 0 0 2px var(--indigo);
}

.ev-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.ev-stat {
  font-size: 11px;
  color: var(--emerald-deep);
}

.diff-block {
  margin: 0;
  background: var(--ide-bg);
  color: #d1d5db;
  border-radius: 8px;
  padding: 8px 10px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.5;
  max-height: 130px;
  overflow: auto;
  white-space: pre;
}

.cmd-row {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--ink-soft);
}

.tone-good { color: var(--emerald-deep); }
.tone-bad { color: var(--coral); }

.ev-q {
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 2px;
}

.ev-text {
  margin: 0;
  color: var(--ink-soft);
  line-height: 1.55;
}
</style>
