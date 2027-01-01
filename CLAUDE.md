# Reel Studio

Local-only Electron app whose core job is **splitting a video into parts**, and (since 0.5.0) **publishing them to Facebook and Instagram**. The user picks any canvas size (Original / 9:16 / 16:9 / 1:1 / 4:5 / custom), places and sizes the video freely, optionally adds text/emoji/images anywhere, sets split points, and exports every part as MP4 via system ffmpeg.

The full spec is `docs/PLAN.md` (v2 plus revisions 3–26 at the top). Read the relevant sections before working on a phase. `docs/base.md` is the original brief.

## Commands
- `npm run dev`: Electron + Vite with HMR. Always go through the npm scripts: `scripts/electron-vite.mjs` strips snap GTK variables that crash Electron in the VS Code snap terminal.
- `npm test`: Vitest unit tests (Node, fast)
- `npm run fixtures`: generate test videos into `tests/fixtures/` (gitignored)
- `npm run test:engine`: real ffmpeg against the fixtures (frame accuracy, colour, variants)
- `npm run test:publisher`: the publishing engine and service tests, on Electron's own Node (mock Graph API, temp workspaces, in-memory tokens)
- `npm run test:e2e`: builds, then drives the real Electron app with Playwright
  - `tests/e2e/uiTour.test.ts` checks every screen at 1280×800 and 1440×900 for overflow, header wrapping and clipped buttons; run it after any UI change (`REEL_SCREENSHOT_DIR=<dir>` saves screenshots). `publishReview.test.ts` walks Publish with long-titled 3-minute videos and fails on cut-off text without a tooltip.
- `npm run typecheck`: tsc for renderer, electron/node, and e2e
- `npm run lint`: ESLint
- `npm run build`: production build into `out/`
- `npm run dist`: `.deb` + AppImage into `dist/` · `npm run test:packaged`: smoke-test the packaged `app.asar`
- `npm run release`: dist, then archive the installers to `~/Releases/reel-studio/<version>/` (refuses to overwrite). Tag each release `v<version>` on its release commit.
- `npm run release:github`: publish the archived release as a GitHub Release (`gh`; notes from `docs/releases/v<version>.md`). Push `main` and the tag first; it never replaces a published release.

## Layout
- `electron/`: main process (Node) and preload. `electron/engine/` is framework-free Node (probe, ffmpeg args, runner, queue).
- `electron/publisher/`: the publisher process (utilityProcess entry `process.ts`). `core/` is reel-cli's engine (framework-free; keep its rules and tests), `app/` the service layer (jobs, events, scheduler, login, views, import, mock Meta). Main side: `publisherHost.ts`, `publishingIpc.ts`, `tray.ts`. Protocol: `shared/publishing.ts`.
- `src/`: renderer (React). It must not import from `electron/`.
- `shared/`: types shared by main and renderer.
- `tests/`: `unit/` (Node), `publisher/` (publishing, on Electron's Node), `engine/` (real ffmpeg), `e2e/` (Playwright + Electron), `packaged/`. One `vitest.config.ts` with named projects (`--project unit|publisher|engine|e2e|packaged`).
- TypeScript: root `tsconfig.json` holds the shared options; `src/`, `electron/` and `tests/` each have their own `tsconfig.json`.
- `docs/`: `PLAN.md` and the original brief `base.md`.
- The E2E test hook (`window.__reel`, `src/dev/testHooks.ts`) exists only when main passes `--reel-dev` (unpackaged builds; `appInfo.dev`).
- Workspace (`electron/engine/workspace.ts`, `shared/workspace.ts`): every project is a folder under `<workspace>/projects/` (default `~/Videos/Reel Studio`, `REEL_WORKSPACE` in tests) with `project.reelproj` (saved continuously), `source/` (a copy of the video; never touch the original), `exports/<date time>/` (one run per export with `.reel/run.json`) and `history.json`.
- Exports never overwrite: each batch makes a new run folder. Retry/resume re-runs from the run manifest (exact frames, names, design PNGs), never by re-planning from the current project. Failed parts auto-retry (`MAX_ATTEMPTS`).
- File access: the renderer reads/writes only dialog-picked files, `~/.reel-studio/{templates,autosave}` and `project.reelproj` files in the workspace (`electron/fileAccess.ts`); folders it opens or exports to must be in the workspace. Reading a project authorises only a video path.
- Publishing data: `<workspace>/publishing/` (database, re-encoded media, logs, backups). Secrets only in the keyring (`reel-studio-publishing`). `REEL_MOCK_META=1` swaps Meta for a local stand-in (e2e); with it, `REEL_MOCK_CLOCK_OFFSET_MS` moves the publisher's clock.
- Restoring a backup never forgets a post sent since (`app/backups.ts` carries them over by file hash); keep that when the schema changes (new columns are copied by name).
- Video storage (`app/video-storage.ts`, `core/hosting/{s3,azure}.ts`): Instagram fetches Reels from it by link. The container may be shared: only touch files under Reel Studio's folder named `reel-studio-…`.
- Themes: colours come from the tokens in `src/index.css` (dark on `@theme`, light under `[data-theme='light']`). Never use dark-only literals (`text-red-300`, `bg-white/5`, hex tiles); use `fg`, `danger`, `accent-fg`, `scrim`, `shade`. Media that stays dark gets `data-media`.
- Fonts: only bundled families (`src/render/fontCatalog.ts`); emoji is `Reel Emoji` (see `src/assets/fonts/README.md`). Never rely on system fonts.

## Rules
- Implement only the phase requested; do not start future phases.
- UI code touches files, dialogs, and ffmpeg ONLY through the `Platform` interface (`src/platform/`).
- All geometry is in **canvas pixels** (`project.canvas.width/height`, any even size). Never assume 1080×1920. `computeLayout()` is the only place output-size rects are computed.
- Preview vs export: the preview may stream a **preview copy** (`src/store/previewStore.ts`, `electron/engine/proxy.ts`) for HEVC/HDR/etc.; export always reads the original. Keep them frame-aligned.
- Fast split (`export.mode === 'copy'`) stream-copies; every cut must be on a keyframe verified by `analyseKeyframes()`. Main re-validates; never loosen that.
- The video is `project.videoFrame` (a rect in canvas px, source aspect ratio, may extend past the canvas). Nothing forces it to the centre; don't reintroduce fixed zones.
- `overlayRenderer` is the only code that draws layers; preview and export both use it.
- Splits are integer frame numbers. Never store split times as float seconds.
- `buildFfmpegArgs()` builds args as an array, is pure, and is snapshot tested. Never use shell strings.
- Export color path: every RGB input is converted with bt709/tv explicitly; the output is tagged bt709.
- The video is always overlay's main input (see PLAN §7.2, fix F9).
- `playbackStore` is never undoable; `editorStore` always is; drags use transactions.
- The renderer process never gets Node access (contextIsolation + sandbox). IPC payloads are zod-validated in main.
- Offline is never a post's failure. A lost post (`isLostPost`) is sent again only by a confirmed "Send again"; every new route that plans or sends posts must refuse it.
- Slow work that changes the project must check `sameProject()` first. An export part is done only after `checkOutput()`.
- Publishing: nothing posts without a plan and a confirmation; never post twice (leases, idempotency keys, reconcile before resend); overdue Instagram posts wait for a decision (catch-up rule); tests never touch a real Page, the real keyring or reel-cli's data (fixtures and copies only).
- The publisher writes only under `<workspace>/publishing/`; main writes project files (history) for it.
- Don't rewrite working code unnecessarily. After each phase: list the changes and how to test them.

## Phase status
- [x] Plan v2
- [x] Phase 1: Electron + React shell
- [x] Phase 2: Import, player, and pipeline spike
- [x] Phase 3: Overlay system
- [x] Phase 4: Timeline and parts
- [x] Phase 5: Real export of one part + WYSIWYG tool
- [x] Phase 6: Export manager
- [x] Phase 7: Projects and templates
- [x] Phase 8: Packaging
- [x] Revision 5 (0.4.0): workspace, copied sources, export runs, history, auto-retry, resume
- [x] Revision 6 (0.5.0): publishing (Facebook, Instagram), publisher process, After export, Publish screens, tray
- [x] Revision 7 (0.5.2–0.5.3): Publish tab review (long Facebook Reels, tooltips for cut-off text, caption and plan warnings, name-order scheduling)
- [x] Revision 8 (0.5.4): the look (Agentry-style theme, ambient backdrop, header as title bar, About with developer links)
- [x] Revision 9 (0.5.5): Home tab (opens there; Ctrl+1/2/3 = Home/Studio/Publish), animated Studio and Publish homes
- [x] Revision 10 (0.5.6): light mode (Dark / Light / Match system), theme tokens only, light pass in the UI tour
- [x] Revision 11: Instagram Reels over 90 s by link through video storage (Azure Blob or S3 / R2), up to 15 min
- [x] Revision 12: run the queue from the lists (move a post's time, Post now, Skip, right in the row)
- [x] Revision 13: numbered captions in bulk (`{n}`, `{part}`, `{total}` in Caption & platforms)
- [x] Revision 14 (0.6.0): Series (grouped parts, progress and issues, series schedule, shift times, caption all)
- [x] Revision 15 (0.6.1): nothing gets lost (video panel and Settings merge outside changes, confirmations, Studio modal keys and Escape, safe-area preset, timezone warning)
- [x] Revision 16 (0.6.2): Publish quick wins (Undo in messages, attention items act, episode names, video panel episode arrows / Ctrl+S, Calendar)
- [x] Revision 17 (0.6.3): Settings and Studio quick wins (Meta app guide, Settings sections, editable templates, align, one-step nudges, alpha colours, Hindi text)
- [x] Revision 18 (0.6.4): caption tools (add a line, find and replace, add/remove hashtags, limits, "Number them") and Auto-split into N equal parts / at most N s
- [x] Revision 19 (0.7.0): update hand-over, catch-up "push the rest back", backups list and restore, settings export/import
- [x] Revision 20 (0.7.1): notifications that help (clickable, grouped "it's live", daily summary, missed posts, tray actions) and analytics that make sense
- [x] Revision 21 (0.7.2): finding things (Ctrl+K search, G-keys, readable/filtered jobs with Run again and pruning, Activity search across all history)
- [x] Revision 22 (0.7.3): Studio power tools (several layers, copy/paste across canvases, text styles, stage zoom, safe-area presets, Alt-snap to pauses, J/K/L, speed) and long videos (zoom-following lazy filmstrip, waveform progress, preview-copy banner)
- [x] Revision 23 (0.7.4): episode covers (Instagram cover frame per video and in bulk; panel save race fixed)
- [x] Revision 24 (0.7.5): audit fixes (fast split start offset, safe resend and retime, quit dialogs, Publish and Studio fixes)
- [x] Revision 25 (0.7.6–0.7.7): insights stop when Meta access is gone (Grant access again), no re-reading every post; a successful read counts as granted; in-app login to a business-portfolio Page (0.7.8)
- [x] 1.0.0: first public release (GitHub Releases with `.deb`, AppImage and checksums; `npm run release:github`)
- [x] Revision 26 (1.0.1): the full audit (60 fixes: offline and lost posts, exact cuts, long videos, save before closing, installs)
