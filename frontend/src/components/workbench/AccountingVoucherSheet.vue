<script setup lang="ts">
import { ref } from 'vue'
import DocumentTicketReader from './DocumentTicketReader.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { accountingDocuments, ACCOUNTING_SUBJECTS } from '@/data/pathwayConfig'
import { initialEntries, total, type Entry, type TrialResult } from '@/services/domainVerifier'
defineProps<{ result: TrialResult | null }>()
const entries = defineModel<Entry[]>({ required: true })
const s3 = useS3JourneyStore()
const reader = ref<number | null>(null)
const mode = defineModel<'review' | 'entry'>('mode', { required: true })
function switchMode(value: 'review' | 'entry') {
  if (mode.value === value) return
  mode.value = value
  entries.value =
    value === 'review'
      ? initialEntries()
      : Array.from({ length: 3 }, () => ({ dir: '', subject: '', amount: null }))
  s3.accountingSummary = ''
}
</script>
<template>
  <div class="mode-tabs">
    <button :aria-pressed="mode === 'review'" @click="switchMode('review')">复核错稿</button
    ><button :aria-pressed="mode === 'entry'" @click="switchMode('entry')">从单据空白制单</button>
  </div>
  <div class="attachment-row">
    <button
      v-for="(doc, i) in accountingDocuments"
      :key="doc.title"
      class="btn-secondary"
      @click="reader = i"
    >
      {{ doc.title }}
    </button>
  </div>
  <DocumentTicketReader
    v-if="reader !== null"
    :initial="reader"
    :documents="accountingDocuments"
    @close="reader = null"
  />
  <label class="field-label"
    >凭证摘要<input v-model="s3.accountingSummary" maxlength="4000" placeholder="记录本次领用业务"
  /></label>
  <div class="table-scroll">
    <table class="voucher-table">
      <thead>
        <tr>
          <th>方向</th>
          <th>会计科目</th>
          <th class="r">金额（元）</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in entries" :key="i">
          <td>
            <select v-model="row.dir" :aria-label="'第' + (i + 1) + '行方向'">
              <option value="">请选择</option>
              <option value="dr">借方</option>
              <option value="cr">贷方</option>
            </select>
          </td>
          <td>
            <select v-model="row.subject" :aria-label="'第' + (i + 1) + '行科目'">
              <option value="">请选择科目</option>
              <option v-for="subject in ACCOUNTING_SUBJECTS" :key="subject">{{ subject }}</option>
            </select>
          </td>
          <td>
            <input
              :value="row.amount"
              @input="
                row.amount = Number.isFinite(($event.target as HTMLInputElement).valueAsNumber)
                  ? ($event.target as HTMLInputElement).valueAsNumber
                  : null
              "
              type="number"
              min="0"
              step="0.01"
              class="r"
              :aria-label="'第' + (i + 1) + '行金额'"
            />
          </td>
        </tr>
        <tr class="voucher-total">
          <td colspan="2">
            {{
              entries.some((row) => !row.dir || row.amount === null)
                ? '待制单'
                : total(entries, 'dr') === total(entries, 'cr')
                  ? '试算平衡'
                  : '借贷不平'
            }}
          </td>
          <td class="r" style="white-space: nowrap">
            借 ¥{{ total(entries, 'dr').toLocaleString() }} / 贷 ¥{{ total(entries, 'cr').toLocaleString() }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
