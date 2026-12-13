<script setup lang="ts">
import { computed, ref, nextTick } from 'vue'
import WorkbenchDialog from './WorkbenchDialog.vue'
const props = defineProps<{
  documents: readonly ({ title: string } & Record<string, unknown>)[]
  initial: number
  mode?: 'inline' | 'dialog'
}>()
const emit = defineEmits<{ close: []; change: [index: number] }>()
const enlarged = ref(false)
const highlight = ref('')
const paper = ref<HTMLElement>()
const pulse = ref(0)
function locate(i: number, field = '') {
  index.value = i
  highlight.value = field
  pulse.value++
  emit('change', i)
  if (field)
    void nextTick(() => paper.value?.querySelector('.ticket-focus')?.scrollIntoView?.({ block: 'center' }))
}
defineExpose({ locate })
const index = ref(props.initial)
const zoom = ref(100)
const x = ref(0)
const y = ref(0)
let grip: { x: number; y: number } | undefined
const labels: Record<string, string> = {
  date: '日期',
  seller: '销售方',
  buyer: '购货方',
  item: '品名',
  quantity: '数量',
  unit: '单位',
  netAmount: '不含税金额',
  taxRate: '税率',
  taxAmount: '税额',
  totalAmount: '价税合计',
  entity: '单位名称',
  invoice: '关联发票',
  status: '抵扣状态',
  deductedAmount: '已抵扣进项税额',
  purpose: '用途',
  position: '岗位',
  executive: '管理身份',
  trainingAgreement: '培训协议',
  probationMonths: '试用期',
  monthlySalaryAfterProbation: '转正后月薪',
}
const fields = computed(() => Object.entries(props.documents[index.value]).filter(([key]) => key !== 'title'))
function format(key: string, value: unknown) {
  if (/amount|salary/i.test(key)) return '¥' + Number(value).toLocaleString('zh-CN')
  if (key === 'taxRate') return Number(value) * 100 + '%'
  if (key === 'executive') return value ? '高管' : '非高管'
  if (key === 'probationMonths') return value + ' 个月'
  return value
}
function move(handle: HTMLElement, dx: number, dy: number) {
  const rect = handle.closest('dialog')!.getBoundingClientRect()
  x.value += Math.max(-rect.left, Math.min(dx, innerWidth - rect.right))
  y.value += Math.max(-rect.top, Math.min(dy, innerHeight - rect.bottom))
}
function drag(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  if (e.type === 'pointerdown') {
    handle.setPointerCapture(e.pointerId)
    handle.focus()
  } else if (!grip || !handle.hasPointerCapture(e.pointerId)) return
  else move(handle, e.clientX - grip.x, e.clientY - grip.y)
  grip = { x: e.clientX, y: e.clientY }
}
function nudge(e: KeyboardEvent) {
  const offsets: Record<string, number[]> = {
    ArrowLeft: [-12, 0],
    ArrowRight: [12, 0],
    ArrowUp: [0, -12],
    ArrowDown: [0, 12],
  }
  if (!offsets[e.key]) return
  e.preventDefault()
  const [dx, dy] = offsets[e.key]
  move(e.currentTarget as HTMLElement, dx, dy)
}
</script>
<template>
  <component
    :is="mode === 'inline' ? 'section' : WorkbenchDialog"
    :class="{ 'inline-reader': mode === 'inline' }"
    :title="mode === 'inline' ? undefined : '附件原件'"
    :style="{ transform: 'translate(' + x + 'px,' + y + 'px)' }"
    @close="$emit('close')"
  >
    <template v-if="mode !== 'inline'" #heading
      ><strong
        class="grip"
        tabindex="0"
        title="拖动或用方向键移动"
        @keydown="nudge"
        @pointerdown="drag"
        @pointermove="drag"
        @lostpointercapture="grip = undefined"
        >附件原件</strong
      ></template
    >
    <h3 v-if="mode === 'inline'">原始单据</h3>
    <nav v-if="documents.length > 1" class="ticket-tools mode-tabs" aria-label="切换单据">
      <button v-for="(doc, i) in documents" :key="doc.title" :aria-pressed="i === index" @click="locate(i)">
        {{ mode === 'inline' ? doc.title.split(' ')[0].replace('进项', '') : doc.title.split(' ').at(-1) }}
      </button>
    </nav>
    <div class="paper-scroll">
      <article
        ref="paper"
        :key="pulse"
        class="paper"
        :style="{ fontSize: mode === 'inline' ? '14px' : zoom * 0.16 + 'px' }"
      >
        <h3>{{ documents[index].title.replace(/ (\w+-\d+)$/, ' · $1') }}</h3>
        <dl>
          <template v-for="[key, value] in fields" :key="key"
            ><dt>{{ labels[key] }}</dt>
            <dd :class="{ 'ticket-focus': key === highlight }">
              <button
                v-if="key === 'invoice' && documents.some((d) => d.title.endsWith(String(value)))"
                class="ticket-link"
                @click="locate(documents.findIndex((d) => d.title.endsWith(String(value))))"
              >
                {{ value }}
              </button>
              <template v-else>{{ format(key, value) }}</template>
            </dd></template
          >
        </dl>
      </article>
    </div>
    <footer v-if="mode === 'inline'">
      <button class="ticket-link" @click="enlarged = true">放大原件 ↗</button>
    </footer>
    <footer v-else class="ticket-tools">
      <button aria-label="缩小" :disabled="zoom === 75" @click="zoom -= 25">−</button
      ><output>{{ zoom }}%</output
      ><button aria-label="放大" :disabled="zoom === 200" @click="zoom += 25">＋</button>
    </footer>
  </component>
  <DocumentTicketReader
    v-if="enlarged"
    mode="dialog"
    :documents="documents"
    :initial="index"
    @change="locate"
    @close="enlarged = false"
  />
</template>
<style scoped>
.grip {
  touch-action: none;
  cursor: move;
  user-select: none;
  padding: 8px;
  flex: 1;
}
.grip:focus:not(:focus-visible) {
  outline: none;
}
.paper-scroll {
  overflow: auto;
  max-height: 53dvh;
}
.paper {
  background: var(--surface-subtle);
  color: var(--ink);
  padding: 1.3em;
  min-width: min-content;
  font-family: Georgia, 'Songti SC', serif;
}
.paper h3 {
  font-size: 1.2em;
  line-height: 1.5;
  font-weight: 600;
  text-align: center;
  color: var(--ink);
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  margin: 0.8em 0 0;
}
dt,
dd {
  margin: 0;
  padding: 0.4em 0.6em;
  border-bottom: 1px solid var(--border);
}
dd {
  font-variant-numeric: tabular-nums;
}
.ticket-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0;
}
.ticket-tools [aria-pressed='true'] {
  border-color: currentColor;
}
footer {
  justify-content: flex-end;
}
.inline-reader {
  min-width: 0;
  background: var(--surface);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-md);
  padding: 18px 14px;
}
.inline-reader h3 {
  font-size: 16px;
  margin: 0;
}
.inline-reader .paper {
  padding: 16px 10px;
  border-radius: 12px;
  line-height: 1.6;
}
.inline-reader .paper-scroll {
  max-height: none;
}
.inline-reader dt,
.inline-reader dd {
  padding: 6px 4px;
}
.inline-reader dt {
  color: var(--ink-2);
}
.ticket-tools.mode-tabs {
  width: 100%;
  flex-wrap: nowrap;
  gap: 2px;
}
.ticket-tools.mode-tabs button {
  font-size: 13px;
  padding: 9px 2px;
  flex: 1;
  white-space: nowrap;
}
.ticket-link {
  color: var(--accent);
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  font-weight: 600;
}
.inline-reader footer {
  margin-top: 14px;
  text-align: right;
  font-size: 14px;
}
.ticket-focus {
  color: var(--accent);
  background: var(--accent-soft);
  font-weight: 650;
}
@media (prefers-reduced-motion: no-preference) {
  .ticket-focus {
    animation: pulse 650ms ease twice;
  }
}
@keyframes pulse {
  50% {
    box-shadow: 0 0 0 4px var(--accent-soft);
  }
}
</style>
