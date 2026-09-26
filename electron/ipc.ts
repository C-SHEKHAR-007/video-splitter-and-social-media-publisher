import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '@shared/ipc'
import { availableEncoders, outputInfo } from './engine/capabilities'
import { probe } from './engine/probe'
import { ExportQueue } from './engine/queue'
import { renderTestFrame } from './engine/testFrame'
import { thumbnail } from './engine/thumbnails'
import {
  cancelSchema,
  existingSchema,
  exportBatchSchema,
  folderSchema,
  openFileSchema,
  pickFolderSchema,
  probeSchema,
  testFrameSchema,
  thumbnailSchema,
} from './ipcSchemas'
import { allowMediaPath, isMediaPathAllowed } from './mediaAccess'

/** Only our own page may call into main. */
function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? ''
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const trusted = url.startsWith('file://') || (devUrl !== undefined && url.startsWith(devUrl))
  if (!trusted) throw new Error(`Untrusted IPC sender: ${url}`)
}

function handle<T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T>): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event)
    return fn(event, ...args)
  })
}

export const exportQueue = new ExportQueue()

export function registerIpc(): void {
  // Broadcast queue changes to every window, so a reloaded window can pick up where it was (fix A2).
  exportQueue.onChange((state, done) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(
        IPC.exportEvent,
        done ? { type: 'batch-done', batchId: state.batchId, state } : { type: 'state', state },
      )
    }
  })

  handle(IPC.openFile, async (event, raw) => {
    const { title, filters } = openFileSchema.parse(raw)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title, filters, properties: ['openFile' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    if (path) allowMediaPath(path)
    return path
  })

  handle(IPC.probe, async (_event, raw) => {
    const path = probeSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    return probe(path)
  })

  handle(IPC.thumbnail, async (_event, raw) => {
    const { path, timeSec, width } = thumbnailSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    return thumbnail(path, timeSec, width)
  })

  handle(IPC.pickFolder, async (event, raw) => {
    const { title } = pickFolderSchema.parse(raw)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title, properties: ['openDirectory' as const, 'createDirectory' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  handle(IPC.exportExisting, async (_event, raw) => {
    const { outputDir, fileNames } = existingSchema.parse(raw)
    return fileNames.filter((n) => existsSync(join(outputDir, n)))
  })

  handle(IPC.exportSubmit, async (_event, raw) => {
    const batch = exportBatchSchema.parse(raw)
    if (!isMediaPathAllowed(batch.sourcePath)) throw new Error('Source not opened through the file dialog')
    if (!(await availableEncoders()).includes(batch.encoder))
      throw new Error(`Encoder not available: ${batch.encoder}`)
    return { batchId: await exportQueue.submit(batch) }
  })

  handle(IPC.exportCancel, async (_event, raw) => {
    const { batchId, jobId } = cancelSchema.parse(raw)
    exportQueue.cancel(batchId, jobId)
  })

  handle(IPC.exportState, async () => exportQueue.getState())

  handle(IPC.encoders, async () => availableEncoders())

  handle(IPC.outputInfo, async (_event, raw) => outputInfo(folderSchema.parse(raw)))

  handle(IPC.testFrame, async (_event, raw) => {
    const req = testFrameSchema.parse(raw)
    if (!isMediaPathAllowed(req.sourcePath)) throw new Error('Source not opened through the file dialog')
    return renderTestFrame(req)
  })

  handle(IPC.openFolder, async (_event, raw) => {
    const error = await shell.openPath(folderSchema.parse(raw))
    if (error) throw new Error(error)
  })
}
