import { createTextLayer } from '@/models/layerFactory'
import { DEFAULT_SAFE_AREA } from '@/models/project'
import type { Template } from '@/models/template'

// Built-in designs. Positions are relative to their zone and chosen so every layer stays inside the
// default safe area for 16:9 *and* 4:3 sources (4:3 leaves only ~135 px of bottom zone above the Reels UI).

const t = (id: string, patch: Parameters<typeof createTextLayer>[2]) => ({
  ...createTextLayer({ width: 1080, height: 1920 }, null, patch),
  id,
})

const base = {
  format: 'reel-studio-template' as const,
  schemaVersion: 2 as const,
  builtIn: true,
  videoFrame: null, // fit the video into the canvas
  assets: {},
}

// Built-ins are 9:16 Reel designs with the safe-area guide on.
const reel = { width: 1080, height: 1920, preset: '9:16' as const, safeAreaEnabled: true }

export const BUILT_IN_TEMPLATES: Template[] = [
  {
    ...base,
    id: 'builtin-drama',
    name: 'Drama',
    canvas: {
      ...reel,
      background: { type: 'gradient', from: '#3B0A14', to: '#0A0A0F', angle: 180 },
      safeArea: { ...DEFAULT_SAFE_AREA },
    },
    layers: [
      t('drama-tag', {
        name: 'Tag',
        text: '🔥 NEW EPISODE',
        anchor: 'top-zone',
        x: 260,
        y: 190,
        width: 560,
        height: 110,
        fontFamily: 'Poppins',
        fontWeight: 800,
        fontSize: 52,
        box: { color: '#E11D48', padding: 18, radius: 40 },
      }),
      t('drama-title', {
        name: 'Title',
        text: '{name}',
        anchor: 'top-zone',
        x: 160,
        y: 320,
        width: 760,
        height: 170,
        fontFamily: 'Montserrat',
        fontWeight: 800,
        fontSize: 76,
        shadow: { color: '#000000B3', blur: 18, offsetX: 0, offsetY: 6 },
      }),
      t('drama-part', {
        name: 'Part',
        text: 'Part {part}/{total}',
        anchor: 'bottom-zone',
        x: 310,
        y: 20,
        width: 460,
        height: 100,
        fontFamily: 'Poppins',
        fontWeight: 700,
        fontSize: 50,
        box: { color: '#FFFFFF26', padding: 16, radius: 30 },
      }),
    ],
  },
  {
    ...base,
    id: 'builtin-comedy',
    name: 'Comedy',
    canvas: {
      ...reel,
      background: { type: 'color', color: '#FFD60A' },
      safeArea: { ...DEFAULT_SAFE_AREA },
    },
    layers: [
      t('comedy-title', {
        name: 'Title',
        text: '😂 {name}',
        anchor: 'top-zone',
        x: 160,
        y: 200,
        width: 760,
        height: 240,
        fontFamily: 'Anton',
        fontWeight: 400,
        fontSize: 96,
        color: '#111111',
      }),
      t('comedy-part', {
        name: 'Part',
        text: 'Part {part} of {total}',
        anchor: 'bottom-zone',
        x: 160,
        y: 20,
        width: 760,
        height: 90,
        fontFamily: 'Poppins',
        fontWeight: 700,
        fontSize: 52,
        color: '#111111',
      }),
    ],
  },
  {
    ...base,
    id: 'builtin-minimal',
    name: 'Minimal',
    canvas: {
      ...reel,
      background: { type: 'color', color: '#000000' },
      safeArea: { ...DEFAULT_SAFE_AREA },
    },
    layers: [
      t('minimal-caption', {
        name: 'Caption',
        text: '{name} · {part}/{total}',
        anchor: 'bottom-zone',
        x: 160,
        y: 24,
        width: 760,
        height: 70,
        fontFamily: 'Inter',
        fontWeight: 500,
        fontSize: 40,
        color: '#FFFFFFCC',
      }),
    ],
  },
]
