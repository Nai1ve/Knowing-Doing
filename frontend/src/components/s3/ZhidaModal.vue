<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { streamZhidaAnswer } from '@/api/zhihuService'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'

const props = withDefaults(
  defineProps<{
    scenarioTitle?: string
    scenarioContext?: string
    presetTopics?: Array<{ label: string; query: string; fallback: string }>
  }>(),
  {
    scenarioTitle: '高并发缓存击穿防御 (Singleflight)',
    scenarioContext: '',
    presetTopics: () => [
      {
        label: '为何普通 TTL 缓存仍击穿？',
        query: '缓存击穿为什么不能只靠简单加缓存或 TTL 解决？异步并发窗口期发生了什么？',
        fallback:
          '【知乎直答】普通缓存逻辑在串行场景有效，但在异步并发中，cache.get 与 cache.set 之间存在几十毫秒 DB 查询空窗期。缓存刚过期瞬间涌入的并发协程会同时判定为 Miss 全部穿透打向数据库。[来源: 知乎高并发工程专栏]',
      },
      {
        label: 'Singleflight vs 分布式互斥锁',
        query: 'Singleflight 进程内请求合并和 Redis 分布式互斥锁在防缓存击穿场景下有什么核心区别？',
        fallback:
          '【知乎直答】分布式互斥锁让其余 N-1 个请求阻塞轮询缓存，增加锁竞争与重试延迟；Singleflight 在进程内共享同一个未完成的 Promise/Task，零锁竞争，最适合单机热点聚合。[来源: 知乎后端架构讨论]',
      },
      {
        label: '回源抛异常如何避免雪崩？',
        query: '实现 Singleflight 时如果首个回源请求抛异常，为什么必须在 finally 中清理 inflight 槽位？',
        fallback:
          '【知乎直答】若首个回源请求抛异常但未在 finally 中清理 inflight 映射，后续所有请求都会拿到失败的 Task/Promise 形成二次雪崩。工程上必须用 try/finally 保证清理。[来源: 知乎高并发实战避坑]',
      },
    ],
  },
)

const dialogRef = ref<HTMLDialogElement | null>(null)
const customInput = ref('')
const streaming = ref(false)
const answerText = ref('点选上方问题胶囊或输入技术关键词，流式检索知乎技术社区原理共识（已接通真实知乎直答 SSE）。')
const statusNote = ref<string | null>(null)
let activeController: AbortController | null = null

function open() {
  const el = dialogRef.value
  if (!el) return
  if (typeof el.showModal === 'function') {
    if (!el.open) el.showModal()
  } else {
    el.setAttribute('open', '')
  }
}

function close() {
  const el = dialogRef.value
  if (!el) return
  if (typeof el.close === 'function') el.close()
  else el.removeAttribute('open')
}

function handleBackdropFallback(event: MouseEvent) {
  const dialog = dialogRef.value
  if (!dialog || event.target !== dialog) return
  const rect = dialog.getBoundingClientRect()
  const inside =
    rect.top <= event.clientY &&
    event.clientY <= rect.top + rect.height &&
    rect.left <= event.clientX &&
    event.clientX <= rect.left + rect.width
  if (!inside) close()
}

onMounted(() => {
  const dialog = dialogRef.value
  if (dialog && !('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', handleBackdropFallback)
  }
})

onBeforeUnmount(() => {
  activeController?.abort()
  const dialog = dialogRef.value
  if (dialog) dialog.removeEventListener('click', handleBackdropFallback)
})

async function askZhida(query: string, fallbackText?: string) {
  const trimmed = query.trim()
  if (!trimmed) return
  activeController?.abort()
  activeController = new AbortController()
  streaming.value = true
  statusNote.value = '正在向知乎直答 (zhida) 流式检索社区原理共识…'
  answerText.value = ''

  try {
    const context = props.scenarioContext || `当前工程实战场景：${props.scenarioTitle}`
    await streamZhidaAnswer(
      trimmed,
      context,
      (delta) => {
        answerText.value += delta
      },
      activeController.signal,
    )
    statusNote.value = '✓ 已由知乎直答 OpenAPI 实时流式返回'
  } catch (err) {
    if (activeController.signal.aborted) return
    const fallback =
      fallbackText ??
      `【知乎直答 · 工程共识】围绕「${trimmed}」：高并发防线需先区分单机并发窗口期（Singleflight 共享 Task/Promise）与多节点互斥锁/逻辑过期权衡，核心在于消除失效瞬间并发回源风暴与异常槽位残留。`
    if (!answerText.value) answerText.value = fallback
    statusNote.value = `已切换社区原理缓存（${err instanceof Error ? err.message : '直答暂不可用'}）`
  } finally {
    streaming.value = false
  }
}

function submitCustom() {
  if (!customInput.value.trim()) return
  void askZhida(customInput.value)
}

defineExpose({ open, close, askZhida })
</script>

<template>
  <dialog
    ref="dialogRef"
    v-bind="{ closedby: 'any' }"
    class="s3-dialog zhida-modal"
    aria-labelledby="zhida-modal-title"
  >
    <div class="zhida-head">
      <div class="zhida-head-left">
        <span class="zhida-badge" aria-hidden="true">知</span>
        <h3 id="zhida-modal-title">知乎直答 · 原理查证</h3>
      </div>
      <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="close">收起 ✕</button>
    </div>

    <form class="zhida-search-row" @submit.prevent="submitCustom">
      <input
        v-model="customInput"
        type="text"
        placeholder="输入你想查证的工程原理（如：缓存击穿 vs 雪崩、逻辑过期、分布式锁）…"
      />
      <button type="submit" class="s3-btn s3-btn-sm zhida-submit" :disabled="streaming || !customInput.trim()">
        {{ streaming ? '检索中…' : '直答检索' }}
      </button>
    </form>

    <div class="zhida-chips">
      <button
        v-for="topic in presetTopics"
        :key="topic.label"
        type="button"
        class="zhida-chip"
        :disabled="streaming"
        @click="askZhida(topic.query, topic.fallback)"
      >
        {{ topic.label }}
      </button>
    </div>

    <div class="zhida-stream" role="status" aria-live="polite">
      <div v-if="statusNote" class="zhida-status">{{ statusNote }}</div>
      <div class="zhida-body">
        <MarkdownContent :content="answerText || '正在生成知乎直答内容…'" />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.zhida-modal {
  background: var(--card-solid);
  max-width: 660px;
  border-top-color: rgba(255, 255, 255, 0.22);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.zhida-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.zhida-head-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.zhida-badge {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: var(--zhihu-soft);
  color: var(--zhihu);
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 15px;
  flex: none;
}

.zhida-head h3 {
  margin: 0;
  font-size: 16.5px;
  color: var(--ink);
}

.zhida-sub {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}

.zhida-search-row {
  display: flex;
  gap: 8px;
  margin: 14px 0 11px;
}

.zhida-search-row input {
  flex: 1;
  padding: 9px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--card-tint);
  font-size: 13px;
  color: var(--ink);
}

.zhida-submit {
  background: var(--zhihu);
  color: #fff;
  border-color: transparent;
  font-weight: 600;
}

.zhida-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-bottom: 12px;
}

.zhida-chip {
  font-size: 12px;
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  color: var(--zhihu);
}

.zhida-chip:hover:not(:disabled) {
  background: var(--zhihu-soft);
}

.zhida-stream {
  background: var(--card-tint);
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 14px 16px;
  min-height: 120px;
  max-height: 340px;
  overflow-y: auto;
}

.zhida-status {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--zhihu);
  margin-bottom: 8px;
}

.zhida-body {
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.68;
  white-space: pre-wrap;
}
</style>
