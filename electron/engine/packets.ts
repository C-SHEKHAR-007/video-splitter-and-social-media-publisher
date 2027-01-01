import { spawn } from 'node:child_process'
import { binaryPath } from './binaries'

/** The `-show_entries` list `PacketReader` reads. */
export const PACKET_ENTRIES = 'packet=pts_time,duration_time,size,flags'

export interface PacketTable {
  /** Timestamps of the shown frames, in display order (seconds). */
  pts: Float64Array
  /** Where the last shown frame ends (seconds). */
  end: number
  /** Keyframes in display order: timestamp, and byte sizes of its first packets (to recognise it again). */
  keys: { pts: number; sizes: number[] }[]
}

/** Packets whose sizes identify a keyframe's group of pictures. */
const SIGNATURE = 8

/**
 * Folds ffprobe's packet CSV line by line. A 3-hour video has over 300,000 packets: nothing is kept per
 * packet except its timestamp, and no array is ever spread into a call (that overflows the stack).
 */
export class PacketReader {
  private pts = new Float64Array(4096)
  private count = 0
  private lastPts = -Infinity
  private lastDuration = 0
  private keys: { pts: number; sizes: number[] }[] = []
  private rest = ''

  push(text: string): void {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop()!
    for (const line of lines) this.line(line)
  }

  private line(line: string): void {
    const [time, duration, size, flags = ''] = line.trim().split(',')
    const key = flags.includes('K')
    // A packet flagged D is decoded but never shown (a trimmed file's frames before the trim point).
    const pts = time ? Number(time) : NaN
    if (!Number.isFinite(pts) || flags.includes('D')) return
    if (key) this.keys.push({ pts, sizes: [] })
    const sizes = this.keys.at(-1)?.sizes
    if (sizes && sizes.length < SIGNATURE) sizes.push(Number(size))
    if (this.count === this.pts.length) {
      const grown = new Float64Array(this.count * 2)
      grown.set(this.pts)
      this.pts = grown
    }
    this.pts[this.count++] = pts
    if (pts > this.lastPts) {
      this.lastPts = pts
      this.lastDuration = Number(duration) || 0
    }
  }

  finish(): PacketTable {
    if (this.rest) this.line(this.rest)
    this.rest = ''
    const pts = this.pts.slice(0, this.count).sort()
    return {
      pts,
      end: this.count ? this.lastPts + this.lastDuration : 0,
      keys: this.keys.sort((a, b) => a.pts - b.pts),
    }
  }
}

/** Pure: a whole packet CSV at once. */
export function parsePackets(csv: string): PacketTable {
  const reader = new PacketReader()
  reader.push(csv)
  return reader.finish()
}

/** Every packet of the video stream, read as a stream (never the whole listing in memory). */
export function readPackets(path: string): Promise<PacketTable> {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath('ffprobe'), [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      PACKET_ENTRIES,
      '-of',
      'csv=p=0',
      path,
    ])
    const reader = new PacketReader()
    let err = ''
    child.stdout.setEncoding('latin1')
    child.stdout.on('data', (d: string) => reader.push(d))
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(reader.finish()) : reject(new Error(err.trim() || 'ffprobe failed')),
    )
  })
}

/** How many timestamps come before `time` (they are sorted): the index of the frame shown at `time`. */
export function countBefore(pts: Float64Array, time: number): number {
  let lo = 0
  let hi = pts.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (pts[mid]! < time) lo = mid + 1
    else hi = mid
  }
  return lo
}
