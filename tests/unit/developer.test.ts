import { describe, expect, it } from 'vitest'
import { DEVELOPER, isDeveloperLink } from '@shared/developer'

describe('About: developer links', () => {
  it('names the developer and lists each link once, as https', () => {
    expect(DEVELOPER.name).toBe('Chandra Shekhar Chaudhary')
    const kinds = DEVELOPER.links.map((l) => l.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    for (const l of DEVELOPER.links) expect(new URL(l.url).protocol).toBe('https:')
  })

  it('opens exactly the listed links and nothing else', () => {
    for (const l of DEVELOPER.links) expect(isDeveloperLink(l.url)).toBe(true)
    expect(isDeveloperLink('https://github.com/someone-else')).toBe(false)
    expect(isDeveloperLink('https://github.com/C-SHEKHAR-007/other-repo')).toBe(false)
    expect(isDeveloperLink('http://github.com/C-SHEKHAR-007/')).toBe(false)
    expect(isDeveloperLink('not a url')).toBe(false)
  })
})
