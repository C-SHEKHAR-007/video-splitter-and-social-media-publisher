import { iconUrl, logoUrl } from './brand'

export function BrandIcon({ size = 24 }: { size?: number }) {
  return <img src={iconUrl} alt="" width={size} height={size} className="shrink-0" draggable={false} />
}

/** The full logo sits on its own ink-coloured card, so its dark background reads as intentional. */
export function BrandLogo({ size = 220 }: { size?: number }) {
  return (
    <div
      data-media
      className="overflow-hidden rounded-2xl bg-brand-ink shadow-[0_0_0_1px_rgba(255,255,255,0.05),0_20px_60px_rgba(0,0,0,0.5)]"
      style={{ width: size, height: size }}
    >
      <img
        src={logoUrl}
        alt="Reel Studio — edit, split, export"
        width={size}
        height={size}
        draggable={false}
      />
    </div>
  )
}
