<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  workspaceRunId: string | null
  defaultCommand?: string
}>()

const status = ref<'idle' | 'connecting' | 'connected' | 'closed'>('idle')
const statusReason = ref<string>('支持连接容器 PTY 终端执行自定义命令')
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
  status.value = 'connecting'
  statusReason.value = '正在建立终端会话…'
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
            statusReason.value = '终端已连接'
          } else {
            status.value = 'closed'
            statusReason.value = msg.reason || '当前使用极速子进程沙箱，请直接点击上方「运行验证」'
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
      statusReason.value = '容器终端暂不可用，请直接使用「运行验证」'
    }
    ws.onclose = () => {
      if (status.value !== 'closed') {
        status.value = 'closed'
        statusReason.value = '终端已断开'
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
  <section v-if="workspaceRunId" class="terminal-wrap">
    <div class="term-head">
      <div class="term-title-wrap">
        <span class="apple-pill" :class="status === 'connected' ? 'green' : 'blue'">
          <span class="apple-dot" :class="status === 'connected' ? 'green' : 'blue'" />
          {{ status === 'connected' ? '终端已连接' : '交互终端' }}
        </span>
        <span class="term-reason">{{ statusReason }}</span>
      </div>
      <div class="term-actions">
        <button
          v-if="status !== 'connected'"
          type="button"
          class="s3-btn s3-btn-sm"
          @click="connect"
        >
          连接终端
        </button>
        <button
          v-else
          type="button"
          class="s3-btn s3-btn-sm"
          @click="disconnect"
        >
          断开
        </button>
      </div>
    </div>

    <div class="term-body">
      <pre ref="outputRef" class="term-output">{{ outputLog || `$ ${defaultCommand || 'pytest -q'}\n等待连接或点击上方「运行验证」…` }}</pre>

      <div v-if="recordedCommands.length" class="recorded-bar">
        <span class="rec-label">已记录命令：</span>
        <span
          v-for="(item, i) in recordedCommands"
          :key="i"
          class="apple-pill mono"
          :class="item.exitCode === 0 ? 'green' : 'red'"
        >
          {{ item.command }} ({{ item.exitCode }})
        </span>
      </div>

      <form class="apple-input-bar" @submit.prevent="sendCommand()">
        <input
          v-model="commandInput"
          type="text"
          :disabled="status !== 'connected'"
          :placeholder="defaultCommand ? `输入命令（如 ls 或 ${defaultCommand}）…` : '输入命令…'"
        />
        <button
          type="button"
          class="s3-btn s3-btn-ghost s3-btn-sm"
          :disabled="status !== 'connected'"
          @click="sendCommand(defaultCommand || 'pytest -q')"
        >
          运行 {{ defaultCommand || 'pytest -q' }}
        </button>
        <button type="submit" class="s3-btn s3-btn-primary s3-btn-sm" :disabled="status !== 'connected' || !commandInput.trim()">
          发送
        </button>
      </form>
    </div>
  </section>
</template>

<style scoped>
.terminal-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.term-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.term-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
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
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.term-output {
  margin: 0;
  background: var(--ide-bg);
  color: #d1d5db;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.55;
  padding: 10px 12px;
  border-radius: 10px;
  min-height: 86px;
  max-height: 150px;
  overflow-y: auto;
  white-space: pre-wrap;
}

.recorded-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
}

.rec-label {
  color: var(--muted);
}
</style>
