import { describe, expect, it } from 'vitest'
import {
  formatApiErrorBody,
  formatUnifiedSseFrame,
  UnifiedSseWriter,
  type SseWritableSink,
} from '../src/llm/index.js'

function createMemorySink(): { sink: SseWritableSink; chunks: string[]; ended: () => boolean } {
  const chunks: string[] = []
  let isEnded = false
  const sink: SseWritableSink = {
    get destroyed() {
      return false
    },
    get writableEnded() {
      return isEnded
    },
    write(chunk: string) {
      chunks.push(chunk)
    },
    end() {
      isEnded = true
    },
  }
  return { sink, chunks, ended: () => isEnded }
}

describe('llm/sse', () => {
  it('emits unified SSE frames aligned with 01-CONTRACTS.md §3.2', () => {
    const { sink, chunks, ended } = createMemorySink()
    const fixedDate = new Date('2026-11-28T10:00:00.000Z')
    const writer = new UnifiedSseWriter(sink, () => fixedDate)

    writer.phase({ phase: 'unit', label: '生成知识点分支', progress: 0.5 })
    writer.tool({ tool: 'search_evidence', summary: '查阅优化前后 EXPLAIN' })
    writer.delta('第一段内容')
    writer.artifact('roadmap_branch', { nodeId: 'n-1' })
    writer.completed({ documentId: 'doc-1' })
    writer.close()

    // Writes after close are safely ignored
    expect(writer.failed({ code: 'ignored', message: 'closed', retryable: false })).toBeNull()
    expect(ended()).toBe(true)
    expect(writer.lastSequence).toBe(5)
    expect(chunks).toHaveLength(5)

    expect(chunks[0]).toBe(
      formatUnifiedSseFrame({
        event: 'phase',
        sequence: 1,
        timestamp: '2026-11-28T10:00:00.000Z',
        payload: { phase: 'unit', label: '生成知识点分支', progress: 0.5 },
      }),
    )

    const parsedEvents = chunks.map((frame) => {
      const [eventLine, dataLine] = frame.trimEnd().split('\n')
      return {
        headerEvent: eventLine.replace('event: ', ''),
        body: JSON.parse(dataLine.replace('data: ', '')) as Record<string, unknown>,
      }
    })

    expect(parsedEvents.map((e) => e.headerEvent)).toEqual(['phase', 'tool', 'delta', 'artifact', 'completed'])
    expect(parsedEvents.map((e) => e.body.sequence)).toEqual([1, 2, 3, 4, 5])
    expect(parsedEvents[2].body.payload).toEqual({ text: '第一段内容' })
    expect(parsedEvents[3].body.payload).toEqual({ kind: 'roadmap_branch', data: { nodeId: 'n-1' } })
  })

  it('formats unified API error bodies matching 01-CONTRACTS.md §3.1', () => {
    expect(formatApiErrorBody('model_http_429', '请求过于频繁', true, { retryAfterMs: 1000 })).toEqual({
      error: {
        code: 'model_http_429',
        message: '请求过于频繁',
        retryable: true,
        details: { retryAfterMs: 1000 },
      },
    })
  })
})
