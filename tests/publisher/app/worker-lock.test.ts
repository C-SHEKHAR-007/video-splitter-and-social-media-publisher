import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isHeld,
  lockHolder,
  parseLock,
  startTimeOf,
  type ProcessInfo,
} from '../../../electron/publisher/app/worker-lock.js'
import { makeService } from './service-helpers.js'

// Session end kills the publisher before it removes worker.lock. After a restart the number in it belongs
// to some other program, which must not keep publishing off; a publisher that really runs still does.
const OLD_PUBLISHER =
  '/opt/Reel Studio/reel-studio --type=utility --utility-sub-type=node.mojom.NodeService --lang=en-GB'
const system = (over: Partial<ProcessInfo>): ProcessInfo => ({
  boot: () => 'boot-2',
  start: () => '500',
  command: () => '/usr/bin/gnome-shell',
  ...over,
})

describe('who holds the lock', () => {
  it('reads the new format, the bare number of older versions, and nothing else', () => {
    expect(parseLock('{"pid":12,"boot":"b","start":"7"}')).toEqual({ pid: 12, boot: 'b', start: '7' })
    expect(parseLock('4242\n')).toEqual({ pid: 4242 })
    for (const text of ['', ' ', '{"pid":', '-3', 'hello', '{"pid":0}', 'null'])
      expect(parseLock(text)).toBeNull()
  })

  it('reads the start time of a process whose name holds spaces and brackets', () => {
    const after = Array.from({ length: 30 }, (_, i) => String(i + 3)).join(' ')
    expect(startTimeOf(`77 (Web (Content) x) ${after}`)).toBe('22')
  })

  it('only the very process that wrote it: same boot, same start', () => {
    const holder = { pid: 12, boot: 'boot-2', start: '500' }
    expect(isHeld(holder, system({}))).toBe(true)
    expect(isHeld(holder, system({ boot: () => 'boot-3' }))).toBe(false)
    expect(isHeld(holder, system({ start: () => '901' }))).toBe(false)
    expect(isHeld(holder, system({ start: () => null }))).toBe(false)
  })

  it('a lock from an older version holds only while a Reel Studio publisher has that number', () => {
    expect(isHeld({ pid: 12 }, system({ command: () => OLD_PUBLISHER }))).toBe(true)
    expect(isHeld({ pid: 12 }, system({}))).toBe(false)
    expect(isHeld({ pid: 12 }, system({ command: () => null }))).toBe(false)
    const code = '/usr/share/code/code --type=utility --utility-sub-type=node.mojom.NodeService'
    expect(isHeld({ pid: 12 }, system({ command: () => code }))).toBe(false)
  })
})

describe('the scheduler and worker.lock', () => {
  let ctx: ReturnType<typeof makeService>
  let other: ChildProcess | undefined
  afterEach(async () => {
    other?.kill('SIGKILL')
    other = undefined
    await ctx.cleanup()
  })
  const run = (...args: string[]) =>
    new Promise<ChildProcess>((resolve) => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'ignore',
      })
      child.once('spawn', () => {
        // Just started, its command line can still read as empty for a moment (on a busy computer).
        const ready = () =>
          readFileSync(`/proc/${child.pid}/cmdline`, 'utf8') ? resolve(child) : setTimeout(ready, 5)
        ready()
      })
    })

  it('takes over a lock whose number now belongs to another program, and removes its own on stop', async () => {
    ctx = makeService()
    other = await run()
    const lock = ctx.pub.paths.workerLock
    writeFileSync(lock, String(other.pid))
    await ctx.service.scheduler.tick()
    expect(ctx.service.scheduler.state().blockedBy).toBeNull()
    expect(parseLock(readFileSync(lock, 'utf8'))).toMatchObject({
      pid: process.pid,
      boot: expect.any(String),
      start: expect.any(String),
    })
    // Its own lock reads back as held (by this very process), to anyone else.
    expect(isHeld(parseLock(readFileSync(lock, 'utf8'))!)).toBe(true)
    expect(lockHolder(lock)).toBeNull()
    ctx.service.scheduler.stop()
    expect(existsSync(lock)).toBe(false)
  })

  it('respects an older version that is really running; says so once, and goes on when it ends', async () => {
    ctx = makeService()
    other = await run('--type=utility', '--utility-sub-type=node.mojom.NodeService')
    writeFileSync(ctx.pub.paths.workerLock, String(other.pid))
    const { scheduler } = ctx.service
    await scheduler.tick()
    await scheduler.tick()
    expect(scheduler.state().blockedBy).toContain(String(other.pid))
    const told = ctx.events.filter((e) => e.type === 'notify' && /on hold/.test(e.title))
    expect(told).toHaveLength(1)
    const ended = new Promise((r) => other!.once('exit', r))
    other.kill('SIGKILL')
    await ended
    await scheduler.tick()
    expect(scheduler.state().blockedBy).toBeNull()
  })

  it('missed posts are still told while publishing is blocked', async () => {
    let now = new Date()
    ctx = makeService({ now: () => now })
    const run1 = ctx.exportRun('Kismat', '2026-01-01 10-00-00', 1)
    ctx.service.main('registerExportPart', {
      projectDir: `${ctx.dir}/projects/Kismat`,
      projectRel: 'projects/Kismat',
      runDir: run1,
      runId: '2026-01-01 10-00-00',
      projectName: 'Kismat',
      part: { index: 1, total: 1, label: 'Part 1', fileName: 'part-1.mp4', durationSec: 12 },
      afterExport: null,
    })
    await ctx.pub.jobs.idle()
    const [video] = (await ctx.call('listVideos', {})).items
    await ctx.call('updateVideo', {
      id: video!.id,
      version: video!.version,
      patch: { action: 'SCHEDULE', scheduledAt: new Date(now.getTime() + 3_600_000).toISOString() },
    } as never)
    now = new Date(now.getTime() + 5 * 3_600_000)
    other = await run('--type=utility', '--utility-sub-type=node.mojom.NodeService')
    writeFileSync(ctx.pub.paths.workerLock, String(other.pid))
    await ctx.service.scheduler.tick()
    expect(ctx.service.scheduler.state().blockedBy).not.toBeNull()
    expect(ctx.events.some((e) => e.type === 'notify' && /missed/.test(e.title))).toBe(true)
  })
})
