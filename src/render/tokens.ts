import { formatClock } from '@/utils/time'

export interface TokenContext {
  part: number
  total: number
  name: string
  /** Seconds. */
  start: number
  end: number
}

const TOKEN = /\{(part|total|name|start|end)(?::(\d{1,2}))?\}/g

/** Replaces {part} {total} {name} {start} {end}; {part:02} zero-pads numbers. Unknown braces are left alone. */
export function resolveTokens(text: string, ctx: TokenContext): string {
  return text.replace(TOKEN, (_m, key: keyof TokenContext, width?: string) => {
    switch (key) {
      case 'part':
      case 'total':
        return width ? String(ctx[key]).padStart(Number(width), '0') : String(ctx[key])
      case 'start':
      case 'end':
        return formatClock(ctx[key])
      default:
        return ctx.name
    }
  })
}

export function hasTokens(text: string): boolean {
  TOKEN.lastIndex = 0
  const found = TOKEN.test(text)
  TOKEN.lastIndex = 0
  return found
}
