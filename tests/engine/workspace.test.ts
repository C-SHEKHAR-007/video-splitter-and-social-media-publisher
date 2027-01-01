import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RunManifest } from '@shared/workspace'
import {
  copySource,
  createProject,
  createRunDir,
  isInWorkspace,
  listProjects,
  markInterruptedRuns,
  projectDirOf,
  projectHistory,
  readManifest,
  safeFolderName,
  workspaceInfo,
  writeManifest,
} from '../../electron/engine/workspace'
import { ensureFixtures, fixture } from './helpers'

let home: string
let root: string

beforeAll(() => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-ws-'))
  root = join(home, 'workspace')
  process.env['REEL_HOME'] = home
  process.env['REEL_WORKSPACE'] = root
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('workspace', () => {
  it('lives where REEL_WORKSPACE (or the config) says', () => {
    expect(workspaceInfo().root).toBe(root)
    expect(isInWorkspace(join(root, 'projects', 'x', 'project.reelproj'))).toBe(true)
    expect(isInWorkspace(`${root}-other/file`)).toBe(false)
  })

  it('makes safe, unique project folders', async () => {
    expect(safeFolderName('a/b:c*?<>|')).toBe('a b c')
    expect(safeFolderName('...')).toBe('Untitled')
    const a = await createProject('My Show')
    const b = await createProject('my show')
    expect(a.dir).toBe(join(root, 'projects', 'My Show'))
    expect(b.dir).toBe(join(root, 'projects', 'my show (2)'))
    expect(readdirSync(a.dir).sort()).toEqual(['exports', 'history.json', 'source'])
    expect(projectDirOf(join(a.dir, 'exports', 'run', 'x.mp4'))).toBe(a.dir)
    expect(projectDirOf('/elsewhere/x')).toBeNull()
  })

  it('copies the video in with progress and never touches the original', async () => {
    const { dir } = await createProject('Copy')
    const src = fixture('sd_4x3.mp4')
    const before = statSync(src).mtimeMs
    const progress: number[] = []
    const first = await copySource(dir, src, { onProgress: (f) => progress.push(f) })
    expect(first).toMatchObject({ ok: true, path: join(dir, 'source', 'sd_4x3.mp4') })
    expect(readFileSync(first.path!)).toEqual(readFileSync(src))
    expect(progress.at(-1)).toBe(1)
    expect(statSync(src).mtimeMs).toBe(before)

    // A second import keeps both; the project's own copy is used as is.
    expect((await copySource(dir, src)).path).toBe(join(dir, 'source', 'sd_4x3 (2).mp4'))
    expect((await copySource(dir, first.path!)).path).toBe(first.path)

    const history = await projectHistory(dir)
    expect(history.events.map((e) => e.type)).toEqual(['source-imported', 'source-imported', 'created'])
  })

  it('takes names up to the longest a disk allows (Hindi letters are 3 bytes, emoji 4)', async () => {
    const src = join(home, `${'ह'.repeat(83)}.mp4`)
    copyFileSync(fixture('sd_4x3.mp4'), src)
    const { dir } = await createProject('😀'.repeat(80))
    await createProject('😀'.repeat(80))
    for (const n of [1, 2]) {
      const copy = await copySource(dir, src)
      expect(copy.ok, copy.error).toBe(true)
      expect(copy.path!.endsWith(n === 1 ? 'ह.mp4' : 'ह (2).mp4')).toBe(true)
    }
    expect(readdirSync(join(dir, 'source'))).toHaveLength(2)
  })

  it('cancels a copy without leaving a partial file', async () => {
    const { dir } = await createProject('Cancel copy')
    const controller = new AbortController()
    controller.abort()
    const result = await copySource(dir, fixture('burned_1080p2997.mp4'), { signal: controller.signal })
    // A reflink is instant and may finish anyway; a streamed copy is cancelled.
    if (!result.ok) expect(result.cancelled).toBe(true)
    expect(readdirSync(join(dir, 'source')).filter((n) => n.endsWith('.copying'))).toEqual([])
  })

  it('marks runs cut short by a crash as interrupted and removes their partial files', async () => {
    const { dir, projectPath } = await createProject('Crash')
    writeFileSync(projectPath, JSON.stringify({ project: { name: 'Crash' } }))
    const runDir = await createRunDir(dir, new Date(2026, 9, 20, 9, 5, 7))
    expect(runDir).toBe(join(dir, 'exports', '2026-10-20 09-05-07'))
    const job = (n: number, status: RunManifest['jobs'][number]['status']) => ({
      id: `j${n}`,
      partIndex: n,
      label: `Part ${n + 1}`,
      startFrame: n * 30,
      endFrame: n * 30 + 30,
      fileName: `p${n}.mp4`,
      frameFile: null,
      status,
      attempts: status === 'waiting' ? 0 : 1,
      durationSec: 1,
    })
    const manifest: RunManifest = {
      format: 'reel-studio-run',
      version: 1,
      id: 'r1',
      createdAt: new Date().toISOString(),
      finishedAt: null,
      status: 'running',
      projectName: 'Crash',
      sourcePath: fixture('sd_4x3.mp4'),
      mode: 'copy',
      output: { width: 640, height: 480, fps: null },
      videoRect: { x: 0, y: 0, width: 640, height: 480 },
      quality: 'fast',
      encoder: 'libx264',
      includeAudio: true,
      audioFades: false,
      jobs: [job(0, 'done'), job(1, 'rendering'), job(2, 'waiting')],
    }
    await writeManifest(runDir, manifest)
    writeFileSync(join(runDir, 'p0.mp4'), 'done')
    writeFileSync(join(runDir, 'p1.mp4'), 'half written')

    expect(await markInterruptedRuns()).toBe(1)
    const after = await readManifest(runDir)
    expect(after.status).toBe('interrupted')
    expect(after.jobs.map((j) => j.status)).toEqual(['done', 'interrupted', 'interrupted'])
    expect(existsSync(join(runDir, 'p0.mp4'))).toBe(true)
    expect(existsSync(join(runDir, 'p1.mp4'))).toBe(false)
    expect(await markInterruptedRuns()).toBe(0) // only once

    const listed = (await listProjects()).find((p) => p.dir === dir)!
    expect(listed).toMatchObject({ name: 'Crash', runs: 1 })
    expect(listed.lastRun).toMatchObject({ status: 'interrupted', done: 1, unfinished: 2, total: 3 })
    expect((await projectHistory(dir)).events[0]!.type).toBe('export-interrupted')
  })

  it('lists only folders that hold a project file', async () => {
    mkdirSync(join(root, 'projects', 'stray folder'), { recursive: true })
    expect((await listProjects()).some((p) => p.dir.endsWith('stray folder'))).toBe(false)
  })
})
