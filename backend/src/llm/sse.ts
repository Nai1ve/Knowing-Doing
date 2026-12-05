import type { FastifyReply } from 'fastify'

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    retryable: boolean
    details?: Record<string, unknown>
  }
}

export type UnifiedStreamEventType =
  | 'phase'
  | 'tool'
  | 'delta'
  | 'artifact'
  | 'completed'
  | 'failed'

export interface UnifiedStreamEnvelope<T = unknown> {
  event: UnifiedStreamEventType
  sequence: number
  timestamp: string
  payload: T
}

export interface PhasePayload {
  phase: string
  label: string
  progress?: number
  [key: string]: unknown
}

export interface ToolPayload {
  tool: string
  summary: string
  [key: string]: unknown
}

export interface DeltaPayload {
  text: string
  [key: string]: unknown
}

export interface ArtifactPayload<T = unknown> {
  kind: string
  data: T
}

export interface FailedPayload {
  code: string
  message: string
  retryable: boolean
  details?: Record<string, unknown>
}

export interface SseWritableSink {
  readonly destroyed?: boolean
  readonly writableEnded?: boolean
  write(chunk: string): unknown
  end(): unknown
}

export const UNIFIED_SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const

export function formatApiErrorBody(
  code: string,
  message: string,
  retryable: boolean,
  details?: Record<string, unknown>,
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      retryable,
      ...(details ? { details } : {}),
    },
  }
}

export function formatUnifiedSseFrame<T>(envelope: UnifiedStreamEnvelope<T>): string {
  return `event: ${envelope.event}\ndata: ${JSON.stringify(envelope)}\n\n`
}

export class UnifiedSseWriter {
  private sequence = 0
  private closed = false

  constructor(
    private readonly sink: SseWritableSink,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get isOpen(): boolean {
    return !this.closed && !this.sink.destroyed && !this.sink.writableEnded
  }

  get lastSequence(): number {
    return this.sequence
  }

  send<T>(event: UnifiedStreamEventType, payload: T): UnifiedStreamEnvelope<T> | null {
    if (!this.isOpen) return null
    this.sequence += 1
    const envelope: UnifiedStreamEnvelope<T> = {
      event,
      sequence: this.sequence,
      timestamp: this.now().toISOString(),
      payload,
    }
    this.sink.write(formatUnifiedSseFrame(envelope))
    return envelope
  }

  phase(payload: PhasePayload): UnifiedStreamEnvelope<PhasePayload> | null {
    return this.send('phase', payload)
  }

  tool(payload: ToolPayload): UnifiedStreamEnvelope<ToolPayload> | null {
    return this.send('tool', payload)
  }

  delta(text: string, extra?: Record<string, unknown>): UnifiedStreamEnvelope<DeltaPayload> | null {
    return this.send('delta', extra ? { ...extra, text } : { text })
  }

  artifact<T>(kind: string, data: T): UnifiedStreamEnvelope<ArtifactPayload<T>> | null {
    return this.send('artifact', { kind, data })
  }

  completed<T>(payload: T): UnifiedStreamEnvelope<T> | null {
    return this.send('completed', payload)
  }

  failed(payload: FailedPayload): UnifiedStreamEnvelope<FailedPayload> | null {
    return this.send('failed', payload)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (!this.sink.destroyed && !this.sink.writableEnded) {
      this.sink.end()
    }
  }
}

export function createFastifySseWriter(reply: FastifyReply): UnifiedSseWriter {
  reply.hijack()
  reply.raw.writeHead(200, UNIFIED_SSE_HEADERS)
  return new UnifiedSseWriter(reply.raw)
}
