import type { DeveloperLinkKind } from '@shared/developer'
// Brand artwork: resized copies of src/assets/icon.png and logo.png (the originals stay untouched).
import iconUrl from '@/assets/brand/icon-96.png'
import logoUrl from '@/assets/brand/logo-560.png'

export { iconUrl, logoUrl }

/** Each brand's own colour, for the hover glow. */
export const SOCIAL_COLOR: Record<DeveloperLinkKind, string> = {
  github: 'var(--color-fg)',
  linkedin: '#0a66c2',
  instagram: '#e1306c',
  facebook: '#1877f2',
  x: 'var(--color-fg)',
  threads: 'var(--color-fg)',
  youtube: '#ff0033',
  portfolio: '#8b5cf6',
  email: '#22d3ee',
}
