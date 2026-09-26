import type { ImageAsset } from '@/models/layer'

const cache = new Map<string, Promise<ImageBitmap>>()

/** Decodes an asset once; the id is content-stable (a new image gets a new id). */
export function loadAsset(asset: ImageAsset): Promise<ImageBitmap> {
  let pending = cache.get(asset.id)
  if (!pending) {
    // Decode through <img>: the CSP allows data: images but not fetch() of data: URLs.
    const img = new Image()
    img.src = asset.dataUrl
    pending = img.decode().then(() => createImageBitmap(img))
    cache.set(asset.id, pending)
  }
  return pending
}

export async function loadAssets(assets: Record<string, ImageAsset>): Promise<Map<string, ImageBitmap>> {
  const entries = await Promise.all(
    Object.values(assets).map(async (a) => [a.id, await loadAsset(a)] as const),
  )
  return new Map(entries)
}
