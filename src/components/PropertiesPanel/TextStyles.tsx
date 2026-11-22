import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { TextLayer } from '@/models/layer'
import {
  deleteTextStyle,
  listTextStyles,
  saveTextStyle,
  stylePatch,
  type TextStyle,
} from '@/services/textStyles'
import { useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'

/**
 * Saved text styles (PLAN rev 22): click one to give the selected text layer(s) its look (one undo
 * step); save the look of a layer under a name. Built-in ones can't be deleted.
 */
export function TextStylePicker({ layers }: { layers: TextLayer[] }) {
  const [styles, setStyles] = useState<TextStyle[]>([])
  const [naming, setNaming] = useState<string | null>(null)
  const canvasHeight = useEditorStore((s) => s.project.canvas.height)
  const notify = useUiStore((s) => s.notify)

  useEffect(() => {
    let live = true
    void listTextStyles().then((s) => live && setStyles(s))
    return () => {
      live = false
    }
  }, [])

  const apply = (style: TextStyle) => {
    const { updateLayer } = useEditorStore.getState()
    const patch = stylePatch(style, canvasHeight)
    beginTransaction()
    for (const l of layers) updateLayer(l.id, patch)
    commitTransaction()
  }

  const save = async () => {
    const layer = layers[0]
    if (!layer || naming === null) return
    try {
      const style = await saveTextStyle(naming, layer, canvasHeight)
      setStyles(await listTextStyles())
      setNaming(null)
      notify(`Saved the style “${style.name}”`)
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'warn')
    }
  }

  return (
    <div data-testid="text-styles">
      <div className="flex flex-wrap gap-1">
        {styles.map((s) => (
          <span
            key={s.id}
            className="group inline-flex h-7 items-center rounded-md border border-line bg-raised/60 text-[12px] hover:border-faint"
          >
            <button
              type="button"
              data-testid="text-style"
              title={`Apply “${s.name}”`}
              className="h-full px-2 text-fg"
              onClick={() => apply(s)}
            >
              {s.name}
            </button>
            {!s.builtIn && (
              <button
                type="button"
                aria-label={`Delete the style ${s.name}`}
                className="mr-1 hidden rounded p-0.5 text-faint hover:text-danger group-hover:block"
                onClick={() =>
                  void deleteTextStyle(s.id)
                    .then(listTextStyles)
                    .then(setStyles)
                    .catch((err: unknown) => notify(String(err), 'warn'))
                }
              >
                <X size={12} />
              </button>
            )}
          </span>
        ))}
      </div>
      {layers.length === 1 &&
        (naming === null ? (
          <button
            type="button"
            data-testid="text-style-save"
            className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-accent-fg hover:underline"
            onClick={() => setNaming('')}
          >
            <Plus size={12} /> Save this look as a style…
          </button>
        ) : (
          <form
            className="mt-1.5 flex gap-1"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <input
              autoFocus
              data-testid="text-style-name"
              aria-label="Style name"
              placeholder="e.g. NEW EPISODE pill"
              value={naming}
              maxLength={60}
              onChange={(e) => setNaming(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
              className="h-7 min-w-0 flex-1 rounded-md border border-line bg-app px-2 text-[12px] text-fg"
            />
            <button
              type="submit"
              data-testid="text-style-confirm"
              disabled={!naming.trim()}
              className="h-7 rounded-md bg-accent px-2 text-[12px] text-white disabled:opacity-40"
            >
              Save
            </button>
          </form>
        ))}
    </div>
  )
}
