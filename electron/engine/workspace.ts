import { constants, createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  PROJECT_FILE,
  type CopyResult,
  type HistoryEvent,
  type ProjectHistory,
  type RunManifest,
  type RunSummary,
  type WorkspaceInfo,
  type WorkspaceProject,
} from '@shared/workspace'
import { writeAtomic } from './cacheFiles'
import { readConfig } from './config'
import { truncateBytes } from '@shared/text'

let defaultParent = join(homedir(), 'Videos')

/** Main passes the platform's Videos folder (XDG aware) once Electron is ready. */
export function setVideosFolder(path: string): void {
  defaultParent = path
}

export function workspaceInfo(): WorkspaceInfo {
  const defaultRoot = join(defaultParent, 'Reel Studio')
  const root = process.env['REEL_WORKSPACE'] || readConfig().workspaceRoot || defaultRoot
  return { root: resolve(root), defaultRoot }
}

/** The workspace the user picked in the app, or null for the default one. */
export function chosenWorkspace(): string | null {
  const root = process.env['REEL_WORKSPACE'] ? undefined : readConfig().workspaceRoot
  return root ? resolve(root) : null
}

export const workspaceRoot = (): string => workspaceInfo().root
const projectsDir = () => join(workspaceRoot(), 'projects')

/** True for the workspace folder itself and anything inside it. */
export function isInWorkspace(path: string): boolean {
  const root = workspaceRoot()
  const abs = resolve(path)
  return abs === root || abs.startsWith(root + sep)
}

/** The project folder a path belongs to, or null outside the workspace. */
export function projectDirOf(path: string): string | null {
  const rel = relative(projectsDir(), resolve(path))
  if (!rel || rel.startsWith('..') || rel.startsWith(sep)) return null
  return join(projectsDir(), rel.split(sep)[0]!)
}

/** A folder name that works on every file system: no separators or reserved characters, ≤ 80 chars, ≤ 200 bytes. */
export function safeFolderName(name: string): string {
  const short = [...name.replace(/[/\\:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ')].slice(0, 80).join('')
  const cleaned = truncateBytes(short, MAX_NAME_BYTES)
    .trim()
    .replace(/^\.+|\.+$/g, '')
  return cleaned || 'Untitled'
}

/** Linux allows 255 bytes per name (an emoji is 4 or more, a Hindi letter 3): leaves room for " (2)" and ".mp4". */
const MAX_NAME_BYTES = 200

/** `name`, or `name (2)`, `name (3)`… — the first that doesn't exist in `parent`. */
async function freeName(parent: string, name: string): Promise<string> {
  const taken = new Set((await readdir(parent).catch(() => [])).map((n) => n.toLowerCase()))
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let candidate = name
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`
  return candidate
}

// ---------------------------------------------------------------------------------------------- history

const historyChains = new Map<string, Promise<void>>()

/** Appends to the project's history.json. Writes to one project are serialized, so none are lost. */
export function appendHistory(projectDir: string, event: Omit<HistoryEvent, 'at'>): Promise<void> {
  const file = join(projectDir, 'history.json')
  const previous = historyChains.get(file) ?? Promise.resolve()
  const next = previous.then(async () => {
    const events = await readEvents(projectDir)
    events.push({ at: new Date().toISOString(), ...event })
    await writeAtomic(file, JSON.stringify(events, null, 1))
  })
  const settled = next.catch(() => {})
  historyChains.set(file, settled)
  void settled.then(() => historyChains.get(file) === settled && historyChains.delete(file))
  return next
}

async function readEvents(projectDir: string): Promise<HistoryEvent[]> {
  try {
    const list = JSON.parse(await readFile(join(projectDir, 'history.json'), 'utf8')) as unknown
    return Array.isArray(list) ? (list as HistoryEvent[]) : []
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------------------------- projects

/** A new project folder. `importedFrom`: the project file it was brought in from (recorded in its history). */
export async function createProject(
  name: string,
  importedFrom?: string,
): Promise<{ dir: string; projectPath: string }> {
  await mkdir(projectsDir(), { recursive: true })
  const dir = join(projectsDir(), await freeName(projectsDir(), safeFolderName(name)))
  await mkdir(join(dir, 'source'), { recursive: true })
  await mkdir(join(dir, 'exports'), { recursive: true })
  await appendHistory(
    dir,
    importedFrom
      ? {
          type: 'project-imported',
          message: `Project “${name}” brought into the workspace from ${importedFrom}`,
        }
      : { type: 'created', message: `Project “${name}” created` },
  )
  return { dir, projectPath: join(dir, PROJECT_FILE) }
}

export async function listProjects(): Promise<WorkspaceProject[]> {
  const names = await readdir(projectsDir()).catch(() => [] as string[])
  const projects = await Promise.all(
    names.map(async (name): Promise<WorkspaceProject | null> => {
      const dir = join(projectsDir(), name)
      const projectPath = join(dir, PROJECT_FILE)
      const info = await stat(projectPath).catch(() => null)
      if (!info) return null
      let projectName = name
      try {
        const file = JSON.parse(await readFile(projectPath, 'utf8')) as { project?: { name?: unknown } }
        if (typeof file.project?.name === 'string') projectName = file.project.name
      } catch {
        /* listed by folder name; opening it reports the problem */
      }
      const sources = await readdir(join(dir, 'source')).catch(() => [] as string[])
      const runs = await listRuns(dir)
      return {
        dir,
        projectPath,
        name: projectName,
        modifiedMs: info.mtimeMs,
        sourceName: sources.filter((n) => !n.includes('.copying')).sort()[0] ?? null,
        runs: runs.length,
        lastRun: runs[0] ?? null,
      }
    }),
  )
  return projects.filter((p): p is WorkspaceProject => p !== null).sort((a, b) => b.modifiedMs - a.modifiedMs)
}

export async function projectHistory(projectDir: string): Promise<ProjectHistory> {
  return { events: (await readEvents(projectDir)).reverse(), runs: await listRuns(projectDir) }
}

// ---------------------------------------------------------------------------------------------- source copy

export interface CopyOptions {
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
}

/**
 * Copies a video into the project's source folder; the original is never modified. Uses a reflink
 * (instant, no extra space) where the file system supports it, else a streamed copy with progress.
 * The copy is written as `.copying` and renamed when complete, so a half copy is never used.
 */
export async function copySource(
  projectDir: string,
  src: string,
  opts: CopyOptions = {},
): Promise<CopyResult> {
  const sourceDir = join(projectDir, 'source')
  // Already the project's own copy (re-import, relink to itself).
  if (dirname(resolve(src)) === resolve(sourceDir)) return { ok: true, path: resolve(src) }
  try {
    await mkdir(sourceDir, { recursive: true })
    const size = (await stat(src)).size
    const fs = await statfs(sourceDir).catch(() => null)
    const free = fs ? fs.bavail * fs.bsize : null
    if (free !== null && free < size + 64 * 1024 * 1024)
      return {
        ok: false,
        path: null,
        error: `Not enough disk space to copy the video (${gb(size)} needed, ${gb(free)} free).`,
      }

    const ext = extname(src)
    const name = `${truncateBytes(basename(src, ext), MAX_NAME_BYTES)}${ext}`
    const dest = join(sourceDir, await freeName(sourceDir, name))
    const partial = join(sourceDir, `video-${process.pid}-${Date.now()}.copying`)
    try {
      await copyFile(src, partial, constants.COPYFILE_FICLONE_FORCE)
      opts.onProgress?.(1)
    } catch {
      await streamCopy(src, partial, size, opts)
    }
    await rename(partial, dest)
    const original = resolve(src)
    await appendHistory(projectDir, {
      type: 'source-imported',
      message: `Video copied in: ${basename(dest)} (${gb(size)}) from ${original}`,
    })
    return { ok: true, path: dest }
  } catch (err) {
    if (opts.signal?.aborted) return { ok: false, path: null, cancelled: true }
    return { ok: false, path: null, error: err instanceof Error ? err.message : String(err) }
  } finally {
    // Remove a partial copy left by a cancel or error.
    for (const name of await readdir(sourceDir).catch(() => [] as string[]))
      if (name.endsWith('.copying')) await rm(join(sourceDir, name), { force: true })
  }
}

async function streamCopy(src: string, dest: string, size: number, opts: CopyOptions): Promise<void> {
  let copied = 0
  let last = 0
  const progress = new Transform({
    transform(chunk: Buffer, _enc, done) {
      copied += chunk.length
      const now = Date.now()
      if (now - last > 100) {
        last = now
        opts.onProgress?.(size ? copied / size : 1)
      }
      done(null, chunk)
    },
  })
  await pipeline(createReadStream(src), progress, createWriteStream(dest), { signal: opts.signal })
  opts.onProgress?.(1)
}

function gb(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

// ---------------------------------------------------------------------------------------------- runs

const pad = (n: number) => String(n).padStart(2, '0')

/** A new, empty export folder named by local date and time, e.g. "2026-10-20 14-05-09". */
export async function createRunDir(projectDir: string, now = new Date()): Promise<string> {
  const exportsDir = join(projectDir, 'exports')
  await mkdir(exportsDir, { recursive: true })
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  const dir = join(exportsDir, await freeName(exportsDir, stamp))
  await mkdir(join(dir, '.reel'), { recursive: true })
  return dir
}

export const manifestPath = (runDir: string) => join(runDir, '.reel', 'run.json')

export async function readManifest(runDir: string): Promise<RunManifest> {
  const m = JSON.parse(await readFile(manifestPath(runDir), 'utf8')) as RunManifest
  if (m.format !== 'reel-studio-run') throw new Error('Not an export run')
  return m
}

export function writeManifest(runDir: string, manifest: RunManifest): Promise<void> {
  return writeAtomic(manifestPath(runDir), JSON.stringify(manifest, null, 1))
}

export function summarize(runDir: string, m: RunManifest): RunSummary {
  return {
    dir: runDir,
    id: m.id,
    createdAt: m.createdAt,
    status: m.status,
    mode: m.mode,
    total: m.jobs.length,
    done: m.jobs.filter((j) => j.status === 'done').length,
    unfinished: m.jobs.filter((j) => j.status !== 'done').length,
  }
}

/** The status a run ends with, from its jobs. */
export function runStatus(m: Pick<RunManifest, 'jobs'>): RunManifest['status'] {
  if (m.jobs.every((j) => j.status === 'done')) return 'done'
  if (m.jobs.some((j) => j.status === 'error')) return 'failed'
  if (m.jobs.some((j) => j.status === 'interrupted')) return 'interrupted'
  return 'cancelled'
}

/** A project's export runs, newest first. */
export async function listRuns(projectDir: string): Promise<RunSummary[]> {
  const exportsDir = join(projectDir, 'exports')
  const names = await readdir(exportsDir).catch(() => [] as string[])
  const runs = await Promise.all(
    names.map(async (name) => {
      const dir = join(exportsDir, name)
      try {
        return summarize(dir, await readManifest(dir))
      } catch {
        return null
      }
    }),
  )
  return runs
    .filter((r): r is RunSummary => r !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * On launch: a run still marked "running" was cut short by a quit or crash. Its unfinished parts become
 * "interrupted" (and their partial files are removed) so they can be resumed.
 */
export async function markInterruptedRuns(): Promise<number> {
  let count = 0
  for (const project of await readdir(projectsDir()).catch(() => [] as string[])) {
    const projectDir = join(projectsDir(), project)
    for (const run of await listRuns(projectDir)) {
      if (run.status !== 'running') continue
      const m = await readManifest(run.dir)
      for (const job of m.jobs) {
        if (job.status === 'done') continue
        if (job.status === 'waiting' || job.status === 'rendering') job.status = 'interrupted'
        await rm(join(run.dir, job.fileName), { force: true })
      }
      m.status = runStatus(m)
      m.finishedAt = new Date().toISOString()
      await writeManifest(run.dir, m)
      await appendHistory(projectDir, {
        type: 'export-interrupted',
        message: `Export stopped by a quit or crash: ${summarize(run.dir, m).unfinished} part(s) left to do`,
        run: run.dir,
      })
      count++
    }
  }
  return count
}
