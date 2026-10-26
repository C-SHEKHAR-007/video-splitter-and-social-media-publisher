import { create } from 'zustand'
import { resolveTheme as resolveChoice, type Theme, type ThemeChoice } from '@shared/theme'
import { platform } from '@/platform'

const prefersLight = () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** What a choice shows now ('system': the OS, which main passes through as prefers-color-scheme). */
export function resolveTheme(choice: ThemeChoice, light = prefersLight()): Theme {
  return resolveChoice(choice, light)
}

/** The page's colours follow <html data-theme> (index.css). */
export function paintTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme
}

interface ThemeState {
  choice: ThemeChoice
  theme: Theme
  /** Switches, revealing the new look in a circle from `from` (the button) when motion is on. */
  choose: (choice: ThemeChoice, from?: { x: number; y: number }) => Promise<void>
}

export const useThemeStore = create<ThemeState>()((set, get) => ({
  choice: platform.appInfo.theme,
  theme: resolveTheme(platform.appInfo.theme),
  choose: async (choice, from) => {
    if (choice === get().choice) return
    const apply = async () => {
      const theme = await platform.setTheme(choice)
      paintTheme(theme)
      set({ choice, theme })
    }
    const doc = document as Document & {
      startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> }
    }
    if (!doc.startViewTransition || reducedMotion()) return apply()
    const root = document.documentElement
    const x = from?.x ?? window.innerWidth - 40
    const y = from?.y ?? 24
    root.style.setProperty('--vt-x', `${x}px`)
    root.style.setProperty('--vt-y', `${y}px`)
    root.style.setProperty(
      '--vt-r',
      `${Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))}px`,
    )
    root.classList.add('vt-theme')
    try {
      await doc.startViewTransition(apply).finished
    } finally {
      root.classList.remove('vt-theme')
    }
  },
}))

/** Paints the launch theme before the first render, and follows the OS while the choice is 'system'. */
export function startTheme(): void {
  paintTheme(useThemeStore.getState().theme)
  window.matchMedia?.('(prefers-color-scheme: light)').addEventListener('change', (e) => {
    const { choice } = useThemeStore.getState()
    if (choice !== 'system') return
    const theme = resolveTheme(choice, e.matches)
    paintTheme(theme)
    useThemeStore.setState({ theme })
  })
}
