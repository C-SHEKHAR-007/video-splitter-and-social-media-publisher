import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Runs the real ffmpeg against generated fixtures (PLAN §13). Slower; run with `npm run test:engine`.
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src'), '@shared': resolve(__dirname, 'shared') } },
  test: {
    include: ['tests/engine/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
})
