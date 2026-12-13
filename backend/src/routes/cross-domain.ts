import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AppDependencies } from '../app.js'
import { LabError } from '../errors.js'
import { accountingCase, accountingId, crossDomainCases, legalCase, softwareReferenceGuide } from '../cross-domain/cases.js'
import { generateCrossDomainMentorReply, mentorSchema, tracks } from '../cross-domain/mentor.js'
import { verifyAccounting, verifyLegal, verifySchema } from '../cross-domain/verifiers.js'

const statePatch = z.strictObject({
  activeTrack: tracks,
  digestionByTrack: z.partialRecord(tracks, z.number().int().min(0).max(100)),
  detourByTrack: z.partialRecord(tracks, z.string().max(4000)),
  spoilerUsedByTrack: z.partialRecord(tracks, z.boolean()),
  accountingSummary: z.string().max(4000),
  legalNotes: z.record(z.string().regex(/^(?:第\s*)?(?:3\.2|6\.1|8\.4|11\.3)(?:\s*条)?$/), z.string().max(4000)),
}).partial()
const initialState = {
  activeTrack: 'software', digestionByTrack: { software: 0, accounting: 0, legal: 0 },
  detourByTrack: { software: '', accounting: '', legal: '' }, spoilerUsedByTrack: { software: false, accounting: false, legal: false },
  accountingSummary: '', legalNotes: {},
}

function parse<S extends z.ZodType>(schema: S, data: unknown) {
  const result = schema.safeParse(data)
  if (!result.success) throw new LabError('invalid_request', result.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('，'), 400)
  return result.data
}

export function registerCrossDomainRoutes(app: FastifyInstance, { config, identityService }: AppDependencies) {
  let db: Database.Database | undefined
  function database() {
    if (db) return db
    const file = config.productDbPath === ':memory:' ? ':memory:' : config.productDbPath + '.cross-domain.sqlite'
    const schema = 'CREATE TABLE IF NOT EXISTS progress (learner TEXT PRIMARY KEY, state TEXT NOT NULL)'
    try {
      if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
      db = new Database(file)
      db.exec(schema)
    } catch (error) {
      db?.close()
      app.log.warn({ err: error }, 'Cross-domain state directory unavailable, using memory')
      db = new Database(':memory:')
      db.exec(schema)
    }
    return db
  }
  app.addHook('onClose', async () => { db?.close() })

  function owner(request: FastifyRequest) {
    // Only trust the identity set by app.ts in an enabled identity mode.
    const trusted = config.identityMode === 'shared_demo' || (config.signedDeviceSessionEnabled && identityService) || config.legacyHeaderLearnerId
    const id = trusted && request.headers['x-authenticated-learner-id']
    if (typeof id !== 'string' || !id.trim()) throw new LabError('session_required', '需要学员身份才能访问进度', 401)
    return id.trim()
  }
  function read(id: string): typeof initialState {
    const row = database().prepare('SELECT state FROM progress WHERE learner = ?').get(id) as { state: string } | undefined
    return row ? JSON.parse(row.state) : initialState
  }
  app.get('/api/product/cross-domain/cases', async () => ({
    cases: crossDomainCases, referenceGuide: { accounting: accountingCase.referenceGuide, legal: legalCase.referenceGuide, software: softwareReferenceGuide },
  }))
  app.post('/api/product/zhihu/domain-verify', async request => {
    const input = parse(verifySchema, request.body)
    return input.scenarioId === accountingId ? verifyAccounting(input) : verifyLegal(input)
  })
  app.post('/api/product/zhihu/domain-mentor', async request => {
    const input = parse(mentorSchema, request.body)
    return generateCrossDomainMentorReply(input, config)
  })
  app.get('/api/product/cross-domain/state', async request => read(owner(request)))
  app.put('/api/product/cross-domain/state', async request => {
    const id = owner(request)
    const patch = parse(statePatch, request.body)
    const store = database()
    return store.transaction(() => {
      const prior = read(id)
      const state = { ...prior, ...patch,
        digestionByTrack: { ...prior.digestionByTrack, ...patch.digestionByTrack },
        detourByTrack: { ...prior.detourByTrack, ...patch.detourByTrack },
        spoilerUsedByTrack: { ...prior.spoilerUsedByTrack, ...patch.spoilerUsedByTrack },
        legalNotes: { ...prior.legalNotes, ...patch.legalNotes },
      }
      store.prepare('INSERT INTO progress VALUES (?, ?) ON CONFLICT(learner) DO UPDATE SET state = excluded.state').run(id, JSON.stringify(state))
      return state
    }).immediate()
  })
}
