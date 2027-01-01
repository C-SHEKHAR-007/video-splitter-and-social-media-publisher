import { app, BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { IPC } from '@shared/ipc'
import { SaveGate } from './saveGate'

const gate = new SaveGate<WebContents>((page, id) => page.send(IPC.saveNow, id))

/** The window saves its project before it closes. */
export function saveBeforeClose(win: BrowserWindow): void {
  gate.guardWindow(win)
}

/** Every way of quitting waits for the save too. Register after the before-quit listener that asks. */
export function saveBeforeQuit(): void {
  app.on('before-quit', (event) => gate.onBeforeQuit(event, BrowserWindow.getAllWindows(), () => app.quit()))
}

type Handle = <T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T>) => void

export function registerSaveBeforeClose(handle: Handle): void {
  handle(IPC.saveReady, async (event) => {
    const page = event.sender
    gate.pageReady(page)
    page.once('did-start-loading', () => gate.pageGone(page))
  })
  handle(IPC.saveDone, async (_event, id) => {
    if (typeof id === 'number') gate.answered(id)
  })
}
