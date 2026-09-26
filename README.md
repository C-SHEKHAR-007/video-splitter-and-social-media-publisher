# Reel Studio

A local-only desktop app. It takes a landscape video, puts it on a 9:16 Reel canvas with text, images
and a logo in the top and bottom areas, lets you split it into parts, and exports each part as an MP4
using the system FFmpeg. Nothing is uploaded.

- Spec: [`plan/PLAN.md`](plan/PLAN.md)
- Rules for contributors and Claude: [`CLAUDE.md`](CLAUDE.md)

## Requirements

- Node 20.19+
- `ffmpeg` and `ffprobe` on PATH (from Phase 2)

## Run

```bash
npm install
npm run dev        # Electron + HMR
npm test           # unit tests
npm run fixtures   # generate test videos (needed by the next two)
npm run test:engine
npm run test:e2e   # builds, then drives the real app
npm run typecheck && npm run lint
```

## Measured performance

On this machine (8 cores, FFmpeg 8.0.1, libx264, Balanced preset), a 1080p 29.97 fps source exports
to 1080×1920 at about **2.7× realtime**: a 10 s part takes about 3.7 s, and a 15-minute video takes about 5.5 minutes.

### Ubuntu 24.04+: Electron won't start

If `npm run dev` exits with `The SUID sandbox helper binary was found, but is not configured correctly`,
the cause is Ubuntu's AppArmor restriction on unprivileged user namespaces, which Chromium's sandbox
needs. Fix it with one of these (each needs `sudo`):

1. **Recommended:** install an AppArmor profile for the dev Electron binary, like the ones Ubuntu ships
   for VS Code and Chrome in `/etc/apparmor.d/`. It allows user namespaces for that binary only.
2. Give the SUID helper root ownership. You'll need to redo this after every `npm install` that updates Electron:
   `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`

Don't run with `--no-sandbox`. The app's security model relies on the sandbox (see PLAN §9).

### Electron quits about a second after starting (no window)

This happens in terminals inside snap apps, such as the VS Code snap. They inject GTK and locale
variables that point at the snap's libraries. `npm run dev` goes through `scripts/electron-vite.mjs`,
which removes them, so use the npm scripts rather than calling `electron-vite` directly.
