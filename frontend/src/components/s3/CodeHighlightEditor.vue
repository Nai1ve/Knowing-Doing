<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  modelValue: string
  readonly?: boolean
  filename?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'input'): void
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const preRef = ref<HTMLElement | null>(null)
const gutterRef = ref<HTMLElement | null>(null)

const lineNumbersText = computed(() => {
  const count = Math.max(14, props.modelValue.split('\n').length)
  return Array.from({ length: count }, (_, i) => String(i + 1)).join('\n')
})

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const PY_KEYWORDS = new Set([
  'async', 'await', 'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while',
  'try', 'except', 'finally', 'with', 'as', 'import', 'from', 'in', 'is', 'not',
  'and', 'or', 'pass', 'break', 'continue', 'raise', 'yield', 'lambda', 'True',
  'False', 'None', 'self', 'SELECT', 'FROM', 'WHERE', 'INDEX', 'CREATE', 'UPDATE',
  'INSERT', 'DELETE', 'ORDER', 'BY', 'GROUP', 'JOIN', 'ON', 'BEGIN', 'COMMIT',
])

const highlightedHtml = computed(() => {
  const src = props.modelValue
  const tokenRegex =
    /(#[^\n]*|--[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|@[A-Za-z_]\w*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g

  let result = ''
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(src)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(src.slice(lastIndex, match.index))
    }
    const tok = match[0]
    const escaped = escapeHtml(tok)
    if (tok.startsWith('#') || tok.startsWith('--')) {
      if (/TODO|FIXME/i.test(tok)) {
        result += `<span class="hl-todo">${escaped}</span>`
      } else {
        result += `<span class="hl-comment">${escaped}</span>`
      }
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      result += `<span class="hl-string">${escaped}</span>`
    } else if (tok.startsWith('@')) {
      result += `<span class="hl-deco">${escaped}</span>`
    } else if (/^\d/.test(tok)) {
      result += `<span class="hl-num">${escaped}</span>`
    } else if (PY_KEYWORDS.has(tok)) {
      result += `<span class="hl-kw">${escaped}</span>`
    } else {
      result += escaped
    }
    lastIndex = match.index + tok.length
  }

  if (lastIndex < src.length) {
    result += escapeHtml(src.slice(lastIndex))
  }
  return `${result}\n`
})

function syncScroll() {
  const ta = textareaRef.value
  if (!ta) return
  if (preRef.value) {
    preRef.value.scrollTop = ta.scrollTop
    preRef.value.scrollLeft = ta.scrollLeft
  }
  if (gutterRef.value) {
    gutterRef.value.scrollTop = ta.scrollTop
  }
}

function onInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  emit('update:modelValue', target.value)
  emit('input')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Tab' || props.readonly) return
  event.preventDefault()
  const el = textareaRef.value
  if (!el) return
  const start = el.selectionStart
  const end = el.selectionEnd
  const next = `${props.modelValue.slice(0, start)}    ${props.modelValue.slice(end)}`
  emit('update:modelValue', next)
  emit('input')
  requestAnimationFrame(() => {
    el.selectionStart = el.selectionEnd = start + 4
  })
}

function focus() {
  textareaRef.value?.focus()
}

defineExpose({ focus })
</script>

<template>
  <div class="code-hl-shell">
    <div ref="gutterRef" class="code-hl-gutter" aria-hidden="true">{{ lineNumbersText }}</div>
    <div class="code-hl-stage">
      <pre ref="preRef" class="code-hl-underlay" aria-hidden="true"><code v-html="highlightedHtml"></code></pre>
      <textarea
        ref="textareaRef"
        class="code-hl-textarea"
        :value="modelValue"
        :readonly="readonly"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        :aria-label="filename ? `编辑 ${filename}` : '代码编辑器'"
        @input="onInput"
        @scroll="syncScroll"
        @keydown="onKeydown"
      ></textarea>
    </div>
  </div>
</template>

<style scoped>
.code-hl-shell {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  background: var(--ide-bg, #0f172a);
  height: 360px;
  position: relative;
}

.code-hl-gutter {
  padding: 14px 8px 14px 0;
  text-align: right;
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.62;
  color: #64748b;
  background: rgba(255, 255, 255, 0.02);
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  white-space: pre;
  overflow: hidden;
  user-select: none;
}

.code-hl-stage {
  position: relative;
  overflow: hidden;
  height: 100%;
}

.code-hl-underlay,
.code-hl-textarea {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 14px 16px;
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.62;
  tab-size: 4;
  white-space: pre;
  word-wrap: normal;
  border: 0;
  box-sizing: border-box;
  overflow: auto;
}

.code-hl-underlay {
  pointer-events: none;
  color: #e2e8f0;
  background: transparent;
}

.code-hl-textarea {
  width: 100%;
  height: 100%;
  resize: none;
  outline: none;
  background: transparent;
  color: transparent;
  caret-color: #f8fafc;
}

.code-hl-textarea::selection {
  background: rgba(99, 102, 241, 0.35);
}

:deep(.hl-kw) { color: #c084fc; font-weight: 600; }
:deep(.hl-string) { color: #86efac; }
:deep(.hl-num) { color: #fbbf24; }
:deep(.hl-deco) { color: #38bdf8; }
:deep(.hl-comment) { color: #64748b; font-style: italic; }
:deep(.hl-todo) {
  color: #fef08a;
  background: rgba(234, 179, 8, 0.22);
  border-radius: 4px;
  padding: 0 3px;
  font-weight: 700;
}
</style>
