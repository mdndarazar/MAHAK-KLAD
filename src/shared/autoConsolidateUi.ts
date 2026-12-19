/** UI-only identity helpers for the dismissible auto-consolidation notice. */
export interface AutoConsolidateNoticeState {
  lastAutoAt?: string | null
  lastAutoDays?: string[]
  lastAutoIncludesYesterday?: boolean
}

/**
 * Stable identity for one successful auto-consolidation event.
 * New runs update lastAutoAt; lastAutoDays is a fallback for older state records.
 */
export function autoConsolidateNoticeKey(state: AutoConsolidateNoticeState | null | undefined): string | null {
  if (!state?.lastAutoIncludesYesterday) return null
  const at = typeof state.lastAutoAt === 'string' ? state.lastAutoAt : ''
  const days = Array.isArray(state.lastAutoDays) ? state.lastAutoDays.join(',') : ''
  return `auto-yesterday:${at}:${days}`
}

/** Keep the message hidden only for the exact event the user dismissed. */
export function shouldShowAutoConsolidateNotice(
  state: AutoConsolidateNoticeState | null | undefined,
  dismissedKey: string | null | undefined
): boolean {
  const key = autoConsolidateNoticeKey(state)
  return key !== null && key !== dismissedKey
}
