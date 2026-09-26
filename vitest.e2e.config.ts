import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Drives the built Electron app with Playwright (PLAN §13). Run with `npm run test:e2e`.
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src'), '@shared': resolve(__dirname, 'shared') } },
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
})
