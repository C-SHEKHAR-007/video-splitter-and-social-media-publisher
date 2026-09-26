import { useLayoutEffect, useState, type RefObject } from 'react'
import { fitScale } from '@/utils/math'

/** Scale that fits a content box inside the element, recomputed on resize. */
export function useStageScale(
  ref: RefObject<HTMLElement | null>,
  contentWidth: number,
  contentHeight: number,
  padding = 24,
) {
  const [scale, setScale] = useState(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const { width, height } = el.getBoundingClientRect()
      setScale(fitScale(width - padding * 2, height - padding * 2, contentWidth, contentHeight))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, contentWidth, contentHeight, padding])

  return scale
}
