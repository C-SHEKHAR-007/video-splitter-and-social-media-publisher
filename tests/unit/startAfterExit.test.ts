import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { startAfterExit, withoutAppImage } from '../../electron/startAfterExit'

const dir = mkdtempSync(join(tmpdir(), 'reel-start-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('starting the new version after this one has quit', () => {
  it('waits for the old process, then runs the program with its arguments as they are', async () => {
    const old = spawn('sleep', ['30'])
    const out = join(dir, 'out file')
    startAfterExit(old.pid!, '/bin/sh', ['-c', 'printf "%s|" "$@" > "$0"', out, 'a b', '$HOME', '"q"'])
    await new Promise((r) => setTimeout(r, 700))
    expect(existsSync(out)).toBe(false)
    old.kill()
    await vi.waitFor(() => expect(readFileSync(out, 'utf8')).toBe('a b|$HOME|"q"|'), { timeout: 5000 })
  })

  it('drops what the old AppImage set for itself', () => {
    expect(
      withoutAppImage({
        APPDIR: '/tmp/.mount_x',
        APPIMAGE: '/a/old.AppImage',
        ARGV0: 'old',
        PATH: '/tmp/.mount_x:/tmp/.mount_x/usr/sbin:/usr/bin:/bin',
        LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib',
        HOME: '/home/u',
      }),
    ).toEqual({ PATH: '/usr/bin:/bin', HOME: '/home/u' })
    expect(withoutAppImage({ PATH: '/bin' })).toEqual({ PATH: '/bin' })
  })
})
