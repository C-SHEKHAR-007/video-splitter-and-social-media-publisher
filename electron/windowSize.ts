import type { Rectangle } from 'electron'

/** The layout is made for at least this much, where the screen has it (PLAN §10). */
const MIN = { width: 1280, height: 800 }
const DEFAULT = { width: 1440, height: 900 }

export interface WindowSize {
  width: number
  height: number
  minWidth: number
  minHeight: number
  /** Only for a remembered place; otherwise the desktop chooses. */
  x?: number
  y?: number
}

/** The smallest window on a screen with this work area: never larger than the screen itself. */
export function minimumSize(area: Rectangle): { width: number; height: number } {
  return { width: Math.min(MIN.width, area.width), height: Math.min(MIN.height, area.height) }
}

/**
 * Pure: the window's size (and remembered place) inside the screen's work area. A 1366×768 laptop, or a
 * 1080p one at 150 %, is shorter than the usual minimum: the bottom of the window was out of reach.
 */
export function fitWindow(saved: Rectangle | null, area: Rectangle): WindowSize {
  const min = minimumSize(area)
  const clamp = (v: number, low: number, high: number) => Math.round(Math.max(low, Math.min(v, high)))
  const width = clamp(saved?.width ?? DEFAULT.width, min.width, area.width)
  const height = clamp(saved?.height ?? DEFAULT.height, min.height, area.height)
  return {
    width,
    height,
    minWidth: min.width,
    minHeight: min.height,
    ...(saved
      ? {
          x: clamp(saved.x, area.x, area.x + area.width - width),
          y: clamp(saved.y, area.y, area.y + area.height - height),
        }
      : {}),
  }
}
