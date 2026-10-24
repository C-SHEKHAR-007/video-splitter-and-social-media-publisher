/** Who made Reel Studio, shown in About. Main opens exactly these links and no others. */
export type DeveloperLinkKind =
  'github' | 'linkedin' | 'instagram' | 'facebook' | 'x' | 'threads' | 'youtube' | 'portfolio' | 'email'

export interface DeveloperLink {
  kind: DeveloperLinkKind
  label: string
  url: string
}

export const DEVELOPER: { role: string; name: string; links: DeveloperLink[] } = {
  role: 'Developer',
  name: 'Chandra Shekhar Chaudhary',
  links: [
    { kind: 'portfolio', label: 'Portfolio', url: 'https://c-shekhar-007.github.io/portfolio/' },
    { kind: 'github', label: 'GitHub', url: 'https://github.com/C-SHEKHAR-007/' },
    { kind: 'linkedin', label: 'LinkedIn', url: 'https://www.linkedin.com/in/chandra-shekhar-chaudhary' },
    { kind: 'instagram', label: 'Instagram', url: 'https://www.instagram.com/s.h.e.k.h.a.r_007/' },
    { kind: 'facebook', label: 'Facebook', url: 'https://www.facebook.com/shekhar.chandra.143' },
    { kind: 'threads', label: 'Threads', url: 'https://www.threads.com/@s.h.e.k.h.a.r_007' },
    { kind: 'x', label: 'X', url: 'https://x.com/Shekhar_007_' },
  ],
}

/** True for a link listed above (compared as normalised URLs). */
export function isDeveloperLink(raw: string): boolean {
  try {
    const url = new URL(raw).toString()
    return DEVELOPER.links.some((l) => new URL(l.url).toString() === url)
  } catch {
    return false
  }
}
