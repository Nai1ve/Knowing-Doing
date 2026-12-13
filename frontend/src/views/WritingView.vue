<script setup lang="ts">
import { nextTick, computed, onBeforeUnmount, ref, watch } from 'vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { streamS3WritingReview, streamZhidaAnswer } from '@/api/zhihuService'
import WorkbenchDialog from '@/components/workbench/WorkbenchDialog.vue'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import PostCards from '@/components/workbench/PostCards.vue'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
const s3 = useS3JourneyStore()
const content = {
  accounting: {
    title: '外购商品发员工福利，为什么不能记「销项税额」？',
    after: '将已抵扣的 ¥13,000 进项税额转出，与 ¥100,000 库存成本一同计入应付职工薪酬。',
    note: '处理这张凭证，要同时追溯商品来源、实际用途和此前的抵扣记录。借贷平衡只是第一项核验。',
  },
  legal: {
    title: '劳动合同盖章前，如何修订三处风险条款并保留合法保密义务？',
    after: '删除普通离职违约金，修订末位辞退与竞业补偿条款，保留第 11.3 条商业秘密保密义务。',
    note: '逐条记录义务、触发条件和法律后果，才能区分需要修订的限制与应当保留的保护。',
  },
  software: {
    title: '热点缓存过期时，怎样让同 key 的请求共享一次回源？',
    after: '按 key 合并进行中的回源任务，保留热读缓存命中路径，并在异常后释放任务记录。',
    note: '同一 key、不同 key、热读和异常重试分别检验了合并范围、并发性、缓存命中和故障恢复。',
  },
}
const article = computed(() => content[s3.activeTrack])
const pct = computed(() => s3.digestionByTrack[s3.activeTrack])
const evidence = computed(() => s3.evidenceByTrack[s3.activeTrack])
const before = computed(
  () => s3.detourByTrack[s3.activeTrack] || (pct.value === 100 ? '首次核验即通过。' : '尚无踩坑记录。'),
)
const after = computed(() => (pct.value === 100 ? article.value.after : '待核验通过后生成。'))
const metrics = computed(() => {
  const checks = evidence.value?.checks
  const first =
    s3.activeTrack === 'software'
      ? ['核验环境', !checks ? '待核验' : evidence.value?.practiceRunId ? 'Python 沙箱' : '本地策略演练']
      : s3.activeTrack === 'legal'
        ? ['第 11.3 条', !checks ? '待审阅' : checks[3].ok ? '合法保留' : '误删']
        : ['借贷试算', !checks ? '待核验' : checks[0].ok ? '平衡' : '待修正']
  return [
    first,
    ...(s3.activeTrack === 'accounting' ? [['核验次数', String(s3.accountingAttempts)]] : []),
    ['规则核验', checks ? checks.filter((c) => c.ok).length + ' / ' + checks.length : '待核验'],
    ['消化度', pct.value + '%'],
  ]
})
const preview = ref(false)
const honesty = computed(() =>
  pct.value !== 100
    ? '本次试炼 · 待核验通过'
    : s3.spoilerBlockedByTrack[s3.activeTrack]
      ? '✦ 本次试炼 · 参考解法引导完成'
      : '✓ 本次试炼 · 独立实操完成',
)
const notesTitle = computed(() => (s3.activeTrack === 'legal' ? '我的法务批注' : '我的业务摘要'))
const notes = computed(() =>
  s3.activeTrack === 'accounting'
    ? (s3.verifiedVoucher?.summary ?? s3.accountingSummary)
    : s3.activeTrack === 'legal'
      ? Object.entries(s3.legalNotes)
          .filter(([, text]) => text.trim())
          .map(([id, text]) => id + ' · ' + text)
          .join('\n\n')
      : '',
)
const draft = ref('')
const original = computed(() =>
  [
    '# ' + article.value.title,
    '> 诚实度声明 · ' + honesty.value,
    '## 关键指标',
    metrics.value.map(([k, v]) => '- ' + k + '：' + v).join('\n'),
    '## 我亲自走过的弯路',
    before.value,
    ...(notes.value ? ['## ' + notesTitle.value, notes.value] : []),
    '## 消化后的专业决断',
    after.value,
    draft.value || article.value.note,
    '## 致谢前人原帖',
    s3.pathway.posts.map((p) => '- [' + p.title + '](' + p.url + ') · ' + p.author).join('\n'),
  ].join('\n\n'),
)
const message = ref('')
const busy = ref(false)
let controller: AbortController | undefined
function clear() {
  preview.value = false
  controller?.abort()
  busy.value = false
  draft.value = ''
  message.value = ''
}
watch(() => [s3.activeTrack, s3.currentLearnerId], clear)
onBeforeUnmount(clear)
async function polish() {
  if (busy.value) return
  busy.value = true
  message.value = ''
  draft.value = ''
  const request = new AbortController()
  controller = request
  const append = (delta: string) => {
    if (!request.signal.aborted) draft.value += delta
  }
  try {
    const runId = evidence.value?.practiceRunId
    const post = s3.pathway.posts[0]
    const text = runId
      ? await streamS3WritingReview(
          runId,
          {
            scenarioTitle: s3.pathway.trialTitle,
            zhihuSourceTitle: post.title,
            zhihuSourceUrl: post.url,
            honestyStatus: s3.spoilerBlockedByTrack[s3.activeTrack]
              ? 'guided_completed'
              : 'independent_verified',
            runsSummary: original.value + '\n仅生成一段第一人称复盘心得，保留事实，不重复标题与指标。',
          },
          (ev) => {
            if (ev.event === 'delta' && typeof ev.payload.text === 'string') append(ev.payload.text)
          },
          request.signal,
        )
      : await streamZhidaAnswer(
          '根据以下实证复盘写一段第一人称心得，保留核验事实，不重复标题、指标和原帖链接，不添加未实测数据。',
          original.value,
          append,
          request.signal,
        )
    if (!request.signal.aborted && text) draft.value = text
  } catch {
    if (!request.signal.aborted) {
      draft.value = ''
      message.value = 'AI 润色暂不可用，仍可复制原稿。'
    }
  } finally {
    if (!request.signal.aborted) busy.value = false
  }
}
const manualCopy = ref('')
const copyField = ref<HTMLTextAreaElement>()
watch(original, () => {
  manualCopy.value = ''
})
async function copy() {
  const text = original.value
  try {
    await navigator.clipboard.writeText(text)
    message.value = '已复制 Markdown'
  } catch {
    manualCopy.value = text
    await nextTick()
    copyField.value?.select()
    if (document.execCommand?.('copy')) {
      manualCopy.value = ''
      message.value = '已复制 Markdown'
    } else {
      message.value = '请选择下方 Markdown 复制'
    }
  }
}
</script>
<template>
  <section class="gallery">
    <div class="container">
      <div class="practice-bar">
        <div class="practice-left">
          <RouterLink class="back-link" to="/roadmap">‹ 成长地图</RouterLink>
          <span class="seq-pill">{{ pct === 100 ? '✦ 序列 8 已消化' : '复盘预览' }}</span>
          <h2 class="practice-title">实证复盘 · 回馈知乎</h2>
        </div>
      </div>
      <div class="review-grid">
        <article class="article-card">
          <h1>{{ article.title }}</h1>
          <span class="seq-pill">{{ honesty }}</span>
          <div class="metric-row">
            <div v-for="[label, value] in metrics" :key="label" class="metric-box">
              <span>{{ label }}</span
              ><strong>{{ value }}</strong>
            </div>
          </div>
          <div class="detour-compare">
            <div class="detour-box before">
              <h4>↺ 我亲自走过的弯路</h4>
              <p>{{ before }}</p>
            </div>
            <div class="detour-box after">
              <h4>✓ 消化后的专业决断</h4>
              <p>{{ after }}</p>
            </div>
          </div>
          <section v-if="notes">
            <h3>{{ notesTitle }}</h3>
            <p style="white-space: pre-wrap">{{ notes }}</p>
          </section>
          <button
            v-if="s3.activeTrack === 'accounting' && s3.verifiedVoucher"
            class="btn-secondary"
            @click="preview = true"
          >
            查看已核验记账凭证
          </button>
          <WorkbenchDialog
            v-if="preview && s3.verifiedVoucher"
            title="已核验记账凭证"
            @close="preview = false"
          >
            <p>{{ s3.verifiedVoucher.summary }}</p>
            <table class="voucher-table">
              <thead>
                <tr>
                  <th>方向</th>
                  <th>会计科目</th>
                  <th>金额</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in s3.verifiedVoucher.entries" :key="i">
                  <td>{{ row.dir === 'dr' ? '借方' : '贷方' }}</td>
                  <td>{{ row.subject }}</td>
                  <td>¥{{ row.amount?.toLocaleString() }}</td>
                </tr>
              </tbody>
            </table>
          </WorkbenchDialog>
          <p class="article-note">{{ article.note }}</p>
          <section v-if="draft">
            <h3>润色稿</h3>
            <MarkdownContent :content="draft" />
          </section>
        </article>
        <aside class="path-side">
          <div class="digest-card community">
            <h3>回馈社区</h3>
            <button class="btn-primary" :disabled="busy" @click="copy">复制 Markdown 发布知乎</button>
            <button
              v-if="!isOfflineDemoMode()"
              class="btn-secondary"
              :disabled="busy || pct !== 100"
              @click="polish"
            >
              {{ busy ? '润色中…' : 'AI 润色' }}
            </button>
            <RouterLink class="btn-secondary" to="/roadmap">返回成长地图</RouterLink>
            <p v-if="message" role="status">{{ message }}</p>
            <textarea
              v-if="manualCopy"
              ref="copyField"
              readonly
              aria-label="复盘 Markdown"
              :value="manualCopy"
              @focus="($event.target as HTMLTextAreaElement).select()"
            />
          </div>
          <div class="digest-card community">
            <h3>致谢前人原帖</h3>
            <PostCards />
          </div>
        </aside>
      </div>
    </div>
  </section>
</template>
