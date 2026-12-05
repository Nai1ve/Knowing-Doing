import type Database from 'better-sqlite3'

export interface KnowledgeCardProblem {
  title: string
  symptom: string
  rootCause: string
}

/**
 * Authoritative knowledge card aligned with docs/v2/01-CONTRACTS.md §4.1.
 */
export interface KnowledgeCard {
  id: string
  bookId: string
  bookTitle: string
  chapterPath: string
  title: string
  summary: string
  keyConcepts: string[]
  prerequisites: string[]
  typicalProblems: KnowledgeCardProblem[]
  sourceAnchor: string
  tags: string[]
  domain?: string
}

export interface KnowledgeBook {
  id: string
  title: string
  domain: string
  author: string
  sourceType: string
  sourcePath: string
  version: string
  cardCount: number
  createdAt: string
  updatedAt: string
}

export interface KnowledgeCardSearchOptions {
  domain?: string
  tags?: string[]
  limit?: number
}

export interface KnowledgeCardSearchResult {
  card: KnowledgeCard
  score: number
  matchedTokens: string[]
}

export interface KnowledgeCardStats {
  totalBooks: number
  totalCards: number
  byDomain: Record<string, number>
}

interface KnowledgeCardRow {
  id: string
  book_id: string
  book_title: string
  domain: string
  chapter_path: string
  title: string
  summary: string
  key_concepts_json: string
  prerequisites_json: string
  typical_problems_json: string
  source_anchor: string
  tags_json: string
  search_text: string
}

interface KnowledgeBookRow {
  id: string
  title: string
  domain: string
  author: string
  source_type: string
  source_path: string
  version: string
  card_count: number
  created_at: string
  updated_at: string
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function rowToCard(row: KnowledgeCardRow): KnowledgeCard {
  return {
    id: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title,
    chapterPath: row.chapter_path,
    title: row.title,
    summary: row.summary,
    keyConcepts: parseJsonArray<string>(row.key_concepts_json),
    prerequisites: parseJsonArray<string>(row.prerequisites_json),
    typicalProblems: parseJsonArray<KnowledgeCardProblem>(row.typical_problems_json),
    sourceAnchor: row.source_anchor,
    tags: parseJsonArray<string>(row.tags_json),
    domain: row.domain,
  }
}

function rowToBook(row: KnowledgeBookRow): KnowledgeBook {
  return {
    id: row.id,
    title: row.title,
    domain: row.domain,
    author: row.author,
    sourceType: row.source_type,
    sourcePath: row.source_path,
    version: row.version,
    cardCount: row.card_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function buildKnowledgeCardSearchText(card: Pick<
  KnowledgeCard,
  'bookTitle' | 'domain' | 'chapterPath' | 'title' | 'summary' | 'keyConcepts' | 'prerequisites' | 'typicalProblems' | 'tags'
>): string {
  const parts: string[] = [
    card.domain ?? '',
    card.bookTitle,
    card.chapterPath,
    card.title,
    card.summary,
    ...card.keyConcepts,
    ...card.prerequisites,
    ...card.tags,
    ...card.typicalProblems.flatMap((problem) => [problem.title, problem.symptom, problem.rootCause]),
  ]
  return parts
    .map((item) => item.trim())
    .filter(Boolean)
    .join(' ')
}

function tokenizeQuery(query: string): string[] {
  const normalized = query
    .trim()
    .replace(/[，。、；：！？,.;:!?/\\()[\]{}"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
  if (!normalized) return []
  return [...new Set(normalized.split(' ').map((token) => token.trim()).filter(Boolean))]
}

function quoteFtsToken(token: string): string {
  return `"${token.replace(/"/g, '""')}"`
}

function escapeLike(token: string): string {
  return token.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function scoreCardMatch(
  card: KnowledgeCard,
  searchTextLower: string,
  tokens: string[],
  ftsRank: number,
): { score: number; matchedTokens: string[] } {
  const titleLower = card.title.toLowerCase()
  const conceptsLower = card.keyConcepts.join(' ').toLowerCase()
  const tagsLower = card.tags.join(' ').toLowerCase()
  const problemsLower = card.typicalProblems
    .map((p) => `${p.title} ${p.symptom} ${p.rootCause}`)
    .join(' ')
    .toLowerCase()

  const matchedTokens: string[] = []
  let score = 0

  // SQLite bm25() returns negative values where more negative = stronger match
  if (Number.isFinite(ftsRank) && ftsRank < 0) {
    score += Math.min(20, Math.abs(ftsRank))
  }

  for (const token of tokens) {
    const lower = token.toLowerCase()
    let hit = false
    if (titleLower.includes(lower)) {
      score += 12
      hit = true
    }
    if (conceptsLower.includes(lower)) {
      score += 8
      hit = true
    }
    if (tagsLower.includes(lower)) {
      score += 6
      hit = true
    }
    if (problemsLower.includes(lower)) {
      score += 6
      hit = true
    }
    if (!hit && searchTextLower.includes(lower)) {
      score += 3
      hit = true
    }
    if (hit) matchedTokens.push(token)
  }

  // Reward covering a higher proportion of query tokens
  if (tokens.length > 0 && matchedTokens.length > 0) {
    score += (matchedTokens.length / tokens.length) * 15
  }

  return { score: Number(score.toFixed(4)), matchedTokens }
}

function matchesTagFilter(card: KnowledgeCard, requiredTags: string[] | undefined): boolean {
  if (!requiredTags || requiredTags.length === 0) return true
  const cardTags = new Set(card.tags.map((tag) => tag.toLowerCase()))
  return requiredTags.every((tag) => cardTags.has(tag.toLowerCase()))
}

/**
 * Read-only repository over `knowledge_books`, `knowledge_cards`, and `knowledge_cards_fts`.
 * Designed for M1 Planning Agent (and read-only lookups in M2/M4) without touching product-repository.ts.
 */
export class KnowledgeCardRepository {
  constructor(private readonly db: Database.Database) {}

  getById(id: string): KnowledgeCard | null {
    const row = this.db
      .prepare('SELECT * FROM knowledge_cards WHERE id = ?')
      .get(id) as KnowledgeCardRow | undefined
    return row ? rowToCard(row) : null
  }

  getByIds(ids: string[]): KnowledgeCard[] {
    const unique = [...new Set(ids.filter(Boolean))]
    if (unique.length === 0) return []
    const placeholders = unique.map(() => '?').join(', ')
    const rows = this.db
      .prepare(`SELECT * FROM knowledge_cards WHERE id IN (${placeholders})`)
      .all(...unique) as KnowledgeCardRow[]
    const byId = new Map(rows.map((row) => [row.id, rowToCard(row)]))
    return unique.map((id) => byId.get(id)).filter((card): card is KnowledgeCard => Boolean(card))
  }

  listBooks(domain?: string): KnowledgeBook[] {
    const rows = domain
      ? (this.db
          .prepare('SELECT * FROM knowledge_books WHERE LOWER(domain) = LOWER(?) ORDER BY title ASC')
          .all(domain) as KnowledgeBookRow[])
      : (this.db.prepare('SELECT * FROM knowledge_books ORDER BY domain ASC, title ASC').all() as KnowledgeBookRow[])
    return rows.map(rowToBook)
  }

  listByDomain(domain: string, limit = 50): KnowledgeCard[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const rows = this.db
      .prepare('SELECT * FROM knowledge_cards WHERE LOWER(domain) = LOWER(?) ORDER BY book_id ASC, chapter_path ASC, id ASC LIMIT ?')
      .all(domain, safeLimit) as KnowledgeCardRow[]
    return rows.map(rowToCard)
  }

  listByBook(bookId: string, limit = 200): KnowledgeCard[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    const rows = this.db
      .prepare('SELECT * FROM knowledge_cards WHERE book_id = ? ORDER BY chapter_path ASC, id ASC LIMIT ?')
      .all(bookId, safeLimit) as KnowledgeCardRow[]
    return rows.map(rowToCard)
  }

  /**
   * Hybrid FTS5 trigram search with short-token (<3 chars) support so mixed Chinese/English
   * queries like "MySQL 慢查询 索引" return accurate ranked results within milliseconds.
   */
  search(query: string, options: KnowledgeCardSearchOptions = {}): KnowledgeCardSearchResult[] {
    const tokens = tokenizeQuery(query)
    const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)))
    const domain = options.domain?.trim() || undefined

    if (tokens.length === 0) {
      const cards = domain
        ? this.listByDomain(domain, limit)
        : (this.db.prepare('SELECT * FROM knowledge_cards ORDER BY domain ASC, chapter_path ASC LIMIT ?').all(limit) as KnowledgeCardRow[]).map(rowToCard)
      return cards
        .filter((card) => matchesTagFilter(card, options.tags))
        .slice(0, limit)
        .map((card) => ({ card, score: 0, matchedTokens: [] }))
    }

    const trigramTokens = tokens.filter((token) => [...token].length >= 3)
    const candidateLimit = Math.min(200, Math.max(limit * 6, 40))

    let rows: Array<KnowledgeCardRow & { fts_rank?: number }> = []

    if (trigramTokens.length > 0) {
      const ftsMatchExpr = trigramTokens.map(quoteFtsToken).join(' OR ')
      const sql = domain
        ? `
          SELECT kc.*, bm25(knowledge_cards_fts, 4.0, 2.0, 1.5, 1.0) AS fts_rank
          FROM knowledge_cards_fts
          INNER JOIN knowledge_cards kc ON kc.rowid = knowledge_cards_fts.rowid
          WHERE knowledge_cards_fts MATCH ? AND LOWER(kc.domain) = LOWER(?)
          ORDER BY fts_rank ASC
          LIMIT ?
        `
        : `
          SELECT kc.*, bm25(knowledge_cards_fts, 4.0, 2.0, 1.5, 1.0) AS fts_rank
          FROM knowledge_cards_fts
          INNER JOIN knowledge_cards kc ON kc.rowid = knowledge_cards_fts.rowid
          WHERE knowledge_cards_fts MATCH ?
          ORDER BY fts_rank ASC
          LIMIT ?
        `
      rows = domain
        ? (this.db.prepare(sql).all(ftsMatchExpr, domain, candidateLimit) as Array<KnowledgeCardRow & { fts_rank?: number }>)
        : (this.db.prepare(sql).all(ftsMatchExpr, candidateLimit) as Array<KnowledgeCardRow & { fts_rank?: number }>)
    }

    // Fallback when query only contains 1-2 char terms (e.g. "索引", "锁", "ss", "GC")
    // or when FTS5 trigram returned nothing.
    if (rows.length === 0) {
      const likeClauses = tokens.map(() => "LOWER(search_text) LIKE LOWER(?) ESCAPE '\\'").join(' OR ')
      const params: unknown[] = tokens.map((token) => `%${escapeLike(token)}%`)
      const sql = domain
        ? `SELECT *, 0 AS fts_rank FROM knowledge_cards WHERE LOWER(domain) = LOWER(?) AND (${likeClauses}) LIMIT ?`
        : `SELECT *, 0 AS fts_rank FROM knowledge_cards WHERE (${likeClauses}) LIMIT ?`
      if (domain) params.unshift(domain)
      params.push(candidateLimit)
      rows = this.db.prepare(sql).all(...params) as Array<KnowledgeCardRow & { fts_rank?: number }>
    }

    const scored: KnowledgeCardSearchResult[] = []
    for (const row of rows) {
      const card = rowToCard(row)
      if (!matchesTagFilter(card, options.tags)) continue
      const { score, matchedTokens } = scoreCardMatch(
        card,
        row.search_text.toLowerCase(),
        tokens,
        typeof row.fts_rank === 'number' ? row.fts_rank : 0,
      )
      if (matchedTokens.length === 0) continue
      scored.push({ card, score, matchedTokens })
    }

    scored.sort((a, b) => {
      if (b.matchedTokens.length !== a.matchedTokens.length) {
        return b.matchedTokens.length - a.matchedTokens.length
      }
      if (b.score !== a.score) return b.score - a.score
      return a.card.id.localeCompare(b.card.id)
    })

    return scored.slice(0, limit)
  }

  /**
   * Resolves direct and transitive prerequisite cards in topological order (earliest prerequisite first).
   * Supports prerequisites referenced either by exact card id or by exact card title.
   */
  resolvePrerequisites(cardId: string, maxDepth = 4): KnowledgeCard[] {
    const root = this.getById(cardId)
    if (!root) return []

    const visited = new Set<string>([root.id])
    const resolved: KnowledgeCard[] = []

    const lookupByIdOrTitle = (ref: string): KnowledgeCard | null => {
      const byId = this.getById(ref)
      if (byId) return byId
      const byTitle = this.db
        .prepare('SELECT * FROM knowledge_cards WHERE title = ? LIMIT 1')
        .get(ref) as KnowledgeCardRow | undefined
      return byTitle ? rowToCard(byTitle) : null
    }

    const dfs = (card: KnowledgeCard, depth: number) => {
      if (depth >= maxDepth) return
      for (const prereqRef of card.prerequisites) {
        const prereq = lookupByIdOrTitle(prereqRef)
        if (!prereq || visited.has(prereq.id)) continue
        visited.add(prereq.id)
        dfs(prereq, depth + 1)
        resolved.push(prereq)
      }
    }

    dfs(root, 0)
    return resolved
  }

  stats(): KnowledgeCardStats {
    const bookRow = this.db.prepare('SELECT COUNT(*) AS count FROM knowledge_books').get() as { count: number }
    const cardRow = this.db.prepare('SELECT COUNT(*) AS count FROM knowledge_cards').get() as { count: number }
    const domainRows = this.db
      .prepare('SELECT domain, COUNT(*) AS count FROM knowledge_cards GROUP BY domain ORDER BY domain ASC')
      .all() as Array<{ domain: string; count: number }>

    const byDomain: Record<string, number> = {}
    for (const row of domainRows) {
      byDomain[row.domain] = row.count
    }

    return {
      totalBooks: bookRow.count,
      totalCards: cardRow.count,
      byDomain,
    }
  }
}
