import { useEffect } from 'react'

/**
 * Any text cut off with an ellipsis shows its full text on hover: long file names, captions, errors.
 * Elements that set their own title (or aria-label tooltip) keep it. One listener for the whole app,
 * so new screens get it without anyone remembering to.
 */
export function useAutoTooltips(): void {
  useEffect(() => {
    const onOver = (e: MouseEvent) => {
      for (
        let el = e.target as HTMLElement | null, depth = 0;
        el && depth < 4;
        el = el.parentElement, depth++
      ) {
        if (!(el instanceof HTMLElement)) return
        if (el.title && !el.dataset['autoTitle']) return // its own tooltip wins
        if (getComputedStyle(el).textOverflow !== 'ellipsis') continue
        const cut = el.scrollWidth > el.clientWidth + 1
        if (cut) {
          el.title = (el.textContent ?? '').trim()
          el.dataset['autoTitle'] = '1'
        } else if (el.dataset['autoTitle']) {
          el.removeAttribute('title') // no longer cut off (e.g. the window grew)
          delete el.dataset['autoTitle']
        }
        return
      }
    }
    document.addEventListener('mouseover', onOver, { passive: true })
    return () => document.removeEventListener('mouseover', onOver)
  }, [])
}
