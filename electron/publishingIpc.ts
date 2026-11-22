import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { isDeveloperLink } from '@shared/developer'
import { IPC } from '@shared/ipc'
import {
  AfterExportSchema,
  parseCall,
  PublishingAppSettingsSchema,
  type PublishingAppSettings,
} from '@shared/publishing'
import { readConfig, updateConfig } from './engine/config'
import { readManifest, workspaceRoot } from './engine/workspace'
import { isInWorkspace } from './engine/workspace'
import { MOCK_PUBLISHING_DIR, PUBLISHING_DIR } from './publisher/core/config/paths'
import { allowMediaPath, isMediaPathAllowed, isVideoPath, VIDEO_EXTENSIONS } from './mediaAccess'
import { registerOpenTarget } from './openTarget'
import { publisherHost } from './publisherHost'

type Handle = <T>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T>) => void

/** Folders picked in a dialog this session: the only ones the window may scan or import from. */
const pickedFolders = new Set<string>()
let lastCsvPath: string | null = null
/** Backup files picked in the Restore dialog this session: the only outside files a restore may read. */
const pickedBackups = new Set<string>()
let lastSettingsPath: string | null = null

export const isMockMeta = () => process.env['REEL_MOCK_META'] === '1'

export function publishingAppSettings(): PublishingAppSettings {
  const c = readConfig()
  return {
    background: c.publishingBackground ?? true,
    startAtLogin: c.startAtLogin ?? false,
    mockMeta: isMockMeta(),
  }
}

const autostartFile = () => join(homedir(), '.config', 'autostart', 'reel-studio.desktop')

/** A path for a desktop entry's Exec line: quoted, with the characters the spec reserves escaped. */
export function desktopExecArg(path: string): string {
  return `"${path.replace(/[\\"`$]/g, (c) => `\\${c}`).replace(/%/g, '%%')}"`
}

/** Start at login: a desktop entry that opens the app in the tray (--background). */
export async function setStartAtLogin(on: boolean): Promise<void> {
  if (process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: on, args: ['--background'] })
    return
  }
  if (!on) {
    await rm(autostartFile(), { force: true })
    return
  }
  const exec = process.env['APPIMAGE'] ?? process.execPath
  await mkdir(join(homedir(), '.config', 'autostart'), { recursive: true })
  await writeFile(
    autostartFile(),
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Reel Studio',
      'Comment=Keeps scheduled Facebook and Instagram posts going',
      `Exec=${desktopExecArg(exec)} --background`,
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n'),
  )
}

const folderTitle = z.string().max(200)
const registerRunSchema = z.object({ runDir: z.string().min(1).max(4096), afterExport: AfterExportSchema })

export function registerPublishingIpc(handle: Handle): void {
  registerOpenTarget(handle)
  handle(IPC.publishingCall, async (_event, raw) => {
    const { method, params } = parseCall(raw)
    // Files and folders must have come from a dialog the user answered.
    if (method === 'addVideos') {
      const p = params as { paths: string[] }
      if (!p.paths.every((path) => isMediaPathAllowed(path) && isVideoPath(path)))
        throw new Error('Choose the videos with the Add videos dialog')
    }
    if (method === 'scanFolder' && !pickedFolders.has(resolve((params as { dir: string }).dir)))
      throw new Error('Choose the folder with the Scan folder dialog')
    if (
      (method === 'reelCliImportPreview' || method === 'importFromReelCli' || method === 'useReelCliPage') &&
      !pickedFolders.has(resolve((params as { path: string }).path))
    )
      throw new Error('Choose the reel-cli folder with the dialog')
    if (method === 'restoreBackup') {
      const path = (params as { path?: string }).path
      if (path && !pickedBackups.has(resolve(path))) throw new Error('Choose the backup with the dialog')
    }
    return publisherHost.call(method, params)
  })

  handle(IPC.publishingApp, async () => publishingAppSettings())

  handle(IPC.publishingSetApp, async (_event, raw) => {
    const patch = PublishingAppSettingsSchema.parse(raw)
    if (patch.startAtLogin !== undefined) await setStartAtLogin(patch.startAtLogin)
    await updateConfig({
      ...(patch.background !== undefined ? { publishingBackground: patch.background } : {}),
      ...(patch.startAtLogin !== undefined ? { startAtLogin: patch.startAtLogin } : {}),
    })
    return publishingAppSettings()
  })

  handle(IPC.publishingPickVideos, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Add videos to publishing',
      filters: [{ name: 'Videos', extensions: VIDEO_EXTENSIONS }],
      properties: ['openFile' as const, 'multiSelections' as const],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled) return []
    const paths = result.filePaths.filter(isVideoPath)
    for (const p of paths) allowMediaPath(p)
    return paths
  })

  handle(IPC.publishingPickFolder, async (event, raw) => {
    const title = folderTitle.parse(raw)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title, properties: ['openDirectory' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const dir = result.canceled ? null : (result.filePaths[0] ?? null)
    if (dir) pickedFolders.add(resolve(dir))
    return dir
  })

  handle(IPC.publishingRegisterRun, async (_event, raw) => {
    const { runDir, afterExport } = registerRunSchema.parse(raw)
    if (!isInWorkspace(runDir)) throw new Error('Only export runs in the workspace can be sent to publishing')
    const manifest = await readManifest(runDir)
    const run = { ...manifest, afterExport: { ...afterExport, enabled: true } }
    let registered = 0
    for (const job of manifest.jobs.filter((j) => j.status === 'done')) {
      publisherHost.partDone(runDir, run, job)
      registered += 1
    }
    return { registered }
  })

  handle(IPC.publishingSaveCsv, async (event, raw, rawName) => {
    const csv = z.string().max(50_000_000).parse(raw)
    const name = z
      .string()
      .regex(/^[\w .-]+\.csv$/)
      .max(100)
      .optional()
      .parse(rawName)
    const win = BrowserWindow.fromWebContents(event.sender)
    const folder = lastCsvPath ? dirname(lastCsvPath) : app.getPath('documents')
    const options = {
      title: name ? 'Save as CSV' : 'Export the publishing library as CSV',
      defaultPath: name ? join(folder, name) : (lastCsvPath ?? join(folder, 'reels.csv')),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, csv, 'utf8')
    lastCsvPath = result.filePath
    return result.filePath
  })

  handle(IPC.publishingOpenCsv, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Import a CSV',
      defaultPath: lastCsvPath ?? app.getPath('documents'),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
      properties: ['openFile' as const],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0]
    if (!path) return null
    lastCsvPath = path
    return readFile(path, 'utf8')
  })

  handle(IPC.publishingPickBackup, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Restore publishing data from a backup',
      defaultPath: app.getPath('documents'),
      filters: [{ name: 'Reel Studio backup', extensions: ['db'] }],
      properties: ['openFile' as const],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    if (path) pickedBackups.add(resolve(path))
    return path
  })

  handle(IPC.publishingOpenBackups, async () => {
    const dir = join(workspaceRoot(), isMockMeta() ? MOCK_PUBLISHING_DIR : PUBLISHING_DIR, 'backups')
    await mkdir(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  })

  handle(IPC.publishingSaveSettings, async (event, raw) => {
    const json = z.string().max(5_000_000).parse(raw)
    const win = BrowserWindow.fromWebContents(event.sender)
    const stamp = new Date().toISOString().slice(0, 10)
    const options = {
      title: 'Export publishing settings',
      defaultPath: lastSettingsPath ?? join(app.getPath('documents'), `reel-studio-settings-${stamp}.json`),
      filters: [{ name: 'Reel Studio settings', extensions: ['json'] }],
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, json, 'utf8')
    lastSettingsPath = result.filePath
    return result.filePath
  })

  handle(IPC.publishingOpenSettings, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Import publishing settings',
      defaultPath: lastSettingsPath ?? app.getPath('documents'),
      filters: [{ name: 'Reel Studio settings', extensions: ['json'] }],
      properties: ['openFile' as const],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0]
    if (!path) return null
    lastSettingsPath = path
    return readFile(path, 'utf8')
  })

  handle(IPC.openExternal, async (_event, raw) => {
    const url = new URL(z.string().max(2000).parse(raw))
    const allowed = [
      'www.facebook.com',
      'facebook.com',
      'business.facebook.com',
      'www.instagram.com',
      'developers.facebook.com',
    ]
    // About's developer links are allowed one by one (shared/developer.ts).
    if (isDeveloperLink(url.toString())) {
      await shell.openExternal(url.toString())
      return
    }
    if (url.protocol !== 'https:' || !allowed.includes(url.hostname))
      throw new Error('Only Facebook and Instagram links open from here')
    await shell.openExternal(url.toString())
  })
}
