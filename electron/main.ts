import { appendFileSync, existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { evictStale } from './engine/cacheFiles'
import { cleanStaleTemp } from './engine/queue'
import { killAllFfmpeg, liveFfmpegCount } from './engine/runner'
import { parseLaunchInfo, shouldHandOver, type LaunchInfo } from './handoverDecision'
import { exportQueue, registerIpc } from './ipc'
import { markInterruptedRuns, setVideosFolder } from './engine/workspace'
import { logAppLifecycle } from './lifecycleLog'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'
import { projectFilesFromArgv, queueOpenFiles, sendOpenFiles } from './openFiles'
import { watchSystemTheme } from './theme'
import { showWindow } from './openTarget'
import { startAfterExit } from './startAfterExit'
import { saveBeforeQuit } from './saveBeforeClose'
import { createMainWindow } from './window'
import { publisherHost } from './publisherHost'
import { publishingAppSettings, setStartAtLogin } from './publishingIpc'
import { destroyTray, ensureTray } from './tray'
import { trayIsShown } from './trayHost'
import { keepPublishing } from './pendingPosts'
import type { Overview } from '@shared/publishing'

logAppLifecycle()

// A separate app home (REEL_HOME: tests, a second profile) gets its own Electron profile, so its
// single-instance lock, cookies and caches never collide with the everyday app running alongside.
if (process.env['REEL_HOME']) app.setPath('userData', join(process.env['REEL_HOME'], 'electron'))

/** Tests stand in for an installed copy (and its version) to check the update hand-over. */
const handoverTest = process.env['REEL_HANDOVER_TEST'] === '1' && !app.isPackaged
const ourVersion = (handoverTest && process.env['REEL_VERSION_OVERRIDE']) || app.getVersion()

/** Sent with the single-instance lock, so a running older copy can hand over to this one. */
const launchInfo: LaunchInfo = {
  app: 'reel-studio',
  version: ourVersion,
  // An AppImage runs from a temporary mount that goes away when it quits: restart the file itself.
  exe: process.env['APPIMAGE'] ?? process.execPath,
  argv: process.argv.slice(1),
  packaged: app.isPackaged || handoverTest,
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Started at login (--background): tray and publisher only, no window until asked for. */
const startInBackground = process.argv.includes('--background')

function openWindow(): void {
  showWindow()
}

/** Asked again for a moment: the publisher may just be restarting. Null when it can't tell. */
async function readOverview(): Promise<Overview | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await publisherHost.call('overview', {})
    if (r.ok) return r.value as Overview
    await new Promise((next) => setTimeout(next, 1000))
  }
  return null
}

let askingToStay = false

/**
 * The window closed while posts are scheduled, on a desktop that shows no tray icon: without a word the
 * app would run on unseen, with no way to quit it.
 */
async function askToKeepRunning(): Promise<void> {
  if (askingToStay) return
  askingToStay = true
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: 'Reel Studio',
    buttons: ['Keep running', 'Quit'],
    defaultId: 0,
    cancelId: 0,
    message: 'Reel Studio keeps running for your scheduled posts',
    detail:
      'This desktop shows no tray icon. To get back to it, open Reel Studio from the app menu as usual. ' +
      'If you quit, posts to Instagram and posts not yet sent to Facebook wait until you open it again.',
  })
  askingToStay = false
  if (response === 1) app.quit()
}

/** The last window closed: stay for scheduled posts, or quit. */
async function afterLastWindow(): Promise<void> {
  const now = await readOverview()
  // Opened again meanwhile.
  if (BrowserWindow.getAllWindows().length) return
  if (!keepPublishing(now, publisherHost.lastOverview(), publishingAppSettings().startAtLogin)) {
    app.quit()
    return
  }
  ensureTray(openWindow)
  const shown = process.env['REEL_TEST_NO_TRAY'] === '1' && !app.isPackaged ? false : await trayIsShown()
  if (!shown && !BrowserWindow.getAllWindows().length) await askToKeepRunning()
}

// One window: a second launch (e.g. double-clicking a project) hands its files to the running app.
let quitConfirmed = false
let askingToQuit = false
let handingOver = false

/**
 * A newer copy was launched (an update was installed while this one ran, often in the tray): quit at
 * a safe point and start it. With an export running, ask first.
 */
function handOver(to: LaunchInfo, cwd: string): void {
  if (handingOver) return
  handingOver = true
  console.log(`[reel] Reel Studio ${to.version} was started: handing over to it`)
  if (liveFfmpegCount() > 0 && !process.env['REEL_QUIT_WITHOUT_ASKING']) {
    openWindow()
    const win = BrowserWindow.getAllWindows()[0]
    const options = {
      type: 'question' as const,
      buttons: ['Keep working', 'Restart now'],
      defaultId: 0,
      cancelId: 0,
      message: `Reel Studio ${to.version} is installed`,
      detail:
        'An export or preview copy is running. Restarting stops it: finished parts are kept and the ' +
        'rest can be resumed from History. Or keep working, and open Reel Studio again when it’s done.',
    }
    // Asked without blocking: exports, uploads and progress go on while the question is open.
    void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then(({ response }) => {
      if (response === 0) handingOver = false
      else restartInto(to, cwd)
    })
    return
  }
  restartInto(to, cwd)
}

function restartInto(to: LaunchInfo, cwd: string): void {
  quitConfirmed = true
  if (process.platform === 'linux') startAfterExit(process.pid, to.exe, to.argv, { cwd })
  else app.relaunch({ execPath: to.exe, args: to.argv })
  app.quit()
}

if (!app.requestSingleInstanceLock(launchInfo)) {
  // Say why in a terminal: a dev run would otherwise just bring up the already-running (often the
  // installed, tray) copy and look like old code. Two copies must not run: they share the publisher.
  if (!app.isPackaged)
    console.warn(
      '\nReel Studio is already running (maybe the installed app, in the tray), so this launch handed over to it and quit.\n' +
        'A newer installed copy takes over from an older one by itself; a dev build never does.\n' +
        'Quit that one first (tray icon → Quit, or close it from its window), then run this again.\n',
    )
  app.quit()
} else {
  registerMediaScheme()
  queueOpenFiles(projectFilesFromArgv(process.argv))

  app.on('second-instance', (_event, argv, cwd, data) => {
    const from = parseLaunchInfo(data)
    if (shouldHandOver(ourVersion, from, isFile)) {
      handOver(from, existsSync(cwd) ? cwd : homedir())
      return
    }
    if (handingOver) return
    const files = projectFilesFromArgv(argv, cwd)
    const fresh = !BrowserWindow.getAllWindows().length
    if (fresh) createMainWindow()
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    win.show()
    if (win.isMinimized()) win.restore()
    win.focus()
    // A window that is new or still loading can't receive them yet: they wait until the page asks.
    if (fresh || win.webContents.isLoading()) queueOpenFiles(files)
    else sendOpenFiles(win, files)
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
    // The login entry points at this copy (an AppImage may have a new name after an update).
    if (app.isPackaged && publishingAppSettings().startAtLogin)
      void setStartAtLogin(true).catch((err: unknown) => console.error('[reel] start at login:', err))
    // Tests find the copy a hand-over started by this line.
    if (handoverTest && process.env['REEL_HOME'])
      appendFileSync(join(process.env['REEL_HOME'], 'instances.log'), `${process.pid} ${ourVersion}\n`)
    if (startInBackground) ensureTray(openWindow)
    else createMainWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  // Quitting while ffmpeg runs: ask, then stop it and delete its partial output (it would outlive the app).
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
    // Asked without blocking main (ffmpeg's output keeps draining, uploads keep going).
    event.preventDefault()
    if (askingToQuit) return
    askingToQuit = true
    void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then(({ response }) => {
      askingToQuit = false
      if (response === 0) {
        // Closing the window asked to quit: keep working means the window comes back.
        if (!BrowserWindow.getAllWindows().length) openWindow()
        return
      }
      quitConfirmed = true
      app.quit()
    })
  })
  // After the question above: the open project is written before its window goes.
  saveBeforeQuit()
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
    void afterLastWindow()
  })
}
