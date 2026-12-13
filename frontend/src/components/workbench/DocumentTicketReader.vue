<script setup lang="ts">
import { computed, ref } from 'vue'
import WorkbenchDialog from './WorkbenchDialog.vue'
const props = defineProps<{
  documents: readonly ({ title: string } & Record<string, unknown>)[]
  initial: number
}>()
defineEmits<{ close: [] }>()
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
  deductedAmount: '已抵扣税额',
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
  <WorkbenchDialog
    title="附件原件"
    :style="{ transform: 'translate(' + x + 'px,' + y + 'px)' }"
    @close="$emit('close')"
  >
    <template #heading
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
    <nav v-if="documents.length > 1" class="ticket-tools" aria-label="切换单据">
      <button
        v-for="(doc, i) in documents"
        :key="doc.title"
        class="btn-secondary"
        :aria-pressed="i === index"
        @click="index = i"
        @focus="index = i"
      >
        {{ doc.title.split(' ').at(-1) }}
      </button>
    </nav>
    <div class="paper-scroll">
      <article class="paper" :style="{ fontSize: zoom * 0.16 + 'px' }">
        <h3>{{ documents[index].title.replace(/ (\w+-\d+)$/, ' · $1') }}</h3>
        <dl>
          <template v-for="[key, value] in fields" :key="key"
            ><dt>{{ labels[key] }}</dt>
            <dd>{{ format(key, value) }}</dd></template
          >
        </dl>
      </article>
    </div>
    <footer class="ticket-tools">
      <button aria-label="缩小" :disabled="zoom === 75" @click="zoom -= 25">−</button
      ><output>{{ zoom }}%</output
      ><button aria-label="放大" :disabled="zoom === 200" @click="zoom += 25">＋</button>
    </footer>
  </WorkbenchDialog>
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
  background: #fffdf6;
  color: #222e35;
  padding: 1.3em;
  min-width: min-content;
  font-family: Georgia, 'Songti SC', serif;
}
.paper h3 {
  font-size: 1.2em;
  line-height: 1.5;
  font-weight: 600;
  text-align: center;
  color: #222e35;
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
  border-bottom: 1px solid #c9c5b7;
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
</style>
