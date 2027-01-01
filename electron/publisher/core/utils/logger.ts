import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

/** Keys that must never reach a log file (matched at any depth). */
export const REDACT_KEYS = new Set([
  'access_token',
  'accessToken',
  'token',
  'pageAccessToken',
  'appSecret',
  'app_secret',
  'client_secret',
  'appsecret_proof',
  'authorization',
  'Authorization',
  'password',
])

const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 } as const
export type LogLevel = keyof typeof LEVELS

type LogFn = {
  (msg: string): void
  (obj: Record<string, unknown>, msg?: string): void
}

/** The subset of pino's API the engine uses: levels with (obj, msg) or (msg), and child loggers. */
export interface Logger {
  trace: LogFn
  debug: LogFn
  info: LogFn
  warn: LogFn
  error: LogFn
  fatal: LogFn
  child(bindings: Record<string, unknown>): Logger
}

export type LogSink = (line: string) => void

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value
  if (value instanceof Error) return { type: value.name, message: value.message }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, REDACT_KEYS.has(k) ? '[REDACTED]' : redact(v, depth + 1)]),
  )
}

const MAX_LOG_BYTES = 5 * 1024 * 1024

/** Appends to `file`; a full one becomes `file.1` (replacing the one before), so two are kept at most. */
function rotatingFile(file: string, maxBytes: number): LogSink {
  let size = 0
  try {
    size = statSync(file).size
  } catch {
    // no log yet
  }
  return (line) => {
    if (size >= maxBytes) {
      renameSync(file, `${file}.1`)
      size = 0
    }
    appendFileSync(file, line)
    size += Buffer.byteLength(line)
  }
}

/** JSON-lines logger (one object per line, pino's field names), written synchronously. */
export function createLogger(opts: {
  level: string
  file?: string
  sink?: LogSink
  maxBytes?: number
}): Logger {
  const min = LEVELS[(opts.level as LogLevel) in LEVELS ? (opts.level as LogLevel) : 'info']
  let sink = opts.sink
  if (!sink && opts.file) {
    const file = opts.file
    mkdirSync(dirname(file), { recursive: true })
    sink = rotatingFile(file, opts.maxBytes ?? MAX_LOG_BYTES)
  }
  const write = sink ?? ((line: string) => process.stderr.write(line))

  const make = (bindings: Record<string, unknown>): Logger => {
    const at =
      (level: LogLevel): LogFn =>
      (a: string | Record<string, unknown>, msg?: string) => {
        if (LEVELS[level] < min) return
        const fields = typeof a === 'string' ? {} : (redact(a) as Record<string, unknown>)
        const text = typeof a === 'string' ? a : msg
        const entry = {
          level: LEVELS[level],
          time: new Date().toISOString(),
          pid: process.pid,
          ...bindings,
          ...fields,
          ...(text ? { msg: text } : {}),
        }
        try {
          write(`${JSON.stringify(entry)}\n`)
        } catch {
          // a full disk must not break publishing
        }
      }
    return {
      trace: at('trace'),
      debug: at('debug'),
      info: at('info'),
      warn: at('warn'),
      error: at('error'),
      fatal: at('fatal'),
      child: (more) => make({ ...bindings, ...(redact(more) as Record<string, unknown>) }),
    }
  }
  return make({})
}

/** For tests and callers that don't want logs. */
export const silentLogger: Logger = createLogger({ level: 'fatal', sink: () => undefined })
