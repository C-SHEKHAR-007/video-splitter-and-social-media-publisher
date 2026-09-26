import { RotateCcw } from 'lucide-react'
import type { Background } from '@/models/project'
import { fileToAsset, pickImageFile } from '@/services/importImage'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'
import { ColorInput, NumberInput, Row, Segmented, Slider, Toggle } from '../ui/controls'

export function VideoFrameProps() {
  const vf = useEditorStore((s) => s.project.videoFrame)
  const source = useEditorStore((s) => s.project.source)
  const safe = useEditorStore((s) => s.project.canvas.safeArea)
  const setVideoFrame = useEditorStore((s) => s.setVideoFrame)
  if (!source) return null

  // Scale at which the video fills the canvas height (crops the sides).
  const fillHeight = Math.max(1, Math.round((1920 / 1080) * (source.width / source.height) * 100) / 100)

  return (
    <PanelSection title="Video position">
      <Row label="Zoom">
        <Slider
          testId="video-zoom"
          min={0.5}
          max={Math.max(3, fillHeight)}
          step={0.01}
          value={vf.scale}
          onChange={(scale) => setVideoFrame({ scale })}
        />
        <span className="w-10 text-right font-mono text-[11px] text-muted">
          {Math.round(vf.scale * 100)}%
        </span>
      </Row>
      <Row label="Offset">
        <NumberInput label="X" value={vf.offsetX} onChange={(offsetX) => setVideoFrame({ offsetX })} />
        <NumberInput
          label="Y"
          testId="video-offset-y"
          value={vf.offsetY}
          onChange={(offsetY) => setVideoFrame({ offsetY })}
        />
      </Row>
      <div className="grid grid-cols-3 gap-1">
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          onClick={() => setVideoFrame({ scale: 1, offsetX: 0, offsetY: 0 })}
        >
          Contain
        </Button>
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          title="Centre the video between the top and bottom safe-area edges"
          data-testid="center-in-safe"
          onClick={() => setVideoFrame({ offsetX: 0, offsetY: Math.round((safe.top - safe.bottom) / 2) })}
        >
          Safe centre
        </Button>
        <Button
          className="h-7 justify-center px-1 text-[12px]"
          onClick={() => setVideoFrame({ scale: fillHeight, offsetX: 0, offsetY: 0 })}
        >
          Fill
        </Button>
      </div>
    </PanelSection>
  )
}

export function BackgroundProps() {
  const bg = useEditorStore((s) => s.project.canvas.background)
  const setBackground = useEditorStore((s) => s.setBackground)
  const addAsset = useEditorStore((s) => s.addAsset)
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
    const { asset } = await fileToAsset(file)
    addAsset(asset)
    setBackground({ type: 'image', assetId: asset.id, fit: 'cover' })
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

export function SafeAreaProps() {
  const safe = useEditorStore((s) => s.project.canvas.safeArea)
  const setSafeArea = useEditorStore((s) => s.setSafeArea)
  const resetSafeArea = useEditorStore((s) => s.resetSafeArea)
  const { showSafeArea, toggleSafeArea, showZoneGuides, toggleZoneGuides } = useUiStore()

  return (
    <PanelSection
      title="Safe area"
      action={
        <button
          type="button"
          title="Reset to defaults"
          className="text-muted hover:text-fg"
          onClick={resetSafeArea}
        >
          <RotateCcw size={13} />
        </button>
      }
    >
      <p className="mb-2 text-faint">
        Approximate area the Reels UI covers. Keep key text inside the dashed box.
      </p>
      <Row label="Top / bottom">
        <NumberInput
          testId="safe-top"
          value={safe.top}
          min={0}
          max={900}
          onChange={(top) => setSafeArea({ top })}
        />
        <NumberInput
          testId="safe-bottom"
          value={safe.bottom}
          min={0}
          max={900}
          onChange={(bottom) => setSafeArea({ bottom })}
        />
      </Row>
      <Row label="Left / right">
        <NumberInput value={safe.left} min={0} max={500} onChange={(left) => setSafeArea({ left })} />
        <NumberInput value={safe.right} min={0} max={500} onChange={(right) => setSafeArea({ right })} />
      </Row>
      <div className="flex gap-4">
        <Toggle label="Show safe area" checked={showSafeArea} onChange={toggleSafeArea} />
        <Toggle label="Zone guides" checked={showZoneGuides} onChange={toggleZoneGuides} />
      </div>
    </PanelSection>
  )
}
