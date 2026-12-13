<script setup lang="ts">
import { computed, ref } from 'vue'
import SubjectCombobox from './SubjectCombobox.vue'
import { useS3JourneyStore, type VoucherAttempt, type VoucherMode } from '@/stores/s3Journey'
import { ACCOUNTING_SUBJECTS } from '@/data/pathwayConfig'
import { totalCents, type Entry } from '@/services/domainVerifier'
const props = defineProps<{ mode: VoucherMode; lastAttempt?: VoucherAttempt; passed: boolean }>()
defineEmits<{ switch: [mode: VoucherMode]; locate: [index: number, field: string] }>()
const entries = defineModel<Entry[]>({ required: true })
const s3 = useS3JourneyStore()
const formatter = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const debit = computed(() => totalCents(entries.value, 'dr'))
const credit = computed(() => totalCents(entries.value, 'cr'))
const status = computed(() => {
  if (
    entries.value.some(
      (r) =>
        !r.subject ||
        !r.dir ||
        !r.amount ||
        r.amount <= 0 ||
        r.amount > 999999999 ||
        Math.round(r.amount * 100) / 100 !== r.amount,
    )
  )
    return '待补全'
  const diff = Math.abs(debit.value - credit.value)
  return diff ? '借贷差额 ¥' + formatter.format(diff / 100) : '试算平衡'
})
const directions = ['dr', 'cr'] as const
const editing = ref('')
const raw = ref('')
function start(i: number, dir: Entry['dir'], event: FocusEvent) {
  const row = entries.value[i]
  raw.value = row.dir === dir && row.amount !== null ? String(row.amount) : ''
  editing.value = i + dir
  const target = event.target as HTMLInputElement
  target.value = raw.value
  target.select()
}
function amount(i: number, dir: Entry['dir'], event: Event) {
  const target = event.target as HTMLInputElement
  const text = target.value.replace(/[,，]/g, '').trim()
  if (!/^\d{0,9}(\.\d{0,2})?$/.test(text)) {
    target.value = raw.value
    return
  }
  if (!text && entries.value[i].dir && entries.value[i].dir !== dir) return
  raw.value = text
  const value = text && text !== '.' ? Number(text) : null
  entries.value[i] = { ...entries.value[i], dir: value === null ? '' : dir, amount: value }
}
const issues = [
  {
    id: 'benefit',
    subject: 0,
    amount: 113000,
    label: '福利成本',
    link: '看领用单',
    index: 2,
    field: 'purpose',
  },
  {
    id: 'stock',
    subject: 2,
    amount: 100000,
    label: '库存出库',
    link: '看采购专票',
    index: 0,
    field: 'netAmount',
  },
  {
    id: 'tax',
    subject: 5,
    amount: 13000,
    label: '税务明细',
    link: '看抵扣台账',
    index: 1,
    field: 'deductedAmount',
  },
]
const failed = (id: string) => props.lastAttempt?.result.checks.some((c) => c.id === id && !c.ok)
const rowErrors = computed(() => {
  const rows = props.lastAttempt?.entries ?? []
  const map = new Map<number, (typeof issues)[number]>()
  const pending = new Set(issues)
  // Reserve matching rows first, even if the learner entered them in a different order.
  for (const match of [
    (row: Entry, item: (typeof issues)[number]) =>
      row.subject === ACCOUNTING_SUBJECTS[item.subject] &&
      row.amount === item.amount &&
      row.dir === (item.id === 'benefit' ? 'dr' : 'cr'),
    (row: Entry, item: (typeof issues)[number]) => row.subject === ACCOUNTING_SUBJECTS[item.subject],
    (row: Entry, item: (typeof issues)[number]) => row.amount === item.amount,
    (row: Entry, item: (typeof issues)[number]) => item.id === 'tax' && row.subject.includes('税额'),
    () => true,
  ])
    for (const item of pending) {
      const i = rows.findIndex((row, i) => !map.has(i) && match(row, item))
      if (i >= 0) {
        map.set(i, item)
        pending.delete(item)
      }
    }
  return rows.map((_, i) => {
    const issue = map.get(i)
    return issue && failed(issue.id) ? issue : undefined
  })
})
function changed(row: Entry, i: number) {
  const old = props.lastAttempt?.entries[i]
  return !old || row.subject !== old.subject || row.dir !== old.dir || row.amount !== old.amount
}
</script>
<template>
  <header class="voucher-head">
    <div>
      <h3>记账凭证</h3>
      <span>记字第 08 号 · 知行商贸 · 2026-09-24</span>
    </div>
    <div class="mode-tabs">
      <button :aria-pressed="mode === 'review'" @click="$emit('switch', 'review')">复核错稿</button>
      <button :aria-pressed="mode === 'entry'" @click="$emit('switch', 'entry')">空白制单</button>
    </div>
  </header>
  <label class="field-label voucher-summary"
    >摘要
    <input
      v-model="s3.accountingSummary"
      maxlength="4000"
      placeholder="记录本次领用业务"
      aria-label="凭证摘要"
    />
    <span v-if="failed('summary')" class="field-warning">{{
      s3.accountingSummary !== lastAttempt?.summary ? '已改待验' : '待填写'
    }}</span>
  </label>
  <table class="voucher-table ledger">
    <thead>
      <tr>
        <th>科目</th>
        <th class="r">借方金额</th>
        <th class="r">贷方金额</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, i) in entries" :key="i" :class="{ 'row-warn': rowErrors[i] && !changed(row, i) }">
        <td>
          <SubjectCombobox v-model="row.subject" :row="i + 1" />
          <div v-if="rowErrors[i]" class="row-feedback" aria-live="polite">
            <span v-if="changed(row, i)">已改待验</span>
            <strong v-else>! 复核{{ rowErrors[i]!.label }}</strong>
            <button @click="$emit('locate', rowErrors[i]!.index, rowErrors[i]!.field)">
              {{ rowErrors[i]!.link }}
            </button>
          </div>
        </td>
        <td v-for="dir in directions" :key="dir" class="r">
          <input
            inputmode="decimal"
            class="r"
            :aria-label="'第' + (i + 1) + '行' + (dir === 'dr' ? '借' : '贷') + '方金额'"
            :value="
              editing === i + dir
                ? raw
                : row.dir === dir && row.amount !== null
                  ? formatter.format(row.amount)
                  : ''
            "
            @focus="start(i, dir, $event)"
            @input="amount(i, dir, $event)"
            @blur="editing = ''"
          />
        </td>
      </tr>
    </tbody>
    <tfoot>
      <tr class="voucher-total">
        <td aria-live="polite">{{ status }}</td>
        <td class="r">{{ formatter.format(debit / 100) }}</td>
        <td class="r">{{ formatter.format(credit / 100) }}</td>
      </tr>
    </tfoot>
  </table>
  <div v-if="passed" class="tutor-card ok" role="status">
    修订确认 · {{ lastAttempt?.correction ? lastAttempt.correction + ' · ' : '' }}核验全绿
  </div>
</template>
