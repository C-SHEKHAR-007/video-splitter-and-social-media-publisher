/** The computer's timezone (the window shows times in it), or null when it can't be told. */
export function systemTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}
