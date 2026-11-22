import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { centerRect } from '@/layout/videoFit'
import { CANVAS_PRESETS } from '@/models/canvasPresets'
import type { Background } from '@/models/project'
import { fileToAsset, pickImageFile } from '@/services/importImage'
import { useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'
import { ColorInput, NumberInput, Row, Segmented, Select, Slider, Toggle } from '../ui/controls'

const MAX_VIDEO_SIDE = 16384

export function CanvasProps() {
  const canvas = useEditorStore((s) => s.project.canvas)
  const source = useEditorStore((s) => s.project.source)
  const setCanvasSize = useEditorStore((s) => s.setCanvasSize)
  const [w, setW] = useState(String(canvas.width))
  const [h, setH] = useState(String(canvas.height))
  const [shown, setShown] = useState({ width: canvas.width, height: canvas.height })
  // Keep the custom fields in step when the size changes elsewhere (presets, templates, undo).
  if (shown.width !== canvas.width || shown.height !== canvas.height) {
    setShown({ width: canvas.width, height: canvas.height })
    setW(String(canvas.width))
    setH(String(canvas.height))
  }
  const applyCustom = () => {
    const width = Number(w)
    const height = Number(h)
    // Only a real change: focusing and leaving a field must not reset the video or add an undo step.
    if (width > 0 && height > 0 && (width !== canvas.width || height !== canvas.height)) {
      setCanvasSize('custom', { width, height })
    } else {
      setW(String(canvas.width))
      setH(String(canvas.height))
    }
  }

  return (
    <PanelSection title="Canvas">
      <div className="mb-2 grid grid-cols-5 gap-1" data-testid="canvas-presets">
        {CANVAS_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={`canvas-${p.id}`}
            aria-pressed={canvas.preset === p.id}
            title={
              p.size
                ? `${p.size.width} × ${p.size.height}`
                : source
                  ? `The video's size (${source.width} × ${source.height})`
                  : "The video's size"
            }
            className={`h-7 rounded-md border text-[12px] ${canvas.preset === p.id ? 'border-accent bg-accent-soft text-fg' : 'border-line bg-raised text-muted hover:text-fg'}`}
            onClick={() => setCanvasSize(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        data-testid="preset-fb-ig-reel"
        title="9:16 at 1080 × 1920, safe area shown, parts at most 90 s (Instagram’s Reel limit)"
        className="mb-2 h-7 w-full rounded-md border border-line bg-raised text-[12px] text-muted hover:text-fg"
        onClick={() => {
          // Grouped: one undo step for the whole preset.
          beginTransaction()
          setCanvasSize('9:16')
          useEditorStore.getState().setExportSettings({ maxPartSeconds: 90 })
          // The project's own guide (shown on the stage, checked before export).
          useEditorStore.getState().setSafeAreaEnabled(true)
          commitTransaction()
        }}
      >
        Facebook + Instagram Reel
      </button>
      <Row label="Size">
        <input
          aria-label="Canvas width"
          data-testid="canvas-width"
          className="h-7 w-full min-w-0 rounded-md border border-line bg-app px-2 font-mono text-[12px] focus:border-faint focus:outline-none"
          value={w}
          onChange={(e) => setW(e.target.value.replace(/\D/g, ''))}
          onBlur={applyCustom}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span className="text-faint">×</span>
        <input
          aria-label="Canvas height"
          data-testid="canvas-height"
          className="h-7 w-full min-w-0 rounded-md border border-line bg-app px-2 font-mono text-[12px] focus:border-faint focus:outline-none"
          value={h}
          onChange={(e) => setH(e.target.value.replace(/\D/g, ''))}
          onBlur={applyCustom}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <p className="text-[11px] text-faint">
        Every part is exported at this size. Changing it re-fits the video.
      </p>
    </PanelSection>
  )
}

export function VideoProps() {
  const vf = useEditorStore((s) => s.project.videoFrame)
  const source = useEditorStore((s) => s.project.source)
  const canvas = useEditorStore((s) => s.project.canvas)
  const setVideoFrame = useEditorStore((s) => s.setVideoFrame)
  const fitVideoFrame = useEditorStore((s) => s.fitVideoFrame)
  if (!source) return null
  const aspect = source.height / source.width
  const zoom = Math.round((vf.width / source.width) * 100)

  return (
    <PanelSection title="Video">
      <p className="mb-2 text-faint">Drag the video on the canvas to move it; drag a corner to resize.</p>
      <Row label="Position">
        <NumberInput
          label="X"
          testId="video-x"
          value={vf.x}
          onChange={(x) => setVideoFrame({ x: Math.round(x) })}
        />
        <NumberInput
          label="Y"
          testId="video-y"
          value={vf.y}
          onChange={(y) => setVideoFrame({ y: Math.round(y) })}
        />
      </Row>
      <Row label="Size">
        <NumberInput
          label="W"
          testId="video-w"
          value={vf.width}
          min={32}
          // Keeps the scaled video within what the encoder can handle (both sides ≤ 4× an 8K frame).
          max={Math.floor(MAX_VIDEO_SIDE / Math.max(1, aspect))}
          onChange={(width) => {
            // Resize around the centre, keeping the video's aspect ratio.
            const w2 = Math.round(width)
            const h2 = Math.round(w2 * aspect)
            setVideoFrame({
              x: Math.round(vf.x + (vf.width - w2) / 2),
              y: Math.round(vf.y + (vf.height - h2) / 2),
              width: w2,
              height: h2,
            })
          }}
        />
        <span className="w-16 shrink-0 text-right font-mono text-[11px] text-faint" data-testid="video-h">
          H {vf.height}
        </span>
      </Row>
      <p className="mb-2 font-mono text-[11px] text-faint">
        {zoom}% of the video&apos;s pixels · canvas {canvas.width} × {canvas.height}
      </p>
      <div className="grid grid-cols-4 gap-1">
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          data-testid="video-fit"
          title="Whole video visible"
          onClick={() => fitVideoFrame('fit')}
        >
          Fit
        </Button>
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          data-testid="video-fill"
          title="Cover the canvas (crops edges)"
          onClick={() => fitVideoFrame('fill')}
        >
          Fill
        </Button>
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          data-testid="video-actual"
          title="One video pixel per canvas pixel"
          onClick={() => fitVideoFrame('actual')}
        >
          1:1
        </Button>
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          data-testid="video-center"
          title="Centre on the canvas"
          onClick={() => setVideoFrame(centerRect(vf, canvas))}
        >
          Centre
        </Button>
      </div>
    </PanelSection>
  )
}

export function BackgroundProps() {
  const bg = useEditorStore((s) => s.project.canvas.background)
  const setBackground = useEditorStore((s) => s.setBackground)
  const assets = useEditorStore((s) => s.project.assets)

  const switchTo = async (type: Background['type']) => {
    if (type === bg.type) return
    if (type === 'color') setBackground({ type: 'color', color: '#101014' })
    else if (type === 'gradient')
      setBackground({ type: 'gradient', from: '#1B1035', to: '#0B0B10', angle: 180 })
    else await pickBackgroundImage()
  }

  const pickBackgroundImage = async () => {
    const file = await pickImageFile()
    if (!file) return
    try {
      const { asset, warning } = await fileToAsset(file)
      setBackground({ type: 'image', assetId: asset.id, fit: 'cover' }, asset)
      if (warning) useUiStore.getState().notify(warning, 'warn')
    } catch (err) {
      useUiStore.getState().notify(err instanceof Error ? err.message : String(err), 'warn')
    }
  }

  return (
    <PanelSection title="Background">
      <Row label="Type">
        <Segmented
          value={bg.type}
          onChange={(t) => void switchTo(t)}
          options={[
            { value: 'color', label: 'Colour' },
            { value: 'gradient', label: 'Gradient' },
            { value: 'image', label: 'Image' },
          ]}
        />
      </Row>
      {bg.type === 'color' && (
        <Row label="Colour">
          <ColorInput
            testId="bg-color"
            value={bg.color}
            onChange={(color) => setBackground({ ...bg, color })}
          />
        </Row>
      )}
      {bg.type === 'gradient' && (
        <>
          <Row label="From">
            <ColorInput value={bg.from} onChange={(from) => setBackground({ ...bg, from })} />
          </Row>
          <Row label="To">
            <ColorInput value={bg.to} onChange={(to) => setBackground({ ...bg, to })} />
          </Row>
          <Row label="Angle">
            <Slider
              min={0}
              max={360}
              value={bg.angle}
              onChange={(angle) => setBackground({ ...bg, angle })}
            />
            <span className="w-9 text-right font-mono text-[11px] text-muted">{bg.angle}°</span>
          </Row>
        </>
      )}
      {bg.type === 'image' && (
        <>
          <p className="mb-2 truncate text-faint">{assets[bg.assetId]?.name ?? 'Missing image'}</p>
          <Row label="Fit">
            <Segmented
              value={bg.fit}
              onChange={(fit) => setBackground({ ...bg, fit })}
              options={[
                { value: 'cover', label: 'Cover' },
                { value: 'contain', label: 'Contain' },
              ]}
            />
          </Row>
          <Button className="w-full justify-center" onClick={pickBackgroundImage}>
            Choose image…
          </Button>
        </>
      )}
    </PanelSection>
  )
}

/** Safe areas as parts of the canvas, so they fit any canvas size (PLAN rev 22). */
const SAFE_PRESETS = {
  default: {
    label: 'Reel Studio default',
    insets: { top: 160 / 1920, bottom: 420 / 1920, left: 40 / 1080, right: 160 / 1080 },
  },
  meta: {
    label: 'Meta Reels guide (most cautious)',
    // Meta: keep 14% of the top, 35% of the bottom and 6% of each side free of text.
    insets: { top: 0.14, bottom: 0.35, left: 0.06, right: 0.06 },
  },
} as const
type SafePreset = keyof typeof SAFE_PRESETS

export function SafeAreaProps() {
  const safe = useEditorStore((s) => s.project.canvas.safeArea)
  const canvasW = useEditorStore((s) => s.project.canvas.width)
  const canvasH = useEditorStore((s) => s.project.canvas.height)
  const insetsFor = (p: SafePreset) => {
    const f = SAFE_PRESETS[p].insets
    return {
      top: Math.round(f.top * canvasH),
      bottom: Math.round(f.bottom * canvasH),
      left: Math.round(f.left * canvasW),
      right: Math.round(f.right * canvasW),
    }
  }
  const preset =
    (Object.keys(SAFE_PRESETS) as SafePreset[]).find((p) => {
      const i = insetsFor(p)
      return i.top === safe.top && i.bottom === safe.bottom && i.left === safe.left && i.right === safe.right
    }) ?? 'custom'
  const enabled = useEditorStore((s) => s.project.canvas.safeAreaEnabled)
  const setSafeArea = useEditorStore((s) => s.setSafeArea)
  const setSafeAreaEnabled = useEditorStore((s) => s.setSafeAreaEnabled)
  const resetSafeArea = useEditorStore((s) => s.resetSafeArea)
  const { showZoneGuides, toggleZoneGuides } = useUiStore()

  return (
    <PanelSection
      title="Guides"
      action={
        enabled ? (
          <button
            type="button"
            title="Reset safe area to defaults"
            className="text-muted hover:text-fg"
            onClick={resetSafeArea}
          >
            <RotateCcw size={13} />
          </button>
        ) : undefined
      }
    >
      <div className="mb-2 flex flex-col gap-1.5">
        <Toggle
          label="Safe area (e.g. Reels buttons)"
          testId="safe-area-toggle"
          checked={enabled}
          onChange={setSafeAreaEnabled}
        />
        <Toggle
          label="Lines at the video's top and bottom edges"
          checked={showZoneGuides}
          onChange={toggleZoneGuides}
        />
      </div>
      {enabled && (
        <>
          <p className="mb-2 text-faint">
            Margins a platform's UI may cover. Export warns about layers inside them.
          </p>
          <Row label="Preset">
            <Select<SafePreset | 'custom'>
              testId="safe-preset"
              label="Safe area preset"
              value={preset}
              options={[
                ...(Object.keys(SAFE_PRESETS) as SafePreset[]).map((p) => ({
                  value: p,
                  label: SAFE_PRESETS[p].label,
                })),
                ...(preset === 'custom' ? [{ value: 'custom' as const, label: 'Your own' }] : []),
              ]}
              onChange={(p) => p !== 'custom' && setSafeArea(insetsFor(p))}
            />
          </Row>
          <Row label="Top / bottom">
            <NumberInput
              testId="safe-top"
              value={safe.top}
              min={0}
              max={2000}
              onChange={(top) => setSafeArea({ top })}
            />
            <NumberInput
              testId="safe-bottom"
              value={safe.bottom}
              min={0}
              max={2000}
              onChange={(bottom) => setSafeArea({ bottom })}
            />
          </Row>
          <Row label="Left / right">
            <NumberInput value={safe.left} min={0} max={2000} onChange={(left) => setSafeArea({ left })} />
            <NumberInput value={safe.right} min={0} max={2000} onChange={(right) => setSafeArea({ right })} />
          </Row>
        </>
      )}
    </PanelSection>
  )
}
