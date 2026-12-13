<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'

import { launchZhihuShowcaseCase } from '@/api/zhihuService'
import { getWorkspaceRun, saveWorkspaceFile, executeWorkspace } from '@/api/caseWorkspaceService'
import type { ProductWorkspaceSummary } from '@/types/product'
import { strategies, runStrategy, type Strategy } from '@/services/singleflightTrial'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { TRACKS } from '@/data/pathwayConfig'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import { parsePytestExecution } from '@/services/pytestResult'
import type { TrialResult } from '@/services/domainVerifier'
const CodeHighlightEditor = defineAsyncComponent(() => import('@/components/s3/CodeHighlightEditor.vue'))
const strategy = defineModel<Strategy>({ required: true })
const emit = defineEmits<{ change: []; connecting: [value: boolean] }>()
const s3 = useS3JourneyStore()
const track = TRACKS.software
const filename = 'src/cache_gateway.py'
const workspace = ref<ProductWorkspaceSummary>()
const code = ref('')
const terminal = ref<ProductWorkspaceSummary['executions'][number]>()
const notice = ref('')
const real = ref(false)
const connecting = ref(false)
const snippets = {
  naive: 'if key not in cache:\n    cache[key] = await load(key)\nreturn cache[key]',
  lock: 'async with global_lock:\n    if key not in cache:\n        cache[key] = await load(key)\n    return cache[key]',
  singleflight:
    'if key in cache: return cache[key]\nif key in inflight: return await inflight[key]\ninflight[key] = create_task(load_and_fill(key))\ntry:\n    return await inflight[key]\nfinally:\n    inflight.pop(key, None)',
}
async function toggleSandbox() {
  terminal.value = undefined
  notice.value = ''
  if (real.value) {
    real.value = false
    emit('change')
    return
  }
  connecting.value = true
  emit('connecting', true)
  try {
    if (!workspace.value) {
      const launched = await launchZhihuShowcaseCase(track.scenarioId)
      const ws = await getWorkspaceRun(launched.workspaceRunId)
      const file = ws.files.find((f) => f.path === filename)
      if (!file) throw new Error('缺少入口文件')
      workspace.value = ws
      code.value = file.content
    }
    real.value = true
    emit('change')
  } catch {
    notice.value = '沙箱连接失败，可继续本地策略演练。'
  } finally {
    connecting.value = false
    emit('connecting', false)
  }
}
async function verify(): Promise<TrialResult> {
  if (!real.value || !workspace.value) return runStrategy(strategy.value)
  const learner = s3.currentLearnerId
  const file = workspace.value.files.find((f) => f.path === filename)!
  const id = workspace.value.workspace.id
  if (file.content !== code.value)
    workspace.value = await saveWorkspaceFile(id, filename, code.value, file.revision)
  const command = workspace.value.case.spec?.verification.commands[0] || 'pytest -q'
  const { execution, workspace: updated } = await executeWorkspace(id, command)
  workspace.value = updated
  const result = parsePytestExecution(execution, updated.completion)
  terminal.value = {
    ...execution,
    command: execution.command || command,
    stdout: result.stdout,
    stderr: result.stderr,
  }
  if (learner === s3.currentLearnerId)
    s3.recordRun({
      scenarioId: track.scenarioId,
      scenarioTitle: track.trialTitle,
      passedAll: result.passedAll,
      metricBeforeLabel: '沙箱核验',
      metricBeforeValue: '待执行',
      metricAfterValue:
        result.kind === 'execution'
          ? result.consequence
          : result.passed + ' 通过 · ' + result.failed + ' 失败',
      latencyBefore: '—',
      latencyAfter: execution.durationMs == null ? '—' : execution.durationMs + ' ms',
      assertions: result.checks.map((c) => ({ label: c.label, pass: c.ok })),
      stdout: execution.stdout,
      stderr: execution.stderr,
      practiceRunId: updated.practice.id,
      workspaceRunId: id,
      zhihuSourceTitle: track.posts[0].title,
      zhihuSourceUrl: track.posts[0].url,
    })
  const { checks, passedAll, consequence, hint, environment, postIndex } = result
  return { checks, passedAll, consequence, hint, environment, postIndex, practiceRunId: updated.practice.id }
}
defineExpose({ verify })
</script>
<template>
  <div class="brief-line">
    {{ real ? 'Python 真实沙箱' : '100 并发本地策略演练' }}
    <button v-if="!isOfflineDemoMode()" class="btn-secondary" :disabled="connecting" @click="toggleSandbox">
      {{ connecting ? '连接中…' : real ? '返回策略演练' : '切换真实沙箱' }}
    </button>
  </div>
  <CodeHighlightEditor v-if="real" v-model="code" :filename="filename" @input="emit('change')" />
  <template v-else>
    <pre class="code-canvas">{{ snippets[strategy] }}</pre>
    <div class="strategy-grid">
      <button
        v-for="(label, key) in strategies"
        :key="key"
        class="strat-btn"
        :class="{ selected: strategy === key }"
        @click="strategy = key"
      >
        {{ label }}
      </button>
    </div></template
  >
  <p v-if="notice" role="status">{{ notice }}</p>
  <details v-if="terminal" :key="terminal.id" class="sandbox-terminal">
    <summary>
      PyTest 实测日志 · {{ terminal.durationMs == null ? '—' : terminal.durationMs + ' ms' }} / 退出码
      {{ terminal.exitCode ?? '—' }}
    </summary>
    <pre>{{
      [
        '$ ' + terminal.command,
        '退出码 ' + (terminal.exitCode ?? '—'),
        'stdout',
        terminal.stdout,
        'stderr',
        terminal.stderr,
      ].join('\n')
    }}</pre>
  </details>
</template>
