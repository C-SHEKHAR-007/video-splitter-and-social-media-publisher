/** Inputs that take text: every key belongs to them. */
const TEXT_TYPES = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
])
/** Keys a checkbox, slider, colour picker or dropdown uses itself. */
const CONTROL_KEYS = new Set([
  ' ',
  'Enter',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/**
 * Whether a key press belongs to the focused field rather than to the app's shortcuts. A text field
 * takes every key; a checkbox, slider or dropdown only the keys it uses, so Ctrl+Z, Delete or S still
 * work right after ticking a box or picking a font.
 */
export function keyBelongsToField(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true
  if (target.tagName === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase()
    return TEXT_TYPES.has(type) || CONTROL_KEYS.has(key)
  }
  // Buttons stay with the app: Space plays rather than clicking the button last used (e.g. "Text").
  if (target.tagName === 'SELECT') return CONTROL_KEYS.has(key)
  return false
}
