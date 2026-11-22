import type { Template } from '@/models/template'
import { platform } from '@/platform'
import { TEXT_STYLES_FILE } from '../textStyles'
import { BUILT_IN_TEMPLATES } from './builtins'
import { parseTemplate } from './templateData'

export { parseTemplate, templateFromProject } from './templateData'

const fileName = (t: Template) => `${t.id}.json`

/** Built-ins first, then the user's templates (newest first). Invalid files are skipped. */
export async function listTemplates(): Promise<Template[]> {
  // Text styles live in the same folder (textStyles.ts), not as a template.
  const entries = (await platform.listDir('templates').catch(() => [])).filter(
    (e) => e.name !== TEXT_STYLES_FILE,
  )
  const user = await Promise.all(
    entries.map(async (e) => {
      try {
        return parseTemplate(await platform.readText(e.path))
      } catch {
        return null
      }
    }),
  )
  return [...BUILT_IN_TEMPLATES, ...user.filter((t): t is Template => t !== null)]
}

export async function saveTemplate(template: Template): Promise<void> {
  const path = await platform.appFilePath('templates', fileName(template))
  await platform.writeText(path, JSON.stringify(template))
}

export async function deleteTemplate(template: Template): Promise<void> {
  if (template.builtIn) throw new Error('Built-in templates cannot be deleted')
  await platform.deleteAppFile('templates', fileName(template))
}
