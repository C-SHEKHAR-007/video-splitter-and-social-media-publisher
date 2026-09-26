Yes. Since you're going to use **Claude to build it**, I’d structure this as a small product rather than dumping one enormous prompt into Claude and hoping the AI invents a video editor without setting the kitchen on fire.

## Project plan: Local Reel Splitter

### 1. Goal

Build a **local-only video editing application** that lets you:

1. Import a full-length landscape video.
2. Display it inside a **9:16 vertical Reel canvas**.
3. Keep the original landscape video centered.
4. Use the empty top/bottom areas for permanent content.
5. Add:

   * Text
   * PNG/JPG images
   * Logo
   * Background
6. Preview the complete video.
7. Add split points on a timeline.
8. Create multiple parts.
9. Export each part as a separate MP4.
10. Apply the exact same top/bottom design to every exported part.
11. Never upload the video to a server.

---

# 2. Recommended tech stack

Since you're already comfortable with React/Node, don't introduce 14 frameworks just because Claude knows them.

```text
Frontend
├── React
├── TypeScript
├── Vite
├── Tailwind CSS
└── Zustand

Video
├── HTML5 <video>
├── Canvas / DOM overlay for preview
└── FFmpeg for final rendering

Desktop
└── Tauri
```

### Why Tauri?

The application can eventually look like:

```text
Reel Studio
├── Import video
├── Edit
├── Split
└── Export
```

while still running completely on your computer.

You don't need:

```text
Node backend
Express
PostgreSQL
AWS
Azure
Docker
```

for version 1.

Your videos stay local.

---

# 3. Architecture

I'd design it like this:

```text
                    Reel Studio
                         │
             ┌───────────┴───────────┐
             │                       │
          UI Layer              Video Engine
             │                       │
       React + Zustand          HTML5 Video
             │                       │
             │                  Preview Canvas
             │                       │
             └───────────┬───────────┘
                         │
                    Export Engine
                         │
                       FFmpeg
                         │
                  Local MP4 Files
```

---

# 4. Main UI

I would make the application look similar to a simplified CapCut/Premiere interface.

```text
┌─────────────────────────────────────────────────────────────┐
│ Reel Studio                       Open   Save   Export      │
├──────────────┬──────────────────────────────┬───────────────┤
│              │                              │               │
│   Assets     │        9:16 Preview          │   Properties  │
│              │                              │               │
│ + Video      │       ┌──────────────┐       │               │
│ + Image      │       │              │       │ Text          │
│              │       │    VIDEO     │       │               │
│              │       │              │       │ Font          │
│              │       └──────────────┘       │ Size          │
│              │                              │ Position      │
│              │                              │               │
├──────────────┴──────────────────────────────┴───────────────┤
│                                                             │
│ Timeline                                                    │
│                                                             │
│  00:00 ────────●────────────●──────────────●──── 15:42     │
│                 │             │              │              │
│               Part 1        Part 2         Part 3           │
│                                                             │
├─────────────────────────────────────────────────────────────┤
│ ▶ Play   ⏮   ⏭       00:04:31 / 15:42       🔊             │
└─────────────────────────────────────────────────────────────┘
```

---

# 5. Editor canvas

This is the most important part.

Suppose the source is:

```text
1920 × 1080
```

The output canvas is:

```text
1080 × 1920
```

The video should be **contained**, not cropped.

Conceptually:

```text
1080
┌────────────────────┐
│                    │
│    TOP CONTENT     │
│                    │
├────────────────────┤
│                    │
│  ┌──────────────┐  │
│  │              │  │
│  │   16:9       │  │
│  │   VIDEO      │  │
│  │              │  │
│  └──────────────┘  │
│                    │
├────────────────────┤
│                    │
│   BOTTOM CONTENT   │
│                    │
└────────────────────┘
        1920
```

The actual proportions will be calculated dynamically depending on the source video.

---

# 6. Top and bottom layers

Don't hard-code these as simply "top text" and "bottom text".

Make them **layers**.

For example:

```text
Canvas
│
├── Top Layer
│   ├── Text
│   └── Image
│
├── Video Layer
│
└── Bottom Layer
    ├── Text
    └── Image
```

This gives you much more flexibility later.

Example:

```text
TOP

🔥 NEW EPISODE
Drama Name

BOTTOM

Follow ❤️
Part 1/10
[Logo]
```

---

# 7. Properties panel

Click an element and edit it.

### Text

```text
Text
────────────────
Episode 12

Font
────────────────
Inter

Size
────────────────
42

Weight
────────────────
Bold

Alignment
────────────────
Center

Position
────────────────
X: 540
Y: 150

Color
────────────────
White

Background
────────────────
None
```

### Image

```text
Image
────────────────
logo.png

Width
────────────────
240

Height
────────────────
Auto

X
────────────────
420

Y
────────────────
120

Opacity
────────────────
100%
```

---

# 8. Timeline

Don't try to build Premiere Pro.

Version 1 only needs:

```text
00:00 ─────────────────────────── 15:32
        │          │        │
        ▼          ▼        ▼
       Split      Split    Split
```

Features:

* Playhead
* Play/pause
* Current timestamp
* Duration
* Add split
* Remove split
* Drag split
* Click timeline to seek

---

# 9. Part management

Once you add:

```text
02:30
05:15
08:42
```

the application automatically creates:

```text
Part 1
00:00 → 02:30

Part 2
02:30 → 05:15

Part 3
05:15 → 08:42

Part 4
08:42 → End
```

Show these visually:

```text
┌──────────────┐
│ Part 1       │
│ 00:00-02:30  │
│ 2m 30s       │
└──────────────┘

┌──────────────┐
│ Part 2       │
│ 02:30-05:15  │
│ 2m 45s       │
└──────────────┘
```

---

# 10. Export system

This is where FFmpeg comes in.

For every part:

```text
Source video
      +
9:16 canvas
      +
Top layers
      +
Bottom layers
      ↓
   FFmpeg
      ↓
part_01.mp4
```

Example:

```text
exports/
├── drama_part_01.mp4
├── drama_part_02.mp4
├── drama_part_03.mp4
└── drama_part_04.mp4
```

### Important

Don't render the entire video first and then cut it.

Instead:

```text
Source
 │
 ├── Part 1 → render
 ├── Part 2 → render
 ├── Part 3 → render
 └── Part 4 → render
```

That avoids unnecessarily creating a huge intermediate file.

---

# 11. Export settings

Give the user an export panel:

```text
Export
────────────────────────

Resolution
○ 1080 × 1920
○ 720 × 1280

FPS
○ Original
○ 30
○ 60

Quality
○ Fast
● Balanced
○ High

Format
MP4

Codec
H.264

Audio
✓ Include audio

Filename
[video_name]_part_{n}

────────────────────────

[ Export All ]
```

For Facebook Reels, I'd make:

```text
1080 × 1920
H.264
AAC
30 FPS / source FPS
MP4
```

the default.

---

# 12. Project saving

This is worth implementing early.

You should be able to save:

```text
my-drama-project.json
```

containing:

```json
{
  "sourceVideo": "...",
  "canvas": {
    "width": 1080,
    "height": 1920
  },
  "layers": [],
  "splitPoints": [],
  "exportSettings": {}
}
```

The actual video doesn't need to be copied into the project.

So later:

```text
Open Project
    ↓
Load JSON
    ↓
Select source video
    ↓
Everything restored
```

---

# 13. Templates

This is where your application becomes much more useful.

Create:

```text
Templates

┌─────────────┐
│ Drama       │
│             │
│ TOP TEXT    │
│             │
│    VIDEO    │
│             │
│ BOTTOM      │
└─────────────┘

┌─────────────┐
│ Comedy      │
│             │
│ TOP TEXT    │
│             │
│    VIDEO    │
│             │
│ LOGO        │
└─────────────┘
```

Template contains:

```text
Canvas
+
Layers
+
Text styles
+
Positions
+
Images
```

Then your workflow becomes:

```text
Open Video
     ↓
Select Template
     ↓
Adjust text
     ↓
Add split points
     ↓
Export All
```

---

# 14. Folder structure

Ask Claude to maintain a clean architecture:

```text
reel-studio/
│
├── src/
│   ├── components/
│   │   ├── VideoCanvas/
│   │   ├── Timeline/
│   │   ├── PropertiesPanel/
│   │   ├── AssetPanel/
│   │   ├── ExportPanel/
│   │   └── PartList/
│   │
│   ├── store/
│   │   └── editorStore.ts
│   │
│   ├── models/
│   │   ├── project.ts
│   │   ├── layer.ts
│   │   └── timeline.ts
│   │
│   ├── services/
│   │   ├── ffmpeg/
│   │   ├── video/
│   │   ├── project/
│   │   └── export/
│   │
│   ├── utils/
│   │   ├── time.ts
│   │   ├── aspectRatio.ts
│   │   └── validation.ts
│   │
│   └── App.tsx
│
├── public/
│
├── templates/
│
└── README.md
```

---

# 15. Development phases

Don't give Claude the entire project and ask it to "build everything". That is how you get 4,000 lines of optimistic spaghetti.

### Phase 1

**Editor shell**

* React
* TypeScript
* Tailwind
* Layout
* Sidebar
* Canvas
* Timeline
* Properties panel

No FFmpeg yet.

---

### Phase 2

**Video player**

* Import local video
* Detect metadata
* Play/pause
* Seek
* Current time
* Duration
* 9:16 preview

---

### Phase 3

**Overlay system**

* Text layer
* Image layer
* Move
* Resize
* Edit properties
* Top/bottom positioning

---

### Phase 4

**Timeline**

* Playhead
* Split markers
* Add/remove split
* Part calculation
* Part list

---

### Phase 5

**FFmpeg**

Integrate FFmpeg.

Implement:

```text
Source
 ↓
Crop/scale/position
 ↓
Canvas
 ↓
Text/image overlays
 ↓
Audio
 ↓
MP4
```

---

### Phase 6

**Export manager**

```text
Part 1 ████████████ Done

Part 2 ███████░░░░░ Rendering

Part 3 ░░░░░░░░░░░░ Waiting
```

Add:

* Progress
* Cancel
* Errors
* Export folder
* Filename handling

---

### Phase 7

**Templates + projects**

* Save project
* Load project
* Save template
* Load template

---

### Phase 8

**Tauri desktop packaging**

Finally:

```text
ReelStudio.AppImage
```

for your Ubuntu machine.

And later Windows if you want it.

---

# 16. Very important technical decision

I'd actually build the **first MVP as a browser app**.

Run:

```bash
npm run dev
```

and use it locally.

Once the editor works:

```text
React app
   ↓
Tauri
   ↓
Desktop application
```

This avoids debugging:

```text
React
+
Tauri
+
FFmpeg
+
OS permissions
```

all at once.

Humanity has suffered enough from configuration files.

---

# 17. What NOT to build initially

Don't add these yet:

❌ AI caption generation
❌ Auto subtitles
❌ Transitions
❌ Filters
❌ Audio editing
❌ Multiple video tracks
❌ Keyframes
❌ Cloud storage
❌ Facebook API
❌ Login/authentication
❌ Database
❌ Backend

Your first target is simply:

```text
FULL VIDEO
     ↓
9:16 REEL FORMAT
     ↓
TOP + BOTTOM CONTENT
     ↓
SPLIT
     ↓
EXPORT PARTS
```

If that works reliably, you have the core product.

---

# 18. How I would work with Claude

Use **one master specification**, then give Claude one phase at a time.

Your initial Claude prompt should establish the architecture and rules, then subsequent prompts should say:

```text
Implement Phase 1 only.
Do not implement future phases.
Keep the existing architecture.
Do not rewrite working code unnecessarily.
After implementation, explain what changed and how to test it.
```

That will produce much better results than:

> "Build me a video editor."

Which is basically asking an AI intern to recreate Adobe Premiere before lunch.

### Recommended build sequence

```text
Day 1
├── Project setup
├── UI shell
└── Video preview

Day 2
├── 9:16 canvas
├── Text layers
└── Image layers

Day 3
├── Timeline
├── Playhead
└── Splitting

Day 4
├── FFmpeg
├── Rendering
└── Export

Day 5
├── Templates
├── Project save/load
└── Polish
```

For your particular use case, **the MVP is very achievable**. The clever part isn't the UI. It's getting the **preview coordinate system and FFmpeg export coordinate system to use the exact same layout**, so what you see is what you get. That should be treated as a core architectural requirement from day one.
