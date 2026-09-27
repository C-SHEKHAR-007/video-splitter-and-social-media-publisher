import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import icon from '../build/icons/256x256.png?asset'
import { logWindowLifecycle } from './lifecycleLog'
import { loadWindowState, trackWindowState } from './windowState'

export function createMainWindow(): BrowserWindow {
  const saved = loadWindowState()
  const win = new BrowserWindow({
    width: saved?.bounds.width ?? 1440,
    height: saved?.bounds.height ?? 900,
    ...(saved ? { x: saved.bounds.x, y: saved.bounds.y } : {}),
    minWidth: 1280,
    minHeight: 800,
    show: false,
    backgroundColor: '#0f1014',
    title: 'Reel Studio',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // Unpackaged builds get --reel-dev, which enables the E2E test hooks.
      additionalArguments: [`--reel-version=${app.getVersion()}`, ...(app.isPackaged ? [] : ['--reel-dev'])],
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
