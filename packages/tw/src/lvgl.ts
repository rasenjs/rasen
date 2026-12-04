/**
 * LVGL bridge — turns a `tw()` style record into LVGL style properties.
 *
 * This is the same shape as `@rasenjs/tw/perry`: `tw()` produces a neutral,
 * flat, camelCase record, and each render target maps that record onto its own
 * native setters. Keeping the mapping here rather than in the LVGL compiler
 * means the class vocabulary is defined once, in `@rasenjs/tw`, and every
 * target reads the same tokens.
 *
 * ```ts
 * import { resolveClasses } from '@rasenjs/tw'
 * import { toLvglProps } from '@rasenjs/tw/lvgl'
 *
 * toLvglProps(resolveClasses('flex flex-col p-4 gap-2'))
 * // → [
 * //     { prop: 'LV_STYLE_LAYOUT', value: 'LV_LAYOUT_FLEX' },
 * //     { prop: 'LV_STYLE_FLEX_FLOW', value: 'LV_FLEX_FLOW_COLUMN' },
 * //     { prop: 'LV_STYLE_PAD_TOP', value: '16' },
 * //     ...
 * //   ]
 * ```
 *
 * **Why the output is strings.** The consumer is a code generator emitting a
 * `lv_style_const_prop_t` initializer, so the value has to be the C spelling of
 * the constant (`LV_FLEX_FLOW_COLUMN`), not a number. Emitting numbers would
 * mean duplicating LVGL's enum values here, and they are not stable across
 * versions.
 *
 * **Why percentages use `LV_PCT`.** LVGL 9 encodes a percentage as a tagged
 * coordinate (`LV_COORD_TYPE_SPEC`), not as a negative number — that was the
 * LVGL 8 convention and it silently means "parent size minus N pixels" in 9.
 * Emitting the `LV_PCT(n)` macro keeps the encoding in LVGL's own hands.
 * `LV_SIZE_CONTENT` is a sentinel rather than a length, so it is emitted by
 * name.
 */
import type { TwStyle } from './types'
import { parseColor } from './color'

/** One LVGL style property, ready to be written into a C initializer. */
export interface LvglStyleProp {
  /** The `LV_STYLE_*` constant. */
  prop: string
  /** The value as a C expression. */
  value: string
  /** How the value is written: `.num`, `.color`, or `.ptr`. */
  kind: 'num' | 'color' | 'ptr'
}

/** LVGL flex flow constants, keyed by the CSS `flex-direction` + wrap. */
const FLOW: Record<string, string> = {
  row: 'LV_FLEX_FLOW_ROW',
  column: 'LV_FLEX_FLOW_COLUMN',
  'row-reverse': 'LV_FLEX_FLOW_ROW_REVERSE',
  'column-reverse': 'LV_FLEX_FLOW_COLUMN_REVERSE',
}

/** LVGL flex alignment constants, keyed by the CSS value. */
const ALIGN: Record<string, string> = {
  'flex-start': 'LV_FLEX_ALIGN_START',
  'flex-end': 'LV_FLEX_ALIGN_END',
  center: 'LV_FLEX_ALIGN_CENTER',
  'space-between': 'LV_FLEX_ALIGN_SPACE_BETWEEN',
  'space-around': 'LV_FLEX_ALIGN_SPACE_AROUND',
  'space-evenly': 'LV_FLEX_ALIGN_SPACE_EVENLY',
  start: 'LV_FLEX_ALIGN_START',
  end: 'LV_FLEX_ALIGN_END',
}

/** LVGL text alignment constants. */
const TEXT_ALIGN: Record<string, string> = {
  left: 'LV_TEXT_ALIGN_LEFT',
  center: 'LV_TEXT_ALIGN_CENTER',
  right: 'LV_TEXT_ALIGN_RIGHT',
}

/**
 * A length as a C expression.
 *
 * A number is pixels. A percentage string (`'100%'`) becomes the negative
 * coordinate LVGL uses for percentages. `'auto'` and `'100vw'`/`'100vh'` have
 * no LVGL equivalent and are dropped — the caller reports them.
 */
function lengthC(value: number | string): string | null {
  if (typeof value === 'number') return String(Math.round(value))
  const s = value.trim()
  const pct = /^(-?\d+(?:\.\d+)?)%$/.exec(s)
  if (pct) return `LV_PCT(${Math.round(Number(pct[1]))})`
  if (s === 'auto') return 'LV_SIZE_CONTENT'
  return null
}

/** A CSS color string as an `lv_color_t` initializer, or null. */
function colorC(value: string): string | null {
  const rgba = parseColor(value)
  if (!rgba) return null
  // `parseColor` normalizes channels to 0..1; LVGL's `lv_color_t` takes 8-bit
  // channels, and alpha is a separate property (`LV_STYLE_BG_OPA`).
  const ch = (v: number): number => Math.round(v * 255)
  return `{ .red = ${ch(rgba.r)}, .green = ${ch(rgba.g)}, .blue = ${ch(rgba.b)} }`
}

/** A CSS color string's alpha as an `lv_opa_t` (0..255), or null. */
function alphaOf(value: string): number | null {
  const rgba = parseColor(value)
  if (!rgba) return null
  return Math.round(rgba.a * 255)
}

/**
 * Map a `tw()` record onto LVGL style properties.
 *
 * Properties with no LVGL equivalent are skipped rather than approximated: a
 * silently wrong layout is worse than a missing one, and the caller can report
 * the gap. The order follows the record's key order, which `resolveClasses`
 * produces in class order — later classes win, as in CSS.
 */
export function toLvglProps(style: TwStyle): LvglStyleProp[] {
  const out: LvglStyleProp[] = []
  const num = (prop: string, value: number | undefined): void => {
    if (value === undefined) return
    out.push({ prop, value: String(Math.round(value)), kind: 'num' })
  }
  const len = (prop: string, value: number | string | undefined): void => {
    if (value === undefined) return
    const c = lengthC(value)
    if (c !== null) out.push({ prop, value: c, kind: 'num' })
  }
  const color = (prop: string, value: string | undefined): void => {
    if (value === undefined) return
    const c = colorC(value)
    if (c !== null) out.push({ prop, value: c, kind: 'color' })
  }

  // ── display & flex ───────────────────────────────────────────────────
  if (style.display === 'flex') {
    out.push({ prop: 'LV_STYLE_LAYOUT', value: 'LV_LAYOUT_FLEX', kind: 'num' })
  }
  if (style.flexDirection) {
    const flow = FLOW[style.flexDirection]
    if (flow) out.push({ prop: 'LV_STYLE_FLEX_FLOW', value: flow, kind: 'num' })
  }
  if (style.justifyContent) {
    const a = ALIGN[style.justifyContent]
    if (a) out.push({ prop: 'LV_STYLE_FLEX_MAIN_PLACE', value: a, kind: 'num' })
  }
  if (style.alignItems) {
    const a = ALIGN[style.alignItems]
    if (a) out.push({ prop: 'LV_STYLE_FLEX_CROSS_PLACE', value: a, kind: 'num' })
  }

  // ── sizing ───────────────────────────────────────────────────────────
  len('LV_STYLE_WIDTH', style.width)
  len('LV_STYLE_HEIGHT', style.height)
  len('LV_STYLE_MIN_WIDTH', style.minWidth)
  len('LV_STYLE_MIN_HEIGHT', style.minHeight)
  len('LV_STYLE_MAX_WIDTH', style.maxWidth)
  len('LV_STYLE_MAX_HEIGHT', style.maxHeight)

  // ── spacing ──────────────────────────────────────────────────────────
  len('LV_STYLE_PAD_TOP', style.paddingTop)
  len('LV_STYLE_PAD_BOTTOM', style.paddingBottom)
  len('LV_STYLE_PAD_LEFT', style.paddingLeft)
  len('LV_STYLE_PAD_RIGHT', style.paddingRight)
  // `gap` is the shorthand; `gapX`/`gapY` override one axis.
  len('LV_STYLE_PAD_ROW', style.gap)
  len('LV_STYLE_PAD_COLUMN', style.gap)
  len('LV_STYLE_PAD_ROW', style.gapY)
  len('LV_STYLE_PAD_COLUMN', style.gapX)
  len('LV_STYLE_MARGIN_TOP', style.marginTop)
  len('LV_STYLE_MARGIN_BOTTOM', style.marginBottom)
  len('LV_STYLE_MARGIN_LEFT', style.marginLeft)
  len('LV_STYLE_MARGIN_RIGHT', style.marginRight)

  // ── background ───────────────────────────────────────────────────────
  color('LV_STYLE_BG_COLOR', style.backgroundColor)
  if (style.backgroundColor !== undefined) {
    const a = alphaOf(style.backgroundColor)
    if (a !== null) out.push({ prop: 'LV_STYLE_BG_OPA', value: String(a), kind: 'num' })
  }
  num('LV_STYLE_RADIUS', style.borderRadius)

  // ── border ───────────────────────────────────────────────────────────
  num('LV_STYLE_BORDER_WIDTH', style.borderWidth)
  color('LV_STYLE_BORDER_COLOR', style.borderColor)

  // ── text ─────────────────────────────────────────────────────────────
  color('LV_STYLE_TEXT_COLOR', style.color)
  if (style.fontSize !== undefined) {
    // The font symbol only exists when the build enabled it, so the property
    // is emitted by name and guarded at the C level.
    out.push({
      prop: 'LV_STYLE_TEXT_FONT',
      value: `&lv_font_montserrat_${Math.round(style.fontSize)}`,
      kind: 'ptr',
    })
  }
  if (style.textAlign) {
    const a = TEXT_ALIGN[style.textAlign]
    if (a) out.push({ prop: 'LV_STYLE_TEXT_ALIGN', value: a, kind: 'num' })
  }

  return out
}

/**
 * The font size a record asks for, if any.
 *
 * Exposed separately because the C emitter has to guard the font symbol with
 * `#if LV_FONT_MONTSERRAT_NN` — a font the build did not enable has no symbol,
 * and referencing it would fail to link.
 */
export function fontSizeOf(style: TwStyle): number | null {
  return style.fontSize === undefined ? null : Math.round(style.fontSize)
}
