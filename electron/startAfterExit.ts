import { spawn } from 'node:child_process'

/** Set by an AppImage for itself; its folder (APPDIR) is gone once it has quit. */
const APPIMAGE_VARS = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']

/** Pure: the environment without what an AppImage added for its own run (variables and path entries). */
export function withoutAppImage(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const mount = env['APPDIR']
  if (!mount) return { ...env }
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || APPIMAGE_VARS.includes(key)) continue
    if (!value.includes(mount)) {
      out[key] = value
      continue
    }
    const rest = value.split(':').filter((p) => p && !p.startsWith(mount))
    if (rest.length) out[key] = rest.join(':')
  }
  return out
}

/**
 * Waits for the process to end (the new copy needs its single-instance lock), then becomes the program.
 * First it lets go of the files this app had open (Chromium passes them on): they would keep the old
 * AppImage's folder in use. Bash, because plain sh can't close descriptors above 9.
 */
const WAIT_AND_START = [
  'for f in /proc/$$/fd/*; do n=${f##*/}; if [ "$n" -gt 2 ]; then eval "exec $n>&-"; fi; done',
  'pid=$1; shift',
  'while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done',
  'exec "$@"',
].join('\n')

/**
 * Starts a program once `pid` has ended. Electron's own relaunch does this with a helper from the app's
 * folder; an AppImage's folder disappears as it quits, and nothing was started at all.
 */
export function startAfterExit(
  pid: number,
  exe: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {},
): void {
  const child = spawn('/usr/bin/env', ['bash', '-c', WAIT_AND_START, 'bash', String(pid), exe, ...args], {
    detached: true,
    stdio: 'ignore',
    env: withoutAppImage(opts.env ?? process.env),
    cwd: opts.cwd,
  })
  child.on('error', (err) => console.error('[reel] starting the new version:', err))
  child.unref()
}
