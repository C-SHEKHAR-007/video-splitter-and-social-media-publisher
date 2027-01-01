import { mediaUrlFor, type Platform } from '@shared/platform'
import type { PublishingPlatform } from '@shared/publishing'

function unavailable(): Promise<never> {
  return Promise.reject(new Error('Not available outside Electron'))
}

/** Publishing outside Electron: nothing to talk to; tests pass their own `call`. */
export function createMockPublishing(overrides: Partial<PublishingPlatform> = {}): PublishingPlatform {
  return {
    call: unavailable,
    onEvent: () => () => {},
    appSettings: async () => ({ background: true, startAtLogin: false, mockMeta: false }),
    setAppSettings: async () => ({ background: true, startAtLogin: false, mockMeta: false }),
    pickVideos: async () => [],
    pickFolder: async () => null,
    registerRun: unavailable,
    saveCsv: async () => null,
    openCsv: async () => null,
    openExternal: async () => {},
    pickBackupFile: async () => null,
    openBackupsFolder: async () => {},
    saveSettingsFile: async () => null,
    openSettingsFile: async () => null,
    onOpen: () => () => {},
    ...overrides,
  }
}

/** Used in tests and when the renderer is opened in a plain browser. */
export function createMockPlatform(overrides: Partial<Platform> = {}): Platform {
  return {
    appInfo: {
      version: '',
      platform: 'browser',
      versions: { electron: '', chrome: '', node: '' },
      dev: false,
      theme: 'dark',
    },
    setTheme: async (choice) =>
      choice === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : choice,
    openFile: unavailable,
    saveFile: unavailable,
    mediaUrl: mediaUrlFor,
    probe: unavailable,
    thumbnail: unavailable,
    readText: unavailable,
    writeText: unavailable,
    listDir: async () => [],
    appFilePath: unavailable,
    deleteAppFile: unavailable,
    engineStatus: async () => ({
      ffmpeg: { path: 'ffmpeg', ok: true, version: 'mock' },
      ffprobe: { path: 'ffprobe', ok: true, version: 'mock' },
    }),
    pickEngineBinary: unavailable,
    onOpenFiles: () => () => {},
    onSaveBeforeClose: () => () => {},
    dropFile: unavailable,
    audioLevels: async () => null,
    keyframes: async () => ({ keyframes: [0], copyable: false, reason: null }),
    previewStatus: async () => ({ needed: false, proxyPath: null, reason: null }),
    createPreview: unavailable,
    cancelPreview: async () => {},
    recentProjects: async () => [],
    addRecentProject: async () => {},
    workspaceInfo: async () => ({ root: '/workspace', defaultRoot: '/workspace' }),
    chooseWorkspace: unavailable,
    workspaceProjects: async () => [],
    createWorkspaceProject: unavailable,
    copyIntoProject: unavailable,
    cancelCopy: async () => {},
    projectHistory: async () => ({ events: [], runs: [] }),
    encoders: async () => ['libx264'],
    encoderSpeeds: async () => ({}),
    outputInfo: async () => ({ exists: true, writable: true, freeBytes: null }),
    submitExport: unavailable,
    retryRun: unavailable,
    cancelExport: unavailable,
    getQueueState: async () => ({ batchId: null, runDir: null, running: false, jobs: [] }),
    onQueueEvent: () => () => {},
    openFolder: unavailable,
    renderTestFrame: unavailable,
    publishing: createMockPublishing(),
    ...overrides,
  }
}
