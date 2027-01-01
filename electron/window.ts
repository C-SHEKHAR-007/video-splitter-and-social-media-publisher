import { join } from 'node:path'
import { app, BrowserWindow, screen } from 'electron'
import icon from '../build/icons/256x256.png?asset'
import { THEME_CHROME } from '@shared/theme'
import { logWindowLifecycle } from './lifecycleLog'
import { saveBeforeClose } from './saveBeforeClose'
import { applyTheme, savedTheme } from './theme'
import { fitWindow, minimumSize } from './windowSize'
import { loadWindowState, trackWindowState } from './windowState'

/** The header's height in the window (App.tsx: grid-rows-[48px_…]). */
const TITLE_BAR_HEIGHT = 48

/** A monitor unplugged or rescaled: the smallest size follows the screen the window is on now. */
function followDisplays(win: BrowserWindow): void {
  const update = () => {
    const { width, height } = minimumSize(screen.getDisplayMatching(win.getBounds()).workArea)
    win.setMinimumSize(width, height)
  }
  screen.on('display-metrics-changed', update)
  screen.on('display-removed', update)
  win.once('closed', () => {
    screen.off('display-metrics-changed', update)
    screen.off('display-removed', update)
  })
}

export function createMainWindow(): BrowserWindow {
  const saved = loadWindowState()
  const display = saved ? screen.getDisplayMatching(saved.bounds) : screen.getPrimaryDisplay()
  // The theme is applied before the window exists, so it opens in the right colours (no flash).
  const choice = savedTheme()
  const theme = applyTheme(choice)
  const win = new BrowserWindow({
    ...fitWindow(saved?.bounds ?? null, display.workArea),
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
  followDisplays(win)
  saveBeforeClose(win)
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
