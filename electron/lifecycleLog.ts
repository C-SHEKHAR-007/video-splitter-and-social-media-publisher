import { app, type BrowserWindow } from 'electron'

function log(message: string): void {
  console.log(`[reel] ${message}`)
}

/** Logs why the app or its processes stop. Cheap, so it stays on in dev and production. */
export function logAppLifecycle(): void {
  app.on('child-process-gone', (_e, d) =>
    log(`child process gone: ${d.type} ${d.reason} (exit ${d.exitCode})`),
  )
  app.on('render-process-gone', (_e, _wc, d) => log(`renderer gone: ${d.reason} (exit ${d.exitCode})`))
  app.on('before-quit', () => log('before-quit'))
  process.on('exit', (code) => log(`main process exit ${code}`))
  process.on('uncaughtException', (err) => log(`uncaught exception: ${err.stack ?? err}`))
}

export function logWindowLifecycle(win: BrowserWindow): void {
  const wc = win.webContents
  wc.on('did-finish-load', () => log(`loaded ${wc.getURL()}`))
  wc.on('did-fail-load', (_e, code, desc, url) => log(`failed to load ${url}: ${desc} (${code})`))
  wc.on('preload-error', (_e, path, err) => log(`preload error in ${path}: ${err.stack ?? err}`))
  wc.on('unresponsive', () => log('window unresponsive'))
  win.on('show', () => log('window shown'))
  win.on('closed', () => log('window closed'))
}
