import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Smoke-tests the packaged app code (dist/linux-unpacked/resources/app.asar). Run with `npm run test:packaged`.
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src'), '@shared': resolve(__dirname, 'shared') } },
  test: {
    include: ['tests/packaged/**/*.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
})
