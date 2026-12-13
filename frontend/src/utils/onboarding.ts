export interface LearningProgressSignals {
  digestionByTrack?: Record<string, number>
  runs: unknown[]
  verifiedRunes: string[]
  labStage: string
}

const COVER_SEEN_KEY = 'zhixing.cover.seen'
let memoryCoverSeen = false

/**
 * A learner who has already run code, lit a skill node, or moved past the intro
 * step is a returning user: send them straight to the lab instead of the cover.
 */
export function hasLearningProgress(signals: LearningProgressSignals): boolean {
  return Object.values(signals.digestionByTrack ?? {}).some(value => value > 0) || signals.runs.length > 0 || signals.verifiedRunes.length > 0 || signals.labStage !== 'intro'
}

export function hasSeenCover(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(COVER_SEEN_KEY) === '1'
    }
  } catch {
    return memoryCoverSeen
  }
  return memoryCoverSeen
}

export function markCoverSeen(): void {
  memoryCoverSeen = true
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(COVER_SEEN_KEY, '1')
    }
  } catch {
    // Fallback to in-memory flag in restricted / private browsing contexts.
  }
}
