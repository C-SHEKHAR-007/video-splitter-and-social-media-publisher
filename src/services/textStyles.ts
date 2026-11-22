import type { TextLayer } from '@/models/layer'
import { BUILT_IN_STYLES, FileSchema, lookOf, type TextStyle } from './textStyleLook'
import { platform } from '@/platform'
import { createId } from '@/utils/ids'

/*
 * Saved text styles (PLAN rev 22): a text layer's look (font, size, colour, outline, shadow, pill)
 * applied to other text layers in one click. Kept next to the templates in `text-styles.json`; sizes
 * are stored with the canvas height they were made on and scale to the canvas they are applied to.
 */

export const TEXT_STYLES_FILE = 'text-styles.json'

export { BUILT_IN_STYLES, lookOf, stylePatch, type TextLook, type TextStyle } from './textStyleLook'

async function readSaved(): Promise<TextStyle[]> {
  try {
    const path = await platform.appFilePath('templates', TEXT_STYLES_FILE)
    const r = FileSchema.safeParse(JSON.parse(await platform.readText(path)))
    return r.success ? r.data.styles : []
  } catch {
    return [] // none saved yet
  }
}

async function writeSaved(styles: TextStyle[]): Promise<void> {
  const path = await platform.appFilePath('templates', TEXT_STYLES_FILE)
  await platform.writeText(
    path,
    JSON.stringify(
      { styles: styles.map((s) => ({ id: s.id, name: s.name, canvasHeight: s.canvasHeight, look: s.look })) },
      null,
      1,
    ),
  )
}

/** Built-ins, then the saved ones by name. */
export async function listTextStyles(): Promise<TextStyle[]> {
  const saved = await readSaved()
  return [...BUILT_IN_STYLES, ...saved.sort((a, b) => a.name.localeCompare(b.name))]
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
  const style: TextStyle = {
    id: saved.find((s) => s.name.toLowerCase() === trimmed.toLowerCase())?.id ?? createId(),
    name: trimmed,
    canvasHeight,
    look: lookOf(layer),
  }
  await writeSaved([...saved.filter((s) => s.id !== style.id), style])
  return style
}

export async function deleteTextStyle(id: string): Promise<void> {
  await writeSaved((await readSaved()).filter((s) => s.id !== id))
}
