import { app, BrowserWindow, dialog } from 'electron'
import { evictStale } from './engine/cacheFiles'
import { cleanStaleTemp } from './engine/queue'
import { killAllFfmpeg, liveFfmpegCount } from './engine/runner'
import { exportQueue, registerIpc } from './ipc'
import { markInterruptedRuns, setVideosFolder } from './engine/workspace'
import { logAppLifecycle } from './lifecycleLog'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'
import { projectFilesFromArgv, queueOpenFiles, sendOpenFiles } from './openFiles'
import { createMainWindow } from './window'

logAppLifecycle()

// One window: a second launch (e.g. double-clicking a project) hands its files to the running app.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  registerMediaScheme()
  queueOpenFiles(projectFilesFromArgv(process.argv))

  app.on('second-instance', (_event, argv, cwd) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    sendOpenFiles(win, projectFilesFromArgv(argv, cwd))
  })

  // Only the app's own page may be loaded; no popups, no navigation away.
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      const devUrl = process.env['ELECTRON_RENDERER_URL']
      if (!devUrl || !url.startsWith(devUrl)) event.preventDefault()
    })
  })

  void app.whenReady().then(async () => {
    setVideosFolder(app.getPath('videos'))
    handleMediaProtocol()
    // Exports cut short by a quit or crash become "interrupted" (resumable) before the window asks.
    await markInterruptedRuns().catch((err: unknown) => console.error('[reel] interrupted runs:', err))
    void cleanStaleTemp()
    // Caches unused for 60 days (preview copies of long videos are hundreds of MB).
    void evictStale(['proxies', 'thumbs', 'analysis']).catch(() => {})
    registerIpc()
    createMainWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  // Quitting while ffmpeg runs: ask, then stop it and delete its partial output (it would outlive the app).
  let quitConfirmed = false
  app.on('before-quit', (event) => {
    // Automated runs (tests) quit without asking; a modal would block app.close() forever.
    if (quitConfirmed || liveFfmpegCount() === 0 || process.env['REEL_QUIT_WITHOUT_ASKING']) return
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      type: 'warning' as const,
      buttons: ['Keep working', 'Quit and stop'],
      defaultId: 0,
      cancelId: 0,
      message: 'Reel Studio is still working',
      detail:
        'An export or preview copy is running. Quitting stops it; finished parts are kept and the rest ' +
        'can be resumed from History next time.',
    }
    const choice = win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options)
    if (choice === 0) {
      event.preventDefault()
      return
    }
    quitConfirmed = true
  })
  app.on('will-quit', () => {
    exportQueue.shutdown()
    killAllFfmpeg()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
