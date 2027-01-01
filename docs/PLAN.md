# Reel Studio — Implementation Plan (v2)

> The master spec for building Reel Studio, derived from `docs/base.md`. v2 fixes the issues found in
> the v1 review (§0). Build one phase at a time, and don't start a phase until the plan for it is settled.

---

## 0. Review log: issues found and how v2 fixes them

### Decision taken
- **Desktop shell: Electron** (was Tauri). Electron has Node built in, so the export engine is written
  once in TypeScript. Video plays in Chromium, so dev and production behave the same, and there is no
  Rust or WebKitGTK codec risk on Linux. The cost is a bigger app (about 100 MB), which doesn't matter
  for a local tool.
- **Consequence: no browser-only phase and no HTTP bridge.** base.md built in the browser first to avoid
  debugging Tauri + Rust + OS permissions at once. Electron doesn't have that problem, and a browser
  build would need a second transport layer (HTTP bridge + token security) that gets thrown away later.
  We develop in Electron from Phase 1 with hot reload.

### Architecture issues
| # | Issue in v1 | Fix in v2 | § |
|---|---|---|---|
| A1 | Engine logic was tied to a Vite plugin, and a Tauri port would have rewritten it in Rust | The engine is a framework-free Node module (`electron/engine/`), called only through a typed `Platform` interface | 3 |
| A2 | The export queue lived in the renderer page, so a reload or crash lost it | The queue lives in the **main process**. The renderer rasterizes all overlay PNGs up front, submits one batch, and only observes. A reload reconnects to the running queue. | 7.4 |
| A3 | Edits made during an export could leak into later parts | Each export job takes an **immutable snapshot** of the project at submit time | 7.4 |
| A4 | Preview and export could compute the video rect differently (720p rounding) | One function, `computeLayout(project, outW, outH)`, is used by the preview (at 1080×1920) and by every export size | 4 |
| A5 | The bridge's `Origin` check would have blocked `<video>` requests (media GETs send no Origin header) | Gone with the bridge. Media is served through a custom `reel-media://` protocol with explicit Range handling. `contextIsolation` is on and there's no `nodeIntegration`. | 9 |

### FFmpeg / video correctness issues
| # | Issue in v1 | Fix in v2 | § |
|---|---|---|---|
| F1 | **Color shift.** An RGB PNG converted to yuv420p uses BT.601 by default, but players decode HD as BT.709, so text and brand colors shift | Convert explicitly with `out_color_matrix=bt709:out_range=tv`, tag the output as BT.709, and set the source's input matrix from ffprobe (untagged HD is assumed to be BT.709) | 7.2 |
| F2 | `-loop 1` on PNG inputs decodes the 1080×1920 PNG again for every frame, which is slow, and the final overlay had no end bound | Feed each PNG as a single frame. The `overlay` filter's default `eof_action=repeat` holds it on screen. | 7.2 |
| F3 | `-level 4.1` is invalid for 1080×1920 at 60 fps, so the file would be non-conformant | Drop `-level` and let libx264 choose it | 7.2 |
| F4 | Splits stored as float seconds could duplicate or drop a frame at part boundaries | Splits are stored as **integer frame numbers** on the project's fps grid. Export cuts to exactly N frames (in the filter graph since revision 26). | 5, 8 |
| F5 | `video.currentTime = t` can show the neighbouring frame | Seek to the middle of the frame, `(f + 0.5) / fps`, and read the shown frame back with `requestVideoFrameCallback` | 8 |
| F6 | Variable-frame-rate (VFR) sources weren't handled | Detect VFR (`r_frame_rate ≠ avg_frame_rate`) and warn. The export forces CFR with the `fps` filter, so the frame grid stays valid. Offer an "Normalize to CFR proxy" button. | 8, 16 |
| F7 | A hard audio cut at a split can click | Optional 10 ms `afade` in and out at the part edges (default on) | 7.2 |
| F8 | Frame accuracy and colors would only be tested in Phase 5, after the renderer was already built | A **pipeline spike at the end of Phase 2** proves frame accuracy, colors, A/V sync and speed with a test PNG before any editor work | 12 |
| F9 | *(found by running the v2 draft)* With a single-frame background PNG as `overlay`'s main input, the output ran at 25 fps: 300 frames lasted 12.0 s instead of 10.01 s | The **video is always the main input**. It's placed on the canvas with `pad`. Background and layers are **one PNG per part** with a transparent hole over the video rect, overlaid on top. | 6, 7.2 |

**Verified on this machine (FFmpeg 8.0.1):** the §7.2 command, run on a 29.97 fps fixture with burned frame
numbers, frames 300–599:
- the output's first frame is **300** and its last is **599**;
- video and audio both last exactly 10.010 s;
- `#FF0050` comes out as (255,0,79), the background and a logo overlapping the video are exact;
- it's tagged BT.709;
- it encodes at about 2.6× realtime on the Balanced preset, so a 15-minute source takes about 6 minutes in total.

### Product and UX issues
| # | Issue in v1 | Fix in v2 | § |
|---|---|---|---|
| P1 | **The Reels UI covers the bottom.** The caption, username and buttons cover the lower part of a Reel, which is exactly the bottom zone where "Follow / Part 1/10" goes | A safe-area overlay that is **on by default** with configurable insets, a warning when a layer crosses into it, and a video vertical offset so you can move the video up and grow the usable bottom area | 4, 10 |
| P2 | No rule for numbering when parts are excluded | Numbering and `{total}` count only included parts. The part list shows both the index and the export number. | 8 |
| P3 | `{part}` text could fit for "1/9" but overflow for "10/10" | Overflow check across every part's resolved text. Any overflowing part is flagged before export. | 6 |
| P4 | Every pointermove during a drag would create an undo entry | History is paused during a drag or slider scrub and commits one entry on release | 11 |
| P5 | `HH:MM:SS.ff` is confusing at 29.97 fps | Show `HH:MM:SS.mmm` plus the frame number | 8 |

### Test plan issues
| # | Issue in v1 | Fix in v2 | § |
|---|---|---|---|
| T1 | Renderer tests planned for Vitest/jsdom, but jsdom has no real canvas or fonts | Renderer and WYSIWYG tests run in a real Chromium (Vitest browser mode via Playwright). Pure logic stays in Node Vitest. | 13 |
| T2 | No way to check frame accuracy automatically | A generated fixture has the **frame number burned into every frame**. Tests check that the first and last frame of each exported part match its split frames. | 13 |

---


### Revision 3 (after v1 shipped): the user decides the frame
The user asked that nothing about the layout be fixed: *"main feature of this application will be the
split video… do not restrict a same frame or size"*. So:
- **Canvas:** any even size from 64 to 4096. Presets: Original (the video's own size), 9:16, 16:9, 1:1, 4:5,
  or custom. New projects use **Original**, so importing and splitting needs no design step.
- **Video:** a free rect (`videoFrame: {x, y, width, height}` in canvas px, locked to the source's aspect
  ratio). You drag it on the canvas and resize it from its corners. Presets: Fit, Fill, 1:1, Centre. It may
  extend past the canvas, and the export crops it (the crop-before-pad path in `buildFfmpegArgs`).
- **Overlays:** optional. New layers are anchored to the canvas. "Above/below the video" anchors still exist,
  but nothing requires them.
- **Safe area:** an opt-in guide (`canvas.safeAreaEnabled`, off by default). Pre-flight checks it only when it's on.
- **Export size:** canvas size × `outputScale` (100 / 75 / 66.7 / 50 %). This replaces the fixed
  1080×1920 / 720×1280 choice, and main accepts any even output size.
- **Templates** carry their own canvas. The built-ins are 9:16 designs with the safe area on, and applying
  one sets the canvas and fits the video.
- **Formats:** project format v2. `migrateProject()` converts v1 files to the identical layout
  (a 9:16 canvas and the v1 video rect), and v1 templates are upgraded on load.
- **Verified:**
  - 170 unit tests, including the migration and fit modes;
  - `tests/e2e/canvas.test.ts`: presets, a custom 1200×802 canvas, dragging and resizing the video,
    an export at the custom size with the video exactly where it was placed, and a video hanging off a
    1:1 canvas (export shows the centre crop);
  - every earlier E2E test still passes on a 9:16 canvas.


### Revision 4: real footage, fast split, smarter cuts
- **Preview copies:** HEVC, ProRes and other formats Chromium can't play (measured: HEVC 8- and 10-bit give
  media error 4), plus HDR, get an automatic 540p H.264 copy used only for the preview.
  - Frames and timestamps are preserved (`-fps_mode passthrough`), so frame n is frame n (verified by E2E).
  - Copies are cached in `~/.reel-studio/proxies/`. Export always reads the original.
- **HDR:** HLG and PQ (BT.2020) are tone-mapped to BT.709 with zscale and mobius (knee 0.5). Measured on
  SMPTE bars: SDR-range colours come out exact (190 → 190); hable was 35% too dark.
- **Fast split:** stream copy, no re-encoding, cuts only on keyframes.
  - Keyframes come from packet flags, without decoding.
  - Exactness is verified per file by copying one GOP and counting its decoded frames. Open-GOP HEVC
    (x265's default) drops frames at cuts, so it's refused.
  - Only offered when nothing changes the picture. Measured: 4 frame-exact parts of a 30 s 1080p file in
    about 1 s; the H.264 bitstream is untouched.
- **Quiet-point cuts:** audio loudness is measured 50 times a second and cached. Auto-split moves each cut
  to the quietest moment within ±N s, but only for a real pause (at least 6 dB quieter), so steady music
  doesn't pull cuts around. The timeline shows the waveform and a filmstrip.
- **Long jobs:** system sleep is blocked while exporting or making a preview copy, and a desktop
  notification appears when an export ends.
- **Usability:** drag and drop for videos, projects and images; a `?` shortcuts overlay; retrying failed
  or cancelled parts; measured encoder speeds and an export-time estimate in the drawer (this machine:
  x264 2.85× realtime, NVENC 7.5×).
- **Fix:** selection handles are drawn in an unclipped layer. They used to be half-hidden (and hard to
  grab) whenever the video filled the canvas.

### Revision 5: the workspace, retry and resume (0.4.0)
- **Workspace:** the app owns one folder (default `~/Videos/Reel Studio`, i.e. the XDG Videos folder;
  changeable on the welcome screen; `REEL_WORKSPACE` overrides it for tests). Each project is a folder:
  - `project.reelproj`: saved continuously (2 s after the last change). Save confirms; Shift-click saves a
    copy elsewhere.
  - `source/`: a **copy** of the imported video. The original is never touched. The copy is a reflink
    where the file system supports one, else a streamed copy with progress and cancel. It is refused up
    front when the disk is too full, and written as `.copying`, then renamed.
  - `exports/<YYYY-MM-DD HH-MM-SS>/`: one folder per export, so nothing is ever overwritten. Its
    `.reel/run.json` manifest records the exact frames, file names, settings and per-part status and
    attempts. `.reel/` also holds the design frame PNGs (deleted once every part is done) and the
    project snapshot.
  - `history.json`: created, video copied in, project brought in, export started, finished, retried and
    interrupted.
- **Retry:**
  - **Automatic:** a failed part is re-run up to 3 attempts (2 s, then 6 s apart). Errors a retry can't
    fix (disk full, permissions, missing file) fail immediately.
  - **Manual, any time:** Retry re-runs a run's unfinished parts **from its manifest**, into the same
    folder. Edits made since then don't change what a retry produces. Main re-validates keyframes for
    fast split.
- **Resume:** on launch, a run still marked running was cut short by a quit or crash. Its unfinished
  parts become `interrupted` and their partial files are removed. Opening the project says so, and
  History offers **Resume**. Quitting during an export no longer records anything
  (`ExportQueue.shutdown()`), so the next launch sees it as interrupted.
- **Older projects:** a `.reelproj` opened from elsewhere is brought into the workspace (new folder,
  video copied in, `project-imported` in its history). A missing video that the user locates is copied
  in too.
- **Crash copies:** `~/.reel-studio/autosave` is only used for work without a project folder yet (no
  video imported and never saved).
- **File access:**
  - The page may read and write only `project.reelproj` files in the workspace, plus dialog-picked and
    app-folder files as before.
  - Folders opened, inspected or exported to must be in the workspace.
  - Videos in the workspace are always streamable. A project file can authorise only a video path.
- **Review fixes in the same release:**
  - Undo stuck after a text field was unmounted.
  - The audio fade was lost when converting 29.97 to 30 fps.
  - A double submit is refused.
  - ffmpeg is stopped on quit.
  - File names are kept under 255 bytes; subset names are stable.
  - MKV/WebM frame counts.
  - Shadows scale with the export size.
  - Proportional shrink for canvases over 4096.
  - Preview-copy races; atomic caches with 60-day eviction.
  - Preflight now checks for an off-canvas video, uses the 60 fps disk estimate, and warns about heavy
    auto-fit shrink.

### Revision 6: publishing to Facebook and Instagram (0.5.0)
Reel Studio becomes one app that edits, splits **and publishes**. reel-cli's publishing engine moved in
(no CLI); the full plan is `docs/plan-reel-studio.md` in the reel-cli repository.
- **Engine:** reel-cli's services live in `electron/publisher/core/` (framework-free Node, like
  `electron/engine/`): scan, specs, CSV, scheduling, the Facebook publisher (leases, never-resend,
  368 pause, reconcile), Instagram (prepare/publish cycle), login. Its tests moved to `tests/publisher/`
  and run on Electron's own Node (`npm run test:publisher`). Its Drizzle migrations are bundled; a
  database migrated by reel-cli is recognised (same hashes) and only the app's migration (`0004_app`)
  is applied.
- **Publisher process:** `electron/publisher/process.ts` runs in an Electron `utilityProcess`: SQLite,
  hashing, uploads and re-encodes never block the editor or the export queue, and a crash can't close
  the app (main restarts it). The service layer (`electron/publisher/app/`) adds jobs (stored, with
  timelines; one Meta job of a kind at a time; idempotency keys; interrupted on restart), a stored
  event stream (replayed after a window reload), the scheduler, the login controller, views, the
  reel-cli import and mock Meta.
- **Data:** `<workspace>/publishing/` (`publishing.db`, `media/`, `logs/`, `backups/`), so it moves with the
  workspace; project links are stored relative to the workspace root. Settings live in the database,
  validated by reel-cli's rules; the Meta app secret and tokens live in the keyring under
  `reel-studio-publishing` (a 0600 file when there is no keyring).
- **Protocol:** `shared/publishing.ts` (zod). The window calls `platform.publishing.call(method, params)`;
  main validates (`parseCall`), checks that files and folders came from a dialog, and forwards; the
  publisher validates again. Events come back through `platform.publishing.onEvent`. The renderer never
  sees a token. Main writes the publisher's history entries into `history.json` (main owns project
  files) and lets the window stream only videos the library returned.
- **Export runs → publishing:** the export queue gains an additive `onPartDone` hook. With **After
  export** ticked (off by default), each finished part is registered from the run (keyed by project, run
  and part, so a Retry or Resume never registers twice), marked Instagram-ready, captioned from a
  template (`{part} {total} {name} {label}`) and scheduled (next free slots, from a date, or not at
  all). Parts over 90 s go to Facebook only. The run manifest keeps `afterExport`, so a later Retry
  applies it too. History offers **Publish** for runs exported earlier.
- **Screens:** Studio | Publish tabs in the header (Ctrl+1 / Ctrl+2), with the jobs menu and status
  pill on the right (UI pass below). Publish has Home, Queue, Library, Calendar,
  Instagram, Jobs, Activity, Analytics, Accounts and Settings; a Video panel and a Job panel open from
  anywhere. Studio gains the After export section, the "Facebook + Instagram Reel" preset (9:16, safe
  area, parts ≤ 90 s), publishing badges on part cards and project cards, and publishing events in
  History.
- **Safety:** every post goes through a plan and a confirmation; the catch-up rule never posts overdue
  Instagram posts in a burst (Reschedule to free slots, Post spaced, or Skip); autopilot is off by
  default; the scheduler refuses to run while reel-cli's worker holds its lock; the reel-cli import works
  on a copy (SQLite files copied, never written) and leaves the scheduler paused until you start it.
- **Background:** with posts scheduled, closing the window keeps the app in the tray (setting); Start at
  login writes `~/.config/autostart/reel-studio.desktop` with `--background`.
- **Mock Meta:** `REEL_MOCK_META=1` replaces graph.facebook.com, rupload and the login with a local
  stand-in (tokens in a file under `publishing/`, never the keyring). Used by the e2e test.
- **Fixes carried over:** an Instagram post that is already prepared can be moved without re-uploading;
  Facebook videos stuck "processing" for 2 hours show in Home with Check again.

### Fix: "does not manage any Pages" on connect (0.5.1)
- **The Page list:**
  - When /me/accounts comes back without a usable Page, the Pages shared in the login window are read
    one by one. debug_token's `granular_scopes` lists their IDs. This covers business-portfolio Pages,
    which /me/accounts often leaves out.
  - When none was shared, the error names the account that logged in and how to share the Page: Edit
    access in the login window, or remove the app in Business integrations.
- **Use the Page from reel-cli** (Facebook screen) reuses reel-cli's working Page connection. The token
  is checked with Facebook first, the app ID and secret are taken over if missing, and nothing else is
  imported.
- **Test-mode leftovers:**
  - An older build's mock mode wrote "Mock Page" (101) and "analytics granted" into the real data. They
    are now forgotten at start-up.
  - A stale page_id no longer pins a fresh login.
  - The Facebook header names a Page only when it is connected.

### Facebook and Instagram, separately (0.5.0)
- **Screens:** Publish has a **Facebook** screen and an **Instagram** screen, each with its own
  connection and its own list of posts.
  - The Accounts screen is gone.
  - Facebook: connect, verify, switch Page, disconnect and analytics access. Then lists of planned (with
    **Send**), scheduled on Facebook, failed (with **Retry**) and live posts, plus Publish plan,
    Auto-schedule, Check with Facebook and the limits.
  - Instagram: the connection, its own **Auto-schedule** (`instagramSchedule`: free Instagram slots,
    independent of Facebook), quota, catch-up and queue.
  - The video panel has **Post on Facebook / Instagram** switches. Each platform keeps its own action
    and time.
- **Independent connections:**
  - "Connect with Facebook" no longer adds Instagram unless ticked.
  - `disconnectInstagram` is new.
  - Disconnecting the Page removes only a Page-linked Instagram.
  - The Facebook set-up attention items become optional when Instagram is connected directly.
- **Two ways to connect Instagram** (`app_state.instagram_login` = `page` | `direct`):
  - **page:** Instagram API with Facebook Login, as before. Page token, resumable upload to rupload.
  - **direct:** Instagram API with Instagram Login (`core/instagram/ig-login.ts`).
    - Browser login through the same localhost callback, or a pasted dashboard token. The token lives
      in the keychain as `instagram-user`.
    - Its 60-day expiry is renewed by the scheduler when 30 days or less are left (checked every 6 h).
    - Publishing goes to `graph.instagram.com`.
    - Meta documents resumable upload for Facebook Login only, so Reels go by `video_url`.
      `core/hosting/s3.ts` (SigV4, no SDK, checked against AWS's published example signatures) uploads
      to the user's S3-compatible bucket and gives Instagram a 24-hour presigned link (or a public URL).
      The copy is deleted once the container is FINISHED, ERROR or EXPIRED.
    - Settings: `ig.appId` and `storage.*`; secrets `instagram-app-secret` and `storage-secret-key`.
    - **Test** uploads, fetches anonymously through the link, and deletes.
    - Attention items: `instagram-login` (expired or expiring) and `instagram-storage`.
    - Instagram insights stay Page-only.
- **Open (needs a real account):** Meta may require an HTTPS redirect URI for the Instagram login. If so,
  the pasted-token route works.
- **Tests:**
  - Publisher: the direct flow end to end on mock Meta and mock S3 (login, storage test, publish by
    link, copy removed, token renewed, independent disconnects), plus storage missing.
  - SigV4 against AWS's published example signatures.
  - e2e `publishingDirect.test.ts`: the direct path through the UI.

### Publishing review (0.5.0)
An audit of every reel-cli command, setting and behaviour against Reel Studio. Every UI → IPC → publisher →
engine path is connected. The engine is the reel-cli code, with UI wording and cancel support added.
Instagram uses Meta's resumable upload (no public URL). Fixed:
- **Planned Facebook posts never went out by themselves.** Only Publish plan sent them to Facebook, and a
  post whose time passed was then silently skipped.
  - Home now flags them (`facebook-pending`, with **Send to Facebook**).
  - Missed ones get the catch-up rule (`facebook-overdue`, `catchUp` with `platform: 'facebook'`).
  - Autopilot now also sends READY scheduled and post-now videos (through the same publish run, limits
    and gaps). It checks every tick and pauses a minute after a hand-off.
  - Home has an **Automatic publishing** card (background loop and autopilot switches), and the export
    drawer offers autopilot.
- **Login:**
  - Instagram and analytics permissions are optional (`optionalScopes`), so declining them still
    connects the Page, with a note.
  - "Reconnect / switch Page" really lets you pick another Page (`switchPage`).
- **Catch-up never skips silently** when no free slot is found; the post is left as it is.
- **Mock Meta** keeps its data in `publishing-mock/`. It had written a fake Page and app ID into the real
  `publishing/` data.
- **Process and wiring:**
  - Keep-awake while publish, Instagram and reconcile jobs run.
  - A publisher that can't open its data says why, instead of "starting" forever.
  - Export-part registration is serialized: the auto hook and History → Publish can't race.
  - The "from a date" Instagram time uses the publishing timezone.
  - A workspace move resets the live-event cursor.
  - REEL_HOME runs get their own Electron profile, so tests run alongside the everyday app.
- **UI:**
  - In-app toasts for publisher notifications.
  - Every button's publisher error becomes a toast (`act`).
  - A **Get publishing set up** guide on Home.
  - Library filters for Reel/Page video and project, plus **Check** (validate), **Recheck files** and
    **Check with Facebook** (reconcile).
  - Row quick actions: Send to Facebook, Retry, Skip.
  - The video panel gains "Post as Reel / Page video", **Recheck file** and **Open project in Studio**.
- **Tests:**
  - Publisher: pending and autopilot, Facebook catch-up, declined Instagram.
  - e2e `publishingFlow.test.ts`: the whole road through the UI, on mock Meta.

### UI pass (0.5.0)
- **One header for both modes.** The left mode rail is gone. The header now holds:
  - the brand and the **Studio | Publish** tabs (`mode-studio` / `mode-publish`, Ctrl+1 / Ctrl+2);
  - in Studio: the project name, file actions, undo and redo;
  - on the right: the publishing status pill, the **Jobs** menu (export runs and publishing jobs,
    opening downwards), shortcuts and Export.
  - At 1280 px the file actions are icons; their labels appear from 1440 px. The Electron/Chromium
    versions moved to About.
  - Publish keeps its own section list.
- **Studio home.** With nothing open, Studio is a full-window home: choose a video, open a project, or
  **Empty canvas** (design first). That replaces an empty editor with panels and a timeline for no
  video. The empty-canvas editor shows a slim "No video yet" prompt over the canvas instead of covering
  it, and there's no timeline until a video is chosen.
- **Studio keys are Studio-only.** Space, S, Delete, the arrows, Ctrl+Z and the rest do nothing while
  Publish is shown; before, they edited the hidden project. Dropping a file switches to Studio.
- **Readable values:**
  - Times in History and Activity messages use the publishing timezone ("Fri 23 Oct, 09:00"), not
    ISO strings.
  - The Instagram queue says "prepares Thu 11:00".
  - Job results are labelled rows without `null` or `[]`.
  - Empty analytics charts say so.
- **Guard:** `tests/e2e/uiTour.test.ts` walks every Studio and Publish screen at the minimum window size
  (1280×800) and at 1440×900. It fails on horizontal overflow, a header that overflows or wraps,
  clipped buttons, or page errors. `REEL_SCREENSHOT_DIR` saves every screen.

### Revision 7: Publish tab review (0.5.2)
Walked the Publish tab the way it is used: a batch of 3-minute parts with long titles and no captions.
- **Long Facebook Reels.** Facebook takes Reels longer than the 90 s Meta documents for the API, so a
  Reel you pick by hand is no longer refused or greyed out: the video panel, bulk edit and CSV allow it
  with a warning (`DURATION_LONG_REEL`, not blocking). Auto-picked targets still follow
  `REEL_MAX_DURATION_S`; changing that setting now re-decides Reel or Page video for videos you didn't
  pick by hand. Instagram stays at 90 s (`INSTAGRAM_MAX_SECONDS` in `shared/publishing.ts`).
- **Cut-off text says what it hides.** `useAutoTooltips` puts the full text in a tooltip on hover for
  any text cut off with an ellipsis, anywhere in the app.
- **Captions.** Planned posts without a caption are flagged before their time: Home ("planned post(s)
  have no caption", with Add captions), Auto-schedule rows, the Facebook list and the video panel.
  They no longer count as "ready to send to Facebook".
- **Unplanned videos.** Home lists videos with no time on either platform, with Auto-schedule.
- **Publish plan** lists the chosen videos it leaves out and why (no Facebook time, already scheduled,
  failed…). The button says "Nothing to publish" or "Check uploads with Facebook" instead of "Check
  pending only".
- **Auto-schedule** says how many chosen videos already have a time, and which go to Facebook only.
- **Bulk edit (Caption & platforms)** gains Facebook: post as Reels, as Page videos, or not at all. It
  and the bulk bar report what really changed ("None of them had failed", videos left unchanged and why).
- **Add videos** asks Copy / Use where they are / Cancel (Escape used to add them in place). The job
  panel opens with the result; duplicates are reported by name and no longer copied into `library/`
  first. Scan folder opens its job too.
- Calendar shows the Reel and Page video slots; the Facebook screen has an empty state; post counts
  use the app's state names.
- **Guard:** `tests/e2e/publishReview.test.ts` (that batch, every Publish screen and dialog; fails on
  cut-off text without a tooltip, overflow or page errors) and `tests/publisher/app/publish-review.test.ts`.
- **Name order (0.5.3).** Auto-schedule offers **By name, A → Z** and **Z → A** (numeric: part 2
  before part 10). The app plans `inOrder`: posts go out in the chosen order across Reels and Page
  videos (each takes its kind's first free slot after the one before; a slot may stay empty). Before,
  each kind filled its own slots, so a short part could jump ahead of longer ones. reel-cli's core
  keeps its per-kind fill when `inOrder` is off. Lists show file names with their end kept in view
  (`FileName`), so part numbers stay readable when a long title is cut short.

### Revision 8: the look (0.5.4)
Learned from Agentry One's design language and applied across Studio and Publish:
- **Theme** (`src/index.css`): a deep navy canvas (#0b0d12) and surfaces (#11141b), violet as the
  interactive colour (`accent`, #8b5cf6) beside the logo gradient, cyan `info` and green `ok`; Inter (bundled)
  for the UI; dark native controls (`color-scheme`, `accent-color`); thin scrollbars.
- **Ambient backdrop** (`.app-backdrop`): two slow colour fields and a fading grid behind every surface;
  frosted surfaces (`.glass`), a gradient edge for featured cards (`.glow-border`), a live `.status-dot`,
  and short entrance animations (dialogs rise, drawers slide, toasts drop), all off with reduced motion.
- **Components:** buttons, cards, stats with tinted icon tiles, pill badges, inputs with a violet focus ring,
  dialogs and drawers over a blurred backdrop; the Publish sidebar in sections with a glowing active item.
- **Dialogs render in `<body>`** (`ui/Portal`): `backdrop-filter` makes an element the containing block for
  `position: fixed`, which trapped dialogs inside frosted cards and the header. The app root has no
  z-index, so the confirm dialog stays above portalled dialogs.
- **No separate system title bar:** `titleBarStyle: 'hidden'` with `titleBarOverlay` (Linux and Windows).
  The header is the title bar (`.app-titlebar`: drag to move; its controls are `no-drag`), and its right
  end leaves room for the window buttons (`env(titlebar-area-*)`).
- **About** names the developer with profile links (`shared/developer.ts`); main opens exactly those
  links (`isDeveloperLink`).

### Revision 9: Home, and motion on the front pages (0.5.5)
- **Home | Studio | Publish.** A third tab, Home, is where the app opens (`Mode` gains `'home'`;
  Ctrl+1 / 2 / 3 follow the tab order). Opening a project or a video from anywhere switches to Studio;
  a reload returns to the tab the window was on (`sessionStorage`), a new window opens on Home.
- **Home** (`src/components/Home`): live data only. A hero (greeting, the headline, Start from a video /
  Open project / Go to Publish, count-up numbers) with the *signal network*: parts travel from Studio
  through Reel Studio to Facebook and Instagram, labelled with each platform's next post. Then the
  Studio and Publish cards, the next post as a ticking countdown, today's limits as gauges, a 14-day
  posting rhythm, recent projects (open from a tile, or start a new one) and the activity timeline.
- **Studio home** shows the *split laser*: a film strip runs through a laser and each cut lifts out
  as a 9:16 part.
- **Publish home**: the pipeline is a live flow (packets travel between stages that hold posts, the
  busiest stage pulses), numbers count up, limit bars fill smoothly, the next post ticks down. The
  columns balance (attention and automation | next posts and limits) and Publish pages grow to 1560 px.
- Motion is CSS (`index.css`) or SVG and stops with `prefers-reduced-motion`. `.status-dot`,
  `.spotlight` and `.glow-border` set `position` themselves, so a positioned dot goes in its own box.
- **Tests:** `tests/e2e/home.test.ts` (fresh start on Home, Start from a video, a project tile, reload);
  the UI tour checks Home at both sizes and the new shortcuts. E2E tests start in Studio through the
  dev hook (`__reel.setMode`); the packaged test starts from Home's button.

### Revision 10: light mode (0.5.6)
- **Dark, Light or Match system** from the header's sun/moon menu (`TopBar/ThemeMenu`). Dark stays the
  default and is unchanged. The choice is saved in the app config (`theme`); main applies it before the
  window exists (`electron/theme.ts`: `nativeTheme.themeSource`, window background, the window buttons'
  overlay colours), passes it to the page (`--reel-theme`), and follows the OS while it is 'system'.
  Switching reveals the new look in a circle from the button (View Transitions; off with reduced motion).
- **Tokens:** `<html data-theme="light">` redefines the colour tokens (`index.css`): a cool white canvas,
  white surfaces, ink text, a deeper violet, darker status colours. New tokens: `danger`, `accent-fg`
  (violet text and icons), `scrim` (behind dialogs) and `shade` (drop shadows). Components use tokens
  only: dark-only literals (light red/green/violet text, white hover tints, `#191d28` tiles, bright brand
  teal as text, black shadows and scrims) were replaced. Media stays dark on purpose (video, the film
  strip, the logo tile); such surfaces carry `data-media`.
- **Header at 1280 / 1440 with posts scheduled:** Studio's status pill is just its dot below 1536 px, and
  History / Templates show their labels from 1600 px. The pill had been drawn over the redo and Templates
  buttons.
- **Guard:** the UI tour runs a light pass over Home, Studio, the export drawer, Templates, every Publish
  screen, the video panel, Publish plan and About. It fails on text below 3:1 contrast against what is
  behind it, on dark surfaces left on the light page, and (in both themes) on header items that overlap.
- A dev launch that finds Reel Studio already running (often the installed app in the tray) says so in
  the terminal instead of quietly handing over.

### Revision 11: long Instagram Reels through video storage (Azure Blob)
- **Why:** Instagram refuses Reels over 90 s whose bytes are uploaded straight to it (resumable upload:
  `ProcessingFailedError`, measured with 95 s on 2026-10-13 and 180 s on 2026-10-27), but takes them from
  a link (`video_url`; a 180 s Reel published that way on 2026-10-27). Meta documents 15 min.
- **Route per video (Page-linked login):** 90 s or less: bytes uploaded straight to Instagram, as before.
  Longer, with video storage set up: the file goes to the person's storage, Instagram gets a read-only
  link, and the copy is deleted once Instagram has it (`InstagramDeps.hosting.onlyAboveS`). Direct login
  sends every Reel by link, as before. Without storage, Instagram stops at 90 s and the screens say how
  to go further.
- **Limit:** `instagramMaxSeconds()` is 15 min with storage, else 90 s; every check uses it (prepare,
  Instagram plan and schedule, video edits, CSV import, After export) and the screens read it from
  `AccountsView.instagram.maxSeconds` (`useInstagramMaxSeconds`).
- **Azure Blob Storage** next to S3 / R2 (`core/hosting/azure.ts`, no SDK): a connection string with an
  account key (keychain: `storage-azure-connection`) and a container. Every request carries a service SAS
  scoped to one blob and valid for minutes; Instagram's link is read-only for 24 h. The container may be
  shared: Reel Studio only lists, writes and deletes files in its folder (`reel-studio/`) named
  `reel-studio-…` (`isOurs`).
- **Clean-up:** the copy is deleted when Instagram finishes, fails, or the draft expires. As a backstop
  the Instagram cycle sweeps, at most hourly, Reel Studio's files older than a day. The storage card
  shows what Reel Studio holds there, with "Clean up" (files over an hour old).
- **UI:** Instagram screen → Video storage: optional with the Page login ("for Reels over 90 s"),
  Azure Blob or S3 / R2, Test (upload, fetch through a link, delete). Linking Instagram now refreshes
  the Instagram screen at once.
- **Tests:** `tests/publisher/unit/azure.test.ts` (SAS, shared-container safety, sweep), and
  `tests/publisher/app/instagram-storage.test.ts` (180 s by link, 30 s by bytes, refused storage, sweep,
  validation) against mock Meta and mock Azure (`app/mock-azure.ts`, which checks signatures by Azure's
  rules), and `tests/e2e/publishingStorage.test.ts` (the screens).

### Revision 12: run the queue from the lists
- **Where:** the Instagram screen's Queue, and the Facebook screen's "Planned, not sent to Facebook yet".
  Each row's time is a button: a small picker (date and time, +1 hour / +1 day / −1 hour) moves the
  post; times must be in the future. At the end of the row (on hover or keyboard focus): **Post now**
  and **Skip** (`Publish/PostControls.tsx`). The video panel still has everything else.
- **Rules unchanged:** the rows go through `bulkUpdate`, so the publisher's checks apply (posts already
  sent, publishing, or too long for Instagram are refused, with the reason in a toast). Instagram's
  Post now asks first and goes out with the next run. Facebook's Post now opens the Send plan, so
  nothing reaches Facebook without a confirmed plan.
- **Skip keeps the post's time** (it stays in its place in the queue, marked Skipped); picking a time
  plans it again.
- **Tests:** `tests/e2e/postControls.test.ts` (move, past time refused, skip and plan again, post now
  goes live, Facebook move / skip / post now through the Send plan).

### Revision 13: numbered captions in bulk
- **Why:** many parts of one story need the same caption with their own episode number.
- **Caption & platforms** (Queue / Library, any selection) fills numbers per video: `{n}` counts
  1, 2, 3… in file-name order (natural: part 2 before part 10) or posting-time order, from a chosen
  start; `{part}` is the export's part number, else the number after part/ep/episode in the file name
  (a trailing " (2)" copy marker is ignored), else `{n}`; `{total}` is the export's count, else the
  highest part number, and can be typed. Token buttons insert them; a preview shows the first captions
  and the last before Apply. Up to 500 videos at a time.
- **Code:** `shared/captionNumbers.ts` (pure, `tests/unit/captionNumbers.test.ts`); `listVideos` takes
  a `filter.ids`; each video is saved through `bulkUpdate` with its own caption, so the publisher's
  rules still apply per video. **Test:** `tests/e2e/numberedCaptions.test.ts`.
- **Fixes in 0.5.9:**
  - After export captions now carry the number the part's design shows: exporting parts 11–49 of 49
    captions them "Part 11/49", not "Part 1/39". Each export job records `partNumber` / `partTotal`
    (its number among the project's included parts), the run manifest keeps them, and
    `publisherHost.partDone` uses them (older runs fall back to the position in the run). The drawer's
    caption example uses the same numbers. Test: `tests/e2e/partialExportNumbers.test.ts`.
  - Home's "Start from a video" always starts a new project (`startFromVideo`): with a project open it
    used to import into that project, replacing its video and clearing its splits. The file is picked
    first, so cancelling changes nothing. Test: `tests/e2e/home.test.ts`.

### Revision 14: Series (0.6.0)
- **Why:** everything posted is part of a story (49 parts of one, 27 of another), but nothing in Publish
  knew it: 47 episodes went out with one identical caption, captions were numbered by hand, and new
  parts could be scheduled into gaps before earlier ones.
- **Grouping** (`shared/series.ts`, derived, nothing stored): parts exported from one Studio project, or
  files whose names match once the episode number is taken off (`Kismat_ki_aankhe_part_7.mp4` →
  "Kismat ki aankhe"; the marker part/episode/ep/e/p only as its own word; a trailing " (2)" ignored).
  The episode number comes from the export, else the file name. Two or more parts make a series.
- **Series screen** (Publish → Series): a card per series with Facebook / Instagram progress (live,
  planned, failed, skipped, no time), the next episode, and what needs attention: an episode without a
  time while later ones have one (gap), episodes going out before earlier ones (order), failures, missing
  captions, three or more pending episodes sharing one caption, names without a number. Opening a series
  shows its episodes in order, each time editable in place (the 0.5.8 time picker).
- **Schedule** (`seriesSchedule`): from a date, at one or more times of day, every 1/2/3/7 days, in
  episode order, in the configured timezone. By default only episodes without a time, after the latest
  time the series already has (on either platform), so the order holds; "Plan again" re-plans every
  episode not yet sent; "from episode N". Facebook and/or Instagram (Instagram N minutes after). Times
  further than Facebook's window (29 days for Reels) wait and are sent later, as before. Preview first.
- **Shift** (`shiftTimes`): moves the times of posts not yet sent by hours or days, later or earlier;
  refuses times in the past. From a series (all, or from episode N) and from any Queue selection.
- **Caption all:** the bulk caption dialog over the whole series (numbering counts across all episodes,
  changes only the ones not yet sent), remembered as the series caption (`saveSeries`, app_state
  `series:<key>` with name, caption, hashtags). A series can be renamed.
- **Tests:** `tests/unit/series.test.ts`, `tests/publisher/app/series.test.ts` (grouping, cadence and
  timezone, after-last, re-plan with Instagram offset, shift, issues, settings),
  `tests/e2e/series.test.ts`; the UI tour visits Series in both themes.

### Revision 15: nothing gets lost (0.6.1)
- **Video panel:** one editor per video. A newer version from the publisher (the background loop,
  another screen, our own save) is merged in: fields being edited keep the typed value, the rest take
  the new one, and a note says so. Closing it (Escape, outside, X) or opening another video with unsaved
  edits asks first (`publishStore.videoDirty`); just after Save nothing is asked. A "changed meanwhile"
  conflict keeps the edits ("press Save again").
- **Settings:** the form is no longer rebuilt on every settings event; outside changes merge the same
  way, so a field being typed isn't reset and Save never reverts values changed elsewhere.
- **Queue:** Clear times and Skip Facebook ask first, naming how many videos.
- **Studio:** the Facebook + Instagram Reel preset turns on the project's safe area (it flipped an unused
  flag) as one undo step; windows over Studio (export drawer, templates, test frame, history, shortcuts,
  questions) are `aria-modal` dialogs and editing keys stand down while one is open (Delete removed a
  layer behind the export drawer, S added a split); Escape closes the drawer, templates and test frame
  (`useEscape`); clicking the timeline keeps the layer being styled selected (only a split is let go).
- **Two clocks:** when the computer's timezone keeps another clock than TIMEZONE (compared by offset,
  now and in six months), Home warns and offers "Use <the computer's zone>"; the Calendar names its zone.
- **Tests:** `tests/e2e/nothingLost.test.ts` (each trap), `tests/publisher/unit/timezone.test.ts`.

### Revision 16: quick wins in Publish (0.6.2)
- **Undo in messages:** the toast can carry an action (`notify(text, tone, action)`); messages with one
  stay 8 s, warnings 12 s with Copy and Close, and pointing at a message holds it. Plan changes note the
  plans first (`Publish/undo.ts`: snapshotPlans / restorePlans) and offer Undo: Clear times, Skip
  Facebook, a row's move / Post now / Skip, Shift times, a series schedule, a Calendar move.
- **Attention items act:** "Show" opens the Queue with just those videos, selected (`publishStore.focus`,
  `listVideos` filter.ids), with "Show everything"; failures get "Retry all" (Facebook or Instagram); a
  newer export gets "Skip older parts" (asks, with Undo).
- **Episode names:** Next posts on Home, the Calendar and the tray say "Kismat Ki Aankh · Ep 7"
  (`app/series-labels.ts`: episodeLabels, with a renamed series' name).
- **Video panel:** previous / next episode in series order (`VideoDetail.episode`, arrows and Alt+←/→,
  asking first when there are edits), Ctrl+S saves, and a platform switched on takes the other
  platform's time (they go out together) or else the next free slot.
- **Calendar:** one entry per episode and time with both platform icons (moves as one), a colour stripe
  per series, platform and series filters, "+N more" opens the day, past days fade and take no drops, a
  move warns when another post goes out within ten minutes, sent-to-Facebook posts are tinted, colours
  from theme tokens.
- **Tests:** `tests/e2e/quickWins.test.ts`.

### Revision 17: quick wins in Settings and Studio (0.6.3)
- **Meta app set-up** on the Facebook screen until an app is saved: four steps (create the app, add
  Facebook Login for Business with the exact redirect address and Copy, the permissions it asks for and
  Live mode, then App ID and secret entered right there).
- **Settings:** Meta app / Schedule / Limits / Advanced (folded) sections; help under every field with
  the default it falls back to; Reset per field (empty = default); validation messages under their field
  with its label; a timezone list with "Use <this computer's>" (shown only when the clock differs);
  posting slots as time chips (remove them all for no fixed times).
- **Caption templates and hashtag sets** can be edited (pencil → Save changes); templates keep hashtags
  and preview `{n} {part} {total} {name} {label}` on an example; sets count up to 30. After export also
  fills `{n}` (as the part number).
- **Studio:** Centre / Middle / Both align buttons for layers; a run of arrow nudges is one undo step
  (Ctrl+Z closes it first); token buttons insert at the cursor; colours keep their transparency (the
  picker keeps the alpha, a slider sets it, 8-digit colours show the right swatch); when Export is off,
  the reason sits by the button.
- **Hindi text:** letter spacing is not applied to joined scripts (Devanagari, Bengali, Gurmukhi, Arabic:
  it broke the top line), in preview and export alike; fonts without Hindi letters (all but Poppins and
  Noto Sans Devanagari) say so under the text.
- **Tests:** `tests/e2e/settingsStudio.test.ts`, `tests/unit/fontScripts.test.ts`.

### Revision 18: caption tools and split into N parts (0.6.4)
- **Caption & platforms** works on what each video already has (`shared/captionEdits.ts`, pure):
  replace the caption, add a line at the start or end, or find and replace (plain text, case-insensitive
  unless Match case); hashtags are replaced, added (no duplicates, ignoring case) or removed. Numbering
  fills whatever text is added. Only the fields that change are saved, video by video.
- **Limits:** the preview counts how many videos change and how many go over 2,200 characters (caption
  and hashtags as posted) or 30 hashtags (those written in the caption count too, Hindi included); the
  video panel shows the hashtag count next to the character count.
- **Home:** three or more planned, unsent posts sharing one caption are an attention item; **Number
  them** opens Caption & platforms with `<caption> {part}`.
- **Auto-split** has three ways: every N seconds (as before), into N equal parts, and the fewest equal
  parts of at most N seconds. Equal cuts are rounded to frames (`equalSplitFrames`); with quiet cuts on,
  a cut that moves to a pause is put back if it would make a part longer than N (`keepWithinMax`). A
  hint says what the choice gives before it is applied.
- **Tests:** `tests/unit/captionEdits.test.ts`, `tests/unit/parts.test.ts`, `tests/e2e/captionTools.test.ts`.

### Revision 19: updates and data safety (0.7.0)
- **Update hand-over** (`electron/handoverDecision.ts`, `main.ts`):
  - The launch data travels with `requestSingleInstanceLock`.
  - A newer, packaged launch makes the running copy `app.relaunch()` it and quit. It asks first while
    ffmpeg runs.
  - AppImage restarts `$APPIMAGE`. Dev builds, older copies and the same version bring the running
    window forward, as before.
  - Tests: `REEL_HANDOVER_TEST=1` with `REEL_VERSION_OVERRIDE` stands in for an installed copy (dev
    builds only); `tests/e2e/handover.test.ts`.
- **Catch-up "push the rest back"** (`app/catch-up.ts`):
  - The missed posts and every later planned post on the platform move by the fewest whole days (in the
    publishing timezone) that put the first one at least 10 minutes ahead.
  - It runs in one transaction. Facebook posts already at Facebook keep their times (counted in the
    preview).
  - Every catch-up preview names episodes, from → to. Undo restores the plans.
- **Backups** (`app/backups.ts`):
  - `listBackups` reads each copy from a scratch copy.
  - `restoreBackup` previews (sent since, leaving), then refuses while a job runs or a lease is live.
    Otherwise the publisher process closes the data, `performRestore` builds it in `restore-work.db`
    and swaps it in, and the data is opened again (`ServiceOptions.reopen`).
  - Library, templates, hashtag sets, series settings and posting settings come from the backup.
  - Connections, pauses, jobs, events, audit and metrics stay. History is re-pointed by file hash.
  - Posts sent since are carried over: Facebook columns plus the caption posted, Instagram posts, and
    whole rows for videos added since.
  - `foreign_key_check` must pass before the swap. New backups are plain single files.
  - Rotation: 7 nightly/manual copies, 3 before-restore/import copies.
- **Settings file** (`app/settings-file.ts`):
  - `exportSettings` writes stored settings, templates, hashtag sets and series settings (format 1, no
    secrets).
  - `importSettings` previews per-setting changes, templates and sets by name, series, problems and
    warnings. It then makes a backup and applies what validates; the file's missing settings go back
    to defaults, except the Meta connection keys.
- Main dialogs: pick backup (the picked path is the only outside file a restore may read), open the
  backups folder, save and open the settings file.
- Mock Meta: `REEL_MOCK_CLOCK_OFFSET_MS` moves the publisher's clock (e2e makes posts overdue).
- **Tests:**
  - `tests/unit/handover.test.ts`;
  - `tests/publisher/app/{catch-up,backups}.test.ts`;
  - `tests/e2e/{handover,dataSafety}.test.ts`.

### Revision 20: notifications and analytics (0.7.1)
- **Notifications** (`app/notifications.ts`):
  - `notify` events carry a `target` (a video or a screen). Main keeps each desktop notification
    referenced until it closes; a click calls `openAt` (`electron/openTarget.ts`), which shows the
    window and sends the target. While the page isn't listening yet, it is held until the page asks
    (`publishing:pending-open`).
  - In the window, a notification's message gets **Show**.
  - Preferences live in `app.notifications`: problems / each / digest at HH:MM.
  - `LiveAnnouncer` groups "it's live" for 20 s, naming the episode and merging platforms.
  - `checkNotifications` runs every scheduler pass:
    - missed posts, keyed by post and time;
    - a direct Instagram login ending in 7 / 1 days;
    - the daily summary at its time (skipped if more than 3 h late).
  - Each is told once (`app.notified`, kept across restarts).
  - The tray gets Open calendar and Retry failed (N). Preferences travel in the settings file.
- **Analytics** (`app/analytics.ts`, replacing `views.analytics`):
  - Every card covers posts published in the range; each post counts with its latest snapshot.
  - Totals: views, reach, interactions (`reachOf`, `interactionsOf` across Meta's metric names).
  - Average views per weekday × hour, with posts per cell.
  - Best hours: hours with 2+ posts. Three suggested times once 6 posts have views; **Use as posting
    times** saves `REEL_SLOTS`, with Undo.
  - Per-series table; top posts with labels open the video panel.
  - States: not-granted / never-synced / no-data / ok, plus a note when a direct Instagram login can't
    read numbers.
  - CSV (`analyticsCsv`): UTF-8 BOM; text that would run as a formula is quoted.
  - The screen reloads when a sync finishes. The posts-per-day bars got their missing height.
- **Insights:** a post whose reads fail 3 times is left alone (`app.insightsFailures`). Granting access
  or pressing Sync now tries everything again.
- **Tests:**
  - `tests/publisher/app/{notifications,analytics}.test.ts`;
  - `tests/e2e/notifyAnalytics.test.ts`.

### Revision 21: finding things (0.7.2)
- **Search** (`app/search.ts`, `Publish/SearchPalette.tsx`): Ctrl+K, `/` or the sidebar box.
  - Every word must match the episode name, file name, caption, title or a hashtag. An exact episode
    number ranks first, then name prefixes.
  - It also lists series by name and screens. Typing is debounced, and an older answer never replaces a
    newer one.
  - Arrows and Enter pick a result: a video opens its panel, a series opens on the Series screen
    (`publishStore.openSeries`; the menu's Series shows the list).
- **Keys** (`hooks/usePublishShortcuts.ts`):
  - `G` then H Q C S L A J T F I E goes to a screen; `?` shows Publish's keys (`ShortcutsOverlay` picks
    them in Publish).
  - Keys stand down while typing, during IME composition, or with a dialog or panel open.
- **Jobs** (`app/job-maintenance.ts`):
  - Titles name the episodes when started for chosen videos ("Validate videos: Kismat · Ep 1–3").
  - Filters: all / running / failed / mine / background (`listJobs` filter + `before` paging).
  - **Run again** works only for `RERUNNABLE_JOBS` (backup, insights, reconcile, recheck, validate);
    never a publish.
  - Finished jobs older than 30 days are pruned at start and hourly. The newest 200 and running jobs
    always stay.
- **Activity:** `activity` filters across the whole log (words, also episode names; who; platform;
  problems only; date range), 200 matches at a time; items show the episode name.
- **Tests:** `tests/publisher/app/findJobs.test.ts`, `tests/e2e/findThings.test.ts`.

### Revision 22: Studio power tools and long videos (0.7.3)
- **Several layers** (`uiStore` selection `'layers'`, `selectedLayerIds`, `toggleLayer`, `layersSelection`):
  - Shift/Ctrl + click on the stage or in the list; Ctrl+A selects every visible layer.
  - The stage shows an outline per layer plus a dashed group box. Dragging any selected layer, or the
    box, moves them all; snapping uses their bounding box. A click on another layer inside the box
    selects it.
  - Arrows, Delete, Ctrl+D and the panel (`MultiLayerProps`) act on all of them, each one undo step:
    align to each other or to the canvas, distribute (3+), duplicate, copy, lock / hide all, delete.
  - Locked layers count for the box but don't move.
  - Store: `removeLayers`, `duplicateLayers`, `moveLayersBy`, `pasteLayers`.
- **Copy / paste** (`services/layerClipboard.ts`): within the session and between projects; images bring
  their assets.
  - Same canvas size: same place; pasted over the originals it steps 24 px each time.
  - Another size: relative centre kept, sizes, font, outline, shadow and pill scaled by
    min(W'/W, H'/H), anchor `canvas`.
  - Always kept inside the canvas.
- **Text styles** (`services/textStyleLook.ts` pure, `textStyles.ts` storage in
  `templates/text-styles.json`, skipped by `listTemplates`):
  - Built-ins: Caption, Pill, Title.
  - Saved looks keep the canvas height they were made on and scale when applied. Parts switched off
    stay off.
  - Apply to one or several text layers in one undo step.
- **Stage zoom:** `uiStore.stageZoom`, ×1–16 of fit.
  - Ctrl + wheel zooms around the pointer (native non-passive listener); the stage scrolls when zoomed.
  - Corner buttons: − + 1:1 Fit. A new canvas size starts fitted.
  - Ctrl+0 / = / − are left to Electron's window zoom.
- **Safe-area presets:** Reel Studio default, and Meta's Reels guide (14% top, 35% bottom, 6% sides), as
  parts of the canvas.
- **Timeline:**
  - Alt-dragging a split snaps it to the quietest moment within 2 s; without Alt it snaps to the
    playhead.
  - J: back 5 s; K: pause; L: play, again for 1.5× and 2×. Transport has a speed select (kept for the
    next video).
- **Long videos:**
  - Filmstrip tiles follow the zoom (about 64 px, at rounded lengths so zooming back reuses them) and
    are made only around what's visible (max 120).
  - A tile scrolled away before its turn leaves the queue; tiles wait while the playhead or a split is
    dragged (`pauseFilmstrip`).
  - The waveform shows "Reading the audio… N%".
  - The preview-copy notice is a banner, so the design can be worked on meanwhile.
- **Tests:** `tests/unit/studioPower.test.ts`, `tests/e2e/studioPower.test.ts`.

### Revision 23: episode covers (0.7.4)
- **Data:** `videos.cover_offset_ms` (migration `0005_cover`; null means Instagram picks).
  - `VideoPatch.coverOffsetMs`; past the end it becomes the last frame.
  - It is refused once the Instagram post is prepared (container made or submitted): Instagram takes
    the cover when the container is created.
- **Instagram:** the container gets `thumb_offset` (ms), for both the bytes and the link routes. Mock
  Meta records it.
- **Facebook:** picks its own cover (its Reels API takes none); the panel says so. A cover image with
  episode text was left out: Instagram only accepts an image cover by public link (`cover_url`), and
  sending images to the storage for that wasn't worth the risk.
- **Video panel:** the Cover section has a slider with a live thumbnail (debounced), **Middle** and
  **Let Instagram choose**, and saves with the rest (Ctrl+S).
- **Panel fix found while testing:**
  - A change made while the last save was still coming back (even back to the old value) is now kept:
    fields are compared with what was sent, too.
  - A save pressed meanwhile waits for the new version and then goes out.
- **Caption & platforms:** Instagram cover = keep / the middle of each video / the frame at N s / let
  Instagram choose.
- **Tests:** `tests/publisher/app/covers.test.ts`, `tests/e2e/covers.test.ts`.

### 1.0.0: first public release
The code is public on GitHub (`C-SHEKHAR-007/video-splitter-and-social-media-publisher`), and the
installers are published as GitHub Releases so anyone can download them.
- **Release assets:** the `.deb`, the AppImage and `SHA256SUMS`; notes from `docs/releases/v<version>.md`
  with the checksums added under them.
- **`npm run release:github`** (`scripts/github-release.mjs`, uses `gh`) publishes the archived release.
  It refuses when the files don't match `SHA256SUMS`, the tag isn't on HEAD or isn't pushed, or the
  release already exists.
- **Package metadata:** the homepage is the repository (it was a placeholder in the `.deb`), plus
  `repository` and `bugs`. README: a Download section.
- **Who it runs for:** the newest glibc any bundled binary needs is 2.34 (better-sqlite3's prebuilt
  module), so Ubuntu 22.04+, Debian 12+, Linux Mint 21+. Ubuntu 20.04 is too old.
- **Checked before publishing:** no secret is in the repository, its history or the packaged app (the
  only Azure-looking text is the connection-string example).

### Revision 26: the full audit (1.0.1)

An end-to-end audit of 1.0.0 (real data, throwaway installs on Ubuntu 22.04/24.04 and Debian 12, five areas
read line by line) found 60 bugs. What changed in the design:

**Publishing**
- **Offline is not a failure.** An error without an HTTP answer keeps the post in its state, waits two
  minutes (`OFFLINE_CODE`) and stops the run. FAILED is only for answers from Meta. A publish call without
  an answer is still only reconciled, never resent.
- **Lost posts** (`LOST_POST_CODE`, `GONE`): past its time and "does not exist" for an hour → looked for
  on the Page (exact caption, time and length; one free match) → otherwise FAILED with one message. Every
  route refuses to send it again except a confirmed "Send again"; "It was deleted" skips it for good.
- "Post now" on Facebook is planned without writing (`app/post-now.ts`); the change and the send happen
  together on confirm.
- Dead logins are told once and tried hourly (`app/access.ts`). Unchanged checks write nothing.
- Changing the caption drops the prepared Instagram upload. Due posts go out during a long prepare.
- `worker.lock` holds pid, boot id and start time (`app/worker-lock.ts`). Dead leases are cleared once it
  is held.
- The keyring "not ready" is not "none": no login is written to the file while a connected one should be in
  the keyring. A missing workspace is waited for, never made anew (`app/workspace-opener.ts`).
- One `overdue` flag, computed by the service, on every list. Migration 0006 (`submitted_as`,
  `missing_since`).
- Insights learn refused metrics per kind of post, and only from a post that gave its other numbers.

**Export**
- Re-encode: the cut is made in the filter graph (`fps=…:start_time=0,trim=end_frame=N`, with
  `-noaccurate_seek`), not by the seek and `-frames:v`. Sound is padded with silence.
- Frame 0 is the video's first frame (`MediaInfo.videoStart`), in the export, the preview, thumbnails and
  the waveform.
- Packets are read as a stream (`packets.ts`), so length doesn't matter. Files without a trustworthy frame
  count (MKV, WebM, trimmed, VFR) are measured from them.
- Fast split always checks the second keyframe, and corrects Matroska's early seek.
- A part is done only when its file holds its frames (`verifyOutput.ts`).

**Studio and app**
- The project is saved before any close or quit (`saveGate.ts`, at most 3 s), at least every 10 s while
  editing, and a failed save is shown and retried.
- Nothing slow (copying, listening to audio) may change a project other than the one it started in
  (`sameProject.ts`).
- Changing the canvas keeps the layers' relative places. Undo closes an open edit first.
- The window never exceeds the screen. Without a tray, closing with posts pending asks. New publishing data
  uses the computer's timezone.
- The `.deb` declares every library; the AppImage uses the static runtime. On Linux the update hand-over
  starts the new version itself (`startAfterExit.ts`).

### Revision 25: insights that stop when access is gone (0.7.6)
Found on the real Page (2026-11-23): every open started "Sync insights" over all ~110 posts, and
nothing was ever saved.
- **Cause:** the Page token had neither `read_insights` nor `instagram_manage_insights` (the Page was
  reconnected through a login without them), but `app.analyticsGranted` stayed true. Meta answers a
  batch with "#100 not a valid metric" and only a single metric with "#200 permission missing"; the
  per-metric fallback swallowed that, so each post came back empty, nothing was saved, and every post
  looked never synced (about 300 Graph calls a run). Instagram answered "#10 no permission" per post.
- **Now:**
  - A permission answer (#200, or #10 that says "permission") stops that platform for the run; it isn't
    counted against the posts. It is remembered in `app.insightsNoAccess`.
  - Facebook refused: `analyticsGranted` is cleared, the background sync stops, and Analytics says
    the access is gone, with **Grant access again**.
  - Instagram refused: Facebook keeps syncing; Instagram waits, with its own note and button.
  - A new analytics grant clears both; **Sync now** tries everything again.
  - No numbers at all counts as a failure (left alone after three), so a post isn't re-read every run.
  - A metric Meta no longer knows is asked once a run, not for every post. `post_impressions_unique` is
    gone for Reels (checked on v26).
- **0.7.7, after the real grant:** the permissions were added to the Meta app and reached the existing
  token without a login through the app, so `analyticsGranted` stayed off (banner, no background sync)
  while Sync now read 117 posts. A sync that reads numbers now sets `analyticsGranted` itself.
  - A Page video Facebook turned into a Reel has empty Page-video metrics: it is read with the Reel
    names. `total_video_impressions_unique` is gone too.
  - `catch-up.test.ts` used a fixed 20:00 posting time and failed in the evening; its times are now a
    few hours from the moment the tests run.
- **0.7.8, logging in to a business Page:** "Grant analytics access" failed with "this account has no
  role on them". The Page belongs to a business portfolio, so `/me/accounts` is empty, and the fallback
  read of the shared Page asked for `tasks`, which exists only on `/me/accounts` (#100 "nonexisting
  field"). It was swallowed, so every in-app login to such a Page failed (the Page had been connected
  through reel-cli's token). The fallback now reads `id,name,access_token` and takes the Page token as
  leave to post. Mock Meta now refuses `tasks` on a Page, as Meta does.
- **Tests:** `tests/publisher/app/analytics.test.ts` (Facebook gone, Instagram alone, empty answers,
  dropped metric).

### Revision 24: audit fixes (0.7.5)
An end-to-end audit of main, the publisher, the export engine, Publish and Studio. Every finding was
reproduced or reasoned through before it was fixed; each fix has a test where one can be written.

**Export**
- *Fast split cut one GOP off* when the video stream starts later than the file (MKV/MOV with audio
  first). The offset (format `start_time` vs the first video pts) is measured, cached (`kf2`), added to
  the seek, and the copy check now also compares the first frame's hash with the source's. VFR is
  refused in main too.
- *Design PNG paths with `%`* were read as image sequences: `-f image2 -pattern_type none`.
- *Audio that starts late* drifted: `aresample=async=1:first_pts=0` before the trim, and the trim is by
  duration.
- *SDR BT.2020* sources are converted to bt709 primaries (zscale), not only re-tagged.
- A finished part is recorded even when Stop was pressed during it; a retry whose hardware encoder has
  gone falls back to libx264 (noted in history).
- File names: at most 255 bytes, no leading dot, no trailing space.

**Publishing**
- An upload re-reads its row and re-plans just before it starts, so an edit, Skip or Hold made while it
  waited in the queue is respected.
- Facebook publish and reconcile share one lane (never both at once for a Page).
- A 5xx answer to an Instagram publish is "unknown": it reconciles before trying again (never twice).
- A Facebook upload stopped half done (rate limit) shows as overdue, autopilot resumes it, and
  catch-up retimes it without restarting it. Catch-up applies all or nothing.
- An Instagram post that is ready waits for its retry time; a scheduled post without a time is
  reconciled.
- Registering an export works out whether Instagram needs a re-encode from the file itself.
- Restore checks the copy (`quick_check`) before swapping; insights count "unsupported" as a failure;
  the expiry warning and the daily summary don't repeat or go missing across midnight; analytics' days
  start at midnight in the Page's timezone; settings import cleans series labels.
- The scheduler stops cleanly (no tick after stop); the publisher logs unhandled rejections; a host
  restart never leaves a request waiting forever, and "part done" waits for a publisher that is
  starting.

**Main**
- Quitting and update hand-over ask without blocking the app; "Keep working" brings the window back.
- Files opened from a second launch while the window loads are queued, not lost.
- Progress messages to a closed window are dropped; text files and settings are written atomically and
  settings writes are serialised; "Open folder" accepts folders only.
- Notifications stay clickable (kept until clicked) and bring the window forward.
- The autostart entry escapes paths with spaces and quotes and is refreshed on each start.

**Publish screen**
- The video panel merges outside changes by version and by content, and only says so for changes made
  elsewhere.
- Undo and "Skip older parts" patch Facebook and Instagram separately.
- Activity and Jobs "Older" follow the first page they were loaded after.
- Series schedule shows and picks times in the Publish timezone; Apply waits for the preview.
- `{name}` and `{label}` fill per video; numbering may start at 0.
- The calendar counts calendar days (DST safe); toasts pause only for the one hovered; the side panel is
  a dialog (Publish keys stand down while it is open); catch-up can't be applied twice.

**Studio**
- Clicking a layer under the video or the selected layer's box selects it.
- Templates fit their layers when the canvas size differs.
- Undo prunes the selection of layers that are gone and ends the nudge run.
- Text styles: one damaged entry no longer loses the others; at most 200.
- SVG images measure correctly.
- Keys: buttons are not text fields, so shortcuts work after clicking one.
- Split drag snaps within its range in fast split; the max-length field is one undo step.
- K resets J/L speed-ups.

**Tests:** fast split (MKV audio first) in `tests/engine`, Instagram 5xx and catch-up of a stalled
upload in `tests/publisher`, ffmpeg args, file names, caption names, templates and selection in
`tests/unit`.

### Plan for revisions 19–23: the bigger features (0.7.x)

Each release is planned with its corner cases first, then built, tested end to end and released.

**0.7.0 (rev 19): updates and data safety**
- *Update hand-over.* A newer launch passes `{version, exe, argv}` with `requestSingleInstanceLock`. The
  running copy compares versions:
  - Newer, packaged launch: the running copy quits at a safe point and `app.relaunch()`es the new
    copy, carrying over files it was asked to open.
  - Busy (export or preview copy running): it asks first ("Restart now" / "Later").
  - Corner cases:
    - Same or older version, or a dev build: today's behaviour (bring the running window forward), so
      `npm run dev` never closes the installed app.
    - AppImage: the exe is `$APPIMAGE`, not the temporary mount that goes away.
    - Two launches in a row: one hand-over.
    - Malformed data (not a version, exe not an existing absolute file): ignored.
    - Copies older than 0.7.0 don't know this, so that one update still needs tray → Quit.
- *Catch-up "push the rest back".* A fourth catch-up choice keeps episode order and spacing:
  - The overdue posts and every later planned post on that platform move by the fewest whole days
    that put the earliest overdue one in the future (at least the minimum gap from now).
  - Corner cases:
    - Facebook posts already handed to Facebook keep their times; the preview says so.
    - Submitted, failed or skipped posts don't move.
    - Several overdue days push by that many days.
    - The preview lists every change, with a count; it can be undone like any other plan change.
- *Backups: list and restore.* Settings → Backups lists each copy with date, kind (nightly / manual /
  before restore / before import), size and what it holds (videos, planned, posted). It offers Restore,
  Restore from a file… and Open folder.
  - A restore:
    1. Refuses while anything is being sent (active publish / Instagram / reconcile job, or a live
       lease).
    2. Pauses the publisher.
    3. Makes a "before restore" copy.
    4. Builds the restored database in a temp file: integrity check, migrations up to today's schema,
       columns copied by name.
    5. Carries over every "already sent" fact from the current data, matched by file hash: Facebook
       ids, sent and published times, states; Instagram containers, media ids, publish sent and
       published; whole rows for posted videos the backup doesn't have.
    6. Marks running jobs interrupted, swaps the file in (WAL/SHM removed) and reopens.
    7. Reconciles in-flight posts with Meta.
  - If anything fails before the swap, nothing changed; if the swap fails, the "before restore" copy
    goes back. Never post twice: a post sent after the backup stays sent.
  - Corner cases:
    - A corrupt or foreign file: refused with the reason.
    - A backup from a newer app: refused.
    - Missing video files on another PC: shown by the existing "missing files" item.
    - Secrets live in the keyring, so they are untouched.
    - Rotation keeps 7 nightly/manual copies and 3 before-restore/import copies.
- *Move to a new PC.* Export settings… writes a `.reelsettings.json`: non-secret settings, caption
  templates, hashtag sets, series settings, posting slots, timezone. App secret, tokens and storage
  keys are left out, and the file says so. Import shows what changes (settings that differ,
  templates new / replaced by name, sets) before applying.
  - Corner cases:
    - Wrong app or kind, or a newer format: refused.
    - Invalid values: listed and skipped; the rest applies.
    - A backup is made first, so an import can be undone with Restore.
    - The Meta app id changing warns that you will need to log in again.

**0.7.1 (rev 20): notifications and analytics**
- *Notifications that help.*
  - A click opens the window at the thing: the video panel, Home's item, or the Calendar.
  - Settings → Notifications: problems only (default) / every post / a daily summary at a chosen time.
  - Missed posts and a login about to expire (7 days and 1 day before) notify once, remembered in
    app_state, so they don't repeat after a restart.
  - Corner cases:
    - Bursts are grouped ("3 posts are live").
    - The summary is skipped if the app was off more than 3 h past its time, and never sent twice a
      day.
    - Nothing pops while the window is focused (the toast shows it).
    - Mock Meta tests never show a system notification.
  - The tray gets Retry failed (N), Open calendar and Open Home.
- *Analytics that make sense.*
  - The range applies to every card.
  - Reach and engagement are shown next to views.
  - Per-series totals; top posts open their video; CSV export through a save dialog.
  - Best times: average views by weekday × hour of posts with at least 3 samples, with "Use as posting
    times" (it previews, then saves slots).
  - Honest states: "Grant access" when insights weren't granted, "First sync pending" with Sync now,
    "No posts in this range".
  - Corner cases:
    - Metrics renamed by Meta (`viewsOf`).
    - A direct Instagram login has no insights.
    - Snapshots are cumulative: use the latest per post, never a sum.
    - Posts deleted on Meta (errors) stop being retried after 3 failures.

**0.7.2 (rev 21): finding things**
- *Jobs and Activity cleanup.*
  - Filters (failed / running / background / mine), readable titles with episode names, and "Run
    again" for jobs that are safe to repeat (backup, insights, reconcile, scan, normalise; never a
    publish).
  - Jobs older than 30 days are pruned at start-up (kept: the last 200, and any failed in 7 days).
  - Activity search and date range.
- *Publish shortcuts and search.*
  - `?` shows Publish's keys; G then H/Q/C/S/A goes to Home/Queue/Calendar/Series/Analytics.
  - `/` or Ctrl+K opens one search box for videos (name, caption, episode label) and series; Enter
    opens the video panel or the series.
  - Corner cases: keys stand down while typing or with a modal open; search is debounced and capped
    at 50 results.

**0.7.3 (rev 22): Studio power tools and long videos**
- Multi-select (Shift/Ctrl-click, Ctrl+A): move, nudge, delete, align and duplicate together (one undo
  step).
- Copy/paste layers, including between projects: an app clipboard holding layers plus any image
  assets. Pasted layers are scaled to the new canvas and stay inside it.
- Saved text styles: save a text layer's look and apply it in one click; stored with templates.
- Stage zoom: Ctrl + wheel, Fit, 100 %; pointer maths in canvas pixels at any zoom.
- Safe-area presets per platform.
- Splits snap to quiet moments when dragged with Alt, and to other splits and the playhead.
- J/K/L and playback speed.
- Long videos:
  - Thumbnails load only when visible and pause while dragging; the filmstrip follows the zoom.
  - Waveform progress; the preview-copy notice becomes a banner that doesn't block editing.
- Corner cases: multi-select with locked or hidden layers; paste onto a canvas of another size;
  undo of group moves; zoom with the safe area and guides.

**0.7.4 (rev 23): episode covers**
- A cover per video: a frame picked in the video panel (a slider with a preview), optionally with the
  series' cover text ("Ep {n}") drawn by the overlay renderer.
- Instagram uses `thumb_offset` (frame) or `cover_url` when storage is set up. Facebook sets the
  thumbnail after upload.
- Corner cases: a cover can't change after posting; a missing cover file falls back to Meta's
  default; mock Meta checks what was sent.

## 1. Goal

Import one landscape video, then:

1. Place it contained (not cropped) on a 9:16 canvas.
2. Decorate the top and bottom areas with text, images and a logo on a background.
3. Mark split points.
4. Export every part as its own MP4 with the same design.

Everything stays local.

**Definition of done for v1:** open a 15-minute 1920×1080 video, apply a template, auto-split it every
90 s and adjust two splits by hand, then export all parts. Each exported frame matches the preview to
within 1–2 px, colors look the same, the fonts, emoji and Hindi text render identically, part boundaries
are frame-exact, and there are no audio clicks.

**Local environment (checked):** Node 20.20, npm 10.8, FFmpeg 8.0.1 with `libx264`, `aac`, `h264_vaapi`
and `h264_nvenc`, `ffprobe`, 8 cores, 22 GB RAM, Ubuntu 26.04.

---

## 2. Stack

```
Shell      Electron (latest stable) via electron-vite (main / preload / renderer, HMR)
UI         React 19 + TypeScript 5.9 + Tailwind CSS 4 (Vite 7: electron-vite 5 doesn't support Vite 8 yet)
State      Zustand + immer + zundo (undo/redo)
Preview    <video> + two <canvas> layers drawn by the shared renderer + DOM selection handles
Fonts      @fontsource (Inter, Poppins, Anton, Noto Sans, Noto Sans Devanagari) + Noto Color Emoji — bundled, offline
Engine     System ffmpeg / ffprobe, spawned from the Electron main process
Tests      Vitest (Node, pure logic) · Vitest browser mode on Chromium (renderer) · ffmpeg integration tests
Package    electron-builder → AppImage + .deb
```

---

## 3. Architecture

```
┌──────────────── Renderer process (React, sandboxed) ─────────────────┐
│ components/ ──► store/ (editorStore undoable · playbackStore · ui)    │
│      │                         │                                      │
│      ▼                         ▼                                      │
│ render/overlayRenderer ◄── layout/computeLayout (pure)                │
│ (Canvas2D — used by preview AND export rasterization)                 │
│      │                                                                │
│ services/export → ExportBatch { snapshot, parts[], overlayPNGs }      │
│      │                                                                │
│ platform/Platform  (window.reel, exposed by preload)                  │
└──────┼────────────────────────────────────────────────────────────────┘
       │ IPC (typed channels; contextIsolation on)
┌──────▼──────────── Main process (Node) ──────────────────────────────┐
│ electron/ipc.ts  → thin handlers                                      │
│ electron/engine/ (framework-free, unit-testable)                      │
│   ├── probe.ts        ffprobe → MediaInfo                             │
│   ├── ffmpegArgs.ts   pure: job → string[]                            │
│   ├── runner.ts       spawn, parse -progress, cancel                  │
│   ├── queue.ts        sequential jobs, state, survives renderer reload│
│   ├── thumbnails.ts   cached JPEG thumbs                              │
│   └── appDirs.ts      ~/.reel-studio/{autosave,templates,tmp}         │
│ electron/mediaProtocol.ts  reel-media:// with Range → 206             │
│ Native dialogs (electron.dialog), shell.openPath                      │
└───────────────────────────────────────────────────────────────────────┘
```

### Platform interface (renderer side)

```ts
// src/platform/Platform.ts — implemented by preload (window.reel); a mock implements it for tests
export interface Platform {
  openFile(opts: { title: string; filters: FileFilter[] }): Promise<string | null>;
  saveFile(opts: { title: string; defaultName: string; filters: FileFilter[] }): Promise<string | null>;
  pickFolder(opts: { title: string }): Promise<string | null>;
  mediaUrl(path: string): string;                 // reel-media://file?p=<encoded abs path>
  probe(path: string): Promise<MediaInfo>;
  thumbnail(path: string, timeSec: number, width: number): Promise<string>; // object URL
  readText(path: string): Promise<string>;
  writeText(path: string, data: string): Promise<void>;
  listDir(kind: 'templates' | 'autosave'): Promise<DirEntry[]>;
  submitExport(batch: ExportBatch): Promise<{ batchId: string }>;
  cancelExport(batchId: string, jobId?: string): Promise<void>;
  getQueueState(): Promise<QueueState>;           // used to reconnect after a reload
  onQueueEvent(cb: (e: QueueEvent) => void): () => void;
  openFolder(path: string): Promise<void>;
}
```

**Rules:**
- The source video is always referenced by **absolute path**. The preview streams it through
  `mediaUrl(path)`, and FFmpeg reads the same path. The app never copies it.
- The renderer never gets Node access. The preload exposes only the `Platform` methods above.

---

## 4. Coordinate system and layout (core requirement)

- **Design space** is always **1080 × 1920**. All layer geometry (`x, y, width, height, fontSize,
  stroke width, radius…`) is stored in design pixels.
- **A single layout function** is shared by the preview and every export size:

```ts
// src/layout/computeLayout.ts
export function computeLayout(p: Project, outW: number, outH: number): Layout {
  const s = outW / 1080;                                     // design → output scale
  const base = containRect(p.source.width, p.source.height, { x: 0, y: 0, width: outW, height: outH });
  const vf = p.videoFrame;                                   // user zoom + offsets, in design px
  const w = even(base.width * vf.scale), h = even(base.height * vf.scale);
  const x = even((outW - w) / 2 + vf.offsetX * s), y = even((outH - h) / 2 + vf.offsetY * s);
  return {
    scale: s,
    video: { x, y, width: w, height: h },
    zones: { top: { x: 0, y: 0, width: outW, height: y },
             bottom: { x: 0, y: y + h, width: outW, height: outH - (y + h) } },
    safe: scaleInsets(p.canvas.safeArea, s),
  };
}
```

- **Preview:** the stage is 1080×1920 internally and scaled with CSS `transform: scale(k)`. Pointer
  coordinates are divided by `k`.
- Use the **display** dimensions from ffprobe (after rotation and SAR), not the coded dimensions.
- Example: 1920×1080 → video 1080×608 at y=656. Top zone 0…656, bottom zone 1264…1920.

### Anchors
Each layer has `anchor: 'canvas' | 'top-zone' | 'bottom-zone' | 'video'`, and `x/y` are stored
relative to the top-left of the anchor rect. When a template is applied to a 4:3 or 21:9 video, zone
layers move with their zone.

### Safe area (fixes P1)
`canvas.safeArea = { top, bottom, left, right }` in design pixels. The defaults are approximate:
`top 160, bottom 420, left 40, right 160`. These are not official Meta numbers, so the user can edit
them and the value is saved in the project and templates.
- The overlay is **on by default**: a shaded band plus dashed lines.
- A layer that crosses into the safe area gets an amber outline and a line in the pre-export check.
- The **Video position** preset "Shift up" sets `offsetY` so the bottom zone gains usable space above the Reels UI.

---

## 5. Data model

```ts
// src/models/project.ts
export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;                        // {name} token + filenames
  source: SourceVideo | null;
  canvas: { width: 1080; height: 1920; background: Background; safeArea: Insets };
  videoFrame: { scale: number; offsetX: number; offsetY: number };  // scale 1 = contain
  layers: Layer[];                     // array order = z-order; all above the video
  assets: Record<string, ImageAsset>;
  splits: number[];                    // INTEGER frame numbers, sorted, unique, 0 < f < frameCount
  partMeta: Record<string, PartMeta>;  // keyed by the part's start frame (stable when splits are added)
  export: ExportSettings;
}

export interface SourceVideo {
  path: string;
  width: number; height: number;       // display dims
  duration: number;                    // seconds
  fps: { num: number; den: number };   // avg_frame_rate, e.g. 30000/1001
  frameCount: number;                  // floor(duration * fps)
  isVfr: boolean;
  hasAudio: boolean;
  videoCodec: string;
  colorSpace: 'bt709' | 'bt601' | 'bt2020' | 'unknown';
  colorRange: 'tv' | 'pc' | 'unknown';
  sizeBytes: number;
}

export type Background =
  | { type: 'color'; color: string }
  | { type: 'gradient'; from: string; to: string; angle: number }
  | { type: 'image'; assetId: string; fit: 'cover' | 'contain' };

export interface PartMeta { name?: string; excluded?: boolean }

export interface ExportSettings {
  resolution: '1080x1920' | '720x1280';
  fps: 'source' | 30 | 60;
  quality: 'fast' | 'balanced' | 'high';
  encoder: 'libx264' | 'h264_vaapi' | 'h264_nvenc';
  includeAudio: boolean;
  audioFades: boolean;                 // 10 ms fade at part edges (default true)
  filenamePattern: string;             // default "{name}_part_{n:02}"
  outputDir: string | null;
  maxPartSeconds: number | null;       // amber warning above this
}
```

```ts
// src/models/layer.ts
interface LayerBase {
  id: string; name: string; anchor: Anchor;
  x: number; y: number; width: number; height: number;
  rotation: number; opacity: number; visible: boolean; locked: boolean;
}
export interface TextLayer extends LayerBase {
  type: 'text';
  text: string;                        // tokens: {part} {total} {name} {start} {end}
  fontFamily: string; fontSize: number; fontWeight: 400 | 500 | 600 | 700 | 800 | 900; italic: boolean;
  color: string; align: 'left' | 'center' | 'right'; verticalAlign: 'top' | 'middle' | 'bottom';
  lineHeight: number; letterSpacing: number; autoFit: boolean;
  stroke?: { color: string; width: number };
  shadow?: { color: string; blur: number; offsetX: number; offsetY: number };
  box?: { color: string; padding: number; radius: number };
}
export interface ImageLayer extends LayerBase {
  type: 'image'; assetId: string; fit: 'contain' | 'cover' | 'stretch'; radius: number;
}
export type Layer = TextLayer | ImageLayer;
export interface ImageAsset { id: string; name: string; mime: string; dataUrl: string; width: number; height: number }
```

**Decisions:**
- **Splits are frame numbers** (fixes F4). Seconds are only derived for display and for FFmpeg `-ss`:
  `t(f) = f * den / num`.
- Images are embedded as data URLs, so projects and templates are self-contained (warn above 5 MB).
  The video is referenced by path.
- Parts are derived, never stored: `computeParts(splits, frameCount, partMeta)`.
- `partMeta` is keyed by start frame, so adding a split before part 3 doesn't move part 3's name to
  another part. Entries whose start frame no longer exists are dropped.
- Every load goes through `schemaVersion` + `migrate()`.

---

## 6. Rendering: one renderer, two uses

```ts
// src/render/overlayRenderer.ts
export function drawBackground(ctx, project, layout, images): void
export function drawLayers(ctx, project, layout, images, tokens: TokenContext): void
```

- `textLayout.ts` handles word wrap via `measureText`, line height, letter spacing, auto-fit, alignment,
  stroke, shadow and box. It's deterministic because the same Chromium does the measuring for preview and export.
- **Fonts:** `ensureFonts(project)` awaits `document.fonts.load()` for every font and weight used.
  Export refuses to start until it resolves. Rasterization runs on the **main renderer thread**
  (`OffscreenCanvas` there shares the document's fonts; a Worker would not).
- **Tokens:** `resolveTokens(text, { part, total, name, start, end })` runs before layout. The preview
  resolves tokens for the part under the playhead.
- **Overflow check (P3):** before export, lay out every text layer for **every** included part and flag
  any part where the text overflows its box (or shrinks below 60% when auto-fit is on).

**Preview:** the background canvas, then `<video>` at `layout.video` (CSS-scaled), then the overlay
canvas, then the DOM handles. The canvases repaint only when the project, the current part or the fonts
change, never per video frame.

**Export rasterization (one PNG per part):** for each included part, into an `OffscreenCanvas(outW, outH)`:
1. `drawBackground`.
2. `ctx.clearRect(layout.video)` cuts a transparent hole where the video goes. The rect uses even
   integers, so the edges are crisp.
3. `drawLayers` for that part's tokens. Layers may overlap the video, for example a logo.

This gives `frame_NN.png`. Solid colors also go through this PNG, so there is **one color-conversion
path** (F1) and a single overlay input (F9).

---

## 7. Export pipeline

### 7.1 Timing
`start = t(startFrame)`, `frames = endFrame − startFrame` (in source fps). When the export fps differs
from the source, the output frame count is `round(frames × outFps / srcFps)`.

### 7.2 FFmpeg command
Built by the pure function `buildFfmpegArgs(job): string[]`, with snapshot tests. Always `spawn` with
an args array, never a shell string.

```bash
ffmpeg -hide_banner -y -nostats -progress pipe:1 \
  -noaccurate_seek -ss {start} -i "{source}" \
  -i frame_01.png \
  -filter_complex "
    [0:v]fps={fpsOut}:start_time=0,trim=end_frame={frameCountOut},
         scale={vw}:{vh}:flags=lanczos:in_color_matrix={srcMatrix}:out_color_matrix=bt709:out_range=tv,
         setsar=1,format=yuv420p,pad={W}:{H}:{vx}:{vy}:black[vid];
    [1:v]format=rgba,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[ov];
    [vid][ov]overlay=0:0:eof_action=repeat:format=yuv420,format=yuv420p[vout];
    [0:a]atrim=duration={dur},afade=t=in:d=0.01,afade=t=out:st={dur-0.01}:d=0.01,asetpts=N/SR/TB[aout]" \
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset {preset} -crf {crf} -profile:v high -pix_fmt yuv420p -g {round(fpsOut*2)} \
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -movflags +faststart \
  "{outDir}/{filename}.mp4"
```

**Notes:**
- Seeking with `-ss` before `-i` is fast. The exact cut is made in the graph (revision 26), so splits don't
  need to be on keyframes.
- The video is bounded by `trim=end_frame=N` in the graph (revision 26; it was `-frames:v`). The video is the main input of `overlay`, so it sets the timing (F9).
  The single-frame PNG is held on screen by `eof_action=repeat` (F2).
- Pad color doesn't matter because the PNG covers everything outside the hole. `{vx},{vy},{vw},{vh}` come
  from `computeLayout`, and if the user zooms the video past the canvas edge, crop before the pad.
- `srcMatrix` comes from the probe: `bt709` / `bt601` / `bt2020` (bt2020 is flagged as an HDR warning).
  If the source is untagged, use `bt709` when height ≥ 720, otherwise `bt601`.
- **Variants:** `includeAudio=false` gives `-an` and no audio branch. No-audio source with
  `includeAudio=true` adds `-f lavfi -i anullsrc=r=48000:cl=stereo` trimmed to `{dur}`. With
  `audioFades=false`, drop the `afade` filters.
- There's no `-level`; libx264 picks it (F3).

| Quality | preset | crf |
|---|---|---|
| Fast | veryfast | 23 |
| Balanced (default) | medium | 20 |
| High | slow | 18 |

VAAPI/NVENC get their own arg builders (Phase 6, optional), shown only if a 1-second test encode succeeds at startup.

### 7.3 Progress and cancel
- Progress = `out_time_us / (dur × 1e6)`, parsed from `-progress pipe:1`. ETA uses a moving average of speed.
- Cancel sends SIGTERM, then SIGKILL after 3 s, and deletes the partial file.
- Errors keep the last 40 stderr lines and show them in the UI.

### 7.4 Batch lifecycle (A2, A3)
1. **Pre-flight in the renderer:** fonts ready; overflow check (P3); safe-area check (P1); output folder
   writable; filename collisions (prompt to overwrite, skip or rename); rough disk-space check
   (bitrate estimate × duration).
2. The renderer rasterizes all `frame_NN.png`, then calls
   `submitExport({ snapshot: structuredClone(project), jobs, pngs })`.
3. The main process writes the PNGs to `~/.reel-studio/tmp/<batchId>/`, queues the jobs, and runs them
   **one at a time** (libx264 already uses all 8 cores).
4. The main process sends `QueueEvent`s. After a reload, the renderer calls `getQueueState()` and resubscribes.
5. When the batch finishes, the temp folder is deleted and an "Open folder" button appears. Temp folders
   left by a crash are cleaned up at startup.

### 7.5 WYSIWYG test frame (keep forever)
"Render test frame" renders `-frames:v 1` at the playhead through the **same** `buildFfmpegArgs` (with a
`stillFrame` flag) and shows it next to the preview frame with a difference overlay.

---

## 8. Timeline and parts

- **Source of truth:** `splits: number[]` of frame numbers. `computeParts()` derives the parts:

```ts
interface Part { index: number; exportNumber: number | null; startFrame: number; endFrame: number;
                 start: number; end: number; duration: number; name: string; excluded: boolean }
```

- **Numbering (P2):** `exportNumber` and `{total}` count **only included** parts. The part card shows
  "Part 4 · exports as 3/9".
- **Constraints:** minimum part length 1 s (configurable). Splits must be ≥ 1 frame from 0, from the end,
  and from each other. A drag clamps between its neighbours.
- **Seeking (F5):** `video.currentTime = (f + 0.5) / fps`. The displayed frame is confirmed with
  `requestVideoFrameCallback` (`metadata.mediaTime`). Playhead frame = `floor(mediaTime × fps)`.
- **Time display (P5):** `HH:MM:SS.mmm · f 12345`.
- **Ruler:** click or drag to seek, Ctrl+wheel to zoom (from the whole video down to about 10 s visible),
  horizontal scroll, part blocks color-coded under the ruler.
- **Split markers:** add at the playhead (S), drag with snap-to-playhead, double-click or Delete to remove.
- **Auto-split:** "Split every N seconds" (60 / 90 / 180 / custom). This replaces the existing splits,
  after a confirmation, and is undoable.
- **Max-length warning:** parts longer than `maxPartSeconds` are shown in amber.
- **Part list:** name, range, duration, exclude toggle, click to jump, lazy thumbnails.
- **VFR (F6):** a banner saying "Variable frame rate detected — splits snap to a 29.97 fps grid; export
  is CFR", with a "Create CFR proxy" button.

**Keyboard shortcuts:**

| Key | Action |
|---|---|
| Space | Play / pause |
| S | Split at playhead |
| ← / → | Step one frame |
| Shift + ← / → | Step 1 s |
| [ / ] | Previous / next split |
| Delete | Remove selected split or layer |
| Ctrl + Z / Ctrl + Shift + Z | Undo / redo |
| Ctrl + S | Save project |
| Ctrl + D | Duplicate layer |
| Arrow keys (layer selected) | Nudge 1 px (Shift: 10 px) |

Shortcuts are ignored while a text input has focus.

---

## 9. Main-process details

- **`reel-media://` protocol:** registered as privileged (`standard`, `stream`, `supportFetchAPI`). The
  handler parses the `Range` header and answers `206` with an `fs.createReadStream({ start, end })` body
  plus `Content-Range`, `Accept-Ranges` and `Content-Type`. It's written by hand rather than delegating
  to `net.fetch(file://)`, so seeking is guaranteed. It only serves paths the user opened this session
  (an allow-list set when `openFile` returns).
- **Security:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, a strict CSP, and
  typed IPC channels validated with zod in the main process.
- **Dialogs:** `electron.dialog`. Opening folders uses `shell.openPath`.
- **App dirs:** `~/.reel-studio/{autosave,templates,tmp,thumbs}`.
- **Preview proxy:** for sources Chromium can't play (HEVC without hardware decode, ProRes, some MKV),
  detected by a probe codec check plus a `canplay` timeout, offer "Create preview proxy"
  (`libx264 ultrafast crf 28, 540p`). The preview uses the proxy and the **export still reads the original**.

---

## 10. UI layout

- **Top bar:** project name (editable) · New · Open · Save · Templates · Export (primary button).
- **Left:** buttons for + Text, + Image, + Logo. A layer list with drag reorder, eye and lock toggles,
  rename, and duplicate.
- **Center:** the 9:16 stage fit to height. Toggles for zone guides, the **safe-area overlay (default
  on)**, and snapping guides (canvas center, zone centers, other layers' edges, safe-area edges). Move,
  resize and rotate handles.
- **Right, properties:** text, image, video position (contain / zoom / offset / "Shift up" preset),
  background, and project settings (name, safe-area insets, max part length).
- **Bottom:** part list strip, timeline, transport (play, frame step, time and frame number, volume/mute).
- **Export drawer:** settings, part checklist showing export numbers, output folder, live filename
  preview, pre-flight warnings, and a queue with a progress bar and ETA per part plus an overall one.
- Dark theme, minimum window 1280×800.

---

## 11. State

| Store | Contains | Undo |
|---|---|---|
| `editorStore` | `Project` | Yes (zundo, limit 200) |
| `playbackStore` | current frame, playing, volume | No (high-frequency) |
| `uiStore` | selection, timeline zoom, panel state, guide toggles | No |
| `exportStore` | mirror of the main-process queue state | No |

**Drag and scrub transactions (P4):** `beginTransaction()` pauses zundo history. Live updates go
straight to the store. `commitTransaction()` resumes history and records one entry. This is used by the
move, resize and rotate handles, split dragging, and slider or color-picker scrubbing.

---

## 12. Phases

Every phase ends with the app runnable, `npm test` green, and a "how to test" note.

### Phase 1: Electron + React shell  *(~0.5 day)*
- electron-vite scaffold (main / preload / renderer), React + TS + Tailwind + Zustand + zundo +
  Vitest + ESLint/Prettier.
- A secure BrowserWindow config (§9). The `Platform` interface with a stub preload. A mock Platform for tests.
- Static layout (§10) with a 9:16 stage that scales to fit. Model types, `createEmptyProject()`, `utils/time.ts` + tests.
- **Done when:** `npm run dev` opens the Electron window with the full layout and HMR works, the stage
  keeps 9:16 on resize, and the tests pass.

### Phase 2: Import, player, and the pipeline spike  *(~1.5 days)*
- `engine/probe.ts` (display dims, fps fraction, frame count, VFR, color tags, audio). `reel-media://`
  with Range. `openFile` dialog.
- `computeLayout` + tests. `<video>` placed at the video rect. Solid background.
- Transport: play/pause, frame step (F5 seeking), seek, time and frame display. `playbackStore` driven by `requestVideoFrameCallback`.
- `scripts/make-fixtures.sh` generates:
  - a 1080p 29.97 fps clip with the frame number burned in + a 1 kHz tone;
  - a 720p 25 fps clip;
  - an SMPTE color-bars clip;
  - a VFR clip;
  - a no-audio clip.
- **Pipeline spike:** `buildFfmpegArgs` v0 (the §7.2 command) + `runner.ts`. A dev-only button exports
  frames 300–599 with a test `frame.png` made by a Canvas2D stub: background + video hole + #FF0050 box +
  a logo overlapping the video. The command itself is already verified from the CLI (§0), so the spike
  proves the Electron spawn, progress and Canvas-PNG path.
- **Done when:**
  - the fixtures play and seek correctly, and the probe values match ffprobe;
  - the spike output's first frame shows burned number **300** and its last frame shows **599**;
  - a color picker on the output's #FF0050 box reads within ±3 per channel;
  - audio stays in sync;
  - render speed is noted in the README.

**Phase 2 as built:**
- The burned-frame fixture is 30 s (899 frames) so the spike range 300–599 fits.
- `-loglevel warning` is added so a failed job's stderr tail shows only the problem.
- `buildFfmpegArgs` crops a zoomed video before `pad`.
- Dev APIs are gated at runtime by `--reel-dev` rather than at build time, so the E2E test can drive a production build.
- Verified by `test:engine`:
  - the first output frame is 300 and the last is 599;
  - the #FF0050 box and SMPTE bars are within ±3;
  - no-audio sources get a silent track, cancelling deletes the partial file, and a missing ffmpeg gives a clear error.
- Verified by `test:e2e`:
  - seeking lands exactly on frames 0/1/300/301/599/898, checked against the source frames;
  - the arrow keys step one frame;
  - the spike through the UI is frame-exact and runs at 2.7× realtime.

### Phase 3: Overlay system  *(~2 days)*
- `overlayRenderer` + `textLayout` + `ensureFonts` (bundled fonts incl. Devanagari and emoji). Tokens.
- Text and image layers: add, select, move, resize, rotate, snap, nudge. Transactions for undo (P4).
- Properties panels for text, image, video position, background (color, gradient, image), and safe area.
- Layer list: reorder, visibility, lock, rename, duplicate, delete. Anchors plus zone and safe-area guides.
- **Done when:**
  - you can build the base.md §6 design ("🔥 NEW EPISODE / Drama Name / Follow ❤️ / Part {part}/{total} / logo");
  - one drag equals one undo step;
  - the browser-mode renderer tests pass.

**Phase 3 as built:**
- **Emoji font:** `@fontsource/noto-color-emoji` draws **nothing** in Chromium's canvas (0 pixels, measured in Electron 44).
  We bundle the official Noto Color Emoji TTF (CBDT, OFL) as the family `Reel Emoji` instead.
- **Images:** assets are decoded through `<img>`, because the CSP blocks `fetch()` of `data:` URLs.
- **Renderer tests (T1):** these run inside the real Electron app through Playwright (`tests/e2e/overlay.test.ts`),
  not Vitest browser mode. That's the same Chromium the product uses, so it's the stronger check.
- **Undo transactions:** these push the pre-edit snapshot into zundo's `pastStates` on commit. Pause/resume
  alone would lose the step.
- **"Shift up" preset:** implemented as "Safe centre", which centres the video between the top and bottom safe-area edges.

### Phase 4: Timeline and parts  *(~1 day)*
- Ruler, playhead, seek, zoom, split markers (frame snapped, clamped), `computeParts`, part list with
  exclusion and renaming, export numbering (P2).
- Auto-split, max-length warning, VFR banner. Tokens resolve per part in the preview.
- **Done when:**
  - splits at 02:30, 05:15 and 08:42 give the 4 parts from base.md §9;
  - excluding part 2 renumbers the rest as 1/3, 2/3, 3/3;
  - `parts.test.ts` covers the edge cases.

**Phase 4 as built:**
- Part metadata is keyed by start frame and moves with a dragged split (`remapMeta`).
- Auto-split merges a final remainder shorter than 1 s into the previous part.
- The app grid needs an explicit `minmax(0,1fr)` column. Without it, a zoomed timeline widens the grid
  column and the track grows without limit (measured: it hit Chromium's 33,554,432 px maximum).
- Excluded parts preview their `{part}` token as 0.

### Phase 5: Real export of one part + WYSIWYG tool  *(~1 day)*
- Full `buildFfmpegArgs` (§7.2, all variants, snapshot tested) fed by the real rasterizer.
- "Export current part" and the "Render test frame" tool with a difference view.
- **Done when:**
  - the test frame differs from the preview by ≤ 2 px on text edges;
  - the colors of a brand-color swatch match (±3);
  - there's no click at the part edges;
  - the output plays in VLC and Chrome.

**Phase 5 as built:**
- The main-process queue (§7.4) was built here, not in Phase 6, so "Export part" already uses the final
  batch contract. Phase 6 adds the drawer UI on top of it.
- **Test frame:** encodes one frame to H.264 through the same `buildFfmpegArgs`, then decodes it as BT.709
  to a PNG. It checks the whole pipeline, encoder included.
- **Measured WYSIWYG:**
  - overlay area: 99.75% of pixels within ±24, mean difference 0.50;
  - video area: 95.8%, because the preview scales bilinearly while ffmpeg uses lanczos and H.264.
  The E2E thresholds are >99.5% for the overlay area and >90% for the video area.
- Parts whose resolved text is identical share one frame PNG.
- Overwriting asks for in-app confirmation.

### Phase 6: Export manager  *(~1 day)*
- The main-process `queue.ts`, with snapshot batches, reconnect after a reload, cancel one or all, and temp cleanup.
- Export drawer: settings, checklist, pre-flight (§7.4), filename pattern with live preview, progress
  and ETA, error view, "Open folder".
- Optional: VAAPI/NVENC after a startup capability test.
- **Done when:**
  - all parts of a 15-minute video export unattended;
  - reloading the window mid-export shows live progress again;
  - cancelling leaves no partial file;
  - editing during an export doesn't change the queued parts.

**Phase 6 as built:**
- **Encoders:** NVENC is offered only after a real 1-second test encode passes. It's verified frame-exact
  and colour-correct on this machine (GTX 1650). VAAPI isn't offered because the Intel driver fails
  here (`vaInitialize failed`), so it couldn't be verified.
- **Pre-flight** checks the folder (exists and writable), free disk space against a bitrate estimate,
  text overflow for every part's resolved tokens, layers outside the safe area, max length, and VFR sources.
  Errors block the export; warnings don't.
- **Numbering:** deselecting a part in the drawer keeps the part numbers (part 3 still exports as 3). Only
  *excluding* a part renumbers.
- **Default title** is 760 px wide at x=160, so a new centred title stays inside the default safe area.
- **Dev spike removed:** the Phase 2 pipeline spike was replaced by the real export and its IPC removed.
  Unpackaged builds expose only `appInfo.dev` and the read-only E2E hooks.

### Phase 7: Projects and templates  *(~1 day)*
- Save and load `.reelproj.json` (with `migrate`). Autosave every 30 s and before export.
  "Restore unsaved project?" on launch. A recent projects list.
- Relink: if the source is missing, prompt to locate it. If the duration or fps differs, warn and drop
  splits beyond the end.
- Templates = canvas (background + safe area) + videoFrame + layers + assets. Save, apply (anchors adapt
  to a new aspect ratio), and 3 built-ins (Drama, Comedy, Minimal).
- **Done when:**
  - quitting and relaunching restores everything;
  - the Drama template applied to the 4:3 fixture still keeps its layers in their zones and inside the safe area.

**Phase 7 as built:**
- **Project files:** `*.reelproj.json` of the form `{ format, savedAt, project }`. They're validated with
  zod (`src/models/projectSchema.ts`) through `migrateProject()`, which refuses newer formats and repairs
  split invariants.
- **File access:** main authorises only dialog-picked files and the app's own folders. Reading a project
  or autosave authorises the source video inside it, so reopened projects stream without re-picking.
- **Autosave:** runs 2 s after each change (not every 30 s) and before every export, to
  `~/.reel-studio/autosave/<projectId>.json`. On launch, the app offers to restore the newest one;
  declining deletes them all.
- **Unsaved changes:** a dot next to the name and a `•` in the window title. New and Open ask before
  discarding changes. There's no blocking close prompt, because autosave covers it.
- **Relink:** a missing video prompts "Locate video…". A changed length or frame rate warns and drops
  splits past the end.
- **Templates:** built-ins Drama, Comedy and Minimal. Unit tests check they stay inside the safe area and
  their zones for 16:9, 4:3 and 21:9. User templates live in `~/.reel-studio/templates/`.

### Phase 8: Packaging  *(~0.5 day)*
- **Ubuntu 24.04+ sandbox:** AppArmor restricts unprivileged user namespaces, and Chromium's sandbox needs them.
  An AppImage won't start with the sandbox on. The .deb should install an AppArmor profile for the app binary,
  the way VS Code, Slack and Chrome do. Found in Phase 1: the dev Electron binary has the same issue.
- electron-builder → AppImage + .deb. The app uses the system `ffmpeg` if it's on PATH, otherwise a
  configured path, otherwise shows a clear "install ffmpeg" screen. Optional: bundle a static ffmpeg later.
- App icon, window-state persistence, file association for `.reelproj.json`.
- **Done when:** the AppImage passes the v1 definition of done on the Ubuntu machine.

**Phase 8 as built:**
- **Packages:** electron-builder produces `.deb` (118 MB) and AppImage (145 MB). The `.deb` depends on `ffmpeg`,
  and its install script (electron-builder's) installs an AppArmor profile on Ubuntu 24.04+, so the
  sandbox works. The AppImage can't do that, so Ubuntu 24.04+ users should install the `.deb`.
- **Project files** use the `.reelproj` extension (JSON inside), because electron-builder can't associate a
  double extension. Old `*.reelproj.json` files still open.
- **Single instance:** a second launch (for example double-clicking a project) hands its files to the running window.
- **ffmpeg lookup:** `REEL_FFMPEG` / `REEL_FFPROBE`, then a path chosen in the app (`~/.reel-studio/config.json`),
  then `PATH`. If one is missing, a setup screen blocks the editor.
- **Window state** (size, position, maximised) is saved in `~/.reel-studio/window.json`.
- **Verified by `test:packaged`:**
  - the asar contents: no `src/` or `tests/`, fonts and emoji included, and `zod` is the only runtime dependency;
  - a full import and export from the packaged code;
  - the missing-ffmpeg screen;
  - window-state restore.

  The packaged binary itself couldn't be launched here without `sudo`, because the dev AppArmor profile
  only covers `node_modules/electron`. So the smoke test runs `app.asar` with the dev Electron binary.

**Definition of done, verified** (`tests/e2e/definitionOfDone.test.ts`, opt-in with `REEL_DOD=1`):
- a 15-minute 1920×1080 29.97 fps video with the Drama template;
- auto-split every 90 s, and two splits dragged by hand;
- all 10 parts exported in 331 s (2.72× realtime);
- every part's frame count is exact and they sum to 26,973;
- the moved boundaries are frame-exact on both sides.

**Total: about 8.5 working days.**

---

## 13. Testing strategy

| Level | What | How |
|---|---|---|
| Pure logic (Node) | `computeLayout`, anchors, `computeParts`, numbering, snapping, tokens, time format, filename pattern, `migrate`, IPC schemas | Vitest |
| FFmpeg args | Every variant: color/gradient/image background, 720p, fps change, no-audio source, audio off, fades off, still frame | Vitest snapshots |
| Renderer (Chromium) | Text wrap, auto-fit, overflow check, token resolution, Devanagari and emoji render (reference PNG + tolerance) | Vitest browser mode (Playwright provider) |
| Engine integration | Export 2 parts from the burned-frame fixture, then ffprobe the dims, frame count and audio stream; OCR-free frame check by comparing the first and last frames to the fixture frames at the split numbers (PSNR > 40 dB) | Vitest + real ffmpeg (`npm run test:engine`) |
| Color | Export the color-bars fixture, sample the patches, compare to the source values ±3 | Part of test:engine |
| E2E smoke | Launch → import → add text → split → export → the file exists | Playwright `_electron` |

Fixtures are generated by `scripts/make-fixtures.sh` (lavfi `testsrc2` + `drawtext` frame counter +
`sine`, `smptehdbars`). No binary videos are committed.

---

## 14. Folder structure

```
reel-studio/
├── electron/
│   ├── main.ts   preload.ts   ipc.ts   ipcSchemas.ts   mediaProtocol.ts   window.ts
│   └── engine/   probe.ts  ffmpegArgs.ts  runner.ts  queue.ts  thumbnails.ts  appDirs.ts  capabilities.ts
├── src/
│   ├── App.tsx   main.tsx   index.css
│   ├── components/
│   │   ├── TopBar/  LayerPanel/  Stage/{VideoStage,SelectionHandles,Guides,SafeArea}.tsx
│   │   ├── PropertiesPanel/{TextProps,ImageProps,VideoFrameProps,BackgroundProps,ProjectProps}.tsx
│   │   ├── Timeline/{Ruler,Playhead,SplitMarker,PartBlocks,Transport}.tsx
│   │   ├── PartList/  ExportDrawer/  TemplatePicker/  TestFrameDialog/
│   ├── store/         editorStore.ts  playbackStore.ts  uiStore.ts  exportStore.ts  transactions.ts
│   ├── models/        project.ts  layer.ts  timeline.ts  export.ts  migrate.ts
│   ├── layout/        computeLayout.ts  anchors.ts  snapping.ts
│   ├── render/        overlayRenderer.ts  textLayout.ts  tokens.ts  fonts.ts  images.ts  rasterize.ts
│   ├── services/      parts.ts  preflight.ts  project/{save,load,relink,autosave}.ts  templates/
│   ├── platform/      Platform.ts  index.ts  mockPlatform.ts
│   ├── hooks/         useVideoFrame.ts  useKeyboardShortcuts.ts  useStageScale.ts
│   └── utils/         time.ts  ids.ts  math.ts
├── shared/            types shared by main + renderer (MediaInfo, ExportBatch, QueueEvent)
├── tests/             unit/  browser/  engine/  e2e/
├── scripts/           make-fixtures.sh
├── plan/              base.md  PLAN.md
├── CLAUDE.md
└── README.md
```

The project root is this folder (`Video Reel Generator/`). The app isn't nested in a subfolder.

---

## 15. Rules for Claude (`CLAUDE.md`)

```
- Implement only the phase requested; do not start future phases.
- UI code touches files, dialogs, and ffmpeg ONLY through the Platform interface.
- All geometry is in 1080×1920 design pixels. computeLayout() is the only place output-size rects are computed.
- overlayRenderer is the only code that draws layers; preview and export both use it.
- Splits are integer frame numbers. Never store split times as float seconds.
- buildFfmpegArgs() builds args as an array, is pure, and is snapshot tested. Never use shell strings.
- Export color path: all RGB inputs are converted with bt709/tv explicitly; output is tagged bt709.
- playbackStore is never undoable; editorStore always is; drags use transactions.
- Renderer process never gets Node access; IPC payloads are zod-validated in main.
- Don't rewrite working code unnecessarily. After each phase: list changes + how to test.
```

---

## 16. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Preview ≠ export (geometry) | High | One `computeLayout`, one renderer, the test-frame tool, and browser-mode tests |
| Color shift | High | Explicit BT.709 conversion and tagging, color-bars test, spike in Phase 2 |
| Off-by-one frame at boundaries | High | Frame-number splits, exact trim, burned-frame fixture test, spike in Phase 2 |
| Bottom text hidden by the Reels UI | High | Safe area on by default, warnings, "Shift up" video preset |
| Fonts not ready at rasterization | Medium | `ensureFonts` gate, bundled fonts only, rasterization on the main thread |
| Source can't play in Chromium (HEVC, ProRes) | Medium | Preview proxy; the export reads the original |
| VFR sources | Medium | Detect, warn, CFR export, proxy option |
| HDR (bt2020) sources look washed out | Low | Warn in v1. Tone mapping is v2. |
| Long exports | Low | Main-process queue, ETA, optional hardware encoders |
| Reels UI safe-area values change | Low | The insets are editable data, not constants |

---

## 17. Out of scope for v1

From base.md: AI captions, auto-subtitles, transitions, filters, audio editing, multiple video tracks,
keyframes, cloud, Facebook API, auth, database. Also out: per-part different designs (tokens cover the
common case), HDR tone mapping, and batch processing of multiple source videos.

**Good v2 candidates:** blurred-video background, burned-in .srt subtitles, a waveform on the timeline,
scene-change split suggestions (`select='gt(scene,0.4)'`), multi-project batch export, and hardware
encode as the default.
