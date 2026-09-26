import type { Platform } from './Platform'
import { createMockPlatform } from './mockPlatform'

declare global {
  interface Window {
    reel?: Platform
  }
}

export const platform: Platform = window.reel ?? createMockPlatform()
export const isElectron = window.reel !== undefined
