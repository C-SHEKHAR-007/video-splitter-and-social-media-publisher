import { mediaUrlFor, type Platform } from '@shared/platform'

function unavailable(): Promise<never> {
  return Promise.reject(new Error('Not available outside Electron'))
}

/** Used in tests and when the renderer is opened in a plain browser. */
export function createMockPlatform(overrides: Partial<Platform> = {}): Platform {
  return {
    appInfo: { platform: 'browser', versions: { electron: '', chrome: '', node: '' } },
    openFile: unavailable,
    saveFile: unavailable,
    pickFolder: unavailable,
    mediaUrl: mediaUrlFor,
    probe: unavailable,
    thumbnail: unavailable,
    readText: unavailable,
    writeText: unavailable,
    listDir: async () => [],
    existingOutputs: async () => [],
    submitExport: unavailable,
    cancelExport: unavailable,
    getQueueState: async () => ({ batchId: null, outputDir: null, running: false, jobs: [] }),
    onQueueEvent: () => () => {},
    openFolder: unavailable,
    renderTestFrame: unavailable,
    ...overrides,
  }
}
