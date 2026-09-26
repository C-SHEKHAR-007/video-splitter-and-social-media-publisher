# Reel Studio

A local-only desktop app. It takes a landscape video, puts it on a 9:16 Reel canvas with text, images
and a logo above and below it, splits it into parts, and exports every part as an MP4 with the same
design. Rendering uses the ffmpeg on your computer, and nothing is uploaded.

- Spec and build log: [`plan/PLAN.md`](plan/PLAN.md) (§0 lists every design decision and the fixes)
- Rules for contributors and Claude: [`CLAUDE.md`](CLAUDE.md)

## Install (Ubuntu)

```bash
npm install && npm run dist                        # builds dist/reel-studio_0.1.0_amd64.deb and an AppImage
sudo apt install ./dist/reel-studio_0.1.0_amd64.deb   # pulls in ffmpeg; sets up the sandbox (AppArmor on 24.04+)
```

Then start **Reel Studio** from the app grid. Double-clicking a `.reelproj` file opens it.

The AppImage runs on older distributions. On Ubuntu 24.04+ an AppImage can't set up Chromium's sandbox
(an AppArmor restriction), so use the `.deb` there.

## Workflow

1. **Import video**: the source is streamed from disk, never copied.
2. **Design**:
   - Add **Text**, **Image** or **Logo**, or start from **Templates** (Drama, Comedy, Minimal, or your own).
   - Drag to move, use the handles to resize and rotate, and snap to the centre, zones, safe area and other layers.
   - Text supports `{part}` `{total}` `{name}` `{start}` `{end}`, and `{part:02}` zero-pads.
   - The shaded **safe area** marks what the Reels UI covers.
3. **Split**:
   - Press **S** at the playhead, drag markers, or use **Auto-split** (every N seconds).
   - Parts snap to exact frames. Exclude a part with its eye icon; numbering skips excluded parts.
4. **Check**: **Test frame** renders the current frame through the real export pipeline and compares it
   with the preview.
5. **Export** (Ctrl+E):
   - Choose the parts, resolution (1080×1920 or 720×1280), frame rate, quality, and encoder. NVENC is offered if your GPU passes a test encode.
   - Set the file names and folder. Pre-flight warns about text that doesn't fit, layers in the safe area, and disk space.
   - Export runs in the background, one part at a time, with progress and cancel.
6. **Save** (Ctrl+S): work is also autosaved, and restored if the app closes unexpectedly.

### Shortcuts

| Key                                     | Action                                      |
| --------------------------------------- | ------------------------------------------- |
| Space                                   | Play / pause                                |
| ← / → (Shift: 1 s)                      | Step one frame, or nudge the selected layer |
| S                                       | Split at playhead                           |
| [ / ]                                   | Previous / next split                       |
| Delete                                  | Remove selected layer or split              |
| Ctrl+Z / Ctrl+Shift+Z                   | Undo / redo (one drag = one step)           |
| Ctrl+D                                  | Duplicate layer                             |
| Ctrl+S / Ctrl+Shift+S / Ctrl+O / Ctrl+N | Save / save as / open / new                 |
| Ctrl+E                                  | Export                                      |

### Measured on this machine

| What              | Result                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Speed             | libx264 Balanced exports 1080×1920 at about 2.7× realtime (a 15-minute video takes about 5.5 minutes). NVENC is faster. |
| Accuracy          | Each part starts and ends on exactly the frames you split at.                                                           |
| Colour            | Within ±3 of the source (BT.709).                                                                                       |
| Preview vs export | 99.75% of overlay pixels match within ±24.                                                                              |

## Develop

Requirements: Node 20.19+, and `ffmpeg` and `ffprobe` on PATH.

```bash
npm install
npm run dev            # Electron + HMR
npm test               # unit tests (fast)
npm run fixtures       # generate test videos into tests/fixtures/
npm run test:engine    # real ffmpeg: frame accuracy, colour, queue, NVENC (skipped without a GPU)
npm run test:e2e       # builds, then drives the real app with Playwright
npm run test:packaged  # packages, then smoke-tests the packaged app.asar
REEL_DOD=1 npx vitest run --config vitest.e2e.config.ts tests/e2e/definitionOfDone.test.ts
                       # full definition of done: 15-min video, 10 parts (~10 min)
npm run typecheck && npm run lint
```

Always start the app through the npm scripts. They run `scripts/electron-vite.mjs`, which fixes the
environment problem below.

### Troubleshooting

**`npm run dev` exits with "The SUID sandbox helper binary was found, but is not configured correctly".**
Ubuntu 24.04+ restricts user namespaces with AppArmor. Install an AppArmor profile for
`node_modules/electron/dist/electron`, the same kind Ubuntu ships for VS Code and Chrome in `/etc/apparmor.d/`.
The other option is `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`,
which you'd need to redo after Electron updates. Don't use `--no-sandbox`.

**Electron quits about a second after starting, with no window.** This happens in terminals inside snap
apps, such as the VS Code snap. They inject GTK variables that crash Electron. The npm scripts remove them.

**"Reel Studio needs ffmpeg".** Run `sudo apt install ffmpeg` and press Retry, or point the app at
ffmpeg and ffprobe binaries. The paths are saved in `~/.reel-studio/config.json`.

## Where things live

| Path                                                       | What                                      |
| ---------------------------------------------------------- | ----------------------------------------- |
| `~/.reel-studio/autosave/`                                 | Unsaved work, restored on the next launch |
| `~/.reel-studio/templates/`                                | Your templates                            |
| `~/.reel-studio/thumbs/`                                   | Cached thumbnails (safe to delete)        |
| `~/.reel-studio/config.json`, `window.json`, `recent.json` | Settings                                  |
