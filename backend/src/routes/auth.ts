import type { FastifyInstance } from 'fastify'
import { LabError } from '../errors.js'
import type { IdentityService } from '../identity-service.js'
import type { ZhihuGateway } from '../zhihu-gateway.js'
import {
  idempotencyKey,
  learnerId,
  productBody,
  sessionCookie,
  sessionCookieHeader,
  sessionExpiredCookieHeader,
} from './helpers.js'

export function registerIdentityRoutes(
  app: FastifyInstance,
  identity: IdentityService,
  publicOrigin: string,
  zhihu?: ZhihuGateway,
  oauthEnabled = false,
  zhihuLoginRequired = false,
  sourceSyncEnabled = false,
  sourceLibraryEnabled = false,
  publicWebBasePath = '',
): void {
  app.get('/api/auth/session', async (request, reply) => {
    const session = identity.resolve(sessionCookie(request))
    if (!session) throw new LabError('session_required', '需要设备会话', 401)
    reply.header('Set-Cookie', sessionCookieHeader(session.id)).send({ learnerId: session.learnerId, expiresAt: session.expiresAt, auth: zhihu?.authentication(session.learnerId, zhihuLoginRequired) ?? { required: zhihuLoginRequired, authenticated: false, provider: null, profile: null } })
  })
  app.post('/api/auth/session', async (request, reply) => {
    const session = identity.issue(sessionCookie(request))
    reply.header('Set-Cookie', sessionCookieHeader(session.id)).code(201).send({ learnerId: session.learnerId, csrfToken: session.csrfToken, expiresAt: session.expiresAt, auth: zhihu?.authentication(session.learnerId, zhihuLoginRequired) ?? { required: zhihuLoginRequired, authenticated: false, provider: null, profile: null } })
  })
  app.post('/api/auth/logout', async (request, reply) => {
    // Revoke the current learner_sessions row and clear the device cookie. The
    // onRequest hook already treated this path as idempotent, so a missing or
    // expired session also reaches here and returns the same success body.
    const sessionId = sessionCookie(request)
    const session = identity.resolve(sessionId)
    if (session) identity.revoke(session.id)
    reply.header('Set-Cookie', sessionExpiredCookieHeader())
    reply.send({ ok: true })
  })
  if (!zhihu) return
  app.get('/api/auth/connections', async (request, reply) => reply.send(zhihu.connections(learnerId(request))))
  if (oauthEnabled) {
    app.delete('/api/auth/connections/zhihu', async (request, reply) => reply.send(zhihu.disconnect(learnerId(request))))
    app.post('/api/auth/oauth/zhihu/start', async (request, reply) => {
      const session = identity.resolve(sessionCookie(request))
      if (!session) throw new LabError('session_required', '需要有效的设备会话', 401)
      reply.send(zhihu.start(session.learnerId, session.id))
    })
    app.get('/api/auth/oauth/zhihu/callback', async (request, reply) => {
      const query = request.query as { state?: string; authorization_code?: string; code?: string }
      const baseRedirect = `${publicOrigin.replace(/\/$/, '')}${publicWebBasePath}`
      try {
        const authorizationCode = query.authorization_code ?? query.code
        if (!authorizationCode) throw new LabError('oauth_callback_missing', '缺少 OAuth authorization_code', 400)
        const session = identity.resolve(sessionCookie(request))
        if (!session) throw new LabError('session_required', '需要有效的设备会话', 401)
        const result = await zhihu.callback(session.learnerId, session.id, query.state, authorizationCode, {
          allowMissingState: true,
          rebindExisting: true,
          allowTokenHashFallback: true,
        })
        const rebound = identity.rebind(session.id, result.learnerId)
        reply.header('Set-Cookie', sessionCookieHeader(rebound.id))
        reply.redirect(`${baseRedirect}/overview?connection=zhihu&result=success`, 302)
      } catch (error) {
        const reason = error instanceof LabError ? error.code : 'oauth_callback_failed'
        reply.redirect(`${baseRedirect}/overview?connection=zhihu&result=failed&reason=${encodeURIComponent(reason)}`, 302)
      }
    })
  }
  if (sourceSyncEnabled) {
    app.post('/api/product/source-syncs', async (request, reply) => { const body = productBody(request); reply.code(202).send(await zhihu.syncAll(learnerId(request), idempotencyKey(request, body))) })
    app.get('/api/product/source-syncs', async (request, reply) => reply.send(zhihu.syncJobs(learnerId(request))))
    app.get('/api/product/source-syncs/:id', async (request, reply) => reply.send(zhihu.syncJob(learnerId(request), String((request.params as { id: string }).id))))
  }
  if (!sourceLibraryEnabled) return
  app.get('/api/product/source-collections', async (request, reply) => reply.send(zhihu.collections(learnerId(request))))
  app.get('/api/product/source-items', async (request, reply) => { const query = request.query as { collectionId?: string }; reply.send(zhihu.items(learnerId(request), undefined, query.collectionId)) })
  app.get('/api/product/source-search', async (request, reply) => reply.send(await zhihu.search(learnerId(request), String((request.query as { q?: string }).q ?? ''))))
  app.post('/api/product/source-items/:id/save', async (request, reply) => reply.send(zhihu.save(learnerId(request), String((request.params as { id: string }).id))))
}
