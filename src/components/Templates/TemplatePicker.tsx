import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { computeLayout } from '@/layout/computeLayout'
import { fitVideo, withAspect } from '@/layout/videoFit'
import { presetSize } from '@/models/canvasPresets'
import type { Project } from '@/models/project'
import type { Template } from '@/models/template'
import { requestFonts } from '@/render/fonts'
import { loadAssets } from '@/render/images'
import { drawBackground, drawLayers } from '@/render/overlayRenderer'
import {
  deleteTemplate,
  listTemplates,
  saveTemplate,
  templateFromProject,
} from '@/services/templates/templates'
import { askConfirm } from '@/store/confirmStore'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { useEscape } from '@/hooks/useEscape'

/** Previews fit a 176 × 310 box whatever the template's canvas shape. */
const BOX = { width: 176, height: 310 }

/** The template applied to the current video (or a 16:9 placeholder), drawn by the real renderer. */
function TemplatePreview({ template }: { template: Template }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useEditorStore((s) => s.project)
  const [fontsVersion, setFontsVersion] = useState(0)

  useEffect(() => {
    const bump = () => setFontsVersion((v) => v + 1)
    document.fonts.addEventListener('loadingdone', bump)
    return () => document.fonts.removeEventListener('loadingdone', bump)
  }, [])

  const source = current.source ?? { width: 1920, height: 1080 }
  const size = presetSize(template.canvas.preset, source, template.canvas)
  const scale = Math.min(BOX.width / size.width, BOX.height / size.height)

  useLayoutEffect(() => {
    const project: Project = {
      ...current,
      source:
        current.source ??
        ({ ...source, path: '', duration: 1, fps: { num: 30, den: 1 }, frameCount: 30 } as Project['source']),
      canvas: { ...template.canvas, ...size },
      videoFrame: template.videoFrame
        ? withAspect(template.videoFrame, source)
        : fitVideo(source, size, 'fit'),
      layers: template.layers,
      assets: template.assets,
    }
    const tokens = {
      part: 1,
      total: 10,
      name: current.name === 'Untitled' ? 'My Series' : current.name,
      start: 0,
      end: 90,
    }
    requestFonts(project, [tokens])
    let live = true
    void loadAssets(template.assets).then((images) => {
      const ctx = ref.current?.getContext('2d')
      if (!live || !ctx) return
      const designLayout = computeLayout(project, size.width, size.height)
      const input = { project, designLayout, images, tokens, scale }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
      drawBackground(ctx, input)
      if (designLayout) {
        const v = designLayout.video
        ctx.fillStyle = '#3a3f4b'
        ctx.fillRect(v.x * scale, v.y * scale, v.width * scale, v.height * scale)
      }
      drawLayers(ctx, input)
    })
    return () => {
      live = false
    }
  }, [template, current, fontsVersion, size.width, size.height, scale]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <canvas
      ref={ref}
      width={Math.round(size.width * scale)}
      height={Math.round(size.height * scale)}
      className="rounded border border-line"
      data-testid="template-preview"
    />
  )
}

export function TemplatePicker({ onClose }: { onClose: () => void }) {
  const project = useEditorStore((s) => s.project)
  const applyTemplate = useEditorStore((s) => s.applyTemplate)
  const notify = useUiStore((s) => s.notify)
  const select = useUiStore((s) => s.select)
  useEscape(onClose)
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [name, setName] = useState('')
  const refresh = () => void listTemplates().then(setTemplates)

  useEffect(refresh, [])

  const apply = async (t: Template) => {
    if (project.layers.length > 0) {
      const ok = await askConfirm({
        title: `Apply “${t.name}”?`,
        message: 'This replaces the current layers, background and video position. You can undo it.',
        confirmLabel: 'Apply',
      })
      if (!ok) return
    }
    applyTemplate(t)
    select({ kind: 'none' })
    notify(`Applied the “${t.name}” template`)
    onClose()
  }

  const save = async () => {
    const template = templateFromProject(project, name)
    await saveTemplate(template)
    setName('')
    notify(`Saved template “${template.name}”`)
    refresh()
  }

  const remove = async (t: Template) => {
    const ok = await askConfirm({
      title: `Delete “${t.name}”?`,
      message: 'This removes the template file.',
      confirmLabel: 'Delete',
      tone: 'danger',
    })
    if (!ok) return
    await deleteTemplate(t)
    refresh()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-scrim/60 p-8 backdrop-blur-sm"
      data-testid="template-picker"
      role="dialog"
      aria-modal="true"
      aria-label="Templates"
    >
      <div className="flex max-h-full w-full max-w-[920px] animate-dialog-in flex-col rounded-xl border border-line/80 bg-panel shadow-2xl shadow-shade/60">
        <header className="flex items-center border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold">Templates</h2>
          <span className="ml-3 text-faint">Previewed with your video's shape and “Part 1/10”.</span>
          <button
            type="button"
            aria-label="Close templates"
            className="ml-auto text-muted hover:text-fg"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {templates === null ? (
            <p className="text-muted">Loading…</p>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4">
              {templates.map((t) => (
                <li
                  key={t.id}
                  data-testid="template-card"
                  data-name={t.name}
                  className="flex flex-col items-center gap-2"
                >
                  <button
                    type="button"
                    title={`Apply ${t.name}`}
                    onClick={() => void apply(t)}
                    className="rounded-md p-1 hover:bg-raised"
                  >
                    <TemplatePreview template={t} />
                  </button>
                  <div className="flex w-full items-center justify-center gap-2">
                    <span className="truncate font-medium">{t.name}</span>
                    {t.builtIn ? (
                      <span className="rounded bg-raised px-1.5 text-[10px] uppercase text-faint">
                        built-in
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete ${t.name}`}
                        className="text-muted hover:text-danger"
                        onClick={() => void remove(t)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <span className="text-muted">Save the current design as a template:</span>
          <input
            data-testid="template-name"
            value={name}
            placeholder="Template name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() && void save()}
            className="h-8 w-56 rounded-md border border-line bg-app px-2 focus:border-faint focus:outline-none"
          />
          <button
            type="button"
            data-testid="template-save"
            disabled={!name.trim() || project.layers.length === 0}
            onClick={() => void save()}
            className="bg-brand-gradient h-8 rounded-md px-3 font-medium text-white disabled:opacity-40"
          >
            Save template
          </button>
        </footer>
      </div>
    </div>
  )
}
