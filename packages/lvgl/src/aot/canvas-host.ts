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

import { createRoot, createNode } from '@rasenjs/canvas-2d/src/node'
import { getRenderContext } from '@rasenjs/canvas-2d/src/render-context'
import type { CanvasNode } from '@rasenjs/canvas-2d/src/node'
import type { Context2D } from '@rasenjs/canvas-2d/src/types-core'
import { createCanvasHandle, createContext, canvasWidget, flushCanvas, scheduleFrame, canvasBandCount, selectCanvasBand, reparentCanvas } from './canvas'
import { DeviceContext2D } from './canvas'

declare function rasen_canvas_reparent(widget: number, parent: number): any
declare function rasen_canvas_on_key(widget: number, handler: any): any

export interface LvglCanvasProps {
  width: number
  height: number
  /**
   * Called once per frame, before the scene is drawn.
   *
   * This is where a game advances its simulation: the canvas owns the frame
   * clock, so the game does not have to schedule anything itself.
   *
   * It runs once per *frame*, not once per band. The scene is drawn three
   * times, once into each band, but that is the host's own implementation and
   * a hook never sees it.
   *
   * Drawing belongs to the declarative tree: a prop that reads a signal is
   * re-evaluated on every draw, so the tree animates on its own and the hook is
   * left with the simulation. The context is still passed in for the rare case
   * that wants to paint imperatively, but such a painting only lands on the
   * first band.
   */
  onFrame?: (ctx: DeviceContext2D) => any
  /**
   * Called when a key is pressed while the canvas has focus.
   *
   * The argument is the LVGL key code (`LV_KEY_UP` is 17, `LV_KEY_ENTER` is 10).
   * A canvas is one widget, so it takes focus as a whole and receives the keys
   * that the focus ring would otherwise walk with.
   */
  onKey?: (key: number) => any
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
  onFrame: ((ctx: DeviceContext2D) => any) | undefined,
  onKey: ((key: number) => any) | undefined,
  children: Array<(parent: CanvasNode) => any>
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
    // Focus and the key hook are installed before the first frame so a press
    // that arrives while the opening frame is still drawing is not lost.
    keyHook = onKey
    // Root the closure that C actually holds *before* handing it over. The C
    // static is invisible to the collector, and an unrooted closure dies in
    // the next collection — the probe showed its fnId flip from the dispatch
    // wrapper to whatever was allocated in its place once the game loop had
    // run a few collections.
    keyHandle = makeKeyDispatch(keyDispatch)
    rasen_canvas_on_key(canvasWidgetHandle, keyHandle)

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
    for (let i = 0; i < children.length; i++) {
      const mount: (parent: CanvasNode) => any = children[i]
      if (mount === null || mount === undefined) continue
      mount(root)
    }

    // The per-frame hook is a scene node, and it is the *first* one: the
    // traversal draws children in order, so the hook paints the background and
    // the declarative children land on top of it. Putting the hook outside the
    // tree would not work — `RenderContext.draw` clears the surface before it
    // traverses, so anything painted before the call is erased.
    frameCtx = ctx
    frameRoot = root
    frameHook = onFrame
    frameW = width
    frameH = height
    // The band loop in `frameTick` needs the surface handle, and a module slot
    // is the only place a fixed C-facing function can read it from.
    frameHandleCanvas = handle
    if (onFrame !== undefined) createNode(root, { draw: hookDraw })

    // First frame: the tree exists but nothing has drawn it yet.
    frameTick()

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
export let frameHook: ((ctx: DeviceContext2D) => any) | undefined = undefined
export let keyHook: ((key: number) => any) | undefined = undefined

/**
 * The C side's key entry point.
 *
 * A fixed function, like `frameTick`: the timer and the input task both call it
 * by address, and a fresh closure per key would be a heap object the collector
 * cannot see.
 */
export function keyDispatch(key: number): any {
  const hook = keyHook
  if (hook !== undefined) hook(key)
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

function noopCancel(): any {}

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
export let rootedKeyDispatch: ((key: number) => any) | undefined = undefined
export let rootedFrameTick: (() => any) | undefined = undefined
/**
 * The exact closure object handed to C for key events.
 *
 * `keyDispatch` as a value is itself a fresh thunk closure every time it is
 * referenced; rooting *a* reference is not enough — C must hold the same
 * object the root holds, so the reference goes through one module slot and
 * that slot's value is what crosses the boundary.
 */
export let keyHandle: ((key: number) => any) | undefined = undefined
export let frameHandle: (() => any) | undefined = undefined

/**
 * Schedule the rooted frame closure, never a fresh reference: a new thunk
 * object per call site would be unrooted and could die mid-animation.
 */
function scheduleFrameFrame(): any {
  const h = frameHandle
  if (h !== undefined) scheduleFrame(h)
}

/** Box a key dispatch function into a stable, rootable closure object. */
function makeKeyDispatch(fn: (key: number) => any): (key: number) => any {
  return fn
}

/** Draw the whole scene into whichever band is currently selected. */
function drawBand(ctx: DeviceContext2D): any {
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
 * The scene node that runs the game hook.
 *
 * A node rather than a call before the traversal, because `RenderContext.draw`
 * clears the surface first: anything painted outside the traversal is erased.
 * Being the first child means the hook paints the background and the
 * declarative children land on top of it.
 */
function hookDraw(ctx: Context2D): any {
  // Once per frame, not once per band.
  //
  // The scene is drawn three times, once into each band, so every node in the
  // tree is visited three times. A hook that steps a simulation therefore
  // advanced three steps per frame — three times the intended rate — and every
  // author had to write `if (currentBand() !== 0) return` to stop it. Banding
  // is the host's own implementation detail, so the guard belongs here.
  //
  // The hook is consequently only asked on the first band, and it can no
  // longer paint: painting belongs to the declarative tree, which is the one
  // thing drawn for every band.
  if (bandIndex !== 0) return
  const hook = frameHook
  if (hook !== undefined) hook(ctx as unknown as DeviceContext2D)
}

/** Index of the band being drawn; 0 means the frame has just started. */
let bandIndex = 0

/**
 * One frame. Called by the C timer, not by a closure.
 *
 * `requestRedraw` is synchronous — it clears, traverses the roots and returns —
 * which is what lets the frame be blitted immediately afterwards. A deferred
 * draw would clear the buffer after the hook had already painted into it.
 */
function frameTick(): any {
  const ctx = frameCtx
  if (ctx === undefined) return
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
    bandIndex = i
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
  if (next !== undefined || frameHook !== undefined) scheduleFrameFrame()
}
