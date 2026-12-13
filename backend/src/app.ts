import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import type { LabConfig } from './config.js'
import { errorResponse } from './errors.js'
import { MySqlLabStore, type LabStore } from './mysql-store.js'
import { LabScheduler } from './scheduler.js'
import { PracticeService, ProductNotFoundError } from './practice-service.js'
import { TutorProviderError } from './tutor.js'
import { WritingConflictError, WritingNotFoundError, WritingService } from './writing-service.js'
import { PlanningService } from './planning.js'
import { AgentPlanningService, PlanningAgentError } from './agent-planning.js'
import { CaseWorkspaceService } from './case-workspace-service.js'
import { MySqlDynamicCaseService } from './mysql-dynamic-case-service.js'
import { EnvironmentBuildOrchestrator } from './gym-build-service.js'
import { IdentityService } from './identity-service.js'
import { ZhihuGateway } from './zhihu-gateway.js'
import { ZhihuOpenApiError, type ZhihuOpenApiClient } from './zhihu-openapi.js'
import type { ProductRepository } from './product-repository.js'
import { MixedGymService } from './mixed-gym-service.js'
import { registerCrossDomainRoutes } from './routes/cross-domain.js'
import { registerIdentityRoutes } from './routes/auth.js'
import { sessionCookie, sessionCookieHeader } from './routes/helpers.js'
import { registerPlanningRoutes } from './routes/planning.js'
import { registerPracticeRoutes } from './routes/tutor.js'
import {
  registerCaseWorkspaceRoutes,
  registerGymBuildRoutes,
  registerMixedGymSessionRoutes,
  registerPracticeCardRoutes,
} from './routes/workspace.js'
import { registerWritingRoutes } from './routes/writing.js'
import { registerZhihuProductRoutes } from './routes/zhihu.js'

export interface AppDependencies {
  config: LabConfig
  store?: LabStore
  practiceServiceFactory?: (scheduler: LabScheduler) => PracticeService
  writingServiceFactory?: () => WritingService
  planningServiceFactory?: () => PlanningService
  agentPlanningServiceFactory?: () => AgentPlanningService
  caseWorkspaceServiceFactory?: () => CaseWorkspaceService
  mysqlDynamicCaseServiceFactory?: (scheduler: LabScheduler) => MySqlDynamicCaseService
  gymBuildServiceFactory?: (workspace: CaseWorkspaceService, mysql: MySqlDynamicCaseService) => EnvironmentBuildOrchestrator
  identityService?: IdentityService
  zhihuGateway?: ZhihuGateway
  zhihuOpenApi?: ZhihuOpenApiClient
  productRepository?: ProductRepository
  mixedGymServiceFactory?: (build: EnvironmentBuildOrchestrator) => MixedGymService
  runtimeStatus?: () => Promise<Record<string, unknown>>
}

export function buildApp(dependencies: AppDependencies): { app: FastifyInstance; scheduler: LabScheduler } {
  const store = dependencies.store ?? new MySqlLabStore(dependencies.config)
  const scheduler = new LabScheduler(store, dependencies.config)
  const app = Fastify({ logger: false })
  void app.register(websocket, { options: { maxPayload: 16_384 } })

  app.addHook('onRequest', async (request, reply) => {
    const config = dependencies.config
    const terminalPath = /^\/api\/product\/workspaces\/[^/]+\/terminal$/.test(request.url.split('?')[0])
    if (terminalPath) {
      if (config.identityMode === 'shared_demo' || !config.signedDeviceSessionEnabled || !dependencies.identityService) {
        return reply.code(401).send({ error: { code: 'session_required', message: '交互终端需要有效的设备会话', retryable: false } })
      }
      const origins = [config.publicOrigin, config.corsOrigin].map((value) => value.replace(/\/$/, ''))
      if (!origins.includes(request.headers.origin ?? '')) {
        return reply.code(403).send({ error: { code: 'origin_invalid', message: '终端请求来源不受信任', retryable: false } })
      }
    }
    if (dependencies.config.identityMode === 'shared_demo') {
      request.headers['x-authenticated-learner-id'] = dependencies.config.demoLearnerId
      return
    }

    if (dependencies.config.signedDeviceSessionEnabled && dependencies.identityService) {
      const path = request.url.split('?')[0]
      const isBootstrap = request.method === 'POST' && path === '/api/auth/session'
      const isCallback = request.method === 'GET' && path === '/api/auth/oauth/zhihu/callback'
      const isLogout = request.method === 'POST' && path === '/api/auth/logout'
      // Deployment probes cannot carry a learner cookie. Keep this endpoint
      // deliberately content-free so it proves only that this API process is
      // listening; all product and identity data remains session protected.
      const isHealthProbe = request.method === 'GET' && path === '/healthz'
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin.replace(/\/$/, '') : null
      const acceptedOrigins = new Set([dependencies.config.publicOrigin, dependencies.config.corsOrigin].map((value) => value.replace(/\/$/, '')))
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && !acceptedOrigins.has(origin)) {
        return reply.code(403).send({ error: { code: 'origin_invalid', message: '请求来源不受信任', retryable: false } })
      }
      if (isBootstrap || isCallback || isHealthProbe) return

      const sessionId = sessionCookie(request)
      const session = dependencies.identityService.resolve(sessionId)
      if (!session) {
        // Logout is idempotent per the frozen contract: revoking an absent or
        // already-expired session still returns 200 so a stale client can always
        // clear its device cookie. Every other authenticated route stays 401.
        if (isLogout) return
        return reply.code(401).send({ error: { code: 'session_required', message: '需要有效的设备会话', retryable: false } })
      }
      request.headers['x-authenticated-learner-id'] = session.learnerId
      if (!isLogout) reply.header('Set-Cookie', sessionCookieHeader(session.id))
      if (isLogout) return
      if (dependencies.config.zhihuLoginRequired && path.startsWith('/api/product/') && !dependencies.zhihuGateway?.authentication(session.learnerId, true).authenticated) {
        return reply.code(401).send({ error: { code: 'zhihu_auth_required', message: '需要连接知乎账号后才能访问学习内容', retryable: false } })
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !dependencies.identityService.validCsrf(session.id, typeof request.headers['x-csrf-token'] === 'string' ? request.headers['x-csrf-token'] : undefined)) {
        return reply.code(403).send({ error: { code: 'csrf_invalid', message: 'CSRF token 无效', retryable: false } })
      }
      return
    }

    if (dependencies.config.legacyHeaderLearnerId) request.headers['x-authenticated-learner-id'] = request.headers['x-learner-id']
  })

  void app.register(multipart, { limits: { files: 1, fields: 0, fileSize: dependencies.config.resumeMaxBytes } })
  void app.register(cors, { origin: [...new Set([dependencies.config.corsOrigin, dependencies.config.publicOrigin].filter(Boolean))], credentials: true, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] })
  app.setErrorHandler((error, _request, reply) => {
    if (process.env.NODE_ENV !== 'production') console.error('[zhixing-api]', error instanceof Error ? `${error.name}: ${error.message}` : error)
    if (error instanceof ProductNotFoundError || error instanceof WritingNotFoundError) return reply.code(404).send({ error: { code: 'not_found', message: error.message, retryable: false } })
    if (error instanceof WritingConflictError) return reply.code(409).send({ error: { code: 'writing_conflict', message: error.message, retryable: false } })
    if (error instanceof TutorProviderError) return reply.code(error.statusCode ?? 503).send({ error: { code: error.code, message: error.message, retryable: error.retryable } })
    if (error instanceof PlanningAgentError) return reply.code(error.retryable ? 503 : 503).send({ error: { code: error.code, message: error.message, retryable: error.retryable } })
    if (error instanceof ZhihuOpenApiError) return reply.code(error.code === 'zhihu_rate_limited' ? 429 : error.code === 'zhihu_not_configured' ? 503 : 502).send({ error: { code: error.code, message: error.message, retryable: error.retryable } })
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(422).send({ error: { code: 'resume_too_large', message: `简历不能超过 ${Math.floor(dependencies.config.resumeMaxBytes / 1024 / 1024)} MB`, retryable: false } })
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'FST_ERR_CTP_EMPTY_JSON_BODY') return reply.code(400).send({ error: { code: 'invalid_request', message: '请求体不能为空', retryable: false } })
    const response = errorResponse(error)
    reply.code(response.statusCode).send(response.body)
  })

  registerCrossDomainRoutes(app, dependencies)

  app.get('/healthz', async (_request, reply) => reply.send({ ok: true }))

  app.get('/api/product/runtime-status', async (_request, reply) => {
    reply.send(await dependencies.runtimeStatus?.() ?? { model: { configured: Boolean(dependencies.config.modelBaseUrl && dependencies.config.modelApiKey), name: dependencies.config.modelName }, zhihu: { configured: false, executable: false, lastRetrieval: null } })
  })

  const caseWorkspaceService = dependencies.caseWorkspaceServiceFactory?.()
  const mysqlDynamicCaseService = dependencies.mysqlDynamicCaseServiceFactory?.(scheduler)
  const planningService = dependencies.planningServiceFactory?.()
  if (planningService && mysqlDynamicCaseService) planningService.setDynamicRuntimeChecker((practice) => mysqlDynamicCaseService.runtimeStatusForPractice(practice))
  const practiceService = dependencies.practiceServiceFactory?.(scheduler)
  if (practiceService) {
    registerPracticeRoutes(app, practiceService, mysqlDynamicCaseService)
    const writingService = dependencies.writingServiceFactory?.()
    if (writingService) registerWritingRoutes(app, writingService, practiceService)
  }
  if (planningService && dependencies.agentPlanningServiceFactory) registerPlanningRoutes(app, planningService, dependencies.agentPlanningServiceFactory())
  if (caseWorkspaceService) void app.register(async (scope) => registerCaseWorkspaceRoutes(scope, caseWorkspaceService))
  if (caseWorkspaceService && mysqlDynamicCaseService && dependencies.gymBuildServiceFactory) {
    const gymBuildService = dependencies.gymBuildServiceFactory(caseWorkspaceService, mysqlDynamicCaseService)
    registerGymBuildRoutes(app, gymBuildService)
    if ((dependencies.config.practiceCardV2Enabled || dependencies.config.mixedGymEnabled) && dependencies.mixedGymServiceFactory) {
      const mixedGym = dependencies.mixedGymServiceFactory(gymBuildService)
      if (dependencies.config.practiceCardV2Enabled) registerPracticeCardRoutes(app, mixedGym)
      if (dependencies.config.mixedGymEnabled) registerMixedGymSessionRoutes(app, mixedGym)
    }
    void gymBuildService.resume().catch((error) => console.error('[zhixing-gym] resume_unhandled', { error: error instanceof Error ? error.message : String(error) }))
  }
  if (dependencies.zhihuOpenApi) registerZhihuProductRoutes(app, dependencies.zhihuOpenApi, dependencies.productRepository, dependencies.config.zhihuPdfParseEnabled, caseWorkspaceService, {
    modelBaseUrl: dependencies.config.modelBaseUrl,
    modelApiKey: dependencies.config.modelApiKey,
    modelName: dependencies.config.modelName,
    modelTimeoutMs: dependencies.config.modelTimeoutMs,
  })
  if (dependencies.identityService && dependencies.config.signedDeviceSessionEnabled) registerIdentityRoutes(
    app, dependencies.identityService, dependencies.config.publicOrigin, dependencies.zhihuGateway,
    dependencies.config.zhihuOauthEnabled, dependencies.config.zhihuLoginRequired, dependencies.config.zhihuSourceSyncEnabled,
    dependencies.config.zhihuSourceSyncEnabled || dependencies.config.practiceCardV2Enabled,
    dependencies.config.publicWebBasePath,
  )

  return { app, scheduler }
}
