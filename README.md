# Reel Studio

![Reel Studio — create reels, split, export](src/assets/thumbnail.png)

A local-only desktop app for **splitting a video into parts**. You decide the output frame (the video's
own size, 9:16, 16:9, 1:1, 4:5, or any custom size) and where and how big the video sits in it. You can
add text, emoji, images or a logo anywhere, and every part is exported as an MP4 with the same design.
Rendering uses the ffmpeg on your computer. Since 0.5.0 it also **publishes the parts to your Facebook
Page and Instagram** (see [Publishing](#publishing)); nothing is uploaded unless you set that up and confirm
a publish plan.

- Spec and build log: [`docs/PLAN.md`](docs/PLAN.md) (§0 lists every design decision and the fixes)
- Rules for contributors and Claude: [`CLAUDE.md`](CLAUDE.md)

## Download

Get the latest version from **[Releases](https://github.com/C-SHEKHAR-007/video-splitter-and-social-media-publisher/releases/latest)**
(64-bit Linux: Ubuntu 22.04+, Debian 12+, Linux Mint 21+).

```bash
sudo apt install ./reel-studio_<version>_amd64.deb   # also installs ffmpeg and the libraries it needs
```

On other distributions, use the AppImage (`chmod +x`, then run it) and install `ffmpeg` yourself. From
1.0.1 it needs only FUSE 3 (`fuse3`, on nearly every desktop already); the 1.0.0 AppImage needs `libfuse2`
(`libfuse2t64` on Ubuntu 24.04+). Without FUSE, run it with `--appimage-extract-and-run`. Each release
lists its SHA-256 checksums.

## Build from source (Ubuntu)

```bash
npm install && npm run dist                              # builds dist/reel-studio_<version>_amd64.deb and an AppImage
sudo apt install ./dist/reel-studio_<version>_amd64.deb  # pulls in ffmpeg and the libraries; sets up the sandbox (AppArmor on 24.04+)
```

**Making a release.** `dist/` is rewritten by every build, so released installers are kept outside it:

1. Bump `version` in `package.json` and write the notes in `docs/releases/v<version>.md`.
2. Run `npm run release`. It builds, then copies the `.deb` and AppImage to
   `~/Releases/reel-studio/<version>/` with a `SHA256SUMS` file, and never overwrites an archived version.
3. Commit, tag the release commit `v<version>`, and push both: `git push origin main v<version>`.
4. Run `npm run release:github` (needs `gh auth login`). It checks that the tag is pushed and the files
   match their checksums, then publishes the GitHub Release with the installers, `SHA256SUMS` and the
   notes. It never replaces a published release.

Then start **Reel Studio** from the app grid. Double-clicking a `.reelproj` file opens it.

**Updating.** From 0.7.0, starting a newly installed version while an older one runs (often in the tray)
closes the old one at a safe point and opens the new one; with an export running it asks first. Updating
*to* 0.7.0 from an older version still needs tray icon → **Quit** once.

On Ubuntu 24.04+ an AppImage can't set up Chromium's sandbox (an AppArmor restriction) and runs without it,
so use the `.deb` there.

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
   - Turn on the **safe area** guide if you're making Reels (presets: Reel Studio's default, or Meta's
     cautious Reels guide; they scale to the canvas).
   - **Several layers:** Shift/Ctrl + click (on the stage or in the list), or Ctrl+A. Drag, nudge, align,
     distribute, duplicate, lock, hide or delete them together.
   - **Copy and paste** layers (Ctrl+C / Ctrl+V), also into another project. On another canvas size they
     keep their relative place and scale.
   - **Text styles:** Caption, Pill and Title, plus **Save this look as a style…**, applied in one click
     to one or many text layers.
   - **Zoom** the stage with Ctrl + wheel or the buttons at its corner (Fit, 1:1).
4. **Split**:
   - **Auto-split** moves each cut to the quietest moment nearby (±N s) so parts don't start mid-sentence.
     It only moves for a real pause, so steady music is left alone. The timeline shows the audio
     waveform and a filmstrip.
   - Press **S** at the playhead, drag markers (hold **Alt** to snap to a pause nearby), or use **Auto-split**: every N seconds, into N equal
     parts, or the fewest equal parts of at most N seconds (for example ≤ 90 s each for Instagram).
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

## Publishing

Switch to **Publish** with the tab in the header (or Ctrl+3; Ctrl+2 goes back to Studio, Ctrl+1 to Home, where the app opens).

Light or dark: the sun/moon button in the header switches between **Dark** (the default), **Light** and **Match system**; the choice is remembered.

1. **Set up:** Publish → Home shows a short **Get publishing set up** guide until you can post.
   Facebook and Instagram are separate: each has its own screen, connects and disconnects on its own,
   and every video can go to Facebook, Instagram, or both (the **Post on** switches in the video panel).
   - **Facebook screen:** add your Meta app ID and secret (Settings → Publishing; the secret goes to
     the system keyring), then **Connect with Facebook** (the login opens in your browser) and pick the
     Page.
   - **Instagram screen**, two ways:
     - **Through your Facebook Page**: links the professional account connected to the Page; videos
       upload straight from this computer. Instagram only takes uploads up to 90 s this way: set up
       **video storage** (below) and longer Reels, up to 15 min, go by link instead.
     - **Log in to Instagram directly** (no Facebook Page needed): add the Instagram app ID and secret
       (Meta app → Instagram → API setup with Instagram login), register `http://localhost:8585/callback`
       as a redirect URL there, then log in, or paste a token from the dashboard's *Generate token*. The
       60-day login is renewed automatically.
     - Meta only takes Reels from the direct login **by link**, so you also need **video storage**:
       **Azure Blob Storage** (paste the storage account's connection string and name a container; it
       can be shared, as Reel Studio only touches its own `reel-studio/` folder) or any S3-compatible
       bucket (AWS S3, Cloudflare R2, B2, Wasabi, MinIO). Each video is uploaded just
       before Instagram prepares it, Instagram gets a link valid for 24 hours (the bucket can stay
       private), and the copy is deleted once Instagram has it. **Test** checks the whole path. Coming from reel-cli? Settings →
   **Import from reel-cli** brings over the videos, posts, schedules, settings and the Page connection
   from a copy; the reel-cli folder is never changed, and background publishing stays paused until you
   start it.
2. **Export with "After export"** ticked in the export drawer: each part joins the Publish **Queue** as
   it finishes, with a caption from a template (`{part} {total} {name} {label}`), your hashtags and a
   schedule on Facebook and Instagram (parts over 90 s go to Facebook only). The **Facebook + Instagram
   Reel** button under Canvas sets 9:16 and a 90 s part limit. Longer videos go to Facebook as Page
   videos by default; choose **Post as Reel** in the video panel (or in Caption & platforms for many)
   to post them as Reels, or raise **Reel max length** in Settings.
3. **Send to Facebook.** Planned posts are in Reel Studio only until they are sent to Facebook, which
   then schedules each one natively (it goes live at its time even with Reel Studio closed). Either
   review in Queue or Calendar and press **Publish plan → confirm** (Home shows **Send to Facebook** while
   anything is waiting), or turn on **Autopilot for Facebook** (Home → Automatic publishing, or in the
   export drawer) and planned posts are sent by themselves. Instagram posts are prepared and posted by
   the background loop at their time. In the Instagram queue and Facebook's planned list you can click
   a post's time to move it, or use **Post now** / **Skip** at the end of its row. To caption many
   parts at once, select them and use **Caption & platforms**: `Episode {n}` numbers them 1, 2, 3… in
   file-name order (or posting order, from any start), `{part}` / `{total}` use each part's own number.
   It can also add a line at the start or end of each caption, find and replace in all of them, and add
   or remove hashtags, with a preview that warns past 2,200 characters or 30 hashtags.
   **Series** (Publish → Series) gathers the parts of each story: see how far each platform is, what
   needs attention, caption them all, **Schedule** them (for example one a day at 20:00, in episode
   order, after the last planned one) and **Shift times** (everything from episode N a day later).
4. **Follow** it in Home (attention list, next posts, limits), Jobs, Activity and Analytics. Closing the
   window while posts are scheduled keeps Reel Studio in the tray (Settings → Background). The tray has
   **Open calendar** and **Retry failed**. On desktops that show no tray icons (GNOME without the
   AppIndicator extension, as on stock Debian and Fedora) it asks whether to keep running or quit; open it
   again from the app menu.
   - **Notifications** (Settings → Notifications): problems always (failures, pauses, missed posts, an
     Instagram login about to end), and optionally every post as it goes live (grouped) or a daily
     summary. A click opens the video or screen it is about.
   - **Analytics:**
     - Every card follows the 7/30/90-day range: posts, views, reach and interactions (each post's
       latest numbers), top posts (click to open), series, average views by day and hour, and best
       hours with **Use as posting times**.
     - **CSV** exports one row per post.
     - Without numbers, it says why: grant access, first sync pending, or nothing yet.
   - **Finding things:** Ctrl+K (or `/`) searches videos, episodes ("kismat 7"), captions, hashtags,
     series and screens. **G** then a letter goes to a screen (G Q Queue, G C Calendar, …), and `?` lists
     Publish's keys.
   - **Jobs** say which episodes they handled. Filter them (running, failed, mine, background) and
     **Run again** the ones that only check or copy. Old jobs clear after 30 days.
   - **Activity** searches all of its history by words, who, platform, problems only and dates.
   - **Covers:** in the video panel, pick the frame Instagram shows as the Reel's cover (**Middle**, a
     slider with a preview, or **Let Instagram choose**). For many at once, Caption & platforms → Instagram
     cover (the middle of each, or a time). Facebook picks its own cover. A cover is fixed once the
     Instagram post is prepared.

Safety rules carried over from reel-cli: the same daily limits and gap between uploads, never posting
twice, the 368 pause (only **Resume publishing** restarts), and the catch-up rule (posts missed while the
app was closed wait for you: move them to free slots, **push the rest back** (they and everything after
them move by whole days, keeping episode order and spacing), post spaced out, or skip; Undo is in the
message). The catch-up rule also covers Facebook posts whose time passed before they were sent to Facebook
(they would otherwise never go out).

**Backups and moving.** Settings → Backups lists the nightly copies (and those made before a restore or
an import) with what each holds. **Restore** brings back the library, captions, plans, templates and
settings. Your Facebook, Instagram and storage connections, the activity history and every post sent since
the backup stay as they are now, so nothing is posted twice. A "Before a restore" copy is made first, so
a restore can be undone. **Move to a new computer** exports settings, posting times, templates, hashtag
sets and series settings to a file, with no secrets, and imports it with a preview.

`REEL_MOCK_META=1 npm run dev` runs everything against a local stand-in for Facebook and Instagram. Mock
mode keeps its data in the workspace's `publishing-mock/` folder, never in the real `publishing/` one.

## Develop

Requirements: Node 20.19+, and `ffmpeg` and `ffprobe` on PATH.

```bash
npm install
npm run dev            # Electron + HMR
npm test               # unit tests (fast)
npm run fixtures       # generate test videos into tests/fixtures/
npm run test:engine    # real ffmpeg: frame accuracy, colour, queue, NVENC (skipped without a GPU)
npm run test:publisher # publishing engine + service (Electron's Node, mock Graph API)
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

**"Your system keyring is locked".** Your Facebook and Instagram logins are kept in the system keyring,
which some computers leave locked after an automatic login. Unlock it (the "Passwords and Keys" app);
Reel Studio tries again by itself. On a computer without any keyring, the logins are kept in
`publishing/credentials.json` in the workspace, readable only by you.

**"Reel Studio needs ffmpeg".** Run `sudo apt install ffmpeg` and press Retry, or point the app at
ffmpeg and ffprobe binaries. The paths are saved in `~/.reel-studio/config.json`.

## Project layout

| Path            | What                                                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/`          | The app's UI (React renderer), including `index.html` and brand assets in `src/assets/`                                      |
| `electron/`     | Main process and preload (Node): ffmpeg engine in `electron/engine/`, publisher process in `electron/publisher/`             |
| `shared/`       | Types shared by `src/` and `electron/`                                                                                       |
| `tests/`        | `unit/`, `engine/` (real ffmpeg), `e2e/` (Playwright + Electron), `packaged/`; fixtures are generated into `tests/fixtures/` |
| `scripts/`      | Fixture generator and the Electron launcher                                                                                  |
| `build/`        | Packaging resources (app icons)                                                                                              |
| `docs/`         | `PLAN.md` (spec + build log) and `base.md` (the original brief)                                                              |
| `out/`, `dist/` | Build output and packages (generated, not in git)                                                                            |

Each code area has its own `tsconfig.json` extending the root one. One `vitest.config.ts` defines the four
test suites.

## Where things live

| Path                                                       | What                                                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `~/Videos/Reel Studio/projects/<name>/`                    | A project: `project.reelproj`, `source/` (copied video), `exports/<date time>/` (parts + `.reel/run.json`), `history.json` |
| `~/Videos/Reel Studio/publishing/`                         | Publishing: `publishing.db`, re-encoded media, logs, backups                                                               |
| `~/.reel-studio/autosave/`                                 | Work without a project folder yet, restored on the next launch                                                             |
| `~/.reel-studio/templates/`                                | Your templates                                                                                                             |
| `~/.reel-studio/thumbs/`                                   | Cached thumbnails (safe to delete)                                                                                         |
| `~/.reel-studio/config.json`, `window.json`, `recent.json` | Settings                                                                                                                   |
