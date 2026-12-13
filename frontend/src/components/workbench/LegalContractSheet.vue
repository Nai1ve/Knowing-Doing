<script setup lang="ts">
import { ref } from 'vue'
import DocumentTicketReader from './DocumentTicketReader.vue'
import { legalDocuments, LEGAL_CLAUSES } from '@/data/pathwayConfig'
import type { TrialResult } from '@/services/domainVerifier'
const reader = ref(false)
defineProps<{ active: number; result: TrialResult | null; picks: Record<string, string> }>()
defineEmits<{ select: [index: number] }>()
</script>
<template>
  <button class="btn-secondary" @click="reader = true">HR 拟录用说明单</button>
  <DocumentTicketReader v-if="reader" :documents="legalDocuments" :initial="0" @close="reader = false" />
  <div class="clause-list contract-body">
    <button
      v-for="(clause, i) in LEGAL_CLAUSES"
      :key="clause.id"
      :id="'contract-clause-' + i"
      :aria-pressed="active === i"
      class="clause-item"
      :class="{
        active: active === i,
        fixed: result?.checks[i]?.ok,
        flagged: result && !result.checks[i]?.ok,
      }"
      @click="$emit('select', i)"
    >
      <div class="clause-head">
        <span class="clause-id">{{ clause.id }} · {{ clause.title }}</span
        ><span class="clause-pill">{{
          result
            ? result.checks[i]?.ok
              ? '通过 ✓'
              : '风险 !'
            : !picks[clause.id]
              ? '待审阅'
              : picks[clause.id] === 'keep'
                ? '拟保留'
                : '已拟修订'
        }}</span>
      </div>
      <p class="clause-text">
        <template v-if="result?.checks[i]?.ok && clause.isIllegal"
          ><del class="clause-strike">{{ clause.original }}</del
          >{{ clause.fixedText }}</template
        ><template v-else>{{ clause.original }}</template>
      </p>
    </button>
  </div>
</template>
<style scoped>
.contract-body {
  gap: 0;
  margin-top: 18px;
  padding: 4px 16px;
  background: var(--surface-muted);
  border-radius: 12px;
}
.contract-body .clause-item {
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid var(--border);
  background: transparent;
}
.contract-body .active {
  box-shadow: inset 3px 0 var(--indigo);
}
.clause-text {
  font-family: Georgia, 'Songti SC', serif;
  line-height: 1.8;
}
</style>
