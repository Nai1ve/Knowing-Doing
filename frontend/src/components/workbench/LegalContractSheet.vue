<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import DocumentTicketReader from './DocumentTicketReader.vue'
import { fullDocument, LEGAL_CLAUSES, legalDocuments } from '@/data/pathwayConfig'
import type { TrialResult } from '@/services/domainVerifier'
import { useS3JourneyStore } from '@/stores/s3Journey'
const props = defineProps<{
  result: TrialResult | null
  picks: Record<string, string>
  marks: Record<string, string>
}>()
const emit = defineEmits<{
  select: [id: string]
  pick: [id: string, value: string]
  mark: [id: string, value: string]
}>()
const s3 = useS3JourneyStore()
const { header, sections } = fullDocument
const numerals = '一 二 三 四 五 六 七 八 九 十 十一'.split(' ')
const paragraphs = sections.flatMap((s) => s.paragraphs)
const keys = paragraphs.flatMap((p) => (p.reviewKey ? [p.reviewKey] : []))
const active = ref('')
const reader = ref(false)
const menu = ref<'contents' | 'progress' | null>(null)
const root = ref<HTMLElement>()
const clause = computed(() => LEGAL_CLAUSES.find((c) => c.id === active.value))
const checked = computed(() => keys.filter((id) => props.picks[id]).length)
const failed = (id: string) => props.result?.checks.some((c) => c.id === id && !c.ok)
const passed = computed(
  () =>
    props.result?.passedAll !== false &&
    keys.every((id) => props.result?.checks.some((c) => c.id === id && c.ok)),
)
const nextId = computed(() => {
  const start = keys.indexOf(active.value) + 1
  return keys
    .slice(start)
    .concat(keys.slice(0, start))
    .find((id) => id !== active.value && (failed(id) || !props.picks[id]))
})
const anchor = (id: string) => 'paragraph-' + paragraphs.findIndex((p) => p.id === id)
async function jump(target: string) {
  menu.value = null
  await nextTick()
  const node = root.value?.querySelector<HTMLElement>('#' + target)
  node?.focus({ preventScroll: true })
  node?.scrollIntoView?.({
    block: 'center',
    behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
}
function open(id: string) {
  if (!paragraphs.some((p) => p.id === id)) return
  active.value = id
  emit('select', id)
  void jump(anchor(id))
}
function close() {
  active.value = ''
  emit('select', '')
}
defineExpose({ open })
</script>
<template>
  <section ref="root" class="legal-reader" @keydown.esc="menu = null">
    <div class="contract-toolbar">
      <button class="btn-secondary" @click="reader = true">HR 拟录用说明单</button>
      <button
        class="btn-secondary"
        :aria-expanded="menu === 'contents'"
        @click="menu = menu === 'contents' ? null : 'contents'"
      >
        合同目录
      </button>
      <button
        class="btn-secondary"
        :aria-expanded="menu === 'progress'"
        @click="menu = menu === 'progress' ? null : 'progress'"
      >
        签发前复核 {{ checked }} / 4
      </button>
      <nav v-if="menu === 'contents'" aria-label="合同目录">
        <button v-for="section in sections" :key="section.number" @click="jump('section-' + section.number)">
          第{{ numerals[section.number - 1] }}条 {{ section.title }}
        </button>
      </nav>
      <nav v-if="menu === 'progress'" aria-label="审阅进度">
        <button v-for="id in keys" :key="id" @click="open(id)">
          {{ id }} · {{ failed(id) ? '待复核' : picks[id] ? '已审阅' : '待审阅' }}
        </button>
      </nav>
    </div>
    <DocumentTicketReader v-if="reader" :documents="legalDocuments" :initial="0" @close="reader = false" />
    <article class="contract-paper">
      <header>
        <h3>{{ header.title }}</h3>
        <p>合同编号 {{ header.contractNo }}</p>
        <p>甲方　{{ header.partyA }}<br />乙方　{{ header.partyB }}</p>
        <p>拟任岗位　{{ header.position }}　月薪 ¥{{ header.monthlySalary.toLocaleString('zh-CN') }}</p>
        <p>合同期限　{{ header.termYears }} 年，含 {{ header.probationMonths }} 个月试用期</p>
      </header>
      <section v-for="section in sections" :key="section.number">
        <h4 :id="'section-' + section.number" tabindex="-1">
          第{{ numerals[section.number - 1] }}条　{{ section.title }}
        </h4>
        <div v-for="p in section.paragraphs" :key="p.id">
          <button
            class="contract-paragraph"
            :id="anchor(p.id)"
            :aria-expanded="active === p.id"
            @click="open(p.id)"
          >
            {{ p.id }}　
            <template v-if="passed && p.replacementText"
              ><del>{{ p.text }}</del
              ><ins>{{ p.replacementText }}</ins></template
            >
            <template v-else>{{ p.text }}</template>
            <span
              v-if="(passed && p.reviewKey && !p.replacementText) || marks[p.id] === 'keep'"
              class="retained"
              >✓ 已核对 · 保留</span
            >
            <span v-else-if="failed(p.id)" class="risk-flag">待复核</span>
          </button>
          <div v-if="active === p.id" class="paragraph-review" @keydown.esc="close">
            <header>
              <strong>{{ p.id }}</strong
              ><button @click="close">收起</button>
            </header>
            <template v-if="p.reviewKey && clause">
              <button
                v-for="opt in clause.options"
                :key="opt.key"
                class="clause-opt"
                :class="{ picked: picks[p.id] === opt.key }"
                :aria-pressed="picks[p.id] === opt.key"
                @click="emit('pick', p.id, opt.key)"
              >
                {{ opt.label }}
              </button>
              <p v-if="passed && p.rationale">{{ p.rationale }}</p>
              <details class="action-guide-inline" :open="passed">
                <summary>实务怎么做：HR 法院举证要件 & 员工避坑要点</summary>
                <div class="guide-block hr">
                  <span class="guide-role">HR / 法务怎么落地</span>
                  <ul>
                    <li v-for="(s, idx) in clause.actionGuide.hrSteps" :key="idx">{{ s }}</li>
                  </ul>
                </div>
                <div class="guide-block emp">
                  <span class="guide-role">求职者 / 员工怎么避坑</span>
                  <ul>
                    <li v-for="(t, idx) in clause.actionGuide.employeeTips" :key="idx">{{ t }}</li>
                  </ul>
                </div>
              </details>
            </template>
            <template v-else>
              <button
                class="clause-opt"
                :aria-pressed="marks[p.id] === 'keep'"
                @click="emit('mark', p.id, 'keep')"
              >
                常规标准条款 · 予以保留
              </button>
              <button
                class="clause-opt"
                :aria-pressed="marks[p.id] === 'risk'"
                @click="emit('mark', p.id, 'risk')"
              >
                疑似风险
              </button>
              <p v-if="marks[p.id] === 'risk'" role="status">
                该条款属于常规标准约定，暂无违法风险，建议重点核查违约金、解除、竞业与保密条款。
              </p>
            </template>
            <label class="field-label"
              >{{ p.reviewKey ? '法务审阅批注' : '阅读批注'
              }}<input maxlength="4000" v-model="s3.legalNotes[p.id]"
            /></label>
            <button v-if="nextId" class="btn-secondary" @click="open(nextId)">下一待审</button>
          </div>
        </div>
      </section>
      <p>{{ fullDocument.closing }}</p>
    </article>
  </section>
</template>
