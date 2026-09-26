import { writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { SpikeResult } from '@shared/dev'
import { IPC } from '@shared/ipc'
import { appDir } from './engine/appDirs'
import { buildFfmpegArgs, jobDuration } from './engine/ffmpegArgs'
import { probe } from './engine/probe'
import { runFfmpeg } from './engine/runner'
import { thumbnail } from './engine/thumbnails'
import { ExportQueue } from './engine/queue'
import { renderTestFrame } from './engine/testFrame'
import {
  cancelSchema,
  existingSchema,
  exportBatchSchema,
  folderSchema,
  openFileSchema,
  pickFolderSchema,
  probeSchema,
  showInFolderSchema,
  spikeSchema,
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

export function registerIpc(opts: { dev: boolean }): void {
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
    return { batchId: await exportQueue.submit(batch) }
  })

  handle(IPC.exportCancel, async (_event, raw) => {
    const { batchId, jobId } = cancelSchema.parse(raw)
    exportQueue.cancel(batchId, jobId)
  })

  handle(IPC.exportState, async () => exportQueue.getState())

  handle(IPC.testFrame, async (_event, raw) => {
    const req = testFrameSchema.parse(raw)
    if (!isMediaPathAllowed(req.sourcePath)) throw new Error('Source not opened through the file dialog')
    return renderTestFrame(req)
  })

  handle(IPC.openFolder, async (_event, raw) => {
    const error = await shell.openPath(folderSchema.parse(raw))
    if (error) throw new Error(error)
  })

  if (!opts.dev) return

  handle(IPC.spikeExport, async (event, raw): Promise<SpikeResult> => {
    const req = spikeSchema.parse(raw)
    if (!isMediaPathAllowed(req.sourcePath)) throw new Error('Source not opened through the file dialog')
    const info = await probe(req.sourcePath)
    const dir = await appDir('spike')
    const stem = basename(req.sourcePath).replace(/\.[^.]+$/, '')
    const framePngPath = join(dir, 'frame.png')
    const outputPath = join(dir, `${stem}_f${req.startFrame}-${req.endFrame - 1}.mp4`)
    await writeFile(framePngPath, req.framePng)

    const job = {
      source: {
        path: req.sourcePath,
        fps: info.fps,
        height: info.height,
        colorSpace: info.colorSpace,
        hasAudio: info.hasAudio,
      },
      startFrame: req.startFrame,
      endFrame: Math.min(req.endFrame, info.frameCount),
      output: { width: 1080, height: 1920, fps: null },
      videoRect: req.videoRect,
      framePngPath,
      outputPath,
      quality: 'balanced' as const,
      includeAudio: true,
      audioFades: true,
    }
    const durationSec = jobDuration(job)
    const result = await runFfmpeg(buildFfmpegArgs(job), {
      durationSec,
      outputPath,
      onProgress: (p) => event.sender.send(IPC.spikeProgress, { fraction: p.fraction, speed: p.speed }),
    })
    return {
      ok: result.ok,
      outputPath,
      elapsedMs: result.elapsedMs,
      durationSec,
      ...(result.ok ? {} : { error: result.stderrTail }),
    }
  })

  handle(IPC.showInFolder, async (_event, raw) => {
    shell.showItemInFolder(showInFolderSchema.parse(raw))
  })
}
