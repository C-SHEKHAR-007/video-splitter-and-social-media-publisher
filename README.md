# Reel Studio

![Reel Studio — create reels, split, export](src/assets/thumbnail.png)

A local-only desktop app for **splitting a video into parts**. You decide the output frame (the video's
own size, 9:16, 16:9, 1:1, 4:5, or any custom size) and where and how big the video sits in it. You can
add text, emoji, images or a logo anywhere, and every part is exported as an MP4 with the same design.
Rendering uses the ffmpeg on your computer, and nothing is uploaded.

- Spec and build log: [`docs/PLAN.md`](docs/PLAN.md) (§0 lists every design decision and the fixes)
- Rules for contributors and Claude: [`CLAUDE.md`](CLAUDE.md)

## Install (Ubuntu)

```bash
npm install && npm run dist                        # builds dist/reel-studio_<version>_amd64.deb and an AppImage
sudo apt install ./dist/reel-studio_0.4.0_amd64.deb   # pulls in ffmpeg; sets up the sandbox (AppArmor on 24.04+)
```

**Releases.** `dist/` is rewritten by every build, so released installers are kept outside it:

1. Bump `version` in `package.json`.
2. Run `npm run release`. It builds, then copies the `.deb` and AppImage to
   `~/Releases/reel-studio/<version>/` with a `SHA256SUMS` file, and never overwrites an archived version.
3. Tag the release commit: `git tag -a v<version> -m "Reel Studio <version>"`. Tags `v0.2.0`–`v0.4.0`
   mark the earlier releases.

Then start **Reel Studio** from the app grid. Double-clicking a `.reelproj` file opens it.

The AppImage runs on older distributions. On Ubuntu 24.04+ an AppImage can't set up Chromium's sandbox
(an AppArmor restriction), so use the `.deb` there.

## Workflow

1. **Import video** (or drop it on the window): the video is **copied into its own project folder** in
   the workspace (`~/Videos/Reel Studio` by default), and your original file is never changed. The
   welcome screen lists your projects. Phone videos in HEVC, other formats the preview can't play, and HDR get a light **preview copy**
   automatically (once, cached). Exports always use the original, and HDR is converted to standard colour. The canvas starts at the video's own
   size, so you can go straight to splitting.
2. **Canvas and video (optional)**:
   - Pick a canvas preset or type a custom size.
   - Click the video to drag it anywhere and resize it from a corner. The aspect ratio is kept, and parts
     hanging off the canvas are cropped.
   - Use the Video panel for exact X/Y/W, or Fit, Fill, 1:1 and Centre.
3. **Extras (optional)**:
   - Add **Text**, **Image** or **Logo** anywhere, or start from **Templates** (9:16 Reel designs, or your own).
   - Text supports `{part}` `{total}` `{name}` `{start}` `{end}`, and `{part:02}` zero-pads.
   - Turn on the **safe area** guide if you're making Reels.
4. **Split**:
   - **Auto-split** moves each cut to the quietest moment nearby (±N s) so parts don't start mid-sentence.
     It only moves for a real pause, so steady music is left alone. The timeline shows the audio
     waveform and a filmstrip.
   - Press **S** at the playhead, drag markers, or use **Auto-split** (every N seconds).
   - Parts snap to exact frames. Exclude a part with its eye icon; numbering skips excluded parts.
5. **Check**: **Test frame** renders the current frame through the real export pipeline and compares it
   with the preview.
6. **Export** (Ctrl+E):
   - Choose the parts, size (100 / 75 / 66.7 / 50 % of the canvas), frame rate, quality, and encoder. NVENC is offered if your GPU passes a test encode.
   - Set the file names. Every export goes to a new dated folder inside the project
     (`exports/2026-10-20 14-05-09/`), so earlier exports are never overwritten. Pre-flight warns about
     text that doesn't fit, layers in the safe area, and disk space.
   - **Fast split:** when nothing changes the picture (Original canvas, no layers), parts are copied
     without re-encoding. That takes seconds instead of minutes, at original quality, with cuts snapped
     to keyframes. The drawer says why when it isn't possible (e.g. open-GOP HEVC).
   - Export runs in the background, one part at a time, with progress and cancel. The computer won't
     sleep during it, and a notification appears when it's done.
   - **Retry:**
     - A part that fails is retried automatically (up to 3 attempts).
     - **Retry** re-runs unfinished parts exactly as they were first exported: same frames, names and
       design, even if you've edited since.
     - An export cut short by quitting or a crash is found on the next launch, and **History** resumes it.
7. **Save:** projects are saved into their folder automatically. **History** lists every export (open
   its folder, retry or resume it) and everything that happened to the project. Shift-click Save to
   save a copy of the project file elsewhere.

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
REEL_DOD=1 npx vitest run --project e2e tests/e2e/definitionOfDone.test.ts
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

## Project layout

| Path            | What                                                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/`          | The app's UI (React renderer), including `index.html` and brand assets in `src/assets/`                                      |
| `electron/`     | Main process and preload (Node): ffmpeg engine in `electron/engine/`                                                         |
| `shared/`       | Types shared by `src/` and `electron/`                                                                                       |
| `tests/`        | `unit/`, `engine/` (real ffmpeg), `e2e/` (Playwright + Electron), `packaged/`; fixtures are generated into `tests/fixtures/` |
| `scripts/`      | Fixture generator and the Electron launcher                                                                                  |
| `build/`        | Packaging resources (app icons)                                                                                              |
| `docs/`         | `PLAN.md` (spec + build log) and `base.md` (the original brief)                                                              |
| `out/`, `dist/` | Build output and packages (generated, not in git)                                                                            |

Each code area has its own `tsconfig.json` extending the root one. One `vitest.config.ts` defines the four
test suites.

## Where things live

| Path                                                       | What                                      |
| ---------------------------------------------------------- | ----------------------------------------- |
| `~/Videos/Reel Studio/projects/<name>/`                    | A project: `project.reelproj`, `source/` (copied video), `exports/<date time>/` (parts + `.reel/run.json`), `history.json` |
| `~/.reel-studio/autosave/`                                 | Work without a project folder yet, restored on the next launch |
| `~/.reel-studio/templates/`                                | Your templates                            |
| `~/.reel-studio/thumbs/`                                   | Cached thumbnails (safe to delete)        |
| `~/.reel-studio/config.json`, `window.json`, `recent.json` | Settings                                  |
