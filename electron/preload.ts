import { contextBridge, ipcRenderer } from 'electron'
import type { SpikeProgress, SpikeRequest, SpikeResult } from '@shared/dev'
import { IPC } from '@shared/ipc'
import type { MediaInfo } from '@shared/media'
import { mediaUrlFor, type Platform } from '@shared/platform'

// Methods for later phases reject until they are wired up.
function notYet(phase: number, name: string): () => Promise<never> {
  return () => Promise.reject(new Error(`${name} is not implemented yet (Phase ${phase})`))
}

const isDev = process.argv.includes('--reel-dev')

const api: Platform = {
  appInfo: {
    platform: process.platform,
    versions: {
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node ?? '',
    },
  },
  openFile: (opts) => ipcRenderer.invoke(IPC.openFile, opts) as Promise<string | null>,
  saveFile: notYet(7, 'saveFile'),
  pickFolder: notYet(6, 'pickFolder'),
  mediaUrl: mediaUrlFor,
  probe: (path) => ipcRenderer.invoke(IPC.probe, path) as Promise<MediaInfo>,
  thumbnail: (path, timeSec, width) =>
    ipcRenderer.invoke(IPC.thumbnail, { path, timeSec, width }) as Promise<string>,
  readText: notYet(7, 'readText'),
  writeText: notYet(7, 'writeText'),
  listDir: notYet(7, 'listDir'),
  submitExport: notYet(6, 'submitExport'),
  cancelExport: notYet(6, 'cancelExport'),
  getQueueState: notYet(6, 'getQueueState'),
  onQueueEvent: () => () => {},
  openFolder: notYet(6, 'openFolder'),
  ...(isDev
    ? {
        dev: {
          spikeExport: async (req: SpikeRequest, onProgress: (p: SpikeProgress) => void) => {
            const listener = (_e: unknown, p: SpikeProgress) => onProgress(p)
            ipcRenderer.on(IPC.spikeProgress, listener)
            try {
              return (await ipcRenderer.invoke(IPC.spikeExport, req)) as SpikeResult
            } finally {
              ipcRenderer.removeListener(IPC.spikeProgress, listener)
            }
          },
          showInFolder: (path: string) => ipcRenderer.invoke(IPC.showInFolder, path) as Promise<void>,
        },
      }
    : {}),
}

contextBridge.exposeInMainWorld('reel', api)
