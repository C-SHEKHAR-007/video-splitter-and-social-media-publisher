import { readFileSync } from 'node:fs'
import type { Overview } from '@shared/publishing'
import { describe, expect, it } from 'vitest'
import { withExtension } from '../../electron/fileAccess'
import { hasPendingPosts, keepPublishing } from '../../electron/pendingPosts'
import { trayIsShown } from '../../electron/trayHost'
import { fitWindow, minimumSize } from '../../electron/windowSize'

const area = (width: number, height: number, x = 0, y = 0) => ({ x, y, width, height })

describe('the window fits the screen', () => {
  it('a big screen: the usual size and minimum', () => {
    expect(fitWindow(null, area(1920, 1053))).toEqual({
      width: 1440,
      height: 900,
      minWidth: 1280,
      minHeight: 800,
    })
  })

  it('small laptop screens: never larger than the work area, also when shrunk', () => {
    expect(fitWindow(null, area(1366, 741))).toMatchObject({ width: 1366, height: 741, minHeight: 741 })
    expect(fitWindow(null, area(1280, 693))).toMatchObject({ width: 1280, height: 693, minHeight: 693 })
    expect(minimumSize(area(1024, 600))).toEqual({ width: 1024, height: 600 })
  })

  it('a remembered window keeps its place, and comes back inside a smaller screen', () => {
    const saved = { x: 100, y: 50, width: 1500, height: 850 }
    expect(fitWindow(saved, area(2560, 1400))).toMatchObject(saved)
    expect(fitWindow(saved, area(1366, 741, 0, 27))).toMatchObject({ x: 0, y: 27, width: 1366, height: 741 })
    // On a second monitor, left of the first.
    expect(fitWindow({ ...saved, x: -1800 }, area(1920, 1080, -1920, 0))).toMatchObject({ x: -1800, y: 50 })
  })
})

describe('closing the last window', () => {
  const overview = (ready: number, ig = 0) =>
    ({
      counts: { READY: ready, HELD: 0, SCHEDULED: 0, UPLOADING: 0, PROCESSING: 0, FINISHING: 0 },
      instagramCounts: { PUBLISHED: 9, UPLOADED: ig },
    }) as unknown as Overview

  it('stays for planned posts on either platform', () => {
    expect(hasPendingPosts(overview(0))).toBe(false)
    expect(hasPendingPosts(overview(1))).toBe(true)
    expect(hasPendingPosts(overview(0, 1))).toBe(true)
  })

  it('"can’t tell" is not "nothing": the last answer counts, then Start at login', () => {
    expect(keepPublishing(null, overview(2), false)).toBe(true)
    expect(keepPublishing(null, overview(0), true)).toBe(false)
    expect(keepPublishing(null, null, true)).toBe(true)
    expect(keepPublishing(null, null, false)).toBe(false)
    expect(keepPublishing(overview(0), overview(2), true)).toBe(false)
  })

  it('knows whether the desktop shows tray icons, with either D-Bus tool', async () => {
    const missing = () => Promise.reject(new Error('ENOENT'))
    expect(await trayIsShown(async () => '(true,)\n')).toBe(true)
    expect(await trayIsShown(async () => '(false,)\n')).toBe(false)
    expect(await trayIsShown((c) => (c === 'gdbus' ? missing() : Promise.resolve('   boolean true')))).toBe(
      true,
    )
    expect(await trayIsShown(missing)).toBe(false)
  })
})

describe('saving under a typed name', () => {
  it('adds the extension only when none of the known ones is there', () => {
    const kinds = ['reelproj', 'json']
    expect(withExtension('/a/copy', kinds)).toBe('/a/copy.reelproj')
    expect(withExtension('/a/Ep 1.5', kinds)).toBe('/a/Ep 1.5.reelproj')
    expect(withExtension('/a/copy.JSON', kinds)).toBe('/a/copy.JSON')
    expect(withExtension('/a/copy.reelproj', kinds)).toBe('/a/copy.reelproj')
    expect(withExtension('/a/copy', [])).toBe('/a/copy')
  })
})

describe('the packages', () => {
  const { build } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    build: { deb: { depends: string[] }; toolsets: { appimage: string } }
  }

  it('the .deb asks for the libraries Electron links to (our list replaces electron-builder’s)', () => {
    const names = build.deb.depends.flatMap((d) => d.split(' | '))
    for (const lib of ['ffmpeg', 'libnss3', 'libgtk-3-0', 'libgbm1', 'libasound2', 'libnotify4', 'xdg-utils'])
      expect(names).toContain(lib)
    // Renamed in Ubuntu 24.04. The real package comes first: the old name can pick an unrelated provider.
    expect(build.deb.depends).toContain('libasound2t64 | libasound2')
  })

  it('the AppImage uses the static runtime, so it starts without libfuse2', () => {
    expect(build.toolsets.appimage).not.toBe('0.0.0')
  })
})
