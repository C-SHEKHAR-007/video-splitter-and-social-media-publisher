import { useEffect } from 'react'
import { player } from '@/services/player'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** Global editor shortcuts (PLAN §8). Ignored while typing in a field. */
export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      switch (e.key) {
        case ' ':
          player.togglePlay()
          break
        case 'ArrowLeft':
          if (e.shiftKey) player.stepSeconds(-1)
          else player.step(-1)
          break
        case 'ArrowRight':
          if (e.shiftKey) player.stepSeconds(1)
          else player.step(1)
          break
        case 'Home':
          player.pause()
          player.seekFrame(0)
          break
        case 'End':
          player.pause()
          player.seekFrame(player.lastFrame)
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
