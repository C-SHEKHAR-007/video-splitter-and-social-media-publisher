import type { ImageAsset } from '@/models/layer'

const cache = new Map<string, Promise<ImageBitmap>>()

async function decode(asset: ImageAsset): Promise<ImageBitmap> {
  // Decode through <img>: the CSP allows data: images but not fetch() of data: URLs.
  const img = new Image()
  img.src = asset.dataUrl
  await img.decode()
  if (asset.mime !== 'image/svg+xml') return createImageBitmap(img)
  // An SVG without a width and height (most icons) has no size of its own: createImageBitmap refuses it,
  // or gives an empty picture when told a size. Drawn on a canvas at the asset's size, it works.
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(asset.width)),
    Math.max(1, Math.round(asset.height)),
  )
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.transferToImageBitmap()
}

/** Decodes an asset once; the id is content-stable (a new image gets a new id). A failure isn't kept. */
export function loadAsset(asset: ImageAsset): Promise<ImageBitmap> {
  let pending = cache.get(asset.id)
  if (!pending) {
    pending = decode(asset)
    cache.set(asset.id, pending)
    pending.catch(() => cache.delete(asset.id))
  }
  return pending
}

/** The images that can be drawn, for the preview: one damaged image never hides the others. */
export async function loadAssets(assets: Record<string, ImageAsset>): Promise<Map<string, ImageBitmap>> {
  const entries = await Promise.all(
    Object.values(assets).map((a) =>
      loadAsset(a).then(
        (bitmap) => [[a.id, bitmap] as const],
        () => [],
      ),
    ),
  )
  return new Map(entries.flat())
}

/** Every image, for an export: one that can't be drawn stops it (and is named), never goes missing quietly. */
export async function loadAllAssets(assets: Record<string, ImageAsset>): Promise<Map<string, ImageBitmap>> {
  const entries = await Promise.all(
    Object.values(assets).map(async (a) => {
      const bitmap = await loadAsset(a).catch(() => {
        throw new Error(`The image “${a.name}” can't be read. Replace or remove it, then export again.`)
      })
      return [a.id, bitmap] as const
    }),
  )
  return new Map(entries)
}
