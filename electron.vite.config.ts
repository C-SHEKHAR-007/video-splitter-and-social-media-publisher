import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev needs inline scripts (React Refresh preamble) and the HMR websocket; production does not.
function contentSecurityPolicy(): Plugin {
  let isDev = false
  return {
    name: 'reel-csp',
    configResolved(config) {
      isDev = config.command === 'serve'
    },
    transformIndexHtml() {
      const policy = [
        "default-src 'self'",
        isDev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob: reel-media:",
        "font-src 'self' data:",
        isDev ? "connect-src 'self' ws: reel-media:" : "connect-src 'self' reel-media:",
        "object-src 'none'",
        "base-uri 'none'",
      ].join('; ')
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

const alias = { '@shared': resolve(__dirname, 'shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts'),
          // The publisher process (utilityProcess): publishing engine, jobs, scheduler.
          publisher: resolve(__dirname, 'electron/publisher/process.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias },
    build: { rollupOptions: { input: { index: resolve(__dirname, 'electron/preload.ts') } } },
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    resolve: { alias: { ...alias, '@': resolve(__dirname, 'src') } },
    plugins: [react(), tailwindcss(), contentSecurityPolicy()],
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      rollupOptions: { input: { index: resolve(__dirname, 'src/index.html') } },
    },
  },
})
