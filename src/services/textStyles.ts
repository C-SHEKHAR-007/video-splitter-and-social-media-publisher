import type { TextLayer } from '@/models/layer'
import { BUILT_IN_STYLES, lookOf, MAX_SAVED_STYLES, StyleSchema, type TextStyle } from './textStyleLook'
import { platform } from '@/platform'
import { createId } from '@/utils/ids'

/*
 * Saved text styles (PLAN rev 22): a text layer's look (font, size, colour, outline, shadow, pill)
 * applied to other text layers in one click. Kept next to the templates in `text-styles.json`; sizes
 * are stored with the canvas height they were made on and scale to the canvas they are applied to.
 */

export const TEXT_STYLES_FILE = 'text-styles.json'

export { BUILT_IN_STYLES, lookOf, stylePatch, type TextLook, type TextStyle } from './textStyleLook'

interface Saved {
  styles: TextStyle[]
  /** Entries this version can't read: kept as they are, never dropped by a save. */
  unread: unknown[]
}

async function readSaved(): Promise<Saved> {
  let text: string
  try {
    const path = await platform.appFilePath('templates', TEXT_STYLES_FILE)
    text = await platform.readText(path)
  } catch {
    return { styles: [], unread: [] } // none saved yet
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error(
      'The saved text styles file is damaged; nothing was changed. Fix or delete text-styles.json.',
    )
  }
  const list = Array.isArray((raw as { styles?: unknown } | null)?.styles)
    ? (raw as { styles: unknown[] }).styles
    : []
  const styles: TextStyle[] = []
  const unread: unknown[] = []
  for (const entry of list) {
    const r = StyleSchema.safeParse(entry)
    if (r.success) styles.push(r.data)
    else unread.push(entry)
  }
  return { styles, unread }
}

async function writeSaved(saved: Saved): Promise<void> {
  const path = await platform.appFilePath('templates', TEXT_STYLES_FILE)
  const styles = saved.styles.map((s) => ({
    id: s.id,
    name: s.name,
    canvasHeight: s.canvasHeight,
    look: s.look,
  }))
  await platform.writeText(path, JSON.stringify({ styles: [...styles, ...saved.unread] }, null, 1))
}

/** Built-ins, then the saved ones by name. */
export async function listTextStyles(): Promise<TextStyle[]> {
  const saved = await readSaved().catch(() => ({ styles: [], unread: [] }))
  return [...BUILT_IN_STYLES, ...saved.styles.sort((a, b) => a.name.localeCompare(b.name))]
}

/** Saves a layer's look under a name (a saved style with that name is replaced). */
export async function saveTextStyle(
  name: string,
  layer: TextLayer,
  canvasHeight: number,
): Promise<TextStyle> {
  const trimmed = name.trim().slice(0, 60)
  if (!trimmed) throw new Error('Give the style a name')
  const saved = await readSaved()
  const existing = saved.styles.find((s) => s.name.toLowerCase() === trimmed.toLowerCase())
  if (!existing && saved.styles.length >= MAX_SAVED_STYLES)
    throw new Error(`There are ${MAX_SAVED_STYLES} saved styles already; delete one first.`)
  const style: TextStyle = {
    id: existing?.id ?? createId(),
    name: trimmed,
    canvasHeight,
    look: lookOf(layer),
  }
  await writeSaved({ ...saved, styles: [...saved.styles.filter((s) => s.id !== style.id), style] })
  return style
}

export async function deleteTextStyle(id: string): Promise<void> {
  const saved = await readSaved()
  await writeSaved({ ...saved, styles: saved.styles.filter((s) => s.id !== id) })
}
