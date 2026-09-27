export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface Size {
  width: number
  height: number
}

/** Canvas size limits (even numbers only: yuv420p needs even dimensions). */
export const MIN_CANVAS = 64
export const MAX_CANVAS = 4096
