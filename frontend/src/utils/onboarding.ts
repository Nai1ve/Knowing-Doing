export interface LearningProgressSignals {
  runs: unknown[]
  verifiedRunes: string[]
  labStage: string
}

/**
 * A learner who has already run code, lit a skill node, or moved past the intro
 * step is a returning user: send them straight to the lab instead of the cover.
 */
export function hasLearningProgress(signals: LearningProgressSignals): boolean {
  return signals.runs.length > 0 || signals.verifiedRunes.length > 0 || signals.labStage !== 'intro'
}
