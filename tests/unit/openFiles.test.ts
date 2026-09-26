import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { projectFilesFromArgv } from '../../electron/openFiles'

const dir = mkdtempSync(join(tmpdir(), 'reel-argv-'))
writeFileSync(join(dir, 'a.reelproj'), '{}')
writeFileSync(join(dir, 'old.reelproj.json'), '{}')
writeFileSync(join(dir, 'b.json'), '{}')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('projectFilesFromArgv', () => {
  it('picks existing project files, resolving relative paths against the launch directory', () => {
    const argv = [
      '/usr/bin/reel-studio',
      '--enable-features=x',
      'a.reelproj',
      'old.reelproj.json',
      'b.json',
      'missing.reelproj',
    ]
    expect(projectFilesFromArgv(argv, dir)).toEqual([join(dir, 'a.reelproj'), join(dir, 'old.reelproj.json')])
  })

  it('ignores flags that look like files', () => {
    expect(projectFilesFromArgv(['--x.reelproj'], dir)).toEqual([])
  })
})
