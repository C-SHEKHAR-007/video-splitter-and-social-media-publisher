import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { binaryPath } from './binaries'

export interface RunProgress {
  fraction: number // 0..1
  outTimeSec: number
  speed: number | null // x realtime
}

export interface RunResult {
  ok: boolean
  cancelled: boolean
  exitCode: number | null
  stderrTail: string
  elapsedMs: number
}

/** Pure: folds `-progress pipe:1` key=value lines into the latest progress. */
export function parseProgressChunk(text: string, durationSec: number): RunProgress | null {
  let outUs: number | null = null
  let speed: number | null = null
  let ended = false
  for (const line of text.split('\n')) {
    const [key, value] = line.trim().split('=')
    if (key === 'out_time_us' || key === 'out_time_ms') {
      // ffmpeg reports both in microseconds (out_time_ms is misnamed).
      const n = Number(value)
      if (Number.isFinite(n) && n >= 0) outUs = n
    } else if (key === 'speed') {
      const n = parseFloat(value ?? '')
      if (Number.isFinite(n)) speed = n
    } else if (key === 'progress' && value === 'end') {
      ended = true
    }
  }
  if (outUs === null && !ended) return null
  const outTimeSec = ended ? durationSec : (outUs ?? 0) / 1e6
  const fraction = durationSec > 0 ? Math.min(1, outTimeSec / durationSec) : 0
  return { fraction: ended ? 1 : fraction, outTimeSec, speed }
}

const STDERR_LINES = 40

/**
 * Runs ffmpeg with an args array (never a shell). On abort: SIGTERM, SIGKILL after 3 s,
 * and the partial output file is deleted (PLAN §7.3).
 */
export function runFfmpeg(
  args: string[],
  opts: {
    durationSec: number
    outputPath: string
    signal?: AbortSignal
    onProgress?: (p: RunProgress) => void
  },
): Promise<RunResult> {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const child = spawn(binaryPath('ffmpeg'), args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    let cancelled = false
    let killTimer: NodeJS.Timeout | undefined

    child.stdout.on('data', (d: Buffer) => {
      const p = parseProgressChunk(d.toString(), opts.durationSec)
      if (p) opts.onProgress?.(p)
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).split('\n').slice(-STDERR_LINES).join('\n')
    })

    const onAbort = () => {
      cancelled = true
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), 3000)
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    const finish = async (exitCode: number | null, spawnError?: Error) => {
      clearTimeout(killTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      const ok = !cancelled && exitCode === 0
      if (!ok) await rm(opts.outputPath, { force: true })
      resolve({
        ok,
        cancelled,
        exitCode,
        stderrTail: spawnError ? `Could not start ffmpeg: ${spawnError.message}` : stderr.trim(),
        elapsedMs: Date.now() - startedAt,
      })
    }
    child.on('error', (err) => void finish(null, err))
    child.on('close', (code) => void finish(code))
  })
}
