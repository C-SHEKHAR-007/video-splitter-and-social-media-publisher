import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Five suites (PLAN §13), run by name: `vitest run --project unit|publisher|engine|e2e|packaged`.
export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, 'src'), '@shared': resolve(__dirname, 'shared') },
  },
  test: {
    environment: 'node',
    projects: [
      // Pure logic; fast.
      { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      // The publishing engine (moved in from reel-cli). Runs on Electron's own Node, like the app's
      // publisher process: `npm run test:publisher`.
      {
        extends: true,
        test: {
          name: 'publisher',
          include: ['tests/publisher/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      // Real ffmpeg against the generated fixtures.
      {
        extends: true,
        test: {
          name: 'engine',
          include: ['tests/engine/**/*.test.ts'],
          testTimeout: 120_000,
          hookTimeout: 180_000,
        },
      },
      // Drives the built Electron app with Playwright.
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['tests/e2e/**/*.test.ts'],
          testTimeout: 180_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
      // Smoke-tests the packaged dist/linux-unpacked/resources/app.asar.
      {
        extends: true,
        test: {
          name: 'packaged',
          include: ['tests/packaged/**/*.test.ts'],
          testTimeout: 180_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
    ],
  },
})
