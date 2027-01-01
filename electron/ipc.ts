import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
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
import { allowFilePath, isFilePathAllowed, withExtension } from './fileAccess'
import {
  chosenWorkspace,
  copySource,
  createProject,
  isInWorkspace,
  listProjects,
  manifestPath,
  projectDirOf,
  projectHistory,
  workspaceInfo,
} from './engine/workspace'
import {
  appDirKindSchema,
  appFileSchema,
  cancelSchema,
  copySourceSchema,
  exportBatchSchema,
  folderSchema,
  openFileSchema,
  probeSchema,
  createProjectSchema,
  readTextSchema,
  saveFileSchema,
  testFrameSchema,
  thumbnailSchema,
  writeTextSchema,
} from './ipcSchemas'
import { allowMediaPath, isMediaPathAllowed, isVideoPath } from './mediaAccess'
import { publisherHost } from './publisherHost'
import { registerPublishingIpc } from './publishingIpc'
import { registerSaveBeforeClose } from './saveBeforeClose'
import { writeAtomic } from './engine/cacheFiles'
import { chooseTheme } from './theme'

/** Only our own page may call into main. */
function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? ''
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const trusted = url.startsWith('file://') || (devUrl !== undefined && url.startsWith(devUrl))
  if (!trusted) throw new Error(`Untrusted IPC sender: ${url}`)
}

/** A project folder directly inside the workspace's projects/. */
function assertProjectDir(dir: string): string {
  if (projectDirOf(dir) !== resolve(dir)) throw new Error('Not a workspace project folder')
  return resolve(dir)
}

function assertInWorkspace(path: string): string {
  if (!isInWorkspace(path)) throw new Error('Only folders in the workspace can be used')
  return resolve(path)
}

function handle<T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T>): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event)
    return fn(event, ...args)
  })
}

export const exportQueue = new ExportQueue()

/**
 * Progress for the window that asked. It may have been closed meanwhile (the app keeps running in the
 * tray): the message is dropped instead of throwing in the middle of the work.
 */
function sendTo(wc: Electron.WebContents, channel: string, payload: unknown): void {
  if (!wc.isDestroyed()) wc.send(channel, payload)
}

export function registerIpc(): void {
  registerSaveBeforeClose(handle)
  // Finished parts of a run that asked for "After export" go to publishing as they finish.
  exportQueue.onPartDone((runDir, manifest, job) => publisherHost.partDone(runDir, manifest, job))
  registerPublishingIpc(handle)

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

  handle(IPC.setTheme, async (_event, raw) => chooseTheme(z.enum(['dark', 'light', 'system']).parse(raw)))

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
    // Linux dialogs return the name as typed: the file is the one with its extension.
    const path = withExtension(result.filePath, filters[0]?.extensions ?? [])
    // The dialog asked about replacing the name it saw, not this one.
    if (path !== result.filePath && (await stat(path).catch(() => null))) {
      const ask = {
        type: 'question' as const,
        buttons: ['Cancel', 'Replace'],
        defaultId: 0,
        cancelId: 0,
        message: `Replace “${basename(path)}”?`,
        detail: 'A file with this name already exists in that folder.',
      }
      const { response } = win ? await dialog.showMessageBox(win, ask) : await dialog.showMessageBox(ask)
      if (response !== 1) return null
    }
    allowFilePath(path)
    return path
  })

  handle(IPC.readText, async (_event, raw) => {
    const path = readTextSchema.parse(raw)
    if (!isFilePathAllowed(path)) throw new Error('This file was not opened through a file dialog')
    const text = await readFile(path, 'utf8')
    // A project picked from outside the workspace (or an autosave) may reference its video: allow that video
    // (and only a video) so it can be copied into the workspace. Workspace videos are always allowed.
    try {
      const source = (JSON.parse(text) as { project?: { source?: { path?: unknown } } }).project?.source?.path
      if (typeof source === 'string' && isVideoPath(source)) allowMediaPath(source)
    } catch {
      /* not JSON; the renderer reports it */
    }
    return text
  })

  handle(IPC.writeText, async (_event, raw) => {
    const { path, data } = writeTextSchema.parse(raw)
    if (!isFilePathAllowed(path)) throw new Error('This file was not chosen through a save dialog')
    // Written beside it and swapped in: a crash or full disk mid-save never leaves a cut-off project.
    await writeAtomic(path, data)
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
      void publisherHost.useMediaTools()
    }
    return checkEngine()
  })

  handle(IPC.pendingFiles, async () => takePendingFiles())

  handle(IPC.dropFile, async (_event, raw) => {
    const path = probeSchema.parse(raw)
    const ext = path.toLowerCase().split('.').pop() ?? ''
    if (isVideoPath(path)) {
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
        analyseAudio(path, info, (f) => sendTo(event.sender, IPC.audioProgress, { path, fraction: f })),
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
          onProgress: (p) => sendTo(event.sender, IPC.previewProgress, { path, fraction: p.fraction }),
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

  handle(IPC.workspaceInfo, async () => workspaceInfo())

  handle(IPC.workspaceChoose, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Choose the Reel Studio workspace folder',
      defaultPath: workspaceInfo().root,
      properties: ['openDirectory' as const, 'createDirectory' as const],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const dir = result.canceled ? null : result.filePaths[0]
    if (!dir) return null
    const before = chosenWorkspace()
    await updateConfig({ workspaceRoot: dir })
    // Publishing data lives in the workspace (publishing/), so it moves with it.
    const moved = await publisherHost.setWorkspace(workspaceInfo().root)
    if (!moved.ok) {
      // Half moved would split projects from their posts: stay with the folder that worked.
      await updateConfig({ workspaceRoot: before ?? undefined })
      await publisherHost.setWorkspace(workspaceInfo().root)
      throw new Error(`That folder can’t be used as the workspace: ${moved.error}`)
    }
    return workspaceInfo()
  })

  handle(IPC.workspaceProjects, async () => listProjects())

  handle(IPC.workspaceCreate, async (_event, raw) => {
    const { name, importedFrom } = createProjectSchema.parse(raw)
    return createProject(name, importedFrom)
  })

  // One copy at a time (importing is a modal step).
  let copyController: AbortController | null = null
  handle(IPC.workspaceCopy, async (event, raw) => {
    const { projectDir, path } = copySourceSchema.parse(raw)
    const dir = assertProjectDir(projectDir)
    if (!isMediaPathAllowed(path) || !isVideoPath(path))
      throw new Error('This video was not opened through the file dialog')
    copyController?.abort()
    const controller = new AbortController()
    copyController = controller
    try {
      return await busy('copy', () =>
        copySource(dir, path, {
          signal: controller.signal,
          onProgress: (fraction) => sendTo(event.sender, IPC.workspaceCopyProgress, { path, fraction }),
        }),
      )
    } finally {
      if (copyController === controller) copyController = null
    }
  })

  handle(IPC.workspaceCopyCancel, async () => copyController?.abort())

  handle(IPC.workspaceHistory, async (_event, raw) =>
    projectHistory(assertProjectDir(folderSchema.parse(raw))),
  )

  handle(IPC.exportSubmit, async (_event, raw) => {
    const batch = exportBatchSchema.parse(raw)
    batch.projectDir = assertProjectDir(batch.projectDir)
    if (!isMediaPathAllowed(batch.sourcePath)) throw new Error('Source not opened through the file dialog')
    if (batch.mode === 'reencode' && !(await availableEncoders()).includes(batch.encoder))
      throw new Error(`Encoder not available: ${batch.encoder}`)
    return { batchId: await exportQueue.submit(batch) }
  })

  handle(IPC.exportRetry, async (_event, raw) => {
    const runDir = assertInWorkspace(folderSchema.parse(raw))
    if (!projectDirOf(runDir) || !(await stat(manifestPath(runDir)).catch(() => null)))
      throw new Error('Not an export run folder')
    return { batchId: await exportQueue.retry(runDir) }
  })

  handle(IPC.exportCancel, async (_event, raw) => {
    const { batchId, jobId } = cancelSchema.parse(raw)
    exportQueue.cancel(batchId, jobId)
  })

  handle(IPC.exportState, async () => exportQueue.getState())

  handle(IPC.encoders, async () => availableEncoders())

  handle(IPC.encoderSpeeds, async () => encoderSpeeds())

  handle(IPC.outputInfo, async (_event, raw) => outputInfo(assertInWorkspace(folderSchema.parse(raw))))

  handle(IPC.testFrame, async (_event, raw) => {
    const req = testFrameSchema.parse(raw)
    if (!isMediaPathAllowed(req.sourcePath)) throw new Error('Source not opened through the file dialog')
    return renderTestFrame(req)
  })

  handle(IPC.openFolder, async (_event, raw) => {
    const dir = assertInWorkspace(folderSchema.parse(raw))
    // Folders only: opening a file would launch it (a script, a .desktop file) with its default app.
    if (!(await stat(dir)).isDirectory()) throw new Error('That is not a folder')
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  })
}
