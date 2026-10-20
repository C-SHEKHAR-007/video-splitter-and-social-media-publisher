import { existsSync } from 'node:fs'
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '@shared/ipc'
import { appDir } from './engine/appDirs'
import { availableEncoders, encoderSpeeds, outputInfo } from './engine/capabilities'
import { analyseAudio } from './engine/audioAnalysis'
import { analyseKeyframes } from './engine/fastSplit'
import { probe } from './engine/probe'
import { createProxy, findProxy, needsProxy } from './engine/proxy'
import { busy, setBusy } from './powerSave'
import { notifyExportDone } from './notify'
import { ExportQueue } from './engine/queue'
import { renderTestFrame } from './engine/testFrame'
import { updateConfig } from './engine/config'
import { checkEngine, toolVersion } from './engine/engineCheck'
import { addRecent, listRecent } from './engine/recent'
import { takePendingFiles } from './openFiles'
import { thumbnail } from './engine/thumbnails'
import { allowFilePath, isFilePathAllowed } from './fileAccess'
import {
  appDirKindSchema,
  appFileSchema,
  cancelSchema,
  existingSchema,
  exportBatchSchema,
  folderSchema,
  openFileSchema,
  pickFolderSchema,
  probeSchema,
  readTextSchema,
  saveFileSchema,
  testFrameSchema,
  thumbnailSchema,
  writeTextSchema,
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
    setBusy('export', state.running)
    if (done) notifyExportDone(state)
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
    if (path) {
      // The same dialog opens videos and project files.
      if (/\.(reelproj|json)$/i.test(path)) allowFilePath(path)
      else allowMediaPath(path)
    }
    return path
  })

  handle(IPC.saveFile, async (event, raw) => {
    const { title, defaultName, filters } = saveFileSchema.parse(raw)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title, defaultPath: defaultName, filters }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    allowFilePath(result.filePath)
    return result.filePath
  })

  handle(IPC.readText, async (_event, raw) => {
    const path = readTextSchema.parse(raw)
    if (!isFilePathAllowed(path)) throw new Error('This file was not opened through a file dialog')
    const text = await readFile(path, 'utf8')
    // A project or autosave may reference its source video: allow the preview to stream it.
    try {
      const source = (JSON.parse(text) as { project?: { source?: { path?: unknown } } }).project?.source?.path
      if (typeof source === 'string') allowMediaPath(source)
    } catch {
      /* not JSON; the renderer reports it */
    }
    return text
  })

  handle(IPC.writeText, async (_event, raw) => {
    const { path, data } = writeTextSchema.parse(raw)
    if (!isFilePathAllowed(path)) throw new Error('This file was not chosen through a save dialog')
    await writeFile(path, data, 'utf8')
  })

  handle(IPC.listDir, async (_event, raw) => {
    const dir = await appDir(appDirKindSchema.parse(raw))
    const names = (await readdir(dir)).filter((n) => n.endsWith('.json'))
    const entries = await Promise.all(
      names.map(async (name) => ({
        name,
        path: join(dir, name),
        modifiedMs: (await stat(join(dir, name))).mtimeMs,
      })),
    )
    return entries.sort((a, b) => b.modifiedMs - a.modifiedMs)
  })

  handle(IPC.appFilePath, async (_event, raw) => {
    const { kind, name } = appFileSchema.parse(raw)
    return join(await appDir(kind), name)
  })

  handle(IPC.deleteAppFile, async (_event, raw) => {
    const { kind, name } = appFileSchema.parse(raw)
    await rm(join(await appDir(kind), name), { force: true })
  })

  handle(IPC.engineStatus, async () => checkEngine())

  handle(IPC.enginePick, async (event, raw) => {
    const kind = raw === 'ffprobe' ? 'ffprobe' : 'ffmpeg'
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title: `Choose the ${kind} program`, properties: ['openFile' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0]
    if (path) {
      if (!(await toolVersion(path))) throw new Error(`That file is not a working ${kind}`)
      await updateConfig(kind === 'ffmpeg' ? { ffmpegPath: path } : { ffprobePath: path })
    }
    return checkEngine()
  })

  handle(IPC.pendingFiles, async () => takePendingFiles())

  handle(IPC.dropFile, async (_event, raw) => {
    const path = probeSchema.parse(raw)
    const ext = path.toLowerCase().split('.').pop() ?? ''
    if (['mp4', 'm4v', 'mov', 'webm', 'mkv'].includes(ext)) {
      allowMediaPath(path)
      return { path, kind: 'video' }
    }
    if (ext === 'reelproj' || path.toLowerCase().endsWith('.reelproj.json')) {
      allowFilePath(path)
      return { path, kind: 'project' }
    }
    if (['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(ext)) return { path, kind: 'image' }
    return { path, kind: 'other' }
  })

  const audioJobs = new Map<string, ReturnType<typeof analyseAudio>>()
  handle(IPC.audioLevels, async (event, raw) => {
    const path = probeSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    // Several callers (waveform, auto-split) share one decode.
    let job = audioJobs.get(path)
    if (!job) {
      job = probe(path).then((info) =>
        analyseAudio(path, info, (f) => event.sender.send(IPC.audioProgress, { path, fraction: f })),
      )
      audioJobs.set(path, job)
      void job.finally(() => audioJobs.delete(path)).catch(() => {})
    }
    return job
  })

  handle(IPC.keyframes, async (_event, raw) => {
    const path = probeSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    return analyseKeyframes(path, await probe(path))
  })

  // One preview-copy run per source; a restart aborts the old run and waits for it to stop first.
  const previewJobs = new Map<string, { controller: AbortController; done: Promise<unknown> }>()

  handle(IPC.previewStatus, async (_event, raw) => {
    const path = probeSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    const info = await probe(path)
    const proxyPath = await findProxy(path)
    if (proxyPath) allowMediaPath(proxyPath)
    const reason = info.hdr
      ? `HDR (${info.hdr.toUpperCase()})`
      : needsProxy(info)
        ? info.videoCodec.toUpperCase()
        : null
    return { needed: needsProxy(info), proxyPath, reason }
  })

  handle(IPC.previewCreate, async (event, raw) => {
    const path = probeSchema.parse(raw)
    if (!isMediaPathAllowed(path)) throw new Error('This file was not opened through the file dialog')
    const previous = previewJobs.get(path)
    const controller = new AbortController()
    const run = (async () => {
      if (previous) {
        previous.controller.abort()
        await previous.done.catch(() => {})
      }
      const info = await probe(path)
      return busy('preview', () =>
        createProxy(path, info, {
          signal: controller.signal,
          onProgress: (p) => event.sender.send(IPC.previewProgress, { path, fraction: p.fraction }),
        }),
      )
    })()
    previewJobs.set(path, { controller, done: run })
    const result = await run.finally(() => {
      // Only remove our own entry; a newer run may have replaced it.
      if (previewJobs.get(path)?.controller === controller) previewJobs.delete(path)
    })
    if (result.path) allowMediaPath(result.path)
    return { ok: result.ok, proxyPath: result.path, cancelled: result.cancelled, error: result.error }
  })

  handle(IPC.previewCancel, async (_event, raw) => {
    previewJobs.get(probeSchema.parse(raw))?.controller.abort()
  })

  handle(IPC.recentList, async () => {
    const list = await listRecent()
    for (const p of list) allowFilePath(p)
    return list
  })

  handle(IPC.recentAdd, async (_event, raw) => {
    const path = readTextSchema.parse(raw)
    if (!isFilePathAllowed(path)) throw new Error('Unknown project file')
    await addRecent(path)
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
    if (batch.mode === 'reencode' && !(await availableEncoders()).includes(batch.encoder))
      throw new Error(`Encoder not available: ${batch.encoder}`)
    return { batchId: await exportQueue.submit(batch) }
  })

  handle(IPC.exportCancel, async (_event, raw) => {
    const { batchId, jobId } = cancelSchema.parse(raw)
    exportQueue.cancel(batchId, jobId)
  })

  handle(IPC.exportState, async () => exportQueue.getState())

  handle(IPC.encoders, async () => availableEncoders())

  handle(IPC.encoderSpeeds, async () => encoderSpeeds())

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
