import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import Docker from 'dockerode'
import { WebSocket } from 'ws'

const docker = new Docker()
const learnerUser = '10001:10001'
const maxTailBytes = 4096
const terminator = '\x07'

const shellInit = String.raw`
HISTFILE=/dev/null
HISTCONTROL=
HISTIGNORE=
PS1='zhixing:\w\$ '
__zx_start() {
  local HISTTIMEFORMAT= line
  line=$(history 1)
  [[ $line =~ ^[[:blank:]]*[0-9]+[[:blank:]]+(.*)$ ]] || return
  line=${'${BASH_REMATCH[1]}'}
  printf '\033]777;%s;start;%s;%s\007' "$ZHIXING_TERMINAL_MARKER" \
    "$(printf '%s' "$PWD" | base64 -w0)" "$(printf '%s' "$line" | base64 -w0)"
}
__zx_finish() {
  printf '\033]777;%s;end;%s\007' "$ZHIXING_TERMINAL_MARKER" "$1"
}
PS0='$(__zx_start)'
PROMPT_COMMAND='__zx_finish $?'
`

export async function attachTerminal(socket: WebSocket, containerId: string, onActivity: () => void) {
  const marker = randomBytes(12).toString('hex')
  const prefix = `\x1b]777;${marker};`
  let stream: Duplex | undefined
  const send = (message: object) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }
  socket.on('close', () => stream?.destroy())
  socket.on('error', () => stream?.destroy())

  try {
    const exec = await docker.getContainer(containerId).exec({
      Cmd: ['bash', '--noprofile', '-c', 'exec bash --noprofile --rcfile /dev/fd/3 -i 3<<<"$ZHIXING_TERMINAL_RC"'],
      AttachStdin: true, AttachStdout: true, AttachStderr: true,
      Tty: true, User: learnerUser, WorkingDir: '/workspace',
      Env: ['TERM=xterm-256color', 'HOME=/tmp', `ZHIXING_TERMINAL_MARKER=${marker}`, `ZHIXING_TERMINAL_RC=${shellInit}`],
    })
    if (socket.readyState !== WebSocket.OPEN) return
    stream = await exec.start({ hijack: true, stdin: true, Tty: true })
    if (socket.readyState !== WebSocket.OPEN) { stream.destroy(); return }
    const input = stream
    const decoder = new StringDecoder('utf8')
    let pending = ''
    let tail = Buffer.alloc(0) as Buffer<ArrayBufferLike>
    let command: { command: string; cwd: string; started: number } | undefined

    function output(data: string) {
      if (!data) return
      if (command) tail = Buffer.concat([tail, Buffer.from(data)]).subarray(-maxTailBytes)
      send({ type: 'output', data })
    }

    function frame(data: string) {
      const [action, first, second] = data.split(';')
      if (action === 'start' && first && second) {
        const line = Buffer.from(second, 'base64').toString().trim()
        if (!line) return
        command = { command: line.slice(0, 4096), cwd: Buffer.from(first, 'base64').toString().slice(0, 4096), started: Date.now() }
        tail = Buffer.alloc(0)
      }
      if (action === 'end' && command && /^\d+$/.test(first ?? '')) {
        send({ type: 'command', command: command.command, cwd: command.cwd, exitCode: Number(first),
          stdoutTail: tail.toString().replace(/\r\n/g, '\n'), stderrTail: '', durationMs: Date.now() - command.started })
        command = undefined
      }
    }

    input.on('data', (chunk: Buffer) => {
      pending += decoder.write(chunk)
      for (;;) {
        const start = pending.indexOf(prefix)
        if (start < 0) {
          let keep = Math.min(prefix.length - 1, pending.length)
          while (keep > 0 && !prefix.startsWith(pending.slice(-keep))) keep--
          output(pending.slice(0, pending.length - keep))
          pending = keep ? pending.slice(-keep) : ''
          return
        }
        output(pending.slice(0, start))
        pending = pending.slice(start)
        const end = pending.indexOf(terminator, prefix.length)
        if (end < 0) {
          if (pending.length > 16_384) { output(pending); pending = '' }
          return
        }
        frame(pending.slice(prefix.length, end))
        pending = pending.slice(end + 1)
      }
    })
    input.once('close', () => socket.close())
    input.once('end', () => socket.close())
    input.once('error', () => socket.close(1011, 'terminal stream failed'))
    socket.on('message', (raw) => {
      try {
        const message = JSON.parse(raw.toString())
        onActivity()
        if (message.type === 'input' && typeof message.data === 'string') input.write(message.data)
        if (message.type === 'resize' && [message.cols, message.rows].every((size) => Number.isInteger(size) && size >= 1 && size <= 1000)) {
          void exec.resize({ w: message.cols, h: message.rows }).catch(() => undefined)
        }
      } catch {
        socket.close(1003, 'invalid terminal message')
      }
    })
    send({ type: 'status', status: 'connected' })
  } catch {
    socket.close(1011, 'terminal unavailable')
  }
}
