import { describe, expect, it } from 'vitest'
import { resolveTheme, THEME_CHOICES, THEME_CHROME } from '@shared/theme'

describe('theme', () => {
  it('shows the chosen theme, or the system one for "Match system"', () => {
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('light', false)).toBe('light')
    expect(resolveTheme('system', true)).toBe('light')
    expect(resolveTheme('system', false)).toBe('dark')
  })

  it('offers dark, light and system, with window colours for both looks', () => {
    expect(THEME_CHOICES).toEqual(['dark', 'light', 'system'])
    for (const t of ['dark', 'light'] as const)
      for (const c of Object.values(THEME_CHROME[t])) expect(c).toMatch(/^#[0-9a-f]{6}$/i)
    // The window opens in the page's own background (index.css --color-app).
    expect(THEME_CHROME.dark.background).toBe('#0b0d12')
    expect(THEME_CHROME.light.background).toBe('#f6f6fa')
  })
})
