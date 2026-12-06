import { afterAll, describe, expect, it } from 'vitest'
import {
  buildSafeLearnerEnv,
  isBlockedHostDestructiveCommand,
  LocalSubprocessWorkspaceRunnerClient,
} from '../src/workspace-runner-client.js'

describe('LocalSubprocessWorkspaceRunnerClient (2C4G host demo mode)', () => {
  const runner = new LocalSubprocessWorkspaceRunnerClient(3_000)

  afterAll(() => {
    runner.closeAllTerminals()
  })

  it('strips sensitive secrets from learner subprocess environment', () => {
    const prevModel = process.env.MODEL_API_KEY
    const prevZhihu = process.env.ZHIHU_ACCESS_SECRET
    process.env.MODEL_API_KEY = 'sk-secret-test-key'
    process.env.ZHIHU_ACCESS_SECRET = 'zhihu-secret-test'
    try {
      const env = buildSafeLearnerEnv('/tmp/test-ws')
      expect(env.MODEL_API_KEY).toBeUndefined()
      expect(env.ZHIHU_ACCESS_SECRET).toBeUndefined()
      expect(env.PYTHONPATH).toBe('/tmp/test-ws')
    } finally {
      if (prevModel === undefined) delete process.env.MODEL_API_KEY
      else process.env.MODEL_API_KEY = prevModel
      if (prevZhihu === undefined) delete process.env.ZHIHU_ACCESS_SECRET
      else process.env.ZHIHU_ACCESS_SECRET = prevZhihu
    }
  })

  it('executes diagnostic commands, blocks host-destructive commands, and enforces timeout', async () => {
    expect(isBlockedHostDestructiveCommand('rm -rf /')).toBe(true)
    expect(isBlockedHostDestructiveCommand('pytest -vv')).toBe(false)

    const { runnerRunId } = await runner.create({
      templateKey: 'python-pytest-v1',
      files: [
        { path: 'src/demo.py', content: 'def add(a, b):\n    return a + b\n' },
        { path: 'tests/test_demo.py', content: 'from src.demo import add\n\ndef test_add():\n    assert add(2, 3) == 5\n' },
      ],
      commands: ['pytest -q'],
    })

    try {
      const pyRes = await runner.execute(runnerRunId, 'python3 -c "import sqlite3; print(sqlite3.sqlite_version)"', 'req-1')
      expect(pyRes.status).toBe('succeeded')
      expect(pyRes.stdout.trim()).toMatch(/^\d+\.\d+/)

      const pytestVv = await runner.execute(runnerRunId, 'pytest -vv', 'req-2')
      expect(pytestVv.status).toBe('succeeded')
      expect(pytestVv.stdout).toContain('PASSED')

      const blocked = await runner.execute(runnerRunId, 'rm -rf /', 'req-3')
      expect(blocked.status).toBe('rejected')
      expect(blocked.exitCode).toBe(126)

      const fastRunner = new LocalSubprocessWorkspaceRunnerClient(400)
      const { runnerRunId: timeoutId } = await fastRunner.create({
        templateKey: 'python-pytest-v1',
        files: [{ path: 'README.md', content: 'timeout test' }],
        commands: ['pytest -q'],
      })
      try {
        const timedOut = await fastRunner.execute(timeoutId, 'python3 -c "import time; time.sleep(5)"', 'req-4')
        expect(timedOut.status).toBe('timed_out')
      } finally {
        await fastRunner.end(timeoutId)
      }
    } finally {
      await runner.end(runnerRunId)
    }
  })

  it('opens a Docker-free local PTY WebSocket terminal and captures command evidence', async () => {
    const { runnerRunId } = await runner.create({
      templateKey: 'python-pytest-v1',
      files: [{ path: 'README.md', content: 'pty test' }],
      commands: ['pytest -q'],
    })

    try {
      const ws = runner.openTerminal(runnerRunId)
      const events: Array<Record<string, unknown>> = []

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Terminal test timed out. Events: ${JSON.stringify(events)}`)), 8_000)
        ws.on('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>
          events.push(msg)
          if (msg.type === 'status' && msg.status === 'connected') {
            ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 30 }))
            setTimeout(() => {
              ws.send(JSON.stringify({ type: 'input', data: 'echo hello_zhixing\n' }))
            }, 250)
          }
          if (msg.type === 'command' && String(msg.command ?? '').includes('hello_zhixing')) {
            clearTimeout(timer)
            resolve()
          }
        })
      })

      ws.close()
      expect(events.some((e) => e.type === 'status' && e.status === 'connected')).toBe(true)
      const cmdEvent = events.find((e) => e.type === 'command' && String(e.command ?? '').includes('hello_zhixing'))
      expect(cmdEvent).toBeDefined()
      expect(cmdEvent?.exitCode).toBe(0)
      expect(String(cmdEvent?.stdoutTail ?? '')).toContain('hello_zhixing')
    } finally {
      await runner.end(runnerRunId)
    }
  })
})
