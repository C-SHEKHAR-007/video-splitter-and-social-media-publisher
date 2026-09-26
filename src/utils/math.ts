export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Round to the nearest even integer (yuv420p needs even dimensions). */
export function even(value: number): number {
  return Math.round(value / 2) * 2
}

/** Largest scale at which content fits inside the available box, keeping its aspect ratio. */
export function fitScale(
  availWidth: number,
  availHeight: number,
  contentWidth: number,
  contentHeight: number,
): number {
  if (availWidth <= 0 || availHeight <= 0) return 0
  return Math.min(availWidth / contentWidth, availHeight / contentHeight)
}
