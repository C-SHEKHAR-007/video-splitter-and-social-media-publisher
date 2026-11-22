import { z } from 'zod'
import type { TextLayer } from '@/models/layer'

/*
 * Text styles, the pure part (PLAN rev 22): what a look is, the built-ins, and how a look made on one
 * canvas applies to another (sizes scale with the canvas height). Saving and listing: textStyles.ts.
 */

const STYLE_KEYS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'color',
  'align',
  'verticalAlign',
  'lineHeight',
  'letterSpacing',
  'stroke',
  'shadow',
  'box',
] as const
export type TextLook = Pick<TextLayer, (typeof STYLE_KEYS)[number]>

export interface TextStyle {
  id: string
  name: string
  builtIn?: boolean
  /** The canvas height the sizes belong to. */
  canvasHeight: number
  look: TextLook
}

export const LookSchema = z.object({
  fontFamily: z.string().max(100),
  fontSize: z.number().positive().max(2000),
  fontWeight: z.union([
    z.literal(400),
    z.literal(500),
    z.literal(600),
    z.literal(700),
    z.literal(800),
    z.literal(900),
  ]),
  italic: z.boolean(),
  color: z.string().max(20),
  align: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']),
  lineHeight: z.number().positive().max(10),
  letterSpacing: z.number().min(-1000).max(5000),
  stroke: z.object({ color: z.string().max(20), width: z.number().min(0).max(5000) }).optional(),
  shadow: z
    .object({
      color: z.string().max(20),
      blur: z.number().min(0).max(5000),
      offsetX: z.number().min(-20000).max(20000),
      offsetY: z.number().min(-20000).max(20000),
    })
    .optional(),
  box: z
    .object({
      color: z.string().max(20),
      padding: z.number().min(0).max(5000),
      radius: z.number().min(0).max(5000),
    })
    .optional(),
})
/** One saved style (checked one by one: a bad entry never takes the others with it). */
export const StyleSchema = z.object({
  id: z.string().max(64),
  name: z.string().min(1).max(60),
  canvasHeight: z.number().positive().max(20000),
  look: LookSchema,
})
export const MAX_SAVED_STYLES = 200

const base: Omit<TextLook, 'fontSize' | 'color'> = {
  fontFamily: 'Poppins',
  fontWeight: 800,
  italic: false,
  align: 'center',
  verticalAlign: 'middle',
  lineHeight: 1.15,
  letterSpacing: 0,
}

export const BUILT_IN_STYLES: TextStyle[] = [
  {
    id: 'builtin-caption',
    name: 'Caption',
    builtIn: true,
    canvasHeight: 1920,
    look: { ...base, fontSize: 64, color: '#FFFFFF', stroke: { color: '#000000', width: 6 } },
  },
  {
    id: 'builtin-pill',
    name: 'Pill',
    builtIn: true,
    canvasHeight: 1920,
    look: {
      ...base,
      fontSize: 52,
      fontWeight: 700,
      color: '#FFFFFF',
      box: { color: '#7C3AEDE6', padding: 24, radius: 48 },
    },
  },
  {
    id: 'builtin-title',
    name: 'Title',
    builtIn: true,
    canvasHeight: 1920,
    look: {
      ...base,
      fontFamily: 'Anton',
      fontWeight: 400,
      fontSize: 110,
      color: '#FFD43B',
      shadow: { color: '#000000B3', blur: 18, offsetX: 0, offsetY: 6 },
    },
  },
]

/** The look of a text layer. */
export function lookOf(layer: TextLayer): TextLook {
  const look = Object.fromEntries(STYLE_KEYS.map((k) => [k, structuredClone(layer[k])])) as TextLook
  // Keys that are off stay off when applied.
  for (const k of ['stroke', 'shadow', 'box'] as const) if (!layer[k]) delete look[k]
  return look
}

/** What applying a style to a layer on a canvas of this height changes. */
export function stylePatch(style: TextStyle, canvasHeight: number): Partial<TextLayer> {
  const s = canvasHeight / style.canvasHeight
  const l = style.look
  return {
    ...l,
    fontSize: Math.max(1, Math.round(l.fontSize * s)),
    letterSpacing: l.letterSpacing * s,
    stroke: l.stroke ? { ...l.stroke, width: l.stroke.width * s } : undefined,
    shadow: l.shadow
      ? { ...l.shadow, blur: l.shadow.blur * s, offsetX: l.shadow.offsetX * s, offsetY: l.shadow.offsetY * s }
      : undefined,
    box: l.box ? { ...l.box, padding: l.box.padding * s, radius: l.box.radius * s } : undefined,
  }
}
