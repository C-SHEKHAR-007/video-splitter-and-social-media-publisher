import { describe, expect, it } from 'vitest'
import { createEmptyProject, DEFAULT_SAFE_AREA, SCHEMA_VERSION } from '@/models/project'

describe('createEmptyProject', () => {
  it('creates a 1080x1920 project with safe defaults', () => {
    const p = createEmptyProject('Drama')
    expect(p.schemaVersion).toBe(SCHEMA_VERSION)
    expect(p.name).toBe('Drama')
    expect(p.canvas).toMatchObject({ width: 1920, height: 1080, preset: 'original', safeAreaEnabled: false })
    expect(p.source).toBeNull()
    expect(p.splits).toEqual([])
    expect(p.export.outputScale).toBe(1)
    expect(p.export.audioFades).toBe(true)
  })

  it('gives each project its own id and its own safe-area object', () => {
    const a = createEmptyProject()
    const b = createEmptyProject()
    expect(a.id).not.toBe(b.id)
    a.canvas.safeArea.bottom = 1
    expect(b.canvas.safeArea.bottom).toBe(DEFAULT_SAFE_AREA.bottom)
  })

  it('is JSON-serializable without loss', () => {
    const p = createEmptyProject()
    expect(JSON.parse(JSON.stringify(p))).toEqual(p)
  })
})
