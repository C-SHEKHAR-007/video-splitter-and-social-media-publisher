import { useEffect } from 'react'
import { usePublishStore, type PublishScreen } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'

/*
 * Publish's keys (PLAN rev 21): Ctrl+K or / opens search, ? lists the keys, G then a letter goes to a
 * screen. They stand down while you type or while a dialog or panel is open.
 */

/** G, then: */
export const GO_KEYS: Record<string, { screen: PublishScreen; name: string }> = {
  h: { screen: 'home', name: 'Home' },
  q: { screen: 'queue', name: 'Queue' },
  c: { screen: 'calendar', name: 'Calendar' },
  s: { screen: 'series', name: 'Series' },
  l: { screen: 'library', name: 'Library' },
  a: { screen: 'analytics', name: 'Analytics' },
  j: { screen: 'jobs', name: 'Jobs' },
  t: { screen: 'activity', name: 'Activity' },
  f: { screen: 'facebook', name: 'Facebook' },
  i: { screen: 'instagram', name: 'Instagram' },
  e: { screen: 'settings', name: 'Settings' },
}

const SEQUENCE_MS = 1500

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** Something sits over the screen (a dialog, the video or job panel, the shortcuts list). */
const covered = () => Boolean(document.querySelector('[aria-modal="true"], [role="dialog"]'))

export function usePublishShortcuts(openSearch: () => void): void {
  useEffect(() => {
    let gAt = 0
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (covered()) return
        e.preventDefault()
        openSearch()
        return
      }
      if (mod || e.altKey || isTyping(e.target) || covered()) {
        gAt = 0
        return
      }
      const key = e.key.toLowerCase()
      if (gAt && Date.now() - gAt < SEQUENCE_MS) {
        gAt = 0
        const to = GO_KEYS[key]
        if (to) {
          e.preventDefault()
          usePublishStore.getState().go(to.screen)
        }
        return
      }
      gAt = 0
      if (e.key === '/') {
        e.preventDefault()
        openSearch()
      } else if (e.key === '?') {
        e.preventDefault()
        useUiStore.getState().setShortcutsOpen(true)
      } else if (key === 'g' && !e.shiftKey) {
        gAt = Date.now()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openSearch])
}
