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

import { createCanvasHandle, createContext, canvasWidget, flushCanvas, createSceneNode, scheduleFrame } from './canvas'
import type { CanvasNode, Context2D, DeviceContext2D } from './canvas'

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
   * The context is passed in so the hook can draw imperatively, the way a
   * browser canvas is used. Declarative children are mounted once and capture
   * their props at mount time, so they cannot animate; a hook that draws is the
   * only way to move something every frame.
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

export function canvas(props: LvglCanvasProps, children: Array<(parent: CanvasNode) => any>): (parent: number) => number {
  // Read the props once, outside the closure. FireflyTS compiles a captured
  // object's field access as a fixed-offset load, but a props object is a dict
  // at runtime — the two disagree, and the load lands on the dict's key array
  // instead of the value. Copying the numbers out first keeps the closure over
  // plain values, which have no such ambiguity.
  const width = props.width
  const height = props.height
  const onFrame = props.onFrame
  const onKey = props.onKey
  return (parent: number) => {
    const handle = createCanvasHandle(width, height)
    const ctx: DeviceContext2D = createContext(handle, width, height)
    canvasWidgetHandle = canvasWidget(handle)
    // A surface that cannot allocate is a sizing mistake, not a runtime
    // condition. The AOT subset has no exceptions, so the failure is reported
    // by returning 0 — the caller's widget handle stays 0 and nothing draws.
    if (canvasWidgetHandle === 0) return 0
    // The widget is created on the active screen; move it under the parent the
    // component was mounted into so it participates in that container's layout.
    rasen_canvas_reparent(canvasWidgetHandle, parent)
    // Focus and the key hook are installed before the first frame so a press
    // that arrives while the opening frame is still drawing is not lost.
    keyHook = onKey
    rasen_canvas_on_key(canvasWidgetHandle, keyDispatch)

    const root = createSceneNode(ctx as unknown as Context2D, null, undefined)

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

    // First frame: the tree exists but nothing has drawn it yet.
    frameCtx = ctx
    frameRoot = root
    frameHook = onFrame
    frameW = width
    frameH = height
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

/** One frame. Called by the C timer, not by a closure. */
function frameTick(): any {
  const ctx = frameCtx
  const root = frameRoot
  if (ctx === undefined || root === undefined) return
  // Clear first: the hook paints the scene, and a clear afterwards would erase
  // it. The declarative children draw on top of whatever the hook left behind.
  ctx.clearRect(0, 0, frameW, frameH)
  const hook = frameHook
  if (hook !== undefined) hook(ctx)
  root.draw(ctx as unknown as Context2D)
  flushCanvas(ctx)
  scheduleFrame(frameTick)
}
