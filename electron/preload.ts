import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Encoder, KeyframeInfo, QueueEvent, QueueState } from '@shared/export'
import { IPC } from '@shared/ipc'
import type { AudioLevels } from '@shared/audio'
import type { EngineStatus } from '@shared/engine'
import type { MediaInfo } from '@shared/media'
import type { CopyResult, ProjectHistory, WorkspaceInfo, WorkspaceProject } from '@shared/workspace'
import type { Theme } from '@shared/theme'
import type {
  CallResult,
  NotifyTarget,
  PublishingAppSettings,
  PublishingEvent,
  PublishingPlatform,
} from '@shared/publishing'
import {
  mediaUrlFor,
  type DirEntry,
  type Platform,
  type PreviewResult,
  type PreviewStatus,
} from '@shared/platform'

const isDev = process.argv.includes('--reel-dev')

const publishing: PublishingPlatform = {
  call: async (method, params) => {
    const result = (await ipcRenderer.invoke(IPC.publishingCall, { method, params })) as CallResult<never>
    if (!result.ok) throw new Error(result.error)
    return result.value
  },
  onEvent: (cb) => {
    const listener = (_e: unknown, event: PublishingEvent) => cb(event)
    ipcRenderer.on(IPC.publishingEvent, listener)
    return () => ipcRenderer.removeListener(IPC.publishingEvent, listener)
  },
  appSettings: () => ipcRenderer.invoke(IPC.publishingApp) as Promise<PublishingAppSettings>,
  setAppSettings: (patch) =>
    ipcRenderer.invoke(IPC.publishingSetApp, patch) as Promise<PublishingAppSettings>,
  pickVideos: () => ipcRenderer.invoke(IPC.publishingPickVideos) as Promise<string[]>,
  pickFolder: (title) => ipcRenderer.invoke(IPC.publishingPickFolder, title) as Promise<string | null>,
  registerRun: (runDir, afterExport) =>
    ipcRenderer.invoke(IPC.publishingRegisterRun, { runDir, afterExport }) as Promise<{ registered: number }>,
  saveCsv: (csv, name) => ipcRenderer.invoke(IPC.publishingSaveCsv, csv, name) as Promise<string | null>,
  openCsv: () => ipcRenderer.invoke(IPC.publishingOpenCsv) as Promise<string | null>,
  pickBackupFile: () => ipcRenderer.invoke(IPC.publishingPickBackup) as Promise<string | null>,
  openBackupsFolder: () => ipcRenderer.invoke(IPC.publishingOpenBackups) as Promise<void>,
  saveSettingsFile: (json) => ipcRenderer.invoke(IPC.publishingSaveSettings, json) as Promise<string | null>,
  openSettingsFile: () => ipcRenderer.invoke(IPC.publishingOpenSettings) as Promise<string | null>,
  onOpen: (cb) => {
    const listener = (_e: unknown, target: NotifyTarget) => cb(target)
    ipcRenderer.on(IPC.publishingOpen, listener)
    // One clicked before the page was listening waits in main.
    void (ipcRenderer.invoke(IPC.publishingPendingOpen) as Promise<NotifyTarget | null>).then(
      (t) => t && cb(t),
    )
    return () => ipcRenderer.removeListener(IPC.publishingOpen, listener)
  },
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url) as Promise<void>,
}

const themeArg = process.argv.find((a) => a.startsWith('--reel-theme='))?.split('=')[1]

const api: Platform = {
  appInfo: {
    version: process.argv.find((a) => a.startsWith('--reel-version='))?.split('=')[1] ?? '',
    platform: process.platform,
    versions: {
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node ?? '',
    },
    dev: isDev,
    theme: themeArg === 'light' || themeArg === 'system' ? themeArg : 'dark',
  },
  openFile: (opts) => ipcRenderer.invoke(IPC.openFile, opts) as Promise<string | null>,
  saveFile: (opts) => ipcRenderer.invoke(IPC.saveFile, opts) as Promise<string | null>,
  mediaUrl: mediaUrlFor,
  probe: (path) => ipcRenderer.invoke(IPC.probe, path) as Promise<MediaInfo>,
  thumbnail: (path, timeSec, width) =>
    ipcRenderer.invoke(IPC.thumbnail, { path, timeSec, width }) as Promise<string>,
  readText: (path) => ipcRenderer.invoke(IPC.readText, path) as Promise<string>,
  writeText: (path, data) => ipcRenderer.invoke(IPC.writeText, { path, data }) as Promise<void>,
  listDir: (kind) => ipcRenderer.invoke(IPC.listDir, kind) as Promise<DirEntry[]>,
  appFilePath: (kind, name) => ipcRenderer.invoke(IPC.appFilePath, { kind, name }) as Promise<string>,
  deleteAppFile: (kind, name) => ipcRenderer.invoke(IPC.deleteAppFile, { kind, name }) as Promise<void>,
  engineStatus: () => ipcRenderer.invoke(IPC.engineStatus) as Promise<EngineStatus>,
  setTheme: (choice) => ipcRenderer.invoke(IPC.setTheme, choice) as Promise<Theme>,
  pickEngineBinary: (kind) => ipcRenderer.invoke(IPC.enginePick, kind) as Promise<EngineStatus>,
  onOpenFiles: (cb) => {
    const listener = (_e: unknown, paths: string[]) => cb(paths)
    ipcRenderer.on(IPC.openFiles, listener)
    void (ipcRenderer.invoke(IPC.pendingFiles) as Promise<string[]>).then(
      (paths) => paths.length && cb(paths),
    )
    return () => ipcRenderer.removeListener(IPC.openFiles, listener)
  },
  onSaveBeforeClose: (save) => {
    const listener = (_e: unknown, id: number) =>
      void save()
        .catch(() => {})
        .then(() => ipcRenderer.invoke(IPC.saveDone, id))
    ipcRenderer.on(IPC.saveNow, listener)
    void ipcRenderer.invoke(IPC.saveReady)
    return () => ipcRenderer.removeListener(IPC.saveNow, listener)
  },
  dropFile: async (file) => {
    const path = webUtils.getPathForFile(file)
    if (!path) throw new Error('Only files from disk can be dropped')
    return (await ipcRenderer.invoke(IPC.dropFile, path)) as {
      path: string
      kind: 'video' | 'project' | 'image' | 'other'
    }
  },
  audioLevels: async (path, onProgress) => {
    const listener = (_e: unknown, p: { path: string; fraction: number }) =>
      p.path === path && onProgress(p.fraction)
    ipcRenderer.on(IPC.audioProgress, listener)
    try {
      return (await ipcRenderer.invoke(IPC.audioLevels, path)) as AudioLevels | null
    } finally {
      ipcRenderer.removeListener(IPC.audioProgress, listener)
    }
  },
  keyframes: (path) => ipcRenderer.invoke(IPC.keyframes, path) as Promise<KeyframeInfo>,
  previewStatus: (path) => ipcRenderer.invoke(IPC.previewStatus, path) as Promise<PreviewStatus>,
  createPreview: async (path, onProgress) => {
    const listener = (_e: unknown, p: { path: string; fraction: number }) =>
      p.path === path && onProgress(p.fraction)
    ipcRenderer.on(IPC.previewProgress, listener)
    try {
      return (await ipcRenderer.invoke(IPC.previewCreate, path)) as PreviewResult
    } finally {
      ipcRenderer.removeListener(IPC.previewProgress, listener)
    }
  },
  cancelPreview: (path) => ipcRenderer.invoke(IPC.previewCancel, path) as Promise<void>,
  recentProjects: () => ipcRenderer.invoke(IPC.recentList) as Promise<string[]>,
  addRecentProject: (path) => ipcRenderer.invoke(IPC.recentAdd, path) as Promise<void>,
  workspaceInfo: () => ipcRenderer.invoke(IPC.workspaceInfo) as Promise<WorkspaceInfo>,
  chooseWorkspace: () => ipcRenderer.invoke(IPC.workspaceChoose) as Promise<WorkspaceInfo | null>,
  workspaceProjects: () => ipcRenderer.invoke(IPC.workspaceProjects) as Promise<WorkspaceProject[]>,
  createWorkspaceProject: (name, importedFrom) =>
    ipcRenderer.invoke(IPC.workspaceCreate, { name, importedFrom }) as Promise<{
      dir: string
      projectPath: string
    }>,
  copyIntoProject: async (projectDir, path, onProgress) => {
    const listener = (_e: unknown, p: { path: string; fraction: number }) =>
      p.path === path && onProgress(p.fraction)
    ipcRenderer.on(IPC.workspaceCopyProgress, listener)
    try {
      return (await ipcRenderer.invoke(IPC.workspaceCopy, { projectDir, path })) as CopyResult
    } finally {
      ipcRenderer.removeListener(IPC.workspaceCopyProgress, listener)
    }
  },
  cancelCopy: () => ipcRenderer.invoke(IPC.workspaceCopyCancel) as Promise<void>,
  projectHistory: (projectDir) =>
    ipcRenderer.invoke(IPC.workspaceHistory, projectDir) as Promise<ProjectHistory>,
  encoders: () => ipcRenderer.invoke(IPC.encoders) as Promise<Encoder[]>,
  encoderSpeeds: () => ipcRenderer.invoke(IPC.encoderSpeeds) as Promise<Partial<Record<Encoder, number>>>,
  outputInfo: (dir) =>
    ipcRenderer.invoke(IPC.outputInfo, dir) as Promise<{
      exists: boolean
      writable: boolean
      freeBytes: number | null
    }>,
  submitExport: (batch) => ipcRenderer.invoke(IPC.exportSubmit, batch) as Promise<{ batchId: string }>,
  retryRun: (runDir) => ipcRenderer.invoke(IPC.exportRetry, runDir) as Promise<{ batchId: string }>,
  cancelExport: (batchId, jobId) => ipcRenderer.invoke(IPC.exportCancel, { batchId, jobId }) as Promise<void>,
  getQueueState: () => ipcRenderer.invoke(IPC.exportState) as Promise<QueueState>,
  onQueueEvent: (cb) => {
    const listener = (_e: unknown, event: QueueEvent) => cb(event)
    ipcRenderer.on(IPC.exportEvent, listener)
    return () => ipcRenderer.removeListener(IPC.exportEvent, listener)
  },
  openFolder: (path) => ipcRenderer.invoke(IPC.openFolder, path) as Promise<void>,
  renderTestFrame: (req) => ipcRenderer.invoke(IPC.testFrame, req) as Promise<string>,
  publishing,
}

contextBridge.exposeInMainWorld('reel', api)
