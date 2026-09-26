import { useEffect, useMemo, useState } from 'react'
import { computeLayout, type Layout } from '@/layout/computeLayout'
import type { Project } from '@/models/project'
import { requestFonts } from '@/render/fonts'
import { loadAssets } from '@/render/images'
import type { RenderInput } from '@/render/overlayRenderer'
import type { TokenContext } from '@/render/tokens'
import { computeParts, includedCount, partIndexAt } from '@/services/parts'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'

/** The 1080×1920 layout that anchors, handles and the preview all share. */
export function useDesignLayout(): Layout | null {
  const source = useEditorStore((s) => s.project.source)
  const videoFrame = useEditorStore((s) => s.project.videoFrame)
  const safeArea = useEditorStore((s) => s.project.canvas.safeArea)
  return useMemo(
    () => computeLayout({ source, videoFrame, canvas: { safeArea } } as Project, 1080, 1920),
    [source, videoFrame, safeArea],
  )
}

/** Tokens for the part under the playhead; re-renders only when the playhead crosses a split. */
export function usePreviewTokens(): TokenContext {
  const name = useEditorStore((s) => s.project.name)
  const source = useEditorStore((s) => s.project.source)
  const splits = useEditorStore((s) => s.project.splits)
  const partMeta = useEditorStore((s) => s.project.partMeta)
  const index = usePlaybackStore((s) => partIndexAt(splits, s.currentFrame))
  return useMemo(() => {
    if (!source) return { part: 1, total: 1, name, start: 0, end: 0 }
    const parts = computeParts(splits, source.frameCount, source.fps, partMeta)
    const part = parts[Math.min(index, parts.length - 1)]!
    // An excluded part isn't exported; preview it as "0".
    return {
      part: part.exportNumber ?? 0,
      total: includedCount(parts),
      name,
      start: part.start,
      end: part.end,
    }
  }, [name, source, splits, partMeta, index])
}

function useImages(project: Project): Map<string, ImageBitmap> {
  const [images, setImages] = useState(() => new Map<string, ImageBitmap>())
  useEffect(() => {
    let live = true
    void loadAssets(project.assets).then((m) => live && setImages(m))
    return () => {
      live = false
    }
  }, [project.assets])
  return images
}

/** Bumps whenever a font file finishes loading, so canvases redraw with the real glyphs. */
function useFontsVersion(): number {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    document.fonts.addEventListener('loadingdone', bump)
    return () => document.fonts.removeEventListener('loadingdone', bump)
  }, [])
  return version
}

export function useRenderInput(): RenderInput & { fontsVersion: number } {
  const project = useEditorStore((s) => s.project)
  const designLayout = useDesignLayout()
  const tokens = usePreviewTokens()
  const images = useImages(project)
  const fontsVersion = useFontsVersion()

  useEffect(() => requestFonts(project, [tokens]), [project, tokens])

  return useMemo(
    () => ({ project, designLayout, images, tokens, scale: 1, fontsVersion }),
    [project, designLayout, images, tokens, fontsVersion],
  )
}
