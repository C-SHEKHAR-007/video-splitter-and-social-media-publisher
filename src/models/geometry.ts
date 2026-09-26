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

/** Design space: all layer geometry is stored in these pixels (PLAN §4). */
export const DESIGN_WIDTH = 1080
export const DESIGN_HEIGHT = 1920
