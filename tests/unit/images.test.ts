import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageAsset } from '@/models/layer'
import { loadAllAssets, loadAssets } from '@/render/images'

let n = 0
const asset = (mime: string, dataUrl = 'data:ok'): ImageAsset => ({
  id: `img-${n++}`,
  name: `${mime}.file`,
  mime,
  dataUrl,
  width: 512,
  height: 256,
})
const record = (...list: ImageAsset[]) => Object.fromEntries(list.map((a) => [a.id, a]))

describe('drawing images', () => {
  const bitmap = vi.fn()
  beforeEach(() => {
    bitmap.mockReset()
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        async decode() {
          if (this.src === 'data:bad') throw new Error('EncodingError')
        }
      },
    )
    // Chromium refuses an SVG without a size of its own, and gives an empty bitmap if told one.
    bitmap.mockImplementation(async (img: { src: string }) => {
      if (img.src === 'data:svg') throw new Error('SVG image without natural dimensions')
      return { from: 'bitmap' }
    })
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        drawn: unknown[] = []
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext = () => ({ drawImage: (_img: unknown, ...at: number[]) => this.drawn.push(...at) })
        transferToImageBitmap = () => ({ from: 'canvas', drawn: this.drawn })
      },
    )
    vi.stubGlobal('createImageBitmap', bitmap)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('an SVG is drawn at the asset’s size (icons often state none); photos as they are', async () => {
    const svg = asset('image/svg+xml', 'data:svg')
    const png = asset('image/png')
    const images = await loadAssets(record(svg, png))
    expect(images.get(svg.id)).toEqual({ from: 'canvas', drawn: [0, 0, 512, 256] })
    expect(images.get(png.id)).toEqual({ from: 'bitmap' })
  })

  it('one damaged image never hides the others; an export stops and names it', async () => {
    const good = asset('image/png')
    const bad = asset('image/jpeg', 'data:bad')
    expect([...(await loadAssets(record(good, bad))).keys()]).toEqual([good.id])
    await expect(loadAllAssets(record(good, bad))).rejects.toThrow(/image\/jpeg\.file/)
    // The failure isn't remembered: once readable, it draws.
    bad.dataUrl = 'data:ok'
    expect((await loadAllAssets(record(good, bad))).size).toBe(2)
  })
})
