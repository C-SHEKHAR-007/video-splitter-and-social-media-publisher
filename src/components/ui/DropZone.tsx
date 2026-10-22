import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { createImageLayer } from '@/models/layerFactory'
import { platform } from '@/platform'
import { fileToAsset } from '@/services/importImage'
import { importVideo } from '@/services/importVideo'
import { openProject } from '@/services/project/projectActions'
import { useEditorStore } from '@/store/editorStore'
import { usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'

/** Drop a video (import / replace), a .reelproj (open) or an image (add as a layer) anywhere on the window. */
export function DropZone() {
  const [over, setOver] = useState(false)

  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setOver(true)
    }
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDrop = async (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      const file = e.dataTransfer?.files[0]
      if (!file) return
      const notify = useUiStore.getState().notify
      try {
        const dropped = await platform.dropFile(file)
        // Videos, projects and images all go to the editor: show it if Publish was open.
        if (dropped.kind !== 'other') usePublishStore.getState().setMode('studio')
        if (dropped.kind === 'video') {
          const error = await importVideo(dropped.path)
          if (error) notify(error, 'warn')
        } else if (dropped.kind === 'project') {
          await openProject(dropped.path)
        } else if (dropped.kind === 'image') {
          const { asset, warning } = await fileToAsset(file)
          const editor = useEditorStore.getState()
          const layer = createImageLayer(asset, editor.project.canvas)
          editor.addLayer(layer, asset)
          useUiStore.getState().select({ kind: 'layer', id: layer.id })
          if (warning) notify(warning, 'warn')
        } else {
          notify(
            `Reel Studio can't open ${file.name}. Drop a video, a .reelproj project or an image.`,
            'warn',
          )
        }
      } catch (err) {
        notify(
          err instanceof Error
            ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
            : String(err),
          'warn',
        )
      }
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  if (!over) return null
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-app/80 p-10"
      data-testid="drop-zone"
    >
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-accent text-fg">
        <Download size={36} className="text-accent" />
        <p className="text-[17px] font-semibold">Drop to open</p>
        <p className="text-muted">A video to split, a .reelproj project, or an image to add as a layer</p>
      </div>
    </div>
  )
}
