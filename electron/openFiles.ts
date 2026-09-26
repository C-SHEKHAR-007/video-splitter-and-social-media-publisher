import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import { allowFilePath } from './fileAccess'

/** Project files passed on the command line (file-manager "Open with", or a second launch). */
export function projectFilesFromArgv(argv: string[], cwd = process.cwd()): string[] {
  return argv
    .filter((a) => !a.startsWith('-') && /\.reelproj(\.json)?$/i.test(a))
    .map((a) => resolve(cwd, a))
    .filter((p) => existsSync(p))
}

let pending: string[] = []

export function queueOpenFiles(paths: string[]): void {
  for (const p of paths) allowFilePath(p)
  pending.push(...paths)
}

/** The renderer asks for queued files once it is ready (and gets later ones pushed). */
export function takePendingFiles(): string[] {
  const files = pending
  pending = []
  return files
}

export function sendOpenFiles(win: BrowserWindow, paths: string[]): void {
  for (const p of paths) allowFilePath(p)
  if (paths.length) win.webContents.send(IPC.openFiles, paths)
}
