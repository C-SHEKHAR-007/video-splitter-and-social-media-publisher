export type Anchor = 'canvas' | 'top-zone' | 'bottom-zone' | 'video'

interface LayerBase {
  id: string
  name: string
  anchor: Anchor
  /** Relative to the anchor rect's top-left, in design px. */
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  visible: boolean
  locked: boolean
}

export interface TextLayer extends LayerBase {
  type: 'text'
  /** Supports tokens: {part} {total} {name} {start} {end} */
  text: string
  fontFamily: string
  fontSize: number
  fontWeight: 400 | 500 | 600 | 700 | 800 | 900
  italic: boolean
  color: string
  align: 'left' | 'center' | 'right'
  verticalAlign: 'top' | 'middle' | 'bottom'
  lineHeight: number
  letterSpacing: number
  autoFit: boolean
  stroke?: { color: string; width: number }
  shadow?: { color: string; blur: number; offsetX: number; offsetY: number }
  box?: { color: string; padding: number; radius: number }
}

export interface ImageLayer extends LayerBase {
  type: 'image'
  assetId: string
  fit: 'contain' | 'cover' | 'stretch'
  radius: number
}

export type Layer = TextLayer | ImageLayer

export interface ImageAsset {
  id: string
  name: string
  mime: string
  dataUrl: string
  width: number
  height: number
}
