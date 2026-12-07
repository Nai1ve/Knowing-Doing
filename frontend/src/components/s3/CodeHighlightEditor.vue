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
      EditorView.theme(
        {
          '&': {
            height: '100%',
            fontSize: '13px',
            fontFamily: 'var(--mono)',
            backgroundColor: '#0c1122',
            color: '#e2e8f0',
          },
          '.cm-scroller': {
            overflow: 'auto',
            lineHeight: '1.64',
            backgroundColor: '#0c1122',
          },
          '.cm-content': {
            caretColor: '#38bdf8',
            padding: '10px 0',
          },
          '.cm-gutters': {
            backgroundColor: '#080c19',
            color: '#64748b',
            borderRight: '1px solid rgba(148, 163, 184, 0.14)',
          },
          '.cm-activeLineGutter': {
            backgroundColor: 'rgba(56, 189, 248, 0.15)',
            color: '#93c5fd',
            fontWeight: '600',
          },
          '.cm-activeLine': {
            backgroundColor: 'rgba(56, 189, 248, 0.09)',
            boxShadow: 'inset 2.5px 0 0 #38bdf8',
          },
          '&.cm-focused .cm-selectionBackground, ::selection': {
            backgroundColor: 'rgba(56, 189, 248, 0.26)',
          },
          '.cm-cursor': {
            borderLeftColor: '#38bdf8',
            borderLeftWidth: '2px',
          },
        },
        { dark: true },
      ),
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

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isFullscreen.value) {
    isFullscreen.value = false
  }
}

function focus() {
  if (view) view.focus()
  else fallbackRef.value?.focus()
}

onMounted(() => {
  mountCodeMirror()
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleKeydown)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown)
  }
  view?.destroy()
  view = null
})

defineExpose({ focus })
</script>

<template>
  <div class="cm-editor-anchor">
    <div v-if="isFullscreen" class="cm-fs-placeholder">
      <span>正在全屏编辑 {{ filename || '代码' }} · 按 Esc 或点击右上角退出全屏</span>
      <button type="button" class="cm-fs-btn" @click="toggleFullscreen">✕ 退出全屏</button>
    </div>

    <Teleport to="body" :disabled="!isFullscreen">
      <div v-if="isFullscreen" class="cm-fs-backdrop" aria-hidden="true" @click="toggleFullscreen" />
      <div class="cm-editor-shell" :class="{ fullscreen: isFullscreen }">
        <div class="cm-floating-bar">
          <span class="cm-shortcut-hint">
            <strong v-if="isFullscreen && filename" class="cm-fs-file">{{ filename }} · </strong>
            ⌘/Ctrl+Enter 运行 · ⌘/Ctrl+S 保存{{ isFullscreen ? ' · Esc 退出全屏' : '' }}
          </span>
          <button type="button" class="cm-fs-btn" @click="toggleFullscreen">
            {{ isFullscreen ? '✕ 退出全屏' : '⛶ 全屏' }}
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
    </Teleport>
  </div>
</template>

<style scoped>
.cm-editor-anchor {
  position: relative;
  height: 100%;
  min-height: 240px;
  display: flex;
  flex-direction: column;
}

.cm-fs-placeholder {
  flex: 1;
  background: #0c1122;
  color: #94a3b8;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 12.5px;
}

.cm-fs-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9998;
  background: rgba(6, 9, 20, 0.72);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.cm-editor-shell {
  position: relative;
  background: var(--ide-bg, #0c1122);
  flex: 1;
  height: 100%;
  min-height: 240px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.cm-editor-shell.fullscreen {
  position: fixed;
  inset: 20px;
  z-index: 9999;
  width: auto;
  height: auto;
  min-height: 0;
  border-radius: 16px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 32px 90px rgba(0, 0, 0, 0.72);
  resize: none;
}

.cm-fs-file {
  color: #7dd3fc;
  font-weight: 650;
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
