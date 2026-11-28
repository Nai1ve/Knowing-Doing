import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { LabError } from '../errors.js'

export type Body = Record<string, unknown>

export function bodyOf(request: FastifyRequest): Body {
  return request.body && typeof request.body === 'object' ? request.body as Body : {}
}

export function productBody(request: FastifyRequest): Body {
  return bodyOf(request)
}

export function stringField(body: Body, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim()) throw new LabError('invalid_request', `${key} 不能为空`, 400)
  return value.trim()
}

export function optionalString(body: Body, key: string): string | null | undefined {
  const value = body[key]
  if (value == null) return undefined
  if (typeof value !== 'string') throw new LabError('invalid_request', `${key} 必须是字符串`, 400)
  return value.trim() || null
}

export function numberField(body: Body, key: string): number {
  const value = body[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new LabError('invalid_request', `${key} 必须是正整数`, 400)
  return value
}

export function bearer(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization
  if (!header) return undefined
  const match = /^Bearer\s+(.+)$/i.exec(header)
  return match?.[1]
}

export function learnerId(request: FastifyRequest): string {
  const value = request.headers['x-authenticated-learner-id']
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : 'anonymous-web'
}

export function idempotencyKey(request: FastifyRequest, body: Body): string {
  const value = request.headers['idempotency-key']
  return typeof value === 'string' && value.trim() ? value.trim() : optionalString(body, 'clientRequestId') ?? randomUUID()
}

export function productRunId(request: FastifyRequest): string {
  return String((request.params as { runId: string }).runId)
}

export function workspaceId(request: FastifyRequest): string {
  return String((request.params as { workspaceRunId: string }).workspaceRunId)
}

export function sessionCookie(request: FastifyRequest): string | undefined {
  const encoded = /(?:^|;\s*)zhixing_session=([^;]+)/.exec(request.headers.cookie ?? '')?.[1]
  if (!encoded) return undefined
  try { return decodeURIComponent(encoded) } catch { return undefined }
}

export function sessionCookieHeader(id: string): string {
  return `zhixing_session=${encodeURIComponent(id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`
}

export function sessionExpiredCookieHeader(): string {
  return 'zhixing_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'
}
