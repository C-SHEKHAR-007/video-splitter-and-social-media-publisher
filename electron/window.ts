import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import icon from '../build/icons/256x256.png?asset'
import { THEME_CHROME } from '@shared/theme'
import { logWindowLifecycle } from './lifecycleLog'
import { applyTheme, savedTheme } from './theme'
import { loadWindowState, trackWindowState } from './windowState'

/** The header's height in the window (App.tsx: grid-rows-[48px_…]). */
const TITLE_BAR_HEIGHT = 48

export function createMainWindow(): BrowserWindow {
  const saved = loadWindowState()
  // The theme is applied before the window exists, so it opens in the right colours (no flash).
  const choice = savedTheme()
  const theme = applyTheme(choice)
  const win = new BrowserWindow({
    width: saved?.bounds.width ?? 1440,
    height: saved?.bounds.height ?? 900,
    ...(saved ? { x: saved.bounds.x, y: saved.bounds.y } : {}),
    minWidth: 1280,
    minHeight: 800,
    show: false,
    backgroundColor: THEME_CHROME[theme].background,
    title: 'Reel Studio',
    icon,
    autoHideMenuBar: true,
    // No separate system title bar: the app's header is the title bar (drag it to move the window,
    // double-click to maximise) and the window buttons sit at its right end, in its colours.
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: THEME_CHROME[theme].titleBar,
      symbolColor: THEME_CHROME[theme].symbol,
      height: TITLE_BAR_HEIGHT,
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // Unpackaged builds get --reel-dev, which enables the E2E test hooks.
      additionalArguments: [
        `--reel-version=${app.getVersion()}`,
        `--reel-theme=${choice}`,
        ...(app.isPackaged ? [] : ['--reel-dev']),
      ],
    },
  })

  logWindowLifecycle(win)
  trackWindowState(win)
  win.once('ready-to-show', () => {
    // maximize() also shows a hidden window, so it replaces show() rather than following it.
    if (saved?.maximized) win.maximize()
    else win.show()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))

  return win
}
