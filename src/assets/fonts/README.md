# Bundled fonts

`NotoColorEmoji.ttf` is the official Noto Color Emoji (CBDT colour bitmaps), copied from Ubuntu's
`fonts-noto-color-emoji` package. It's licensed under the SIL Open Font License 1.1
(https://github.com/googlefonts/noto-emoji).

We bundle this file instead of `@fontsource/noto-color-emoji`. The fontsource build measures glyphs
but draws **nothing** in Chromium's canvas, which we checked in Electron 44: 0 pixels versus 3,420 for
this file. It's registered as the family `Reel Emoji` so it can't collide with a system font.

All other families come from `@fontsource/*` packages; see `src/render/fontFaces.ts`.
