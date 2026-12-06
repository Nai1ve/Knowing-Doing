<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { python } from '@codemirror/lang-python'
import { cpp } from '@codemirror/lang-cpp'
import { java } from '@codemirror/lang-java'
import { sql } from '@codemirror/lang-sql'
import { oneDark } from '@codemirror/theme-one-dark'

const props = defineProps<{
  modelValue: string
  readonly?: boolean
  filename?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'input'): void
  (e: 'run-shortcut'): void
  (e: 'save-shortcut'): void
}>()

const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)
const hostRef = ref<HTMLElement | null>(null)
const fallbackRef = ref<HTMLTextAreaElement | null>(null)
const isFullscreen = ref(false)

let view: EditorView | null = null
let syncingFromProp = false
const languageCompartment = new Compartment()
const readOnlyCompartment = new Compartment()

function resolveLanguage(filename?: string) {
  const lower = (filename || '').toLowerCase()
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.hpp') || lower.endsWith('.c') || lower.endsWith('.h')) {
    return cpp()
  }
  if (lower.endsWith('.java')) return java()
  if (lower.endsWith('.sql')) return sql()
  return python()
}

function mountCodeMirror() {
  if (isJsdom || !hostRef.value) return

  const customKeys = keymap.of([
    indentWithTab,
    {
      key: 'Mod-Enter',
      run: () => {
        emit('run-shortcut')
        return true
      },
    },
    {
      key: 'Mod-s',
      run: () => {
        emit('save-shortcut')
        return true
      },
    },
  ])

  const updateListener = EditorView.updateListener.of((update) => {
    if (!update.docChanged || syncingFromProp) return
    const nextDoc = update.state.doc.toString()
    emit('update:modelValue', nextDoc)
    emit('input')
  })

  const state = EditorState.create({
    doc: props.modelValue,
    extensions: [
      basicSetup,
      oneDark,
      customKeys,
      languageCompartment.of(resolveLanguage(props.filename)),
      readOnlyCompartment.of(EditorState.readOnly.of(Boolean(props.readonly))),
      EditorView.theme({
        '&': {
          height: '100%',
          fontSize: '13px',
          fontFamily: 'var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
          backgroundColor: 'var(--ide-bg, #15192c)',
        },
        '.cm-scroller': {
          overflow: 'auto',
          lineHeight: '1.62',
        },
        '.cm-gutters': {
          backgroundColor: 'rgba(0, 0, 0, 0.18)',
          borderRight: '1px solid rgba(255, 255, 255, 0.08)',
        },
      }),
      updateListener,
    ],
  })

  view = new EditorView({
    state,
    parent: hostRef.value,
  })
}

watch(
  () => props.modelValue,
  (nextVal) => {
    if (!view) return
    const current = view.state.doc.toString()
    if (nextVal === current) return
    syncingFromProp = true
    view.dispatch({
      changes: { from: 0, to: current.length, insert: nextVal },
    })
    syncingFromProp = false
  },
)

watch(
  () => props.filename,
  (nextFile) => {
    if (!view) return
    view.dispatch({
      effects: languageCompartment.reconfigure(resolveLanguage(nextFile)),
    })
  },
)

watch(
  () => props.readonly,
  (nextRo) => {
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(EditorState.readOnly.of(Boolean(nextRo))),
    })
  },
)

function onFallbackInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  emit('update:modelValue', target.value)
  emit('input')
}

function toggleFullscreen() {
  isFullscreen.value = !isFullscreen.value
}

function focus() {
  if (view) view.focus()
  else fallbackRef.value?.focus()
}

onMounted(() => {
  mountCodeMirror()
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
})

defineExpose({ focus })
</script>

<template>
  <div class="cm-editor-shell" :class="{ fullscreen: isFullscreen }">
    <div class="cm-floating-bar">
      <span class="cm-shortcut-hint">Ctrl/⌘+Enter 运行 · Ctrl/⌘+S 保存</span>
      <button type="button" class="cm-fs-btn" @click="toggleFullscreen">
        {{ isFullscreen ? '✕ 退出全屏' : '⛶ 全屏编辑' }}
      </button>
    </div>

    <textarea
      v-if="isJsdom"
      ref="fallbackRef"
      class="cm-fallback-textarea"
      :value="modelValue"
      :readonly="readonly"
      :aria-label="filename ? `编辑 ${filename}` : '代码编辑器'"
      @input="onFallbackInput"
    />
    <div v-else ref="hostRef" class="cm-host" />
  </div>
</template>

<style scoped>
.cm-editor-shell {
  position: relative;
  background: var(--ide-bg, #15192c);
  height: 380px;
  min-height: 280px;
  resize: vertical;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.cm-editor-shell.fullscreen {
  position: fixed;
  inset: 16px;
  z-index: 120;
  height: auto;
  border-radius: 16px;
  border: 1px solid #3b4b75;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.72);
  resize: none;
}

.cm-floating-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 12px;
  background: rgba(0, 0, 0, 0.24);
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 11px;
  color: #94a3b8;
  flex: none;
}

.cm-shortcut-hint {
  font-family: var(--mono);
}

.cm-fs-btn {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #cbd5e1;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11px;
}

.cm-fs-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.cm-host {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.cm-fallback-textarea {
  flex: 1;
  width: 100%;
  background: transparent;
  color: #e2e8f0;
  border: 0;
  padding: 12px 14px;
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  resize: none;
}
</style>
