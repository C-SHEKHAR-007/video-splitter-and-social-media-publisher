import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '@shared/ipc'
import type { NotifyTarget } from '@shared/publishing'
import { createMainWindow } from './window'

/*
 * Clicking a notification or a tray item opens the window at that place (PLAN rev 20). The window may
 * not exist or not be listening yet (closed to the tray, still loading): the target then waits until
 * the page asks for it.
 */

let pending: NotifyTarget | null = null
/** The page has subscribed (it asked for a waiting target), so a target can be sent straight away. */
const listening = new WeakSet<Electron.WebContents>()

/** Brings the window up (or opens it). */
export function showWindow(): BrowserWindow {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return createMainWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

export function openAt(target: NotifyTarget): void {
  const win = showWindow()
  const wc = win.webContents
  if (listening.has(wc) && !wc.isLoading()) {
    pending = null
    wc.send(IPC.publishingOpen, target)
    return
  }
  pending = target
  // A reload or a new page subscribes again.
  wc.once('did-start-loading', () => listening.delete(wc))
}

type Handle = <T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T>) => void

export function registerOpenTarget(handle: Handle): void {
  handle(IPC.publishingPendingOpen, async (event) => {
    const wc = event.sender
    listening.add(wc)
    wc.once('did-start-loading', () => listening.delete(wc))
    const t = pending
    pending = null
    return t
  })
}
