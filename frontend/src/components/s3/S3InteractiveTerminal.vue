<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  workspaceRunId: string | null
  defaultCommand?: string
}>()

const expanded = ref(false)
const status = ref<'idle' | 'connecting' | 'connected' | 'closed'>('idle')
const statusReason = ref<string>('当前使用预构建极速沙箱（<150ms），后续部署高配主机可无缝启用 Docker 容器 PTY 终端')
function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
}
const outputLog = ref('')
const commandInput = ref('')
const recordedCommands = ref<Array<{ command: string; exitCode: number }>>([])
const outputRef = ref<HTMLElement | null>(null)

let socket: WebSocket | null = null

function disconnect() {
  if (socket) {
    socket.onclose = null
    socket.onerror = null
    socket.onmessage = null
    socket.close()
    socket = null
  }
  if (status.value !== 'idle') status.value = 'closed'
}

function scrollOutput() {
  void nextTick(() => {
    if (outputRef.value) outputRef.value.scrollTop = outputRef.value.scrollHeight
  })
}

function connect() {
  if (!props.workspaceRunId || typeof window === 'undefined') return
  disconnect()
  expanded.value = true
  status.value = 'connecting'
  statusReason.value = '正在建立 WebSocket 容器终端会话…'
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const url = `${protocol}//${window.location.host}/api/product/workspaces/${encodeURIComponent(props.workspaceRunId)}/terminal`
  try {
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'resize', cols: 96, rows: 24 }))
    }
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string
          status?: string
          reason?: string
          data?: string
          command?: string
          exitCode?: number
        }
        if (msg.type === 'status') {
          if (msg.status === 'connected') {
            status.value = 'connected'
            statusReason.value = '已连接 Docker 容器 PTY · 所有终端命令将自动采集为学习证据'
          } else {
            status.value = 'closed'
            statusReason.value = msg.reason || '容器交互终端已关闭（本地子进程降级模式启动 Docker Runner 后可用）'
          }
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          outputLog.value += stripAnsi(msg.data)
          if (outputLog.value.length > 40000) outputLog.value = outputLog.value.slice(-40000)
          scrollOutput()
        } else if (msg.type === 'command_recorded' && typeof msg.command === 'string') {
          recordedCommands.value = [
            ...recordedCommands.value.slice(-9),
            { command: msg.command, exitCode: Number(msg.exitCode ?? 0) },
          ]
        }
      } catch {
        // ignore non-json frames
      }
    }
    ws.onerror = () => {
      status.value = 'closed'
      statusReason.value = '容器终端连接失败（当前如未启动 Docker workspace-runner，可直接用上方「运行实测验证」按钮）'
    }
    ws.onclose = () => {
      if (status.value !== 'closed') {
        status.value = 'closed'
        statusReason.value = '容器交互终端已断开'
      }
    }
  } catch {
    status.value = 'closed'
    statusReason.value = '浏览器无法初始化 WebSocket 终端'
  }
}

function sendCommand(cmd?: string) {
  const value = (cmd ?? commandInput.value).trim()
  if (!value || !socket || socket.readyState !== WebSocket.OPEN) return
  socket.send(JSON.stringify({ type: 'input', data: `${value}\r` }))
  if (!cmd) commandInput.value = ''
}

watch(
  () => props.workspaceRunId,
  () => {
    disconnect()
    status.value = 'idle'
    outputLog.value = ''
    recordedCommands.value = []
  },
)

onBeforeUnmount(() => disconnect())
</script>

<template>
  <section v-if="workspaceRunId" class="s3-glass-card terminal-card">
    <div class="term-head">
      <div class="term-title-wrap">
        <span class="term-badge" :class="status">{{ status === 'connected' ? 'Docker PTY 已连接' : '极速预构建沙箱 · 可扩展 Docker' }}</span>
        <span class="term-reason">{{ statusReason }}</span>
      </div>
      <div class="term-actions">
        <button
          v-if="status !== 'connected'"
          type="button"
          class="s3-btn s3-btn-sm s3-btn-pill"
          @click="connect"
        >
          💻 连接容器交互终端
        </button>
        <button
          v-else
          type="button"
          class="s3-btn s3-btn-sm s3-btn-pill"
          @click="disconnect"
        >
          断开终端
        </button>
        <button type="button" class="s3-btn s3-btn-sm s3-btn-pill" @click="expanded = !expanded">
          {{ expanded ? '收起' : '展开' }}
        </button>
      </div>
    </div>

    <div v-if="expanded" class="term-body">
      <pre ref="outputRef" class="term-output">{{ outputLog || '$ 等待容器 PTY 输出…（支持 ls / pytest -q / bash check.sh 等命令）' }}</pre>

      <div v-if="recordedCommands.length" class="recorded-bar">
        <span class="rec-label">已采集终端证据：</span>
        <span
          v-for="(item, i) in recordedCommands"
          :key="i"
          class="rec-pill"
          :class="item.exitCode === 0 ? 'ok' : 'err'"
        >
          {{ item.command }} ({{ item.exitCode }})
        </span>
      </div>

      <form class="term-input-row" @submit.prevent="sendCommand()">
        <input
          v-model="commandInput"
          type="text"
          :disabled="status !== 'connected'"
          :placeholder="defaultCommand ? `输入容器命令（如 ls 或 ${defaultCommand}）…` : '输入容器命令…'"
        />
        <button
          type="button"
          class="s3-btn s3-btn-sm"
          :disabled="status !== 'connected'"
          @click="sendCommand(defaultCommand || 'pytest -q')"
        >
          快捷运行 {{ defaultCommand || 'pytest -q' }}
        </button>
        <button type="submit" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="status !== 'connected' || !commandInput.trim()">
          发送
        </button>
      </form>
    </div>
  </section>
</template>

<style scoped>
.terminal-card {
  padding: 13px 16px;
}

.term-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.term-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.term-badge {
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--indigo-soft);
  color: var(--indigo-deep);
}

.term-badge.connected {
  background: var(--emerald-soft);
  color: var(--emerald-deep);
}

.term-reason {
  font-size: 12px;
  color: var(--muted);
}

.term-actions {
  display: flex;
  gap: 6px;
}

.term-body {
  margin-top: 10px;
}

.term-output {
  margin: 0 0 8px;
  background: #0d1126;
  color: #dbe4ff;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.5;
  padding: 10px 12px;
  border-radius: 10px;
  min-height: 120px;
  max-height: 220px;
  overflow-y: auto;
  white-space: pre-wrap;
}

.recorded-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 11.5px;
}

.rec-label { color: var(--muted); }
.rec-pill {
  font-family: var(--mono);
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 999px;
}
.rec-pill.ok { background: var(--emerald-soft); color: var(--emerald-deep); }
.rec-pill.err { background: var(--coral-soft); color: var(--coral); }

.term-input-row {
  display: flex;
  gap: 7px;
}

.term-input-row input {
  flex: 1;
  padding: 7px 11px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  font-family: var(--mono);
  font-size: 12px;
  background: var(--card-tint);
  color: var(--ink);
}
</style>
