<script setup lang="ts">
import { computed } from 'vue'
import { renderSafeMarkdown } from './markdownRenderer'

const props = defineProps<{ content: string }>()

const rendered = computed(() => renderSafeMarkdown(props.content))
</script>

<template>
  <div class="markdown-content" v-html="rendered" />
</template>

<style scoped>
.markdown-content {
  min-width: 0;
  overflow-wrap: anywhere;
  color: inherit;
  font-size: 13.2px;
  line-height: 1.72;
}
.markdown-content :deep(:first-child) { margin-top: 0; }
.markdown-content :deep(:last-child) { margin-bottom: 0; }
.markdown-content :deep(p) { margin: 7px 0; color: inherit; }
.markdown-content :deep(strong) { color: var(--ink); font-weight: 700; }
.markdown-content :deep(h1),
.markdown-content :deep(h2),
.markdown-content :deep(h3) {
  margin: 14px 0 6px;
  color: var(--ink);
  font-family: var(--sans);
  font-weight: 700;
  line-height: 1.38;
}
.markdown-content :deep(h1) { font-size: 17px; }
.markdown-content :deep(h2) { font-size: 15px; }
.markdown-content :deep(h3) { font-size: 13.8px; }
.markdown-content :deep(ul),
.markdown-content :deep(ol) { margin: 7px 0; padding-left: 20px; }
.markdown-content :deep(li + li) { margin-top: 4px; }
.markdown-content :deep(blockquote) {
  margin: 9px 0;
  padding: 6px 12px;
  border-left: 3px solid var(--indigo);
  background: var(--card-tint);
  border-radius: 0 8px 8px 0;
  color: var(--ink-soft);
}
.markdown-content :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--indigo-soft);
  color: var(--indigo-deep);
  font: 0.88em/1.5 var(--mono);
}
.markdown-content :deep(pre) {
  display: block;
  width: 100%;
  max-width: 100%;
  margin: 10px 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--ide-bg, #15192c);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #e2e8f0;
  white-space: pre;
  overflow-wrap: normal;
  word-break: normal;
}
.markdown-content :deep(pre code) {
  display: block;
  min-width: max-content;
  padding: 0;
  background: transparent;
  color: inherit;
  font: 12px/1.6 var(--mono);
}
.markdown-content :deep(a) {
  color: var(--indigo);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.markdown-content :deep(hr) {
  border: 0;
  border-top: 1px solid var(--border-soft);
  margin: 12px 0;
}
.markdown-content :deep(table) {
  display: block;
  max-width: 100%;
  margin: 10px 0;
  overflow-x: auto;
  border-collapse: collapse;
  font-size: 12px;
}
.markdown-content :deep(th),
.markdown-content :deep(td) {
  padding: 6px 9px;
  border: 1px solid var(--border-soft);
  text-align: left;
  white-space: nowrap;
}
.markdown-content :deep(th) {
  background: var(--card-tint);
  color: var(--ink);
  font-weight: 600;
}
</style>
