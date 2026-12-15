/**
 * @file canvas.ts
 * @brief A Canvas 2D surface on the device, for `@rasenjs/canvas-2d`.
 *
 * `@rasenjs/canvas-2d` is written against `CanvasRenderingContext2D`: it calls
 * `fillRect`, `beginPath`, `arc`, `fill`, `save`, `translate` and so on, and it
 * never touches the DOM. That is what makes it portable — the only thing a host
 * has to supply is an object with those methods.
 *
 * On the device that object is this file. Each method is a `declare function`
 * into `rasen_canvas.cpp`, which owns the affine stack and rasterizes through
 * LovyanGFX. So the same `rect({ x, y, width, height })` component draws on a
 * browser canvas and on a 240x320 panel, unchanged.
 *
 * ## Why every member is declared, even the unused ones
 *
 * An object's fields are fixed slots addressed by index, and this context
 * travels as two types: `createContext` builds it, `createRoot` stores it as a
 * `Context2D`, and the renderer reads it through that alias. A member that the
 * renderer's declaration lists but this one omits does not become "undefined" —
 * the slot simply is not there, and the write that sets it lands on whatever
 * the next block's header happens to be. That is not a theoretical hazard:
 * `miterLimit` is member 42 in `Context2D` and was absent here, so
 * `applyLineStyleProps` wrote 5 words past the end of a 37-slot object and
 * cleared the header of the following heap block, which broke the heap chain
 * and made the next `ff$arrLen` fault.
 *
 * So the two declarations must be the same length in the same order, always.
 * Members the surface cannot implement are declared and filled with inert
 * stubs — a no-op for a method, a default for a field — because a stub that is
 * never called costs nothing, while a missing slot corrupts memory.
 *
 * A structural annotation is not the same type as a named one, either. The
 * compiler types `{ width: number; height: number }` as `any`, so the object
 * reached through that annotation answers only to keyed lookups, while
 * `Context2D.canvas` is `CanvasSurface` and the renderer reads it as a field at
 * a fixed offset. Declaring the field structurally made `canvas.width` return a
 * heap key instead of 240 — which `clearRect` then used as a width. Any type
 * that crosses this boundary has to be imported, never re-spelled.
 *
 * ## Why the surface is a number
 *
 * FireflyTS has no way to give a number a method, and a class instance would be
 * a heap object the collector has to trace. The C side keeps the surface in its
 * own allocation and hands back an opaque handle, which is the same shape as
 * every other binding in this package.
 */

import type { CanvasSurface } from '@rasenjs/canvas-2d/src/types-core'

// ─── FFI to the C surface ──────────────────────────────────────────────────



declare function rasen_canvas_create(w: number, h: number): number
declare function rasen_canvas_band(c: number, index: number): void
declare function rasen_canvas_band_count(c: number): number
declare function rasen_canvas_widget(c: number): number
declare function rasen_canvas_reparent_all(c: number, parent: number): void
declare function rasen_canvas_flush(c: number): void
declare function rasen_canvas_schedule(cb: () => void): void
declare function rasen_canvas_save(c: number): void
declare function rasen_canvas_restore(c: number): void
declare function rasen_canvas_reset_transform(c: number): void
declare function rasen_canvas_translate(c: number, x: number, y: number): void
declare function rasen_canvas_scale(c: number, sx: number, sy: number): void
declare function rasen_canvas_rotate(c: number, radians: number): void
declare function rasen_canvas_transform(
  c: number,
  a: number,
  b: number,
  cc: number,
  d: number,
  e: number,
  f: number
): void
declare function rasen_canvas_set_transform(
  c: number,
  a: number,
  b: number,
  cc: number,
  d: number,
  e: number,
  f: number
): void
declare function rasen_canvas_set_alpha(c: number, alpha: number): void
declare function rasen_canvas_set_fill(c: number, rgb: number): void
declare function rasen_canvas_set_stroke(c: number, rgb: number): void
declare function rasen_canvas_set_line_width(c: number, w: number): void
declare function rasen_canvas_set_font_size(c: number, px: number): void
declare function rasen_canvas_set_text_align(c: number, align: number): void
declare function rasen_canvas_set_text_baseline(c: number, baseline: number): void
declare function rasen_canvas_begin_path(c: number): void
declare function rasen_canvas_close_path(c: number): void
declare function rasen_canvas_move_to(c: number, x: number, y: number): void
declare function rasen_canvas_line_to(c: number, x: number, y: number): void
declare function rasen_canvas_quadratic_to(
  c: number,
  cx: number,
  cy: number,
  x: number,
  y: number
): void
declare function rasen_canvas_bezier_to(
  c: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x: number,
  y: number
): void
declare function rasen_canvas_arc(
  c: number,
  x: number,
  y: number,
  r: number,
  a0: number,
  a1: number,
  ccw: boolean
): void
declare function rasen_canvas_rect(c: number, x: number, y: number, w: number, h: number): void
declare function rasen_canvas_fill(c: number): void
declare function rasen_canvas_stroke(c: number): void
declare function rasen_canvas_clear(c: number): void
declare function rasen_canvas_fill_rect(c: number, x: number, y: number, w: number, h: number): void
declare function rasen_canvas_stroke_rect(c: number, x: number, y: number, w: number, h: number): void
declare function rasen_canvas_now_us(): number
declare function rasen_canvas_draw_frame(
  c: number,
  asset: number,
  frame: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void
declare function rasen_canvas_probe_rect(
  c: number,
  x: number,
  y: number,
  w: number,
  h: number
): number
/**
 * Microseconds since boot.
 *
 * Exported as a wrapper rather than declared in both modules: FireflyTS treats
 * `declare function` as a program-wide extern definition, so a second
 * declaration in `canvas-host.ts` was a duplicate symbol.
 */
export function canvasNowUs(): number {
  return rasen_canvas_now_us()
}

/** Non-transparent pixels in a canvas rectangle. Read-back for probes. */
export function canvasProbeRect(
  handle: number,
  x: number,
  y: number,
  w: number,
  h: number
): number {
  return rasen_canvas_probe_rect(handle, x, y, w, h)
}

declare function rasen_canvas_fill_circle(c: number, x: number, y: number, r: number): void
declare function rasen_canvas_stroke_circle(c: number, x: number, y: number, r: number): void
declare function rasen_canvas_fill_text(c: number, text: string, x: number, y: number): void
declare function rasen_canvas_measure_text(c: number, text: string, w: number, h: number): void

// ─── Colour parsing ────────────────────────────────────────────────────────

/**
 * Parse a CSS colour into 0xRRGGBB.
 *
 * The components pass `fillStyle` as a string, exactly as they would to a
 * browser. Only the forms a UI actually uses are accepted: `#rgb`, `#rrggbb`,
 * and the handful of names that appear in the examples. Anything else returns
 * white, which is visible — a silently black shape is much harder to notice
 * than a wrong-coloured one.
 */
/**
 * Last `fillStyle` string and the colour it parsed to.
 *
 * A game sets `fillStyle` once per shape and draws many shapes, so the same
 * string is re-parsed on every call — and `parseColor` walks the string one
 * `charCodeAt` at a time, which on this target is the single most expensive
 * thing in a `fillRect`. Comparing by identity first turns the common case into
 * a pointer check.
 */
let lastFillCss: string = ''
let lastFillRgb: number = 0xffffff

export function parseFillColor(css: string): number {
  if (css === lastFillCss) return lastFillRgb
  lastFillCss = css
  lastFillRgb = parseColor(css)
  return lastFillRgb
}

export function parseColor(css: string): number {
  if (css.length === 0) return 0xffffff
  if (css.charCodeAt(0) === 35 /* '#' */) {
    if (css.length === 4) {
      // #rgb → #rrggbb
      const r = hexDigit(css.charCodeAt(1))
      const g = hexDigit(css.charCodeAt(2))
      const b = hexDigit(css.charCodeAt(3))
      return (r * 17) * 65536 + (g * 17) * 256 + b * 17
    }
    if (css.length === 7) {
      const r = hexDigit(css.charCodeAt(1)) * 16 + hexDigit(css.charCodeAt(2))
      const g = hexDigit(css.charCodeAt(3)) * 16 + hexDigit(css.charCodeAt(4))
      const b = hexDigit(css.charCodeAt(5)) * 16 + hexDigit(css.charCodeAt(6))
      return r * 65536 + g * 256 + b
    }
    return 0xffffff
  }
  // Named colours. A lookup table would be 150 entries of .rodata for names no
  // UI on this screen uses; these are the ones the examples do.
  if (css === 'white') return 0xffffff
  if (css === 'black') return 0x000000
  if (css === 'red') return 0xff0000
  if (css === 'green') return 0x00ff00
  if (css === 'blue') return 0x0000ff
  if (css === 'yellow') return 0xffff00
  if (css === 'orange') return 0xffa500
  if (css === 'gray' || css === 'grey') return 0x808080
  if (css === 'transparent') return 0x000000
  return 0xffffff
}

function hexDigit(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 97 && code <= 102) return code - 87
  if (code >= 65 && code <= 70) return code - 55
  return 0
}

// ─── The context ───────────────────────────────────────────────────────────

/**
 * A `CanvasRenderingContext2D` backed by the device surface.
 *
 * The shape is the DOM's, so `@rasenjs/canvas-2d` cannot tell the difference.
 * The state properties (`fillStyle`, `lineWidth`, …) are plain fields that the
 * methods read: the C side has no getters, and a property write is cheaper than
 * a call.
 */
/**
 * A context over a device surface.
 *
 * The fields are spelled out rather than inherited: FireflyTS does not resolve
 * an inherited interface member, so `extends Context2D` would hide every method.
 */
export interface DeviceContext2D {
  // The member order has to match `Context2D` in @rasenjs/canvas-2d, member for
  // member, data and methods alike.
  //
  // A field or a method is a fixed slot, and the same object travels as both
  // types: `createContext` builds it, `createRoot` stores it as a `Context2D`,
  // and the renderer calls `ctx.setTransform(...)` through that alias. Slots are
  // read by index, so any member that sits at a different position in the two
  // declarations is read as its neighbour — `setTransform` landed on `lineWidth`
  // and the call jumped into a number.
  //
  // `handle` is the one member `Context2D` does not have; it goes last.
  readonly canvas: CanvasSurface

  // State
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  resetTransform(): void
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void
  translate(x: number, y: number): void
  scale(sx: number, sy: number): void
  rotate(radians: number): void

  // Style
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  lineCap: string
  lineJoin: string
  globalAlpha: number
  globalCompositeOperation: string
  font: string
  textAlign: string
  textBaseline: string

  // Paths
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void
  /**
   * Angles are **radians**, as in the browser API.
   *
   * The surface takes i32 milliradians — a float parameter would land in the
   * FP argument registers the AOT caller does not fill — so the binding scales
   * by 1000 on the way in. Callers write the browser form, `0` to `Math.PI * 2`.
   */
  arc(x: number, y: number, r: number, a0: number, a1: number, counterclockwise?: boolean): void
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    a0: number,
    a1: number,
    counterclockwise?: boolean
  ): void
  rect(x: number, y: number, w: number, h: number): void
  clip(): void

  // Drawing
  fill(): void
  stroke(): void
  fillRect(x: number, y: number, w: number, h: number): void
  strokeRect(x: number, y: number, w: number, h: number): void
  clearRect(x: number, y: number, w: number, h: number): void
  fillText(text: string, x: number, y: number, maxWidth?: number): void
  strokeText(text: string, x: number, y: number, maxWidth?: number): void
  measureText(text: string): { width: number; height: number }
  drawImage(image: any, dx: number, dy: number, dw?: number, dh?: number): void
  getImageData(sx: number, sy: number, sw: number, sh: number): any
  putImageData(imageData: any, dx: number, dy: number): void

  // Members `Context2D` carries that this surface has no way to honour. The
  // slots exist so the layout matches; nothing writes through them.
  lineDashOffset: number
  miterLimit: number
  shadowBlur: number
  shadowColor: string
  shadowOffsetX: number
  shadowOffsetY: number
  direction: string
  filter: string
  imageSmoothingEnabled: number
  imageSmoothingQuality: string
  letterSpacing: string
  wordSpacing: string
  fontKerning: string
  fontStretch: string
  fontVariantCaps: string
  textRendering: string
  getLineDash(): number[]
  setLineDash(segments: number[]): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): any
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): any
  createConicGradient(startAngle: number, x: number, y: number): any
  createPattern(image: any, repetition: string): any
  isPointInPath(x: number, y: number): number
  isPointInStroke(x: number, y: number): number
  drawFocusIfNeeded(element: any): void
  roundRect(x: number, y: number, w: number, h: number, radii?: any): void
  reset(): void
  getTransform(): any

  // The surface handle. `Context2D` has no equivalent, so it is last: every
  // shared member keeps the position the renderer reads it at.
  readonly handle: number
}

/**
 * Create a context over a surface handle.
 *
 * A factory, not a class: FireflyTS has no `this`, so a method cannot be
 * compiled. The state lives in the closure, which is the same shape every other
 * binding in this package uses.
 *
 * The state properties (`fillStyle`, `lineWidth`, …) are plain fields the
 * methods read. The C side has no getters, and a property write is cheaper than
 * a call.
 */
/**
 * The context being built. Module-level: FireflyTS cannot capture a local.
 *
 * Typed, not `any`: an `any` field read goes through the dictionary path, while
 * the object literal above is a fixed-layout object. The two disagree, and the
 * read lands on the dict's key array — `textAlign` came back as the bytes of
 * `"left"` interpreted as a pointer.
 */
export let currentContext: DeviceContext2D = null as unknown as DeviceContext2D

export function createContext(handle: number, width: number, height: number): DeviceContext2D {
  // The keys are in `DeviceContext2D`'s declaration order, which is also
  // `Context2D`'s. A literal that lists them in another order still lays them
  // out by declaration index, but keeping the two visibly parallel makes the
  // next member added to one of them harder to put in the wrong place.
  const ctx: DeviceContext2D = {
    canvas: { width: width, height: height },

    save: () => rasen_canvas_save(handle),
    restore: () => rasen_canvas_restore(handle),
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) =>
      rasen_canvas_set_transform(handle, a, b, c, d, e, f),
    resetTransform: () => rasen_canvas_reset_transform(handle),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) =>
      rasen_canvas_transform(handle, a, b, c, d, e, f),
    translate: (x: number, y: number) => rasen_canvas_translate(handle, x, y),
    scale: (sx: number, sy: number) => rasen_canvas_scale(handle, sx, sy),
    rotate: (radians: number) => rasen_canvas_rotate(handle, radians),

    fillStyle: '#ffffff',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',

    beginPath: () => rasen_canvas_begin_path(handle),
    closePath: () => rasen_canvas_close_path(handle),
    moveTo: (x: number, y: number) => rasen_canvas_move_to(handle, x, y),
    lineTo: (x: number, y: number) => rasen_canvas_line_to(handle, x, y),
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) =>
      rasen_canvas_quadratic_to(handle, cx, cy, x, y),
    bezierCurveTo: (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) =>
      rasen_canvas_bezier_to(handle, c1x, c1y, c2x, c2y, x, y),
    // `CanvasRenderingContext2D.arc` takes **radians**. The C side takes i32
    // milliradians, because a float parameter would land in the FP argument
    // registers that the AOT caller does not fill. Converting here is what makes
    // the same `ctx.arc(x, y, r, 0, Math.PI * 2)` work on both.
    //
    // Without it `2 * Math.PI` reached C as the i32 `6`: the surface read it as
    // 6 milliradians, and the fill closed the 0.006 rad sliver with a straight
    // chord — a full circle arrived as a pac-man with one missing slice.
    //
    // The scale happens in f64 before the truncation, so a full turn is 6283 and
    // the largest error is under a milliradian.
    arc: (x: number, y: number, r: number, a0: number, a1: number, counterclockwise?: boolean) =>
      rasen_canvas_arc(
        handle,
        x,
        y,
        r,
        a0 * 1000,
        a1 * 1000,
        counterclockwise === true || a1 < a0
      ),
    arcTo: (x1: number, y1: number, x2: number, y2: number, r: number) =>
      rasen_canvas_arc_to(handle, x1, y1, x2, y2, r),
    // Stub. The path builder has no ellipse; a caller that needs one gets
    // nothing drawn rather than a shape in the wrong place.
    ellipse: (
      _x: number,
      _y: number,
      _rx: number,
      _ry: number,
      _rotation: number,
      _a0: number,
      _a1: number,
      _counterclockwise?: boolean
    ) => 0,
    rect: (x: number, y: number, w: number, h: number) => rasen_canvas_rect(handle, x, y, w, h),
    // Stub: the surface has no clip stack.
    clip: () => 0,

    fill: () => {
      rasen_canvas_set_fill(handle, parseFillColor(currentContext.fillStyle))
      rasen_canvas_set_alpha(handle, currentContext.globalAlpha * 1000)
      rasen_canvas_fill(handle)
    },
    stroke: () => {
      rasen_canvas_set_stroke(handle, parseColor(currentContext.strokeStyle))
      rasen_canvas_set_line_width(handle, currentContext.lineWidth)
      rasen_canvas_set_alpha(handle, currentContext.globalAlpha * 1000)
      rasen_canvas_stroke(handle)
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      rasen_canvas_set_fill(handle, parseFillColor(currentContext.fillStyle))
      rasen_canvas_set_alpha(handle, currentContext.globalAlpha * 1000)
      rasen_canvas_fill_rect(handle, x, y, w, h)
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      rasen_canvas_set_stroke(handle, parseColor(currentContext.strokeStyle))
      rasen_canvas_set_line_width(handle, currentContext.lineWidth)
      rasen_canvas_set_alpha(handle, currentContext.globalAlpha * 1000)
      rasen_canvas_stroke_rect(handle, x, y, w, h)
    },
    clearRect: (x: number, y: number, w: number, h: number) => {
      // The surface has one buffer and no alpha channel, so "clear" means
      // "paint the background".
      rasen_canvas_set_fill(handle, 0x000000)
      rasen_canvas_set_alpha(handle, 1000)
      rasen_canvas_fill_rect(handle, x, y, w, h)
    },
    fillText: (text: string, x: number, y: number) => {
      rasen_canvas_set_fill(handle, parseFillColor(currentContext.fillStyle))
      // Text has to publish `globalAlpha` like every other draw call. Without
      // this the C side kept whatever alpha the previous shape left behind, so
      // the guard in `rasen_canvas_fill_text` read a value that had nothing to
      // do with this string.
      rasen_canvas_set_alpha(handle, currentContext.globalAlpha * 1000)
      rasen_canvas_set_font_size(handle, parseFontSize(currentContext.font))
      rasen_canvas_set_text_align(handle, alignCode(currentContext.textAlign))
      rasen_canvas_set_text_baseline(handle, baselineCode(currentContext.textBaseline))
      rasen_canvas_fill_text(handle, text, x, y)
    },
    strokeText: (text: string, x: number, y: number) => {
      rasen_canvas_set_stroke(handle, parseColor(currentContext.strokeStyle))
      rasen_canvas_set_font_size(handle, parseFontSize(currentContext.font))
      rasen_canvas_set_text_align(handle, alignCode(currentContext.textAlign))
      rasen_canvas_set_text_baseline(handle, baselineCode(currentContext.textBaseline))
      rasen_canvas_fill_text(handle, text, x, y)
    },
    measureText: (text: string) => {
      rasen_canvas_set_font_size(handle, parseFontSize(currentContext.font))
      // The C side writes through pointers; FireflyTS has no out-parameters, so
      // the measurement comes back packed: width high 16 bits, height low 16.
      return measureTextPacked(handle, text)
    },
    // A blit, not a decode: `image` is an asset index into the generated table,
    // and the build emits one asset per frame, so the five-argument form is the
    // whole of the API here. The nine-argument crop overload cannot be
    // dispatched — the AOT calling convention carries eight arguments.
    drawImage: (image: any, dx: number, dy: number, dw?: number, dh?: number) => {
      if (dw === undefined || dh === undefined) return
      rasen_canvas_draw_frame(handle, image as number, 0, dx, dy, dw, dh)
    },
    getImageData: (_sx: number, _sy: number, sw: number, sh: number) =>
      ({ data: [], width: sw, height: sh } as any),
    putImageData: (_imageData: any, _dx: number, _dy: number) => 0,

    // Inert state. `lineDashOffset`, `miterLimit` and the shadow fields are
    // written by `applyLineStyleProps` / `applyCommonDrawProps` on every shape
    // that mentions them, so they have to be present even though nothing reads
    // them back.
    lineDashOffset: 0,
    miterLimit: 10,
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    direction: 'inherit',
    filter: 'none',
    imageSmoothingEnabled: 1,
    imageSmoothingQuality: 'low',
    letterSpacing: '0px',
    wordSpacing: '0px',
    fontKerning: 'auto',
    fontStretch: 'normal',
    fontVariantCaps: 'normal',
    textRendering: 'auto',
    getLineDash: () => [],
    setLineDash: (_segments: number[]) => 0,
    createLinearGradient: (_x0: number, _y0: number, _x1: number, _y1: number) => null,
    createRadialGradient: (
      _x0: number,
      _y0: number,
      _r0: number,
      _x1: number,
      _y1: number,
      _r1: number
    ) => null,
    createConicGradient: (_startAngle: number, _x: number, _y: number) => null,
    createPattern: (_image: any, _repetition: string) => null,
    isPointInPath: (_x: number, _y: number) => 0,
    isPointInStroke: (_x: number, _y: number) => 0,
    drawFocusIfNeeded: (_element: any) => 0,
    roundRect: (_x: number, _y: number, _w: number, _h: number, _radii?: any) => 0,
    reset: () => 0,
    getTransform: () => null,

    handle: handle
  }
  currentContext = ctx
  return ctx
}

declare function rasen_canvas_measure_text_packed(c: number, text: string): number
declare function rasen_canvas_arc_to(
  c: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number
): void

/** Measure text, unpacked from the C side's packed result. */
function measureTextPacked(handle: number, text: string): { width: number; height: number } {
  const packed = rasen_canvas_measure_text_packed(handle, text)
  return { width: (packed >> 16) & 0xffff, height: packed & 0xffff }
}

/** `"16px sans-serif"` → 16. */
function parseFontSize(font: string): number {
  let n = 0
  // `1`/`0` rather than `true`/`false`: FireflyTS parses a bare `false` as a
  // unary operator, and the AOT subset has no boolean literals.
  let seen = 0
  for (let i = 0; i < font.length; i++) {
    const code = font.charCodeAt(i)
    if (code >= 48 && code <= 57) {
      n = n * 10 + (code - 48)
      seen = 1
    } else if (seen === 1) {
      break
    }
  }
  return seen === 1 ? n : 16
}

/** `textAlign` → the C side's 0/1/2. */
function alignCode(align: string): number {
  if (align === 'center') return 1
  if (align === 'right' || align === 'end') return 2
  return 0
}

/**
 * `textBaseline` → the C side's code.
 *
 * `alphabetic` is not folded into `bottom`: canvas anchors the *baseline* there
 * and `bottom` anchors the bottom of the box, one descent apart. Sharing a code
 * drew alphabetic text a descent too high, which is why the device's text sat
 * above the bar it was meant to be centred in.
 */
function baselineCode(baseline: string): number {
  if (baseline === 'middle') return 1
  if (baseline === 'alphabetic') return 3
  if (baseline === 'bottom' || baseline === 'ideographic') return 2
  return 0
}

// ─── Surface ───────────────────────────────────────────────────────────────

/**
 * Create a canvas surface and its context.
 *
 * Returns the context, which carries the surface handle and the widget handle.
 * The caller mounts the widget into the LVGL tree and hands the context to
 * `createRoot` from `@rasenjs/canvas-2d`.
 *
 * @example
 * ```ts
 * const ctx = createCanvas(240, 320)
 * const root = createCanvas2DRoot(ctx)
 * rect({ x: 10, y: 10, width: 50, height: 50, fill: '#f00' })(root, canvasHostHooks)
 * ```
 */
export function createCanvas(width: number, height: number): DeviceContext2D {
  const handle = rasen_canvas_create(width, height)
  return createContext(handle, width, height)
}

/**
 * Create a surface and return only its handle.
 *
 * The host needs the handle on its own: it passes it to `canvasWidget` and to
 * `rasen_canvas_reparent`, and reading it back off the context is the field
 * access that FireflyTS compiles inconsistently (see `canvasWidget`).
 */
export function createCanvasHandle(width: number, height: number): number {
  return rasen_canvas_create(width, height)
}

/** The LVGL widget that displays a surface. */
/**
 * The LVGL widget that displays a surface.
 *
 * Takes the handle rather than the context: FireflyTS compiles an object
 * literal into a fixed-layout block but reads a field of an interface-typed
 * value through the dictionary path, and the two disagree — `ctx.handle` came
 * back as the dict's key array, which faulted on the first frame. A number
 * parameter has no such ambiguity.
 */
/**
 * Move every band's widget under `parent`.
 *
 * The surface is one widget per band, so the single-widget reparent the host
 * used to call would leave all but the first strip outside the container.
 */
export function reparentCanvas(handle: number, parent: number): void {
  rasen_canvas_reparent_all(handle, parent)
}

export function canvasWidget(handle: number): number {
  return rasen_canvas_widget(handle)
}

/**
 * How many strips the surface is split into.
 *
 * One full-frame RGB565 buffer does not fit this board's heap, so the host
 * allocates a band and redraws the scene once per band. The app never sees
 * this: it draws against the canvas' declared width and height either way.
 */
export function canvasBandCount(handle: number): number {
  return rasen_canvas_band_count(handle)
}

/** Select the band the next draw lands in. */
export function selectCanvasBand(handle: number, index: number): void {
  rasen_canvas_band(handle, index)
}

/** Mark the surface dirty so LVGL re-blits it. */
export function flushCanvas(ctx: DeviceContext2D): void {
  rasen_canvas_flush(ctx.handle)
}

/**
 * Paint the whole surface black.
 *
 * A direct C call rather than `ctx.clearRect(0, 0, w, h)`: a call through an
 * interface member is a dynamic call, and the AOT ABI caps those at three
 * arguments. The surface has no alpha channel, so "clear" is "paint the
 * background" — there is no transparent hole to represent.
 */
/**
 * Fill a rectangle.
 *
 * A free function, not `ctx.fillRect(...)`: a call through an interface member
 * is a dynamic call, and the AOT ABI caps those at three arguments. Four
 * coordinates do not fit, so the host calls this instead.
 */
export function fillRect(ctx: DeviceContext2D, x: number, y: number, w: number, h: number): any {
  rasen_canvas_set_fill(ctx.handle, parseFillColor(currentContext.fillStyle))
  rasen_canvas_set_alpha(ctx.handle, currentContext.globalAlpha * 1000)
  rasen_canvas_fill_rect(ctx.handle, x, y, w, h)
}

/**
 * Draw an arc.
 *
 * A free function for the same reason as `fillRect`: four arguments do not fit
 * the dynamic-call ABI. Angles are radians, as in the browser API.
 */
export function arc(ctx: DeviceContext2D, x: number, y: number, r: number, a0: number, a1: number): any {
  rasen_canvas_arc(ctx.handle, x, y, r, a0 * 1000, a1 * 1000, a1 < a0)
}

/** Draw text at a point, using the context's current font and alignment. */
export function fillText(ctx: DeviceContext2D, text: string, x: number, y: number): any {
  rasen_canvas_set_fill(ctx.handle, parseFillColor(currentContext.fillStyle))
  rasen_canvas_set_font_size(ctx.handle, parseFontSize(currentContext.font))
  rasen_canvas_set_text_align(ctx.handle, alignCode(currentContext.textAlign))
  rasen_canvas_set_text_baseline(ctx.handle, baselineCode(currentContext.textBaseline))
  rasen_canvas_fill_text(ctx.handle, text, x, y)
}

export function clearSurface(ctx: DeviceContext2D): any {
  rasen_canvas_set_fill(ctx.handle, 0x000000)
  rasen_canvas_set_alpha(ctx.handle, 1000)
  rasen_canvas_fill_rect(ctx.handle, 0, 0, ctx.canvas.width, ctx.canvas.height)
}

/**
 * Ask the host for another frame.
 *
 * Wrapped rather than called directly: `declare function` is module-scoped in
 * TypeScript but global in FireflyTS, so a second module cannot see the
 * declaration and would have to repeat it — which FireflyTS rejects as a
 * duplicate definition.
 */
export function scheduleFrame(cb: () => any): any {
  rasen_canvas_schedule(cb)
}
