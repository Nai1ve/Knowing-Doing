import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyProductMigrations, openProductDatabase } from '../src/product-migrate.js'
import { KnowledgeCardRepository } from '../src/planning/knowledge-card-repository.js'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(TEST_DIR, '../..')
const PIPELINE_SCRIPT = path.join(REPO_ROOT, 'scripts/knowledge-extract/run_pipeline.py')
const SAMPLES_DIR = path.join(REPO_ROOT, 'scripts/knowledge-extract/samples')

function pythonBinary(): string {
  return process.platform === 'win32' ? 'python' : 'python3'
}

describe('KnowledgeCardRepository & 066 migration + Python extraction pipeline', () => {
  let tempDir: string
  let dbPath: string
  let db: ReturnType<typeof openProductDatabase>
  let repo: KnowledgeCardRepository

  beforeAll(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'zhixing-kc-'))
    dbPath = path.join(tempDir, 'product.db')
    applyProductMigrations(dbPath)

    // Run the real Python extraction + roadmap validation + SQLite import pipeline
    const output = execFileSync(
      pythonBinary(),
      [PIPELINE_SCRIPT, SAMPLES_DIR, '--mode', 'heuristic', '--db', dbPath],
      { encoding: 'utf8', cwd: REPO_ROOT },
    )
    const summary = JSON.parse(output) as {
      validationOk: boolean
      totalCards: number
      sqliteImport: { booksUpserted: number; cardsUpserted: number }
    }
    expect(summary.validationOk).toBe(true)
    expect(summary.totalCards).toBe(48)
    expect(summary.sqliteImport).toEqual({ booksUpserted: 4, cardsUpserted: 48 })

    // Re-running import must be idempotent without duplicating rows
    execFileSync(
      pythonBinary(),
      [PIPELINE_SCRIPT, SAMPLES_DIR, '--mode', 'heuristic', '--db', dbPath],
      { encoding: 'utf8', cwd: REPO_ROOT },
    )

    db = openProductDatabase(dbPath)
    repo = new KnowledgeCardRepository(db)
  })

  afterAll(() => {
    db?.close()
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('imports all 4 core Wave-1 domains with 48 unique KnowledgeCards', () => {
    const stats = repo.stats()
    expect(stats.totalBooks).toBe(4)
    expect(stats.totalCards).toBe(48)
    expect(stats.byDomain).toEqual({
      linux_shell: 12,
      mysql: 12,
      python: 12,
      redis: 12,
    })

    const books = repo.listBooks()
    expect(books.map((book) => book.domain)).toEqual(['linux_shell', 'mysql', 'python', 'redis'])
  })

  it('returns standard KnowledgeCards with typicalProblems in <10ms for "MySQL 慢查询 索引"', () => {
    // Warm up prepared statement cache once, then measure actual query latency
    repo.search('MySQL 慢查询 索引', { limit: 5 })

    const startedAt = performance.now()
    const results = repo.search('MySQL 慢查询 索引', { limit: 5 })
    const elapsedMs = performance.now() - startedAt

    expect(elapsedMs).toBeLessThan(10)
    expect(results.length).toBeGreaterThanOrEqual(2)
    const topIds = results.slice(0, 2).map((item) => item.card.id)
    expect(topIds).toContain('mysql.slow-query-explain')
    expect(topIds).toContain('mysql.index-invalidation-patterns')
    expect(results[0].card.typicalProblems.length).toBeGreaterThan(0)
    expect(results[0].card.typicalProblems[0]).toMatchObject({
      title: expect.any(String),
      symptom: expect.any(String),
      rootCause: expect.any(String),
    })
    expect(results[0].card.sourceAnchor).toBeTruthy()
    expect(results[0].card.keyConcepts.length).toBeGreaterThan(0)
  })

  it('supports mixed Chinese/English queries, short tokens (<3 chars), domain filters, and special characters', () => {
    const redisHits = repo.search('Redis 缓存穿透 布隆过滤器', { domain: 'redis', limit: 3 })
    expect(redisHits[0]?.card.id).toBe('redis.cache-penetration-bloom')

    const pythonHits = repo.search('Python GIL 多线程', { domain: 'python', limit: 3 })
    expect(pythonHits[0]?.card.id).toBe('python.gil-threading-multiprocessing')

    const linuxHits = repo.search('Linux 端口 Connection refused', { domain: 'linux_shell', limit: 3 })
    expect(linuxHits[0]?.card.id).toBe('linux.network-ports-ss-netstat')
    expect(linuxHits[0]?.card.typicalProblems[0]?.symptom).toContain('http://127.0.0.1:3001/healthz')

    // Short 2-char Chinese & English tokens must still match via fallback
    const shortZh = repo.search('索引', { domain: 'mysql', limit: 5 })
    expect(shortZh.length).toBeGreaterThan(0)

    const shortEn = repo.search('ss', { domain: 'linux_shell', limit: 5 })
    expect(shortEn.some((hit) => hit.card.id === 'linux.network-ports-ss-netstat')).toBe(true)

    // Special characters must never throw FTS5 syntax errors
    expect(() => repo.search('SELECT * FROM "orders" (a:b) [O(n)]')).not.toThrow()
  })

  it('resolves transitive prerequisite cards in topological order', () => {
    const prereqs = repo.resolvePrerequisites('mysql.deadlock-analysis')
    const ids = prereqs.map((card) => card.id)

    expect(ids).toContain('mysql.storage-engine-innodb')
    expect(ids).toContain('mysql.btree-clustered-index')
    expect(ids).toContain('mysql.transaction-acid-mvcc')
    expect(ids).toContain('mysql.row-lock-gap-lock')
    // Earliest foundation must appear before dependent cards
    expect(ids.indexOf('mysql.storage-engine-innodb')).toBeLessThan(ids.indexOf('mysql.row-lock-gap-lock'))
    expect(ids.indexOf('mysql.transaction-acid-mvcc')).toBeLessThan(ids.indexOf('mysql.row-lock-gap-lock'))
  })

  it('supports getById and getByIds preserving requested order', () => {
    const single = repo.getById('redis.bigkey-hotkey-diagnosis')
    expect(single?.title).toContain('BigKey')

    const batch = repo.getByIds(['python.asyncio-event-loop', 'mysql.slow-query-explain', 'non-existent'])
    expect(batch.map((card) => card.id)).toEqual(['python.asyncio-event-loop', 'mysql.slow-query-explain'])
  })
})
