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
import GlowFrame from '@/components/ui/GlowFrame.vue'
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

const broadcastText = ref('[Writing Agent 待命] 请在左侧勾选需要写入的实测证据（Diff / 终端命令 / 感悟 / 权威书卡），点击流式生成知乎复盘…')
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
  { key: 'incident_postmortem', label: '🔥 线上故障复盘体', hint: '事故现场→压测数据→根因→代码Diff' },
  { key: 'principle_deepdive', label: '🔬 源码硬核深潜体', hint: '底层机制→边界陷阱→工业级权衡' },
  { key: 'interview_counter', label: '🎯 面试反杀破局体', hint: '跳出背八股→用实测数据反杀面试官' },
]

const activeRunId = computed(
  () => (typeof route.query.runId === 'string' ? route.query.runId : null) ?? s3.lastPracticeRunId,
)

const activeScenarioTitle = computed(() => {
  const latestRun = s3.runs[s3.runs.length - 1]
  return latestRun?.scenarioTitle ?? '高并发缓存击穿防御（Singleflight）'
})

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
  badge: string
  label: string
  detail: string
  targetId: string
}

const checklistItems = computed<EvidenceChecklistItem[]>(() => {
  const items: EvidenceChecklistItem[] = []
  for (const d of journeyData.value?.fileDiffs ?? []) {
    items.push({
      id: d.id,
      group: 'diff',
      badge: '代码 Diff',
      label: `${d.path} (+${d.linesAdded}/-${d.linesRemoved})`,
      detail: d.diff.slice(0, 120),
      targetId: 'ev-card-diff',
    })
  }
  for (const cmd of terminalCommands.value.slice(-4)) {
    items.push({
      id: cmd.id,
      group: 'terminal',
      badge: '终端命令',
      label: `$ ${cmd.command} (exit=${cmd.exitCode})`,
      detail: cmd.outputTail.slice(0, 100),
      targetId: 'ev-card-terminal',
    })
  }
  for (const shift of judgmentShifts.value) {
    items.push({
      id: shift.id,
      group: 'shift',
      badge: '认知转折',
      label: shift.content.slice(0, 48),
      detail: shift.content,
      targetId: 'ev-card-shift',
    })
  }
  for (const r of allReflections.value) {
    items.push({
      id: r.id,
      group: 'reflection',
      badge: '破局感悟',
      label: r.content.slice(0, 48),
      detail: r.content,
      targetId: 'ev-card-reflection',
    })
  }
  for (const zn of zhidaNotes.value) {
    items.push({
      id: zn.id,
      group: 'zhida',
      badge: '直答笔记',
      label: zn.question.slice(0, 42),
      detail: zn.answer.slice(0, 110),
      targetId: 'ev-card-zhida',
    })
  }
  for (const c of knowledgeCards.value) {
    items.push({
      id: c.id,
      group: 'book',
      badge: '权威书卡',
      label: `《${c.bookTitle}》· ${c.title}`,
      detail: c.summary.slice(0, 100),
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
  const fRef = failRun ? `[${failRun.runNumber}]` : '[1]'
  const pRef = passRun ? `[${passRun.runNumber}]` : fRef
  const failStats = failRun
    ? `实测 ${failRun.metricBeforeLabel} 为 ${failRun.metricAfterValue}（延迟 ${failRun.latencyAfter}）`
    : '在高并发/边界窗口期触发典型线上故障'
  const passStats = passRun
    ? `实测将 ${passRun.metricBeforeLabel} 收敛至 ${passRun.metricAfterValue}（延迟 ${passRun.latencyAfter}）`
    : '完成了核心代码修复与边界保护'
  const title = activeScenarioTitle.value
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
      rewriteModeLabel: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-2',
      heading: '2. 核心代码修复与实测验证对比',
      body: `结合知乎社区一线实践共识 [zhihu]，${diffNote} 重跑真实沙箱后${passStats} ${pRef}。`,
      rewritten: '',
      rewriteModeLabel: '',
      showRewrite: false,
      rewriting: false,
    },
    {
      id: 'blk-3',
      heading: '3. 工程边界复盘与能力沉淀',
      body: `八股的本质是线上故障沉淀出的最优工程设计。${refNote} 本次实测证据已自动归档并同步点亮职业觉醒技能树。`,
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
    broadcastText.value = '✓ 已基于本地实测证据生成结构化复盘文稿。'
    blocks.value = buildFallbackBlocks()
    generating.value = false
    return
  }

  broadcastText.value = `[Writing Agent] 正在基于已勾选的 ${selectedEvidenceIds.value.length} 项实测证据流式撰写知乎复盘…`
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
          broadcastText.value = `[Writing Agent] ${ev.payload.label}…`
        } else if (ev.event === 'delta' && typeof ev.payload.text === 'string') {
          streamingMarkdown.value += ev.payload.text
          const liveBlocks = parseMarkdownToBlocks(streamingMarkdown.value)
          if (liveBlocks.length) blocks.value = liveBlocks
        } else if (ev.event === 'completed') {
          const md = typeof ev.payload.markdown === 'string' ? ev.payload.markdown : streamingMarkdown.value
          const parsed = parseMarkdownToBlocks(md)
          blocks.value = parsed.length ? parsed : buildFallbackBlocks()
          broadcastText.value = `✓ [Writing Agent 完成] 已融合勾选的真实代码 Diff、${allReflections.value.length} 条破局感悟与权威书籍知识卡！`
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

const REWRITE_LABELS: Record<S3WritingRewriteMode, string> = {
  deepen_principle: '📚 补底层原理',
  add_evidence: '📊 塞实测数据',
  concise: '✂️ 精简干货',
  humanize: '✨ 去 AI 味',
  block: '✦ 局部优化',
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

  const appendix: string[] = ['---', '### 附：沙箱实测环境与关键改动复现']
  appendix.push(`- **实测场景**：${activeScenarioTitle.value}`)
  appendix.push(`- **验证诚实度**：${honestyNote.value}`)
  if (s3.runs.length) {
    const last = s3.runs[s3.runs.length - 1]
    appendix.push(`- **验证结果**：${last.metricBeforeLabel} → ${last.metricAfterValue}（延迟 ${last.latencyAfter}）`)
    if (last.zhihuSourceUrl) {
      appendix.push(`- **参考知乎原帖**：[${last.zhihuSourceTitle}](${last.zhihuSourceUrl})`)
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
    copyFeedback.value = '✓ 已复制成品富文本（无 #*- 符号）'
    setTimeout(() => {
      copyFeedback.value = null
    }, 2200)
  } catch {
    try {
      await navigator.clipboard.writeText(plainText)
      copyFeedback.value = '✓ 已复制纯净正文'
      setTimeout(() => {
        copyFeedback.value = null
      }, 2200)
    } catch {
      copyFeedback.value = '请手动复制正文'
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

function splitBodySegments(text: string): Array<{ kind: 'text' | 'code'; lang?: string; content: string }> {
  const segments: Array<{ kind: 'text' | 'code'; lang?: string; content: string }> = []
  const re = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      const prose = text.slice(last, m.index).trim()
      if (prose) segments.push({ kind: 'text', content: prose })
    }
    segments.push({ kind: 'code', lang: m[1] || 'code', content: m[2].replace(/\n$/, '') })
    last = m.index + m[0].length
  }
  if (last < text.length) {
    const rest = text.slice(last).trim()
    if (rest) segments.push({ kind: 'text', content: rest })
  }
  return segments.length ? segments : [{ kind: 'text', content: text }]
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
    broadcastText.value = `✓ 已收集 ${s3.runs.length} 条压测记录${latestDiff.value ? ' + 真实代码 Diff' : ''}${allReflections.value.length ? ` + ${allReflections.value.length} 条破局感悟` : ''}；可在左侧勾选证据后点击「流式生成实测复盘文章」。`
  }
})

onBeforeUnmount(() => streamController?.abort())
</script>

<template>
  <div id="writing-title" class="s3-main-wrap">
    <div class="s3-section-banner">
      <div>
        <strong class="banner-title">✍ 实测技术复盘工作台</strong>
      </div>
      <div class="banner-actions">
        <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" :disabled="generating" @click="generateReviewArticle">
          {{ generating ? '⏳ 流式撰写中…' : '✍ 流式生成实测复盘' }}
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="!blocks.length || humanizing" @click="humanizeAll">
          {{ humanizing ? '润色中…' : '✨ 全篇去 AI 味' }}
        </button>
        <button
          type="button"
          class="s3-btn s3-btn-sm s3-btn-pill"
          :class="{ 's3-btn-zhihu': cleanPreviewMode }"
          :disabled="!blocks.length"
          @click="cleanPreviewMode = !cleanPreviewMode"
        >
          {{ cleanPreviewMode ? '← 返回分块精修' : '👁 成品排版预览' }}
        </button>
        <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" :disabled="!blocks.length" @click="copyZhihuMarkdown">
          {{ copyFeedback || '📋 复制成品文稿' }}
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" :disabled="!blocks.length" @click="downloadMarkdownFile">
          ⬇ 导出 .md
        </button>
      </div>
    </div>

    <div class="style-picker-bar">
      <span class="style-picker-label">知乎专栏文风：</span>
      <button
        v-for="st in ARTICLE_STYLES"
        :key="st.key"
        type="button"
        class="s3-preset-chip"
        :class="{ active: articleStyle === st.key }"
        :title="st.hint"
        @click="articleStyle = st.key"
      >
        {{ st.label }}
      </button>
    </div>

    <div class="tool-broadcast">{{ broadcastText }}</div>

    <div class="writing-grid">
      <!-- Left: Interactive Evidence Checklist + Outline -->
      <aside class="s3-glass-card">
        <div class="drawer-head">
          <h3 class="panel-title">可勾选实测证据包</h3>
          <span class="mono-count">{{ selectedEvidenceIds.length }}/{{ checklistItems.length }}</span>
        </div>

        <div v-if="checklistItems.length" class="checklist-wrap">
          <label v-for="item in checklistItems" :key="item.id" class="check-row">
            <input type="checkbox" :checked="selectedEvidenceIds.includes(item.id)" @change="toggleEvidence(item.id)" />
            <div class="check-body" @click.prevent="focusEvidence(item.targetId)">
              <span class="check-badge">{{ item.badge }}</span>
              <span class="check-label">{{ item.label }}</span>
            </div>
          </label>
        </div>
        <p v-else class="muted-note">在第一幕完成编辑、运行或提问后，证据会自动出现在此处供勾选。</p>

        <hr class="divider" />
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

      <!-- Center: Structured Blocks OR Clean Zhihu Preview (Core Business Line) -->
      <GlowFrame tone="violet" :radius="20" :thickness="2" class="writing-core-frame">
        <section class="writing-core-card">
        <template v-if="cleanPreviewMode && blocks.length">
          <div class="drawer-head">
            <h3 class="panel-title">👁 成品排版预览</h3>
            <button type="button" class="s3-btn s3-btn-green s3-btn-sm s3-btn-pill" @click="copyZhihuMarkdown">
              {{ copyFeedback || '📋 复制成品文稿发知乎' }}
            </button>
          </div>
          <div class="clean-article-preview">
            <MarkdownContent :content="cleanZhihuMarkdown" />
          </div>
        </template>

        <template v-else>
          <h3 class="panel-title">正文画布</h3>
          <div v-if="!blocks.length" class="empty-writing">
            <p>请先在第一幕跑至少一次沙箱实测，再点击上方「流式生成实测复盘」。</p>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="router.push({ name: 'overview' })">
              前往第一幕运行压测 →
            </button>
          </div>

          <article v-for="blk in blocks" :key="blk.id" :id="blk.id" class="doc-block">
            <div class="doc-block-head">
              <h4>{{ blk.heading }}</h4>
              <div class="rewrite-mode-bar">
                <button type="button" class="mini-mode-btn" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'deepen_principle')">
                  📚 补原理
                </button>
                <button type="button" class="mini-mode-btn" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'add_evidence')">
                  📊 塞数据
                </button>
                <button type="button" class="mini-mode-btn" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'concise')">
                  ✂️ 精简
                </button>
                <button type="button" class="mini-mode-btn" :disabled="blk.rewriting" @click="requestBlockRewrite(blk, 'humanize')">
                  ✨ 去 AI 味
                </button>
              </div>
            </div>
            <div class="doc-body">
              <MarkdownContent :content="stripInternalMarkers(blk.body)" />
            </div>
            <div v-if="blk.showRewrite" class="rewrite-preview">
              <div class="rewrite-mode-tag">{{ blk.rewriteModeLabel }} 候选改写</div>
              <div class="rewrite-text">
                <MarkdownContent :content="blk.rewriting ? '正在按所选模式精修…' : stripInternalMarkers(blk.rewritten)" />
              </div>
              <div v-if="!blk.rewriting && blk.rewritten" class="rewrite-actions">
                <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="acceptRewrite(blk.id)">
                  采纳改写
                </button>
                <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="blk.showRewrite = false">
                  保留原文
                </button>
              </div>
            </div>
          </article>
        </template>

        <div v-if="blocks.length" class="chain-next-banner">
          <strong>🔗 继续推进成长链路</strong>
          <div class="chain-actions">
            <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="router.push({ name: 'start' })">
              🧭 水平测评 →
            </button>
            <button type="button" class="s3-btn s3-btn-primary s3-btn-sm s3-btn-pill" @click="router.push({ name: 'roadmap' })">
              ⚔️ 职业觉醒技能树 →
            </button>
          </div>
        </div>
        </section>
      </GlowFrame>

      <!-- Right: Raw Evidence Drawer -->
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
          <pre class="diff-pre">{{ latestDiff.diff.slice(0, 8000) }}</pre>
        </div>

        <div v-if="terminalCommands.length" id="ev-card-terminal" class="evidence-card" :class="{ highlight: highlightedEvidenceId === 'ev-card-terminal' }">
          <strong>[终端实操命令证据]</strong>
          <div v-for="cmd in terminalCommands.slice(-4)" :key="cmd.id" class="cmd-ev-line">
            <code>$ {{ cmd.command }}</code>
            <span :class="cmd.exitCode === 0 ? 'ev-pass' : 'ev-fail'">exit {{ cmd.exitCode }}</span>
          </div>
        </div>

        <div v-if="judgmentShifts.length" id="ev-card-shift" class="evidence-card shift-ev" :class="{ highlight: highlightedEvidenceId === 'ev-card-shift' }">
          <strong>[Tutor 捕获的认知转折]</strong>
          <p v-for="s in judgmentShifts" :key="s.id" class="shift-line">⚡ {{ s.content }}</p>
        </div>

        <div v-if="allReflections.length" id="ev-card-reflection" class="evidence-card reflection-ev" :class="{ highlight: highlightedEvidenceId === 'ev-card-reflection' }">
          <strong>[用户破局感悟与反馈]</strong>
          <p v-for="refItem in allReflections" :key="refItem.id" class="ref-line">“{{ refItem.content }}”</p>
        </div>

        <div v-if="zhidaNotes.length" id="ev-card-zhida" class="evidence-card zhida-ev" :class="{ highlight: highlightedEvidenceId === 'ev-card-zhida' }">
          <strong>[知乎直答预热与追问笔记]</strong>
          <div v-for="zn in zhidaNotes" :key="zn.id" class="book-line">
            <div><strong>Q：{{ zn.question }}</strong></div>
            <p>{{ zn.answer.slice(0, 120) }}{{ zn.answer.length > 120 ? '…' : '' }}</p>
          </div>
        </div>

        <div v-if="knowledgeCards.length" id="ev-card-books" class="evidence-card book-ev" :class="{ highlight: highlightedEvidenceId === 'ev-card-books' }">
          <strong>[关联权威书籍知识卡]</strong>
          <div v-for="card in knowledgeCards" :key="card.id" class="book-line">
            <div><strong>《{{ card.bookTitle }}》</strong> · {{ card.title }}</div>
            <p>{{ card.summary.slice(0, 90) }}…</p>
          </div>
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
.banner-title { font-family: var(--display); font-size: 18.5px; font-weight: 800; letter-spacing: -0.01em; color: var(--ink); }
.banner-sub { font-size: 12.5px; color: var(--muted); margin-top: 3px; }
.banner-actions { display: flex; flex-wrap: wrap; gap: 8px; }

.tool-broadcast {
  background: linear-gradient(180deg, #161d36 0%, #0e1326 100%);
  color: #dbe6ff;
  border: 1px solid rgba(129, 140, 248, 0.24);
  border-top-color: rgba(165, 180, 252, 0.34);
  font-family: var(--sans);
  font-size: 12.5px;
  font-weight: 500;
  padding: 10px 15px;
  border-radius: 13px;
  margin-bottom: 15px;
  box-shadow:
    0 10px 24px -8px rgba(15, 23, 42, 0.25),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

.writing-grid {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

@media (max-width: 1120px) {
  .writing-grid {
    grid-template-columns: 1fr;
  }
}

.writing-core-frame {
  min-width: 0;
}

.writing-core-card {
  padding: 20px;
}

.panel-title { margin: 0 0 11px; font-family: var(--display); font-size: 14.5px; font-weight: 800; letter-spacing: -0.01em; color: var(--ink); }
.checklist-wrap { display: flex; flex-direction: column; gap: 7px; max-height: 260px; overflow-y: auto; padding-right: 2px; }
.check-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 11px;
  background: linear-gradient(180deg, #ffffff 0%, #f6f9ff 100%);
  border: 1px solid var(--border-soft);
  border-top-color: rgba(255, 255, 255, 0.95);
  box-shadow: 0 6px 14px -6px rgba(15, 23, 42, 0.09), inset 0 1px 0 rgba(255, 255, 255, 0.92);
  cursor: pointer;
  font-size: 12px;
  color: var(--ink);
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.check-row:hover { border-color: var(--indigo); }
:root[data-theme="dark"] .check-row {
  background: linear-gradient(180deg, rgba(28, 38, 68, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.3);
  box-shadow: 0 10px 20px -6px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.1);
}
.check-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.check-badge { font-size: 10.5px; font-weight: 700; color: var(--indigo-deep); }
.check-label { color: var(--ink-soft); word-break: break-word; line-height: 1.42; font-weight: 500; }

.toc-list { display: flex; flex-direction: column; gap: 7px; }
.toc-link {
  font-size: 12.5px;
  font-weight: 600;
  padding: 7px 10px;
  border-radius: 10px;
  background: linear-gradient(180deg, #ffffff 0%, #f6f9ff 100%);
  border: 1px solid var(--border-soft);
  box-shadow: 0 5px 12px -6px rgba(15, 23, 42, 0.09), inset 0 1px 0 rgba(255, 255, 255, 0.92);
  color: var(--ink);
  text-decoration: none;
  transition: border-color 0.16s ease, color 0.16s ease;
}
:root[data-theme="dark"] .toc-link {
  background: linear-gradient(180deg, rgba(28, 38, 68, 0.9) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.28);
  box-shadow: 0 8px 18px -6px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.1);
}
.toc-link:hover { border-color: var(--indigo); color: var(--indigo-deep); }
.muted-note { font-size: 12.2px; color: var(--muted); margin: 0; }
.divider { border: none; border-top: 1px solid var(--border-soft); margin: 14px 0; }
.honesty-box { font-size: 12.2px; color: var(--ink-soft); }
.honesty-val { color: var(--indigo-deep); font-weight: 700; margin-top: 4px; }
.empty-writing { padding: 28px 12px; text-align: center; color: var(--muted); }

.clean-article-preview {
  background: var(--card-solid);
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 20px 22px;
  color: var(--ink-soft);
  max-height: 640px;
  overflow: auto;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.doc-block {
  background: linear-gradient(180deg, #ffffff 0%, #f8faff 100%);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-top-color: rgba(255, 255, 255, 0.98);
  border-radius: 15px;
  padding: 16px 18px;
  margin-bottom: 13px;
  box-shadow:
    0 10px 22px -8px rgba(15, 23, 42, 0.1),
    0 2px 6px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
}
:root[data-theme="dark"] .doc-block {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.94) 0%, rgba(18, 25, 48, 0.98) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.3);
  box-shadow:
    0 14px 28px -8px rgba(0, 0, 0, 0.52),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
}
.doc-block-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.doc-block-head h4 { margin: 0; font-family: var(--display); font-size: 15.5px; font-weight: 700; color: var(--ink); }
.rewrite-mode-bar { display: flex; flex-wrap: wrap; gap: 5px; }
.mini-mode-btn {
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--card-tint);
  color: var(--indigo-deep);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.16s ease, border-color 0.16s ease;
}
.mini-mode-btn:hover:not(:disabled) { background: var(--indigo-soft); border-color: var(--indigo); }
:root[data-theme="dark"] .mini-mode-btn {
  background: rgba(99, 102, 241, 0.16);
  border-color: rgba(129, 140, 248, 0.34);
  color: #c7d2fe;
}
:root[data-theme="dark"] .mini-mode-btn:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.28);
  border-color: rgba(165, 180, 252, 0.6);
  color: #ffffff;
}
.mini-mode-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.doc-body { margin: 0; color: var(--ink-soft); line-height: 1.72; white-space: pre-wrap; font-size: 13.5px; }
.cite-btn { display: inline-block; font-family: var(--mono); font-size: 11px; background: var(--indigo-soft); color: var(--indigo-deep); border: 1px solid rgba(99, 102, 241, 0.35); border-radius: 5px; padding: 0 5px; margin: 0 2px; }
.rewrite-preview { margin-top: 10px; background: var(--card-tint); border: 1px dashed rgba(129, 140, 248, 0.55); border-radius: 11px; padding: 11px 13px; font-size: 12.8px; }
.rewrite-mode-tag { font-size: 11.5px; font-weight: 700; color: var(--indigo-deep); margin-bottom: 5px; }
.rewrite-text { margin-bottom: 8px; color: var(--ink-soft); white-space: pre-wrap; }
.rewrite-actions { display: flex; gap: 8px; }

.chain-next-banner {
  margin-top: 16px;
  padding: 15px 18px;
  border-radius: 15px;
  background: linear-gradient(135deg, #f0f4ff 0%, #f5f0ff 100%);
  border: 1px solid rgba(124, 58, 237, 0.26);
  border-top-color: rgba(255, 255, 255, 0.96);
  color: var(--ink);
  box-shadow:
    0 12px 26px -8px rgba(79, 70, 229, 0.14),
    0 3px 6px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
:root[data-theme="dark"] .chain-next-banner {
  background: linear-gradient(135deg, rgba(35, 43, 86, 0.95) 0%, rgba(28, 22, 66, 0.97) 100%);
  border-color: rgba(167, 139, 250, 0.34);
  border-top-color: rgba(216, 180, 254, 0.48);
  color: #eef2ff;
  box-shadow:
    0 16px 32px -6px rgba(0, 0, 0, 0.56),
    0 0 20px rgba(124, 58, 237, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
}
.chain-next-banner strong { font-family: var(--display); font-size: 14px; font-weight: 700; color: var(--ink); }
.chain-sub { font-size: 12px; color: var(--muted); margin-top: 3px; }
.chain-actions { display: flex; flex-wrap: wrap; gap: 8px; }

.drawer-head { display: flex; justify-content: space-between; align-items: center; }
.mono-count { font-family: var(--sans); font-weight: 700; font-variant-numeric: tabular-nums; font-size: 12px; color: var(--indigo-deep); }
.evidence-card {
  background: linear-gradient(180deg, #ffffff 0%, #f7faff 100%);
  border: 1px solid var(--border-soft);
  border-top-color: rgba(255, 255, 255, 0.95);
  border-radius: 13px;
  padding: 11px 13px;
  margin-bottom: 10px;
  font-size: 12.2px;
  color: var(--ink);
  box-shadow: 0 8px 18px -8px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.92);
  transition: border-color 0.16s, box-shadow 0.16s;
}
:root[data-theme="dark"] .evidence-card {
  background: linear-gradient(180deg, rgba(28, 37, 66, 0.92) 0%, rgba(18, 25, 48, 0.96) 100%);
  border-color: rgba(148, 163, 184, 0.2);
  border-top-color: rgba(165, 180, 252, 0.28);
  box-shadow: 0 10px 22px -6px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.1);
}
.evidence-card.highlight { border-color: var(--indigo); box-shadow: 0 0 0 3px var(--indigo-soft); }
.diff-card { border-left: 3px solid var(--indigo); }
.diff-stat { font-family: var(--mono); font-size: 11px; color: var(--emerald-deep); font-weight: 700; }
.diff-pre { margin: 6px 0 0; background: #0c1122; color: #dbe4ff; font-family: var(--mono); font-size: 11px; padding: 9px 11px; border-radius: 9px; max-height: 150px; overflow: auto; white-space: pre; }
.cmd-ev-line { display: flex; justify-content: space-between; gap: 6px; margin-top: 5px; font-family: var(--mono); font-size: 11px; }
.shift-ev { border-left: 3px solid var(--amber); background: var(--amber-soft); }
.shift-line { margin: 5px 0 0; color: var(--ink-soft); font-size: 12px; }
.reflection-ev { border-left: 3px solid var(--emerald); background: var(--emerald-soft); }
.ref-line { margin: 5px 0 0; color: var(--ink-soft); font-size: 12px; }
.book-ev { border-left: 3px solid var(--indigo); background: var(--indigo-soft); }
.book-line { margin-top: 6px; font-size: 12px; color: var(--ink-soft); line-height: 1.5; }
.book-line p { margin: 2px 0 0; color: var(--muted); }
.ev-top { display: flex; justify-content: space-between; margin-bottom: 4px; gap: 6px; }
.ev-pass { color: var(--emerald-deep); font-weight: 700; }
.ev-fail { color: var(--coral); font-weight: 700; }
.ev-meta { font-family: var(--mono); font-size: 11px; color: var(--ink-soft); }
.ev-link { display: block; margin-top: 4px; color: var(--zhihu); text-decoration: none; font-weight: 600; }
.ev-link:hover { text-decoration: underline; }
.style-picker-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; }
.style-picker-label { font-size: 12.5px; font-weight: 700; color: var(--muted); }
.doc-prose { margin: 0 0 10px; white-space: pre-wrap; line-height: 1.72; }
.doc-code-block { margin: 10px 0; padding: 12px 14px; background: #0c1122; color: #e2e8f0; border-radius: 10px; font-family: var(--mono); font-size: 12px; line-height: 1.55; overflow-x: auto; }
.zhida-ev { border-left: 3px solid var(--zhihu); background: var(--zhihu-soft); }
</style>
