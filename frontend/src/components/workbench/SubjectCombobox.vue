<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { ACCOUNTING_SUBJECT_CATALOG, type AccountingSubjectMeta } from '@/data/pathwayConfig'
const model = defineModel<string>({ required: true })
defineProps<{ row: number }>()
const id = useId()
const open = ref(false)
const query = ref('')
const cursor = ref(0)
const above = ref(false)
const input = ref<HTMLInputElement>()
const options = computed<AccountingSubjectMeta[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return ACCOUNTING_SUBJECT_CATALOG
  return ACCOUNTING_SUBJECT_CATALOG.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.code.includes(q) ||
      s.category.includes(q),
  )
})
function detail(name: string) {
  return name.match(/（(.+)）/)?.[1] ?? (name.startsWith('库存商品') ? '库存商品' : name.split(' — ').at(-1))
}
function show() {
  if (open.value) return
  open.value = true
  above.value = (input.value?.getBoundingClientRect().bottom ?? 0) > innerHeight - 335
  query.value = ''
  cursor.value = 0
}
function choose(subject: string) {
  if (!subject) return
  model.value = subject
  open.value = false
}
function search(e: Event) {
  show()
  query.value = (e.target as HTMLInputElement).value
  cursor.value = 0
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Escape' && open.value) {
    e.stopPropagation()
    open.value = false
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return
  e.preventDefault()
  if (!open.value) {
    show()
    return
  }
  if (e.key === 'Enter') {
    choose(options.value[cursor.value]?.name ?? '')
    return
  }
  const n = options.value.length
  if (!n) return
  cursor.value = (cursor.value + (e.key === 'ArrowUp' ? -1 : 1) + n) % n
  void nextTick(() =>
    document.getElementById(id + '-' + cursor.value)?.scrollIntoView?.({ block: 'nearest' }),
  )
}
</script>
<template>
  <div class="subject-picker">
    <input
      ref="input"
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      :aria-label="'第' + row + '行科目'"
      :title="model"
      :aria-expanded="open"
      :aria-controls="id"
      :aria-activedescendant="open && options.length ? id + '-' + cursor : undefined"
      :value="open ? query : detail(model)"
      :placeholder="open ? '搜科目名/编码（如 1405 / 进项）' : '选择科目（36 个标准科目）'"
      @click="show"
      @input="search"
      @focus="($event.target as HTMLInputElement).select()"
      @keydown="keydown"
      @blur="open = false"
    />
    <div v-if="open" :id="id" class="subject-list" :class="{ above }" role="listbox">
      <div
        v-for="(item, i) in options"
        :key="item.name"
        :id="id + '-' + i"
        role="option"
        :aria-selected="cursor === i"
        @mousedown.prevent
        @click="choose(item.name)"
        @mousemove="cursor = i"
      >
        <div class="subject-opt-top">
          <strong>{{ detail(item.name) }}</strong>
          <small class="subject-code">{{ item.code }} · {{ item.category }}</small>
        </div>
        <span>{{ item.name }}</span>
      </div>
      <div v-if="!options.length">无匹配科目（可搜编码或关键字如 1405 / 福利 / 进项）</div>
    </div>
  </div>
</template>
<style scoped>
.subject-picker {
  position: relative;
}
.subject-picker::after {
  content: '⌄';
  position: absolute;
  right: 9px;
  top: 8px;
  color: var(--ink-3);
  pointer-events: none;
}
.subject-picker input {
  cursor: pointer;
  font-weight: 600;
}
.subject-list {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 46;
  min-width: min(300px, 80vw);
  width: 100%;
  max-height: min(230px, 40dvh);
  overflow: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 13px;
  box-shadow: var(--shadow-lg);
  padding: 5px;
}
.subject-list.above {
  top: auto;
  bottom: calc(100% + 4px);
}
.subject-list div[role='option'] {
  padding: 8px 10px;
  border-radius: 9px;
  cursor: pointer;
}
.subject-opt-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.subject-code {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--ink-3);
  white-space: nowrap;
}
.subject-list span {
  display: block;
  color: var(--ink-2);
  font-size: 12.5px;
  margin-top: 2px;
}
.subject-list [aria-selected='true'] {
  background: var(--accent-soft);
}
</style>
