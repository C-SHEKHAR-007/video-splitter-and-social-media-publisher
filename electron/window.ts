import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { logWindowLifecycle } from './lifecycleLog'

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 800,
    show: false,
    backgroundColor: '#0f1014',
    title: 'Reel Studio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // Dev-only APIs (the pipeline spike) are exposed only to unpackaged builds.
      additionalArguments: app.isPackaged ? [] : ['--reel-dev'],
    },
  })

  logWindowLifecycle(win)
  win.once('ready-to-show', () => win.show())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))

  return win
}
