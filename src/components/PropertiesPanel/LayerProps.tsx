import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  FoldVertical,
  TriangleAlert,
} from 'lucide-react'
import { anchorRect, reanchor } from '@/layout/anchors'
import type { Anchor, ImageLayer, Layer, TextLayer } from '@/models/layer'
import { FONT_FAMILIES, familyInfo, hasDevanagari, hasJoinedScript } from '@/render/fontCatalog'
import { resolveTokens } from '@/render/tokens'
import { fileToAsset, pickImageFile } from '@/services/importImage'
import { useDesignLayout, usePreviewTokens } from '@/hooks/useRenderInput'
import { useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useRenderStore } from '@/store/renderStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'
import { ColorInput, NumberInput, Row, Segmented, Select, Slider, TextArea, Toggle } from '../ui/controls'
import { TextStylePicker } from './TextStyles'

// What X/Y are measured from. "Canvas" is the default; the others follow the video when it moves.
const ANCHORS: { value: Anchor; label: string }[] = [
  { value: 'canvas', label: 'Canvas' },
  { value: 'video', label: 'Video' },
  { value: 'top-zone', label: 'Above the video' },
  { value: 'bottom-zone', label: 'Below the video' },
]

const TOKENS = ['{part}', '{total}', '{name}', '{start}', '{end}']

export function LayerProps({ layer }: { layer: Layer }) {
  const update = useEditorStore((s) => s.updateLayer)
  const layout = useDesignLayout()
  const canvas = useEditorStore((s) => s.project.canvas)
  const set = (patch: Record<string, unknown>) => update(layer.id, patch)

  return (
    <div data-testid="layer-props">
      <PanelSection title={layer.type === 'text' ? 'Text layer' : 'Image layer'}>
        <Row label="Name">
          <input
            className="h-7 w-full rounded-md border border-line bg-app px-2 text-[12px] focus:border-faint focus:outline-none"
            value={layer.name}
            onFocus={beginTransaction}
            onBlur={commitTransaction}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Row>
        <Row label="Anchor">
          <Select
            label="Anchor"
            testId="anchor-select"
            value={layer.anchor}
            options={ANCHORS}
            onChange={(anchor) => set({ anchor, ...reanchor(layer, anchor, layout, canvas) })}
          />
        </Row>
        <Row label="Position">
          <NumberInput label="X" testId="layer-x" value={layer.x} onChange={(x) => set({ x })} />
          <NumberInput label="Y" testId="layer-y" value={layer.y} onChange={(y) => set({ y })} />
        </Row>
        <Row label="Size">
          <NumberInput
            label="W"
            testId="layer-w"
            value={layer.width}
            min={16}
            onChange={(width) => set({ width })}
          />
          <NumberInput
            label="H"
            testId="layer-h"
            value={layer.height}
            min={16}
            onChange={(height) => set({ height })}
          />
        </Row>
        <Row label="Align">
          <span className="flex gap-1" data-testid="layer-align">
            {(
              [
                ['Centre', true, false, 'Centre across the canvas'],
                ['Middle', false, true, 'Centre top to bottom on the canvas'],
                ['Both', true, true, 'Centre on the canvas'],
              ] as const
            ).map(([label, h, v, title]) => (
              <button
                key={label}
                type="button"
                title={title}
                data-testid={`align-${label.toLowerCase()}`}
                className="h-7 rounded-md border border-line px-2 text-[11px] text-muted hover:border-faint hover:text-fg"
                onClick={() => {
                  // In the layer's own anchor space, so it lands centred on the canvas.
                  const origin = anchorRect(layer.anchor, layout, canvas)
                  set({
                    ...(h ? { x: Math.round((canvas.width - layer.width) / 2 - origin.x) } : {}),
                    ...(v ? { y: Math.round((canvas.height - layer.height) / 2 - origin.y) } : {}),
                  })
                }}
              >
                {label}
              </button>
            ))}
          </span>
        </Row>
        <Row label="Rotation">
          <NumberInput
            value={layer.rotation}
            min={-180}
            max={180}
            suffix="°"
            onChange={(rotation) => set({ rotation })}
          />
        </Row>
        <Row label="Opacity">
          <Slider
            min={0}
            max={1}
            step={0.01}
            value={layer.opacity}
            onChange={(opacity) => set({ opacity })}
          />
          <span className="w-9 text-right font-mono text-[11px] text-muted">
            {Math.round(layer.opacity * 100)}%
          </span>
        </Row>
      </PanelSection>
      {layer.type === 'text' ? <TextProps layer={layer} set={set} /> : <ImageProps layer={layer} set={set} />}
    </div>
  )
}

function TextProps({ layer, set }: { layer: TextLayer; set: (p: Partial<TextLayer>) => void }) {
  const focusSignal = useUiStore((s) => s.textFocusRequest)
  const overflow = useRenderStore((s) => Boolean(s.overflow[layer.id]))
  // With {name} and the others filled in, as on the canvas.
  const shown = resolveTokens(layer.text, usePreviewTokens())
  const weights = familyInfo(layer.fontFamily)?.weights ?? [400]

  return (
    <>
      <PanelSection title="Text">
        <TextArea
          testId="text-input"
          value={layer.text}
          onChange={(text) => set({ text })}
          focusSignal={focusSignal}
        />
        <div className="mt-1.5 flex flex-wrap gap-1">
          {TOKENS.map((t) => (
            <button
              key={t}
              type="button"
              title={`Insert ${t} at the cursor`}
              className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted hover:text-fg"
              // Keep the text box focused, so its cursor (or selection) says where the token goes.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const el = document.querySelector<HTMLTextAreaElement>('[data-testid="text-input"]')
                if (!el || document.activeElement !== el) {
                  set({ text: `${layer.text}${layer.text.endsWith(' ') || !layer.text ? '' : ' '}${t}` })
                  return
                }
                const at = el.selectionStart
                set({ text: layer.text.slice(0, at) + t + layer.text.slice(el.selectionEnd) })
                requestAnimationFrame(() => el.setSelectionRange(at + t.length, at + t.length))
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {hasDevanagari(shown) && !familyInfo(layer.fontFamily)?.devanagari && (
          <p className="mt-2 text-[12px] text-muted" data-testid="script-hint">
            {layer.fontFamily} has no Hindi letters: they show in Noto Sans Devanagari. For one look, choose
            Poppins or Noto Sans Devanagari.
          </p>
        )}
        {overflow && (
          <p className="mt-2 flex gap-1.5 text-warn" data-testid="overflow-warning">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            Text doesn't fit its box. Enlarge the box or turn on auto-fit.
          </p>
        )}
      </PanelSection>
      <PanelSection title="Style">
        <TextStylePicker layers={[layer]} />
      </PanelSection>
      <PanelSection title="Font">
        <Row label="Family">
          <Select
            label="Font family"
            testId="font-family"
            value={layer.fontFamily}
            options={FONT_FAMILIES.map((f) => ({ value: f.family, label: f.family }))}
            onChange={(fontFamily) => {
              const info = familyInfo(fontFamily)
              const fontWeight = info?.weights.includes(layer.fontWeight)
                ? layer.fontWeight
                : (info?.weights.at(-1) ?? 400)
              set({ fontFamily, fontWeight, italic: info?.italic ? layer.italic : false })
            }}
          />
        </Row>
        <Row label="Weight">
          <Select
            label="Weight"
            value={layer.fontWeight}
            options={weights.map((w) => ({ value: w, label: String(w) }))}
            onChange={(fontWeight) => set({ fontWeight })}
          />
          {familyInfo(layer.fontFamily)?.italic && (
            <Toggle label="Italic" checked={layer.italic} onChange={(italic) => set({ italic })} />
          )}
        </Row>
        <Row label="Size">
          <NumberInput
            testId="font-size"
            value={layer.fontSize}
            min={8}
            max={400}
            suffix="px"
            onChange={(fontSize) => set({ fontSize })}
          />
          <Toggle
            label="Auto-fit"
            testId="auto-fit"
            checked={layer.autoFit}
            onChange={(autoFit) => set({ autoFit })}
          />
        </Row>
        <Row label="Colour">
          <ColorInput testId="text-color" value={layer.color} onChange={(color) => set({ color })} />
        </Row>
        <Row label="Align">
          <Segmented
            value={layer.align}
            onChange={(align) => set({ align })}
            options={[
              { value: 'left', label: <AlignLeft size={14} />, title: 'Left' },
              { value: 'center', label: <AlignCenter size={14} />, title: 'Centre' },
              { value: 'right', label: <AlignRight size={14} />, title: 'Right' },
            ]}
          />
          <Segmented
            value={layer.verticalAlign}
            onChange={(verticalAlign) => set({ verticalAlign })}
            options={[
              { value: 'top', label: <ArrowUpToLine size={14} />, title: 'Top' },
              { value: 'middle', label: <FoldVertical size={14} />, title: 'Middle' },
              { value: 'bottom', label: <ArrowDownToLine size={14} />, title: 'Bottom' },
            ]}
          />
        </Row>
        <Row label="Line height">
          <NumberInput
            value={layer.lineHeight}
            min={0.6}
            max={3}
            step={0.05}
            onChange={(lineHeight) => set({ lineHeight })}
          />
        </Row>
        <Row label="Spacing">
          <NumberInput
            value={layer.letterSpacing}
            min={-20}
            max={100}
            suffix="px"
            onChange={(letterSpacing) => set({ letterSpacing })}
          />
        </Row>
        {hasJoinedScript(shown) && layer.letterSpacing !== 0 && (
          <p className="-mt-1 mb-1 text-[11px] text-faint">Not applied: it would break the joined letters.</p>
        )}
      </PanelSection>
      <PanelSection
        title="Outline"
        action={
          <Toggle
            label="On"
            testId="stroke-toggle"
            checked={Boolean(layer.stroke)}
            onChange={(on) => set({ stroke: on ? { color: '#000000', width: 6 } : undefined })}
          />
        }
      >
        {layer.stroke && (
          <>
            <Row label="Colour">
              <ColorInput
                value={layer.stroke.color}
                onChange={(color) => set({ stroke: { ...layer.stroke!, color } })}
              />
            </Row>
            <Row label="Width">
              <NumberInput
                value={layer.stroke.width}
                min={0}
                max={40}
                suffix="px"
                onChange={(width) => set({ stroke: { ...layer.stroke!, width } })}
              />
            </Row>
          </>
        )}
      </PanelSection>
      <PanelSection
        title="Shadow"
        action={
          <Toggle
            label="On"
            checked={Boolean(layer.shadow)}
            onChange={(on) =>
              set({ shadow: on ? { color: '#000000B3', blur: 16, offsetX: 0, offsetY: 6 } : undefined })
            }
          />
        }
      >
        {layer.shadow && (
          <>
            <Row label="Colour">
              <ColorInput
                value={layer.shadow.color}
                onChange={(color) => set({ shadow: { ...layer.shadow!, color } })}
              />
            </Row>
            <Row label="Blur">
              <NumberInput
                value={layer.shadow.blur}
                min={0}
                max={100}
                onChange={(blur) => set({ shadow: { ...layer.shadow!, blur } })}
              />
            </Row>
            <Row label="Offset">
              <NumberInput
                label="X"
                value={layer.shadow.offsetX}
                onChange={(offsetX) => set({ shadow: { ...layer.shadow!, offsetX } })}
              />
              <NumberInput
                label="Y"
                value={layer.shadow.offsetY}
                onChange={(offsetY) => set({ shadow: { ...layer.shadow!, offsetY } })}
              />
            </Row>
          </>
        )}
      </PanelSection>
      <PanelSection
        title="Background box"
        action={
          <Toggle
            label="On"
            testId="box-toggle"
            checked={Boolean(layer.box)}
            onChange={(on) => set({ box: on ? { color: '#276EFD', padding: 24, radius: 24 } : undefined })}
          />
        }
      >
        {layer.box && (
          <>
            <Row label="Colour">
              <ColorInput
                value={layer.box.color}
                onChange={(color) => set({ box: { ...layer.box!, color } })}
              />
            </Row>
            <Row label="Padding">
              <NumberInput
                value={layer.box.padding}
                min={0}
                max={200}
                onChange={(padding) => set({ box: { ...layer.box!, padding } })}
              />
            </Row>
            <Row label="Radius">
              <NumberInput
                value={layer.box.radius}
                min={0}
                max={200}
                onChange={(radius) => set({ box: { ...layer.box!, radius } })}
              />
            </Row>
          </>
        )}
      </PanelSection>
    </>
  )
}

function ImageProps({ layer, set }: { layer: ImageLayer; set: (p: Partial<ImageLayer>) => void }) {
  const addAsset = useEditorStore((s) => s.addAsset)
  const asset = useEditorStore((s) => s.project.assets[layer.assetId])

  const replace = async () => {
    const file = await pickImageFile()
    if (!file) return
    const { asset: next } = await fileToAsset(file)
    addAsset(next)
    set({ assetId: next.id })
  }

  return (
    <PanelSection title="Image">
      <p className="mb-2 truncate text-faint" title={asset?.name}>
        {asset ? `${asset.name} · ${asset.width}×${asset.height}` : 'Missing image'}
      </p>
      <Row label="Fit">
        <Segmented
          value={layer.fit}
          onChange={(fit) => set({ fit })}
          options={[
            { value: 'contain', label: 'Contain' },
            { value: 'cover', label: 'Cover' },
            { value: 'stretch', label: 'Stretch' },
          ]}
        />
      </Row>
      <Row label="Radius">
        <NumberInput value={layer.radius} min={0} max={500} onChange={(radius) => set({ radius })} />
      </Row>
      <Row label="Aspect">
        <Button
          className="h-7 flex-1 justify-center"
          disabled={!asset}
          onClick={() =>
            asset && set({ height: Math.max(1, Math.round((layer.width * asset.height) / asset.width)) })
          }
        >
          Match image
        </Button>
      </Row>
      <Button className="mt-1 w-full justify-center" onClick={replace}>
        Replace image…
      </Button>
    </PanelSection>
  )
}
