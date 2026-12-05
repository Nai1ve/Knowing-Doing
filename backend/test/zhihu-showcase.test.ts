import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { FixtureCaseBuilder } from '../src/case-builder.js'
import { CaseWorkspaceService } from '../src/case-workspace-service.js'
import { loadConfig } from '../src/config.js'
import { applyProductMigrations } from '../src/product-migrate.js'
import { ProductRepository } from '../src/product-repository.js'
import { DockerWorkspaceRuntimeAdapter } from '../src/runtime-adapter.js'
import { FakeWorkspaceRunnerClient, LocalSubprocessWorkspaceRunnerClient } from '../src/workspace-runner-client.js'
import { ZhihuOpenApiClient } from '../src/zhihu-openapi.js'
import { buildZhihuShowcaseCase, loadZhihuShowcaseScenarios } from '../src/zhihu-showcase-cases.js'

const tempDirs: string[] = []

function createTempRepo(): ProductRepository {
  const dir = mkdtempSync(join(tmpdir(), 'zhixing-showcase-'))
  tempDirs.push(dir)
  const dbPath = join(dir, 'product.db')
  applyProductMigrations(dbPath)
  return new ProductRepository(dbPath)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Zhihu showcase cases & API', () => {
  it('loads all 6 real Zhihu engineering scenarios with valid CaseSpecs and ReferenceSolutions', () => {
    const scenarios = loadZhihuShowcaseScenarios()
    expect(scenarios.length).toBe(6)
    expect(scenarios[0]?.scenarioId).toBe('scenario-a-singleflight')
    for (const scenario of scenarios) {
      expect(scenario.articles.length).toBeGreaterThan(0)
      expect(scenario.articles[0]?.url).toMatch(/^https:\/\/(zhuanlan|www)\.zhihu\.com\//)
      const built = buildZhihuShowcaseCase(scenario.scenarioId)
      expect(built).not.toBeNull()
      expect(built?.spec.starterFiles.length).toBeGreaterThanOrEqual(2)
      expect(built?.spec.verification.commands).toEqual(['pytest -q'])
      expect(built?.referenceSolution.files.length).toBe(1)
    }
  })

  it('upgrades FixtureCaseBuilder to match real Zhihu engineering scenarios', async () => {
    const builder = new FixtureCaseBuilder()
    const spec = await builder.build({
      request: {
        roadmapNodeId: 'node-sf',
        input: { kind: 'brief', brief: '练习 Singleflight 缓存击穿并发请求合并' },
        clientRequestId: 'req-sf',
      },
      source: null,
    })
    expect(spec.title).toContain('Singleflight')
    expect(spec.starterFiles.some((f) => f.path === 'src/cache_gateway.py')).toBe(true)
  })

  it('serves GET /api/product/zhihu/showcase and launches a standalone workspace without polluting active plans', async () => {
    const repository = createTempRepo()
    const workspaceService = new CaseWorkspaceService(
      repository,
      new FixtureCaseBuilder(),
      new DockerWorkspaceRuntimeAdapter(new FakeWorkspaceRunnerClient()),
    )
    const zhihuOpenApi = new ZhihuOpenApiClient({
      baseUrl: 'https://developer.zhihu.com',
      accessSecret: '',
      timeoutMs: 5000,
    })
    const { app, scheduler } = buildApp({
      config: loadConfig(),
      productRepository: repository,
      zhihuOpenApi,
      caseWorkspaceServiceFactory: () => workspaceService,
    })

    try {
      const listRes = await app.inject({ method: 'GET', url: '/api/product/zhihu/showcase' })
      expect(listRes.statusCode).toBe(200)
      const listBody = listRes.json() as { count: number; scenarios: Array<{ scenarioId: string; articles: Array<{ id?: string }> }> }
      expect(listBody.count).toBe(6)
      expect(listBody.scenarios[0]?.articles[0]?.id).toBeTruthy()

      const launchRes = await app.inject({
        method: 'POST',
        url: '/api/product/zhihu/showcase/scenario-a-singleflight/launch',
        headers: { 'x-learner-id': 'learner-showcase-test' },
      })
      expect(launchRes.statusCode).toBe(201)
      const launchBody = launchRes.json() as { scenarioId: string; caseId: string; workspaceRunId: string }
      expect(launchBody.scenarioId).toBe('scenario-a-singleflight')
      expect(launchBody.workspaceRunId).toBeTruthy()

      const activePlans = repository.db
        .prepare("SELECT COUNT(*) AS cnt FROM learning_roadmaps WHERE learner_id = ? AND status IN ('draft', 'active')")
        .get('learner-showcase-test') as { cnt: number }
      expect(activePlans.cnt).toBe(0)
    } finally {
      await scheduler.shutdown()
      repository.close()
      await app.close()
    }
  })

  it('runs real pytest -q via LocalSubprocessWorkspaceRunnerClient: starter fails and referenceSolution passes for all 6 scenarios', async () => {
    const runner = new LocalSubprocessWorkspaceRunnerClient()
    const scenarios = loadZhihuShowcaseScenarios()
    for (const scenario of scenarios) {
      const built = buildZhihuShowcaseCase(scenario.scenarioId)!
      const created = await runner.create({
        templateKey: 'python-pytest-v1',
        files: built.spec.starterFiles,
        commands: built.spec.verification.commands,
      })
      try {
        const failRes = await runner.execute(created.runnerRunId, 'pytest -q', `fail-${scenario.scenarioId}`)
        expect(failRes.status, `${scenario.scenarioId} starter should fail`).toBe('failed')
        for (const fixFile of built.referenceSolution.files) {
          await runner.writeFile(created.runnerRunId, fixFile, 1)
        }
        const passRes = await runner.execute(created.runnerRunId, 'pytest -q', `pass-${scenario.scenarioId}`)
        expect(passRes.status, `${scenario.scenarioId} referenceSolution should pass: ${passRes.stdout}\n${passRes.stderr}`).toBe('succeeded')
      } finally {
        await runner.end(created.runnerRunId)
      }
    }
  }, 30_000)
})
