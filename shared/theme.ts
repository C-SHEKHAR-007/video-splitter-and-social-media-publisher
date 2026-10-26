/** The look the user picked; 'system' follows the operating system. */
export type ThemeChoice = 'dark' | 'light' | 'system'
/** What is shown. */
export type Theme = 'dark' | 'light'

export const THEME_CHOICES: readonly ThemeChoice[] = ['dark', 'light', 'system']

/** Native colours that have to match the page (index.css): window background and window buttons. */
export const THEME_CHROME: Record<Theme, { background: string; titleBar: string; symbol: string }> = {
  dark: { background: '#0b0d12', titleBar: '#0b0d12', symbol: '#c3c8d4' },
  light: { background: '#f6f6fa', titleBar: '#f6f6fa', symbol: '#4b4a5e' },
}

/** What a choice shows: 'system' follows the OS preference. */
export function resolveTheme(choice: ThemeChoice, systemPrefersLight: boolean): Theme {
  return choice === 'system' ? (systemPrefersLight ? 'light' : 'dark') : choice
}
