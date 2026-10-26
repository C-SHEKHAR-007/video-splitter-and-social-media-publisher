import { BrowserWindow, nativeTheme } from 'electron'
import { THEME_CHROME, type Theme, type ThemeChoice } from '@shared/theme'
import { readConfig, updateConfig } from './engine/config'

/** The saved choice (default dark, the original look). */
export function savedTheme(): ThemeChoice {
  const t = readConfig().theme
  return t === 'light' || t === 'system' ? t : 'dark'
}

/** What is shown for the current choice: nativeTheme resolves 'system' from the OS. */
export function shownTheme(): Theme {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

/** Applies the choice to Chromium (prefers-color-scheme, native pickers) and to every window's frame. */
export function applyTheme(choice: ThemeChoice): Theme {
  nativeTheme.themeSource = choice
  const theme = shownTheme()
  for (const win of BrowserWindow.getAllWindows()) paintFrame(win, theme)
  return theme
}

export function paintFrame(win: BrowserWindow, theme = shownTheme()): void {
  const c = THEME_CHROME[theme]
  win.setBackgroundColor(c.background)
  try {
    win.setTitleBarOverlay({ color: c.titleBar, symbolColor: c.symbol })
  } catch {
    // No window controls overlay on this platform.
  }
}

export async function chooseTheme(choice: ThemeChoice): Promise<Theme> {
  await updateConfig({ theme: choice })
  return applyTheme(choice)
}

/** With 'system', the OS switching follows through to the window frames. */
export function watchSystemTheme(): void {
  nativeTheme.on('updated', () => {
    for (const win of BrowserWindow.getAllWindows()) paintFrame(win)
  })
}
