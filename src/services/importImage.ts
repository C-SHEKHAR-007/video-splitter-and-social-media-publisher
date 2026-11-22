import type { ImageAsset } from '@/models/layer'
import { createId } from '@/utils/ids'

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml'
const WARN_BYTES = 5 * 1024 * 1024

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'))
    reader.readAsDataURL(file)
  })
}

/**
 * An image's size, decoded as <img> (createImageBitmap can't take SVG). An SVG that states no size of
 * its own gets 512 px on its longer side.
 */
async function measure(dataUrl: string): Promise<{ width: number; height: number }> {
  const img = new Image()
  img.src = dataUrl
  try {
    await img.decode()
  } catch {
    throw new Error('This image could not be read')
  }
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (w > 0 && h > 0) return { width: w, height: h }
  return { width: 512, height: 512 }
}

/** Reads a picked image into a self-contained asset (images are embedded, PLAN §5). */
export async function fileToAsset(file: File): Promise<{ asset: ImageAsset; warning: string | null }> {
  if (!IMAGE_ACCEPT.split(',').includes(file.type))
    throw new Error(`Unsupported image type: ${file.type || file.name}`)
  const dataUrl = await readAsDataUrl(file)
  const size = await measure(dataUrl)
  const asset: ImageAsset = {
    id: createId(),
    name: file.name,
    mime: file.type,
    dataUrl,
    width: size.width,
    height: size.height,
  }
  const warning =
    file.size > WARN_BYTES
      ? `${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB; large images make projects heavy.`
      : null
  return { asset, warning }
}

/** Opens the system image picker through a hidden <input type=file>; no Node access needed. */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = IMAGE_ACCEPT
    input.dataset['testid'] = 'image-file-input'
    input.style.display = 'none'
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null)
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve(null)
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}
