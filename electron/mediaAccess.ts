import { resolve } from 'node:path'

// Paths the user picked this session. The media protocol and probe only serve these (PLAN §9).
const allowed = new Set<string>()

export function allowMediaPath(path: string): void {
  allowed.add(resolve(path))
}

export function isMediaPathAllowed(path: string): boolean {
  return allowed.has(resolve(path))
}
