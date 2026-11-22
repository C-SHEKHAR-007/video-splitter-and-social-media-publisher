import { describe, expect, it } from 'vitest'
import { compareVersions, parseLaunchInfo, shouldHandOver } from '../../electron/handoverDecision'

const info = (version: string, more: Record<string, unknown> = {}) =>
  parseLaunchInfo({
    app: 'reel-studio',
    version,
    exe: '/opt/Reel Studio/reel-studio',
    argv: ['project.reelproj'],
    packaged: true,
    ...more,
  })
const exists = () => true

describe('update hand-over', () => {
  it('compares versions', () => {
    expect(compareVersions('0.7.0', '0.6.4')).toBe(1)
    expect(compareVersions('0.6.10', '0.6.9')).toBe(1)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('0.6.4', '0.7.0')).toBe(-1)
    expect(compareVersions('0.7.0-beta.1', '0.7.0')).toBe(-1)
    expect(compareVersions('0.7.0', '0.7.0-beta.1')).toBe(1)
  })

  it('hands over only to a newer, installed copy that exists', () => {
    expect(shouldHandOver('0.6.4', info('0.7.0'), exists)).toBe(true)
    expect(shouldHandOver('0.7.0', info('0.7.0'), exists)).toBe(false)
    expect(shouldHandOver('0.7.1', info('0.7.0'), exists)).toBe(false)
    // A dev build (npm run dev) never closes the installed app.
    expect(shouldHandOver('0.6.4', info('0.7.0', { packaged: false }), exists)).toBe(false)
    expect(shouldHandOver('0.6.4', info('0.7.0'), () => false)).toBe(false)
    expect(shouldHandOver('0.6.4', info('0.7.0', { exe: 'reel-studio' }), exists)).toBe(false)
  })

  it('ignores launch data that is not ours', () => {
    expect(parseLaunchInfo(undefined)).toBeNull()
    expect(parseLaunchInfo({})).toBeNull()
    expect(info('latest')).toBeNull()
    expect(info('0.7.0', { app: 'other' })).toBeNull()
    expect(shouldHandOver('0.6.4', null, exists)).toBe(false)
  })
})
