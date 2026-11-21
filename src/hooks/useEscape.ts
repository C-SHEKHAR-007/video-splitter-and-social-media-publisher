import { useEffect } from 'react'
import { useConfirmStore } from '@/store/confirmStore'

/**
 * Escape closes a window (drawer, dialog). A confirmation on top of it answers Escape itself, so the
 * window under it stays.
 */
export function useEscape(onClose: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useConfirmStore.getState().request) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, enabled])
}
