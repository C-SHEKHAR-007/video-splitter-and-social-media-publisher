import { existsSync, readFileSync, writeFileSync } from 'node:fs'

/*
 * `worker.lock`: who publishes from this workspace. A process id alone says little: session end kills the
 * publisher before it can remove the file, and after a restart the same number belongs to some other
 * program (or one of its threads), which would keep publishing off. So the lock also records which run of
 * the computer it was (boot id) and when the process started; only that very process holds it.
 */

export interface LockHolder {
  pid: number
  /** Boot id and the process's start time; missing in locks written before 1.0.1 (a bare number). */
  boot?: string
  start?: string
}

/** What `/proc` says about processes; injectable for tests. Null: this system has no `/proc`. */
export interface ProcessInfo {
  boot: () => string | null
  /** The process's start time (clock ticks since boot), or null when there is none with that id. */
  start: (pid: number) => string | null
  /** Its command line, or null. Threads answer null: an id of a thread is not a process. */
  command: (pid: number) => string | null
}

const read = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Field 22 of /proc/<pid>/stat. The name (field 2) may hold spaces and brackets: count after its end. */
export function startTimeOf(stat: string): string | null {
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null
}

const linuxProcesses: ProcessInfo = {
  boot: () => read('/proc/sys/kernel/random/boot_id')?.trim() || null,
  start: (pid) => {
    const stat = read(`/proc/${pid}/stat`)
    return stat ? startTimeOf(stat) : null
  },
  command: (pid) => {
    const group = /^Tgid:\s*(\d+)/m.exec(read(`/proc/${pid}/status`) ?? '')?.[1]
    if (group !== String(pid)) return null
    return read(`/proc/${pid}/cmdline`)?.replaceAll('\0', ' ').trim() || null
  },
}

const processes = existsSync('/proc/self/stat') ? linuxProcesses : null

/** Pure: the lock file's text, or null when it names nobody (empty, cut short by a crash). */
export function parseLock(text: string): LockHolder | null {
  const valid = (pid: unknown): pid is number => Number.isInteger(pid) && (pid as number) > 0
  const bare = Number(text.trim())
  if (text.trim() && valid(bare)) return { pid: bare }
  try {
    const v = JSON.parse(text) as Partial<LockHolder>
    if (!valid(v.pid)) return null
    return {
      pid: v.pid,
      ...(typeof v.boot === 'string' ? { boot: v.boot } : {}),
      ...(typeof v.start === 'string' ? { start: v.start } : {}),
    }
  } catch {
    return null
  }
}

/** A Reel Studio publisher process (Electron names its utility processes this way), not any program. */
const PUBLISHER = /(?:reel-studio|electron)\s.*--type=utility\b.*node\.mojom\.NodeService/i

/** True while the process that wrote the lock is still running. */
export function isHeld(holder: LockHolder, info: ProcessInfo | null = processes): boolean {
  if (!info) return alive(holder.pid)
  if (holder.boot && holder.start)
    return holder.boot === info.boot() && holder.start === info.start(holder.pid)
  // From an older version: a running one is respected, another program with its number is not.
  return PUBLISHER.test(info.command(holder.pid) ?? '')
}

/** The other process publishing from this workspace, or null when the lock is free to take. */
export function lockHolder(file: string, info: ProcessInfo | null = processes): LockHolder | null {
  const text = read(file)
  const holder = text === null ? null : parseLock(text)
  return holder && holder.pid !== process.pid && isHeld(holder, info) ? holder : null
}

export function writeLock(file: string, info: ProcessInfo | null = processes): void {
  const me: LockHolder = { pid: process.pid }
  const boot = info?.boot()
  const start = info?.start(process.pid)
  writeFileSync(file, JSON.stringify(boot && start ? { ...me, boot, start } : me))
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
