import type { Project } from '@/models/project'
import { cssFont } from './fontCatalog'
import { resolveTokens, type TokenContext } from './tokens'

function loads(project: Project, contexts: TokenContext[]): Promise<FontFace[]>[] {
  return project.layers.flatMap((layer) =>
    layer.type === 'text' && layer.visible
      ? contexts.map((ctx) => document.fonts.load(cssFont(layer, 32), resolveTokens(layer.text, ctx) || ' '))
      : [],
  )
}

/** Starts loading the font files the project needs; the preview redraws when they arrive. */
export function requestFonts(project: Project, contexts: TokenContext[]): void {
  for (const p of loads(project, contexts)) p.catch(() => {})
}

/** Resolves once every font needed for these token contexts is loaded (PLAN §6). Export waits on this. */
export async function ensureFonts(project: Project, contexts: TokenContext[]): Promise<void> {
  await Promise.all(loads(project, contexts))
  await document.fonts.ready
}
