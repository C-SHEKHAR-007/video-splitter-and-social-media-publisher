import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { evictStale } from './engine/cacheFiles'
import { cleanStaleTemp } from './engine/queue'
import { killAllFfmpeg, liveFfmpegCount } from './engine/runner'
import { exportQueue, registerIpc } from './ipc'
import { markInterruptedRuns, setVideosFolder } from './engine/workspace'
import { logAppLifecycle } from './lifecycleLog'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'
import { projectFilesFromArgv, queueOpenFiles, sendOpenFiles } from './openFiles'
import { watchSystemTheme } from './theme'
import { createMainWindow } from './window'
import { publisherHost } from './publisherHost'
import { publishingAppSettings } from './publishingIpc'
import { destroyTray, ensureTray } from './tray'
import type { Overview } from '@shared/publishing'

logAppLifecycle()

// A separate app home (REEL_HOME: tests, a second profile) gets its own Electron profile, so its
// single-instance lock, cookies and caches never collide with the everyday app running alongside.
if (process.env['REEL_HOME']) app.setPath('userData', join(process.env['REEL_HOME'], 'electron'))

/** Started at login (--background): tray and publisher only, no window until asked for. */
const startInBackground = process.argv.includes('--background')

function openWindow(): void {
  const win = BrowserWindow.getAllWindows()[0]
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  } else createMainWindow()
}

/** Something is scheduled or on its way: closing the window should keep publishing going. */
async function hasPendingPublishing(): Promise<boolean> {
  const r = await publisherHost.call('overview', {})
  if (!r.ok) return false
  const o = r.value as Overview
  const fb = o.counts.READY + o.counts.HELD + o.counts.SCHEDULED + o.counts.UPLOADING + o.counts.PROCESSING + o.counts.FINISHING
  const ig = (o.instagramCounts.READY ?? 0) + (o.instagramCounts.UPLOADED ?? 0) + (o.instagramCounts.HELD ?? 0)
  return fb + ig > 0
}

// One window: a second launch (e.g. double-clicking a project) hands its files to the running app.
if (!app.requestSingleInstanceLock()) {
  // Say why in a terminal: a dev run would otherwise just bring up the already-running (often the
  // installed, tray) copy and look like old code. Two copies must not run: they share the publisher.
  if (!app.isPackaged)
    console.warn(
      '\nReel Studio is already running (maybe the installed app, in the tray), so this launch handed over to it and quit.\n' +
        'Quit that one first (tray icon → Quit, or close it from its window), then run this again.\n',
    )
  app.quit()
} else {
  registerMediaScheme()
  queueOpenFiles(projectFilesFromArgv(process.argv))

  app.on('second-instance', (_event, argv, cwd) => {
    if (!BrowserWindow.getAllWindows().length) createMainWindow()
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    win.show()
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
    watchSystemTheme()
    publisherHost.start()
    if (startInBackground) ensureTray(openWindow)
    else createMainWindow()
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
  // The publisher stops at a safe point (uploads in flight are left for reconcile) before the app exits.
  let publisherStopped = false
  app.on('will-quit', (event) => {
    exportQueue.shutdown()
    killAllFfmpeg()
    if (publisherStopped) return
    event.preventDefault()
    void publisherHost.stop().finally(() => {
      publisherStopped = true
      destroyTray()
      app.quit()
    })
  })

  app.on('window-all-closed', () => {
    // "Keep publishing in the background": with posts scheduled, the app stays in the tray.
    if (process.env['REEL_QUIT_WITHOUT_ASKING'] || !publishingAppSettings().background) {
      app.quit()
      return
    }
    void hasPendingPublishing().then((pending) => {
      if (pending) ensureTray(openWindow)
      else app.quit()
    })
  })
}
