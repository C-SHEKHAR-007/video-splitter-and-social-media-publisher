import { app, BrowserWindow } from 'electron'
import { cleanStaleTemp } from './engine/queue'
import { registerIpc } from './ipc'
import { logAppLifecycle } from './lifecycleLog'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'
import { createMainWindow } from './window'

logAppLifecycle()
registerMediaScheme()

// Only the app's own page may be loaded; no popups, no navigation away.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (!devUrl || !url.startsWith(devUrl)) event.preventDefault()
  })
})

void app.whenReady().then(() => {
  handleMediaProtocol()
  void cleanStaleTemp()
  registerIpc({ dev: !app.isPackaged })
  createMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
