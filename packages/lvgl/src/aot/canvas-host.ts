/**
 * @file canvas-host.ts
 * @brief The `<canvas>` component for the LVGL host.
 *
 * This is the device counterpart of `@rasenjs/dom`'s `canvas.ts`, and it is
 * deliberately the same shape: create a surface, materialise a scene root from
 * it, mount the children under that root. The difference is only what a
 * "surface" is — a DOM `<canvas>` element there, a LovyanGFX-backed buffer
 * displayed by `lv_canvas` here.
 *
 * ## Why the children are scene nodes, not LVGL widgets
 *
 * A `<canvas>` is a leaf as far as LVGL is concerned: one widget, one buffer.
 * Everything inside it is drawn by the canvas components, which know nothing
 * about LVGL. So the subtree is a scene tree, and the lowering passes it through
 * untouched (`PASSTHROUGH` in `lower.ts`).
 *
 * ## Redraw
 *
 * The frame source is the LVGL timer loop: a frame is drawn into the buffer,
 * then `lv_obj_invalidate` asks LVGL to blit it. Drawing and blitting are
 * separate because LVGL owns the panel and must not be written to from a draw
 * callback.
 */

import { createRoot } from '@rasenjs/canvas-2d/src/node'
import { getRenderContext } from '@rasenjs/canvas-2d/src/render-context'
import { canvasHostHooks } from '@rasenjs/canvas-2d/src/host-hooks'
import type { CanvasNode } from '@rasenjs/canvas-2d/src/node'
import type { Context2D } from '@rasenjs/canvas-2d/src/types-core'
import { createCanvasHandle, createContext, canvasWidget, flushCanvas, scheduleFrame, canvasBandCount, selectCanvasBand, reparentCanvas } from './canvas'
import { DeviceContext2D, canvasNowUs, canvasProbeRect } from './canvas'

declare function rasen_canvas_reparent(widget: number, parent: number): void
declare function rasen_canvas_now_ms(): number
declare function rasen_canvas_fill_calls(): number
declare function rasen_canvas_screen_width(): number
declare function rasen_canvas_screen_height(): number

export interface LvglCanvasProps {
  width: number
  height: number
}

/**
 * A canvas surface on the device.
 *
 * @example
 * ```tsx
 * <canvas width={240} height={320}>
 *   <rect x={10} y={10} width={50} height={50} fill="#f00" />
 * </canvas>
 * ```
 */
/**
 * The widget the current `canvas` call created.
 *
 * Module-level because FireflyTS cannot read a function-local back after a
 * nested closure has been created in the same scope: the local is boxed into a
 * cell and read through a stack slot the closure's creation clobbers.
 */
export let canvasWidgetHandle: number = 0

/**
 * The surface the frame loop draws into.
 *
 * Declared here, above `canvas()`, rather than beside the other module slots
 * further down: the AOT checker is single-pass, so a module-level `let` that is
 * assigned before its declaration is typed as the opaque `ref` representation
 * at the assignment site — which then fails every later numeric use.
 */
export let frameHandleCanvas = 0

export function canvas(
  width: number,
  height: number,
  children: Array<(parent: CanvasNode, hooks?: unknown) => void>
): (parent: number) => number {
  // Plain scalars and closures as direct arguments: no props object in
  // between. An interface the compiler has not registered falls to the
  // dictionary track at the call site while the consumer still reads fixed
  // offsets, and the two disagree by one slot — the key hook was initialised
  // from the word after the props object.
  // Root the fixed frame callback as well: `scheduleFrame` hands it to C and C
  // calls it forever, so it needs the same GC anchor the key dispatch needs.
  // Same subtlety as the key path: the *specific* closure object referenced
  // here is what must live, so it goes into the slot once and every later use
  // reads the slot.
  frameHandle = frameTick
  return (parent: number) => {
    const handle = createCanvasHandle(width, height)
    const ctx: DeviceContext2D = createContext(handle, width, height)
    canvasWidgetHandle = canvasWidget(handle)
    // A surface that cannot allocate is a sizing mistake, not a runtime
    // condition. The AOT subset has no exceptions, so the failure is reported
    // by returning 0 — the caller's widget handle stays 0 and nothing draws.
    if (canvasWidgetHandle === 0) return 0
    // The widgets are created on the active screen; move them under the parent
    // the component was mounted into so they participate in that container's
    // layout. All of them: the surface is one widget per band.
    reparentCanvas(handle, parent)
    // The scene root comes from `@rasenjs/canvas-2d`, not from a local copy:
    // that package owns the traversal, the dirty flag and the frame schedule,
    // and a second implementation of the same three things is a second set of
    // bugs. The only thing this host supplies is *when* a frame runs — the LVGL
    // timer — and *where* the pixels go — the LovyanGFX surface.
    const root = createRoot(ctx as unknown as Context2D, { schedule: lvglSchedule })

    // Mount the children. Each returns an unmount function, which this host
    // does not use: a canvas lives as long as the screen does.
    //
    // A conditional child (`{alive === 0 ? <text/> : null}`) puts a null in the
    // list, and calling it would jump to the null sentinel. Skip those.
    //
    // The hooks are `canvas-2d`'s own: a scene tree can answer every one of
    // them (`children` is an ordered array), so the structural components get
    // real positioning instead of degrading to append-only. `boundedHost` is
    // deliberately absent — it needs `Proxy`, which this backend does not have.
    for (let i = 0; i < children.length; i++) {
      const mount = children[i]
      if (mount === null || mount === undefined) continue
      mount(root, canvasHostHooks)
    }

    // The per-frame hook is a scene node, and it is the *first* one: the
    // traversal draws children in order, so the hook paints the background and
    // the declarative children land on top of it. Putting the hook outside the
    // tree would not work — `RenderContext.draw` clears the surface before it
    // traverses, so anything painted before the call is erased.
    frameCtx = ctx
    frameRoot = root
    frameW = width
    frameH = height
    // The band loop in `frameTick` needs the surface handle, and a module slot
    // is the only place a fixed C-facing function can read it from.
    frameHandleCanvas = handle

    // No draw here. The component body runs *after* this function returns, and
    // that body is where an app sets up its state — `reset()` in the snake
    // example. Drawing now would paint the scene as it exists before that
    // setup: every buffer slot still zero, so the whole snake sits in the
    // top-left cell for one frame and then jumps. `createRoot` already marked
    // the scene dirty, which armed the timer, so the first real frame arrives
    // on the next tick with the state in place.
    return canvasWidgetHandle
  }
}

/**
 * The frame loop's state.
 *
 * Module-level, and that is the point: the loop used to re-arm itself with a
 * fresh closure every frame (`schedule(() => drawFrame(...))`). Each closure is
 * a heap object, and the C side holds it in a static — which the collector
 * cannot see, so the closure was both garbage and still referenced. At 60 Hz
 * that is 60 unreachable-but-live objects a second, and the heap ran out before
 * the first pipe scrolled.
 *
 * Holding the state in module-level slots instead means the loop allocates
 * nothing: `frameTick` is a fixed function, and the C side calls it by address.
 */
export let frameCtx: DeviceContext2D | undefined = undefined
export let frameRoot: CanvasNode | undefined = undefined
/**
 * The app's frame callback, if it asked for one.
 *
 * One slot, not a list: a canvas has one animation. `requestFrame` is the
 * device's `requestAnimationFrame` — the canvas owns the frame clock, so an
 * animation asks for a frame instead of arming its own timer, and re-arms from
 * inside the callback to keep going.
 */
export let frameCallback: ((now: number) => void) | undefined = undefined

/**
 * Run `cb` once on the next frame, with the current time in milliseconds.
 *
 * The device counterpart of `requestAnimationFrame`, down to the argument: a
 * frame callback is given the clock rather than asking for it, because the
 * thing that scheduled the frame is the only one that knows when it happened.
 * The timestamp is monotonic and starts at boot, so a difference is the
 * elapsed time and the first frame needs no special case.
 *
 * The callback runs before the scene is drawn, so a signal it writes is on
 * screen in the same frame. Re-arm from inside it to keep going; there is no
 * cancel, because a canvas lives as long as the screen does.
 */
export function requestFrame(cb: (now: number) => void): void {
  frameCallback = cb
  // Arm the clock as well as store the callback.
  //
  // `frameTick` re-arms itself only when it has something to run, and at mount
  // the scene's own `markDirty` schedules a frame *before* the component body
  // has called `requestFrame`. That first frame therefore found no app
  // callback, decided there was nothing left to do, and stopped — the app then
  // stored its loop into a clock that was no longer ticking. Nothing drew, and
  // a button that changed state looked like a button that did nothing.
  scheduleFrameFrame()
}

/**
 * The display's size in pixels.
 *
 * Not constants in the app: 240x320 is a property of the panel the host is
 * driving, and an app that restates it is an app that breaks on the next
 * board. Read them when the scene is built — they do not change.
 */
/** Number of `fill` calls since the previous call. Resets on read. */
export function fillCalls(): number {
  return rasen_canvas_fill_calls()
}

/**
 * Microseconds since boot.
 *
 * A probe wants this rather than `nowMs`: a sprite blit is tens of
 * microseconds, so a millisecond clock reads zero for every one of them.
 */
export function nowUs(): number {
  return canvasNowUs()
}

/**
 * Non-transparent pixels inside a canvas rectangle.
 *
 * Read-back for probes. After compositing a sprite, counting the lit pixels in
 * its destination rect is how a build proves *from the serial console* that the
 * blit landed — nobody needs to be looking at the panel.
 */
export function probeRect(x: number, y: number, w: number, h: number): number {
  const ctx = frameCtx
  if (ctx === undefined) return 0
  return canvasProbeRect(ctx.handle, x, y, w, h)
}

export function screenWidth(): number {
  return rasen_canvas_screen_width()
}

export function screenHeight(): number {
  return rasen_canvas_screen_height()
}

export let frameW = 0
export let frameH = 0

/**
 * The frame source handed to `RenderContext`.
 *
 * `@rasenjs/canvas-2d` asks its host for one thing: "call me before the next
 * frame". On the device that is the LVGL timer — the same 60 Hz the panel
 * refreshes at — so the contract is `rasen_canvas_schedule`, which arms a
 * one-shot timer and returns nothing to cancel with.
 *
 * The cancel function is therefore a no-op: a scheduled frame that nobody wants
 * still runs, and `RenderContext` guards against drawing twice by clearing its
 * own pending flag first. A real cancel would need the C side to hand back a
 * timer handle, which is a change to the surface API for a case that does not
 * arise — the canvas lives as long as the screen does.
 */
function lvglSchedule(cb: (now: number) => void): () => void {
  pendingFrame = cb
  scheduleFrameFrame()
  return noopCancel
}

function noopCancel(): void {}

/** Declared below; `requestFrame` needs it before its definition. */
function scheduleFrameFrame(): void

/**
 * The closures this host has handed to C.
 *
 * The C side holds them in statics the collector cannot see, so from the
 * heap's point of view they are unreachable: a `cloNew` whose only referrer is
 * a C global dies in the next collection, and the timer then calls into
 * recycled memory — the key dispatch silently did nothing and the frame loop
 * died. Rooting them in module-level slots keeps the collector honest; the
 * slots live as long as the canvas does, which is as long as the closures do.
 */
export let rootedFrameTick: (() => void) | undefined = undefined
export let frameHandle: (() => void) | undefined = undefined

/**
 * Schedule the rooted frame closure, never a fresh reference: a new thunk
 * object per call site would be unrooted and could die mid-animation.
 */
function scheduleFrameFrame(): void {
  const h = frameHandle
  if (h !== undefined) scheduleFrame(h)
}

/** Draw the whole scene into whichever band is currently selected. */
function drawBand(ctx: DeviceContext2D): void {
  // `RenderContext.draw` clears the surface itself, so clearing here as well
  // wrote every band twice before the scene had drawn anything. The hook is
  // expected to paint its own background (a canvas has no alpha channel, so
  // "clear" is just "paint black"), and a scene that does not would show the
  // previous frame — which is the same trade a browser canvas makes.
  const rc = getRenderContext(ctx as unknown as Context2D)
  rc.requestRedraw()
}

/** The callback `RenderContext` wants run on the next tick. */
export let pendingFrame: ((now: number) => void) | undefined = undefined

/**
 * One frame. Called by the C timer, not by a closure.
 *
 * `requestRedraw` is synchronous — it clears, traverses the roots and returns —
 * which is what lets the frame be blitted immediately afterwards. A deferred
 * draw would clear the buffer after the hook had already painted into it.
 */
function frameTick(): void {
  const ctx = frameCtx
  if (ctx === undefined) return
  // The app's frame callback runs once per frame, before anything is drawn, so
  // a signal it writes is on screen in this frame. It is not a scene node: a
  // node would be visited once per band, and a simulation stepped three times
  // per frame runs at three times its intended rate.
  const appFrame = frameCallback
  if (appFrame !== undefined) appFrame(rasen_canvas_now_ms())
  // Draw once per band and flush each one.
  //
  // The surface is one band tall, not a whole frame: a full 240x320 RGB565
  // buffer is 153,600 B and no heap region on this board can serve a block that
  // large (Retention RAM tops out at 114,688 B, and the main region is already
  // 122 KB allocated at boot, never merging with it). Drawing the whole scene
  // per band is cheap next to the alternative, which was an L8 canvas: LVGL
  // converting 76,800 grey pixels to RGB565 on every refresh measured 49.7 ms.
  //
  // The app cannot see any of this — it still draws against `width` x `height`,
  // exactly as a browser canvas would.
  const bands = canvasBandCount(frameHandleCanvas)
  for (let i = 0; i < bands; i++) {
    selectCanvasBand(frameHandleCanvas, i)
    drawBand(ctx)
    flushCanvas(ctx)
  }
  // Two things can want the next frame. A scene that marked itself dirty sets
  // `pendingFrame`; that is the reactive path, and it stops on its own once the
  // scene settles. An `onFrame` hook is the other: it is by definition an
  // animation, so it wants every frame until it is unmounted. Without the
  // second case the loop ran exactly twice — the first tick consumed the
  // `pendingFrame` that `addRoot` had set, the second found nothing and never
  // re-armed, so the game froze on its opening frame.
  const next = pendingFrame
  pendingFrame = undefined
  if (next !== undefined || frameCallback !== undefined) scheduleFrameFrame()
}
