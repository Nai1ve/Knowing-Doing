<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { streamS3WritingReview, streamZhidaAnswer } from '@/api/zhihuService'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import MarkdownContent from '@/components/learning/MarkdownContent.vue'
import { renderSafeMarkdown } from '@/components/learning/markdownRenderer'
import WorkbenchDialog from '@/components/workbench/WorkbenchDialog.vue'

const s3 = useS3JourneyStore()
const { verifiedAttempt: evidence, reviewDoc: doc, canExport } = storeToRefs(s3)
const last = computed(() => s3.evidenceByTrack[s3.activeTrack])
const editing = ref(false)
const preview = ref(false)
const message = ref('')
const suggestion = ref('')
const busy = ref(false)
const manualCopy = ref('')
const copyField = ref<HTMLTextAreaElement>()
const article = computed(
  () =>
    ({
      accounting: {
        title: '100 盒礼盒发给员工，借贷平衡为什么还要再看一遍？',
        story:
          '我先把领用单 LY-008 和采购专票 FP-026 放在一起核对。注意：并非“没对外销售就一定没有销项税额”——如果是自产商品发福利，仍需视同应税交易算销项。本案的关键在于礼盒属于外购商品，前期已按备售用途在 DK-026 抵扣了 ¥13,000 进项，现在改发内部员工集体福利，应按不得抵扣做进项税额转出（前期福利费已计提，本凭证核算实际发放环节）。',
        after: '按库存成本 ¥100,000 出库，将已抵扣的 ¥13,000 进项税额转出，福利成本合计 ¥113,000。',
        lesson:
          '以后遇到实物福利，先用“来源（外购/自产）× 去向（内部福利/对外赠送）”两步定性，再查 DK-026 抵扣状态。只盯着借贷两栏平衡，换错税目一样会留下税务稽查隐患。',
      },
      legal: {
        title: '入职合同签发前，我为什么修订三条、保留一条？（附 HR 举证与员工避坑）',
        story:
          '标准劳动合同虽然有成熟模板，但真实企业翻车往往出在“业务部门私加条款”和“履约阶段举证落空”。我把拟录用说明单放在合同旁边：拟任岗位是普通用户运营专员，没有专项培训协议，也不接触核心商业秘密。审阅时不仅判断条款对错，更进一步拆解法院采信的实操要件。',
        after: '取消普通离职违约金，将末位解除改为“量化考核→签字面谈→实质培训/调岗→二次不达标+依法付 N”的完整举证闭环，取消非涉密无补偿竞业，同时精准保留第 11.3 条商业秘密保密义务。',
        lesson:
          '对 HR 而言，论证“不能胜任”不能停留在部门排名，必须留齐公示标准、面谈签字、培训/调岗记录与再次考核 4 步证据；对求职者/员工而言，遇到不合理绩效考核可注明“仅确认收到，不认可结论”，离职前务必确认书面竞业启动或解除通知。',
      },
      software: {
        title: '热点缓存过期时，怎样让同一个键的请求共享一次回源？',
        story:
          '我从一个并发窗口入手。第一个读请求刚发现缓存为空，数据库还没返回，后续请求就可能做出相同的判断。这个窗口里需要共享的是尚未完成的加载任务。',
        after: '按键复用进行中的加载任务，完成或抛错时清理任务记录，保留缓存命中的快速路径。',
        lesson:
          '全局锁也能减少重复读取，却会让不同键互相等待。后续复核时，我会分别检查冷读回源次数、不同键能否并行以及加载失败后的重试行为。',
      },
    })[s3.activeTrack],
)
const honesty = computed(() =>
  evidence.value?.honestyStatus === 'guided_completed' ? '参考解法引导完成' : '独立实操完成',
)
const detour = computed(() => evidence.value?.firstError || '首次核验即通过，未记录失败尝试。')
const metrics = computed(() => {
  const item = evidence.value
  if (!item) return ''
  const mode =
    item.mode === 'review'
      ? '复核错稿'
      : item.mode === 'entry'
        ? '空白制单'
        : item.mode === 'audit'
          ? '合同审阅'
          : item.mode === 'python'
            ? '代码实测'
            : 'Singleflight'
  return [item.environment, mode, item.checks.length + ' / ' + item.checks.length + ' 通过'].join(' · ')
})
function generate() {
  const item = evidence.value
  if (!item || doc.value) return
  const voucher = item.voucher
  const clauses = item.clauses
  const notes = clauses
    ?.filter((c) => c.note.trim())
    .map((c) => c.id + ' · ' + c.note)
    .join('\n\n')
  s3.saveReview(
    [
      '# ' + article.value.title,
      '> 诚实度声明 · ' +
        honesty.value +
        '。本文记录知行模拟案例中的核验结果，环境为' +
        item.environment +
        '。',
      article.value.story,
      '## 关键实测指标',
      metrics.value + (voucher ? ' · 共核验 ' + voucher.attempts + ' 次' : ''),
      item.checks.map((c) => '- ' + c.label + ' ✓').join('\n'),
      '## 我亲自走过的弯路',
      item.firstError ? '第一次未通过时，核验记录了以下问题。\n\n' + item.firstError : detour.value,
      ...(voucher
        ? [
            '## 我的业务摘要',
            voucher.summary,
            '## 最终记账凭证',
            voucher.entries
              .map(
                (row) =>
                  '- ' +
                  (row.dir === 'dr' ? '借' : '贷') +
                  ' · ' +
                  row.subject +
                  ' ¥' +
                  row.amount?.toLocaleString('zh-CN', { minimumFractionDigits: 2 }),
              )
              .join('\n'),
          ]
        : []),
      ...(clauses
        ? [
            '## 我的法务批注',
            notes || '本次未填写批注。',
            '## 最终审阅记录',
            clauses
              .map((c) => '- ' + c.id + ' · ' + (c.decision === 'keep' ? '保留' : '修订') + '　' + c.text)
              .join('\n'),
          ]
        : []),
      '## 消化后的专业决断',
      article.value.after,
      article.value.lesson,
      '## 致谢前人原帖',
      s3.pathway.posts.map((p) => '- [' + p.title + '](' + p.url + ') · ' + p.author).join('\n'),
    ].join('\n\n'),
  )
}
let controller: AbortController | undefined
function clearFeedback() {
  controller?.abort()
  busy.value = false
  suggestion.value = ''
  message.value = ''
  manualCopy.value = ''
}
watch([() => s3.currentLearnerId, () => s3.activeTrack, () => evidence.value?.evidenceId], () => {
  editing.value = false
  preview.value = false
  clearFeedback()
})
watch(() => doc.value?.revision, clearFeedback, { flush: 'sync' })
onBeforeUnmount(clearFeedback)

async function polish() {
  const item = evidence.value
  const original = doc.value?.markdown
  if (!item || !original?.trim() || busy.value || isOfflineDemoMode()) return
  clearFeedback()
  busy.value = true
  const request = new AbortController()
  controller = request
  const post = s3.pathway.posts[0]
  const prompt =
    '润色这份知乎复盘，返回完整 Markdown 正文。保留全部核验事实、个人记录、诚实声明和三个原帖链接，不添加未实测数据。'
  try {
    const text = item.practiceRunId
      ? await streamS3WritingReview(
          item.practiceRunId,
          {
            scenarioTitle: s3.pathway.trialTitle,
            zhihuSourceTitle: post.title,
            zhihuSourceUrl: post.url,
            honestyStatus: item.honestyStatus,
            runsSummary: prompt + '\n' + original,
          },
          (event) => {
            if (event.event === 'failed') throw Error('Review stream failed')
          },
          request.signal,
        )
      : await streamZhidaAnswer(prompt, original, () => {}, request.signal)
    if (request.signal.aborted) return
    if (
      !text?.trim() ||
      text === original ||
      !text.includes(honesty.value) ||
      !s3.pathway.posts.every((p) => text.includes(p.url))
    )
      throw Error('Incomplete suggestion')
    suggestion.value = text
  } catch {
    if (!request.signal.aborted) message.value = '润色未完成，已保留原稿。'
  } finally {
    if (!request.signal.aborted) busy.value = false
  }
}
function accept() {
  if (!suggestion.value || !doc.value) return
  s3.saveReview(suggestion.value)
  suggestion.value = ''
  editing.value = false
}
async function copyRichText() {
  const current = doc.value
  if (!canExport.value || !current) return
  const html = renderSafeMarkdown(current.markdown)
  const plain = html.replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim()
  const valid = () => canExport.value && doc.value === current
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain || current.markdown], { type: 'text/plain' }),
        }),
      ])
      if (valid()) message.value = '已复制排版正文（可直接粘贴到知乎/飞书富文本编辑器）'
      return
    }
    await navigator.clipboard.writeText(plain || current.markdown)
    if (valid()) message.value = '已复制纯文本正文'
  } catch {
    if (valid()) message.value = '富文本复制受限，请改用「复制回答 Markdown」'
  }
}
async function copy() {
  const current = doc.value
  if (!canExport.value || !current) return
  const text = current.markdown
  const valid = () => canExport.value && doc.value === current
  try {
    await navigator.clipboard.writeText(text)
    if (valid()) message.value = '已复制回答 Markdown'
  } catch {
    if (!valid()) return
    manualCopy.value = text
    await nextTick()
    if (!valid()) return
    copyField.value?.select()
    if (document.execCommand?.('copy')) {
      manualCopy.value = ''
      message.value = '已复制回答 Markdown'
    } else message.value = '请复制下方已选中的 Markdown'
  }
}
function publish() {
  if (!canExport.value) return
  const page = window.open('about:blank', '_blank')
  if (!page) {
    message.value = '打开失败，请允许弹出窗口后重试。'
    return
  }
  try {
    page.opener = null
    page.location.replace('https://zhuanlan.zhihu.com/write')
    message.value = '已打开知乎写文章页面'
  } catch {
    message.value = '打开失败，请重试。'
  }
}
</script>
<template>
  <section class="gallery">
    <div class="container">
      <header class="practice-bar">
        <div class="practice-left">
          <RouterLink class="back-link" to="/roadmap">‹ 成长地图</RouterLink>
          <h2 class="practice-title">实证复盘</h2>
          <span class="seq-pill">{{
            !evidence ? '待通关' : !doc ? '待撰写' : canExport ? '已确认' : '待自审'
          }}</span>
        </div>
      </header>
      <article v-if="!evidence" class="article-card gate">
        <h1>{{ s3.pathway.trialTitle }}</h1>
        <p>
          当前进度 {{ s3.digestionByTrack[s3.activeTrack] }}% ·
          {{
            last
              ? '最近核验通过 ' + last.checks.filter((c) => c.ok).length + ' / ' + last.checks.length + ' 项'
              : '尚未核验'
          }}
        </p>
        <p v-if="last?.consequence">{{ last.consequence }}</p>
        <RouterLink class="btn-primary" :to="{ name: 'overview' }">前往真题实操 →</RouterLink>
      </article>
      <div v-else class="review-grid">
        <article class="article-card">
          <template v-if="!doc">
            <h1>{{ article.title }}</h1>
            <p class="article-note">{{ article.story }}</p>
            <button class="btn-primary generate" @click="generate">生成知乎实证复盘草稿</button>
          </template>
          <template v-else>
            <div class="mode-tabs">
              <button :aria-pressed="!editing" @click="editing = false">预览正文</button>
              <button :aria-pressed="editing" @click="editing = true">编辑正文</button>
            </div>
            <textarea
              v-if="editing"
              aria-label="编辑正文"
              :value="doc.markdown"
              @input="s3.saveReview(($event.target as HTMLTextAreaElement).value)"
            />
            <MarkdownContent v-else :content="doc.markdown" />
            <section v-if="suggestion" class="suggestion">
              <h3>AI 润色建议</h3>
              <MarkdownContent :content="suggestion" />
              <button class="btn-primary" @click="accept">采用润色</button>
              <button class="btn-secondary" @click="suggestion = ''">保留原稿</button>
            </section>
          </template>
        </article>
        <aside class="digest-card community evidence">
          <h3>本次核验</h3>
          <span>{{ metrics }}</span>
          <button v-if="evidence.voucher" class="btn-secondary" @click="preview = true">
            查看已核验记账凭证
          </button>
          <WorkbenchDialog v-if="preview && evidence.voucher" title="已核验记账凭证" @close="preview = false">
            <p>{{ evidence.voucher.summary }}</p>
            <p v-for="(row, i) in evidence.voucher.entries" :key="i">
              {{ row.dir === 'dr' ? '借' : '贷' }} · {{ row.subject }} ¥{{ row.amount?.toLocaleString() }}
            </p>
          </WorkbenchDialog>
          <strong>首错与修正</strong>
          <span>{{ detour }}</span
          ><span>{{ article.after }}</span>
          <details>
            <summary>原帖出处 · 3 篇</summary>
            <a
              v-for="p in s3.pathway.posts"
              :key="p.url"
              :href="p.url"
              target="_blank"
              rel="noopener noreferrer"
              >{{ p.author }} · {{ p.title }} ↗</a
            >
          </details>
          <strong>诚实度声明 · {{ honesty }}</strong>
          <template v-if="doc">
            <button
              v-if="!isOfflineDemoMode()"
              class="btn-secondary"
              :disabled="busy || !doc.markdown.trim()"
              @click="polish"
            >
              {{ busy ? '润色中…' : 'AI 润色建议' }}
            </button>
            <button
              v-if="!canExport"
              class="btn-primary"
              :disabled="!doc.markdown.trim()"
              @click="s3.confirmReview"
            >
              确认此版
            </button>
            <button class="btn-primary" :disabled="!canExport" @click="copyRichText">复制排版正文</button>
            <button class="btn-secondary" :disabled="!canExport" @click="copy">复制回答 Markdown</button>
            <button class="btn-secondary" :disabled="!canExport" @click="publish">去知乎写文章 ↗</button>
            <span v-if="message" role="status">{{ message }}</span>
            <textarea
              v-if="canExport && manualCopy"
              ref="copyField"
              readonly
              aria-label="复盘 Markdown"
              :value="manualCopy"
              @focus="($event.target as HTMLTextAreaElement).select()"
            />
          </template>
        </aside>
      </div>
    </div>
  </section>
</template>
<style scoped>
.gate {
  max-width: 720px;
  margin: auto;
}
.generate,
.gate .btn-primary,
.suggestion button {
  margin-top: 22px;
}
.article-card,
.evidence {
  min-width: 0;
  overflow-wrap: anywhere;
}
.evidence {
  line-height: 1.55;
  font-size: 14px;
}
.evidence span {
  color: var(--ink-2);
}
.evidence details a {
  display: block;
  color: var(--accent);
  margin: 8px 0;
}
summary {
  cursor: pointer;
  font-weight: 600;
}
textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 55vh;
  resize: vertical;
  padding: 16px;
  color: var(--ink);
  font: 15px/1.75 var(--mono);
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-subtle);
}
.evidence textarea {
  min-height: 90px;
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.article-card .markdown-content {
  font-size: 16px;
  line-height: 1.85;
}
.article-card :deep(.markdown-content h1) {
  font-size: 25px;
}
.article-card :deep(.markdown-content h2) {
  font-size: 19px;
  margin-top: 24px;
}
.suggestion {
  border-top: 1px solid var(--border);
  margin-top: 24px;
}
@media (min-width: 1001px) {
  .evidence {
    position: sticky;
    top: 78px;
    max-height: calc(100dvh - 100px);
    overflow: auto;
  }
}
</style>
