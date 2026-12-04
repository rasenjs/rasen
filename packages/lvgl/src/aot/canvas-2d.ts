/**
 * @file canvas-2d.ts
 * @brief The `@rasenjs/canvas-2d` API, in the AOT subset.
 *
 * `@rasenjs/canvas-2d` is written for a full JavaScript runtime: it uses
 * `class`, `WeakMap`, `Proxy`, and it imports `@rasenjs/assets` for spine
 * clipping. None of that survives the AOT pipeline — FireflyTS has no classes,
 * no `WeakMap`, and it rejects `import type`, which the package's entry file
 * uses on its first line.
 *
 * So this file is not a copy of that package. It is the **same API** — the same
 * `createRoot` / `createNode` / `RenderContext` names, the same `draw(ctx,
 * drawChildren)` contract, the same "the node owns the recursion" rule — with
 * an implementation that fits the subset. A component written against
 * `@rasenjs/canvas-2d` compiles here unchanged; only the import path differs.
 *
 * ## What is deliberately absent
 *
 * Bounds, hit testing, pointer dispatch, reactive `deps`, and the `Proxy`-based
 * `boundedHost`. The device has no pointer, and a canvas that redraws every
 * frame does not need a dirty flag. What is kept is the part that decides
 * *what gets drawn and in what order*, because that is the part a component
 * author depends on.
 *
 * ## Why the frame source is injected
 *
 * `RenderContext` does not know how to schedule a frame. On the web that is
 * `requestAnimationFrame`; here it is the LVGL timer. The host passes its own
 * `schedule`, which is the same seam `@rasenjs/canvas-2d` exposes — so the
 * host code reads the same on both targets.
 */

// ─── Types ─────────────────────────────────────────────────────────────────

/**
 * The drawing context.
 *
 * The DOM type is `CanvasRenderingContext2D`; this is the subset the device
 * implements. A component that only calls these methods runs on both.
 */
export interface Context2D {
  readonly canvas: { width: number; height: number }
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  globalAlpha: number
  font: string
  textAlign: string
  textBaseline: string
  save(): any
  restore(): any
  translate(x: number, y: number): any
  scale(sx: number, sy: number): any
  rotate(radians: number): any
  transform(a: number, b: number, c: number, d: number, e: number, f: number): any
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): any
  resetTransform(): any
  beginPath(): any
  closePath(): any
  moveTo(x: number, y: number): any
  lineTo(x: number, y: number): any
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): any
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): any
  arc(x: number, y: number, r: number, a0: number, a1: number): any
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): any
  rect(x: number, y: number, w: number, h: number): any
  fill(): any
  stroke(): any
  fillRect(x: number, y: number, w: number, h: number): any
  strokeRect(x: number, y: number, w: number, h: number): any
  clearRect(x: number, y: number, w: number, h: number): any
  fillText(text: string, x: number, y: number): any
  measureText(text: string): { width: number; height: number }
}

/** A node in the scene tree. */
export interface CanvasNode {
  readonly ctx: Context2D
  readonly parent: CanvasNode | null
  readonly children: CanvasNode[]
  draw(ctx: Context2D): any
  remove(): any
}

export interface CanvasNodeOptions {
  /**
   * Draws this node.
   *
   * A container calls `drawChildren()` wherever its subtree must render — the
   * usual shape is save → own transform → `drawChildren()` → restore. A leaf
   * ignores the argument. The node does **not** recurse on its own when this is
   * given, so a subtree is drawn exactly once.
   */
  draw: (ctx: any, drawChildren: () => any) => any
}

/** A frame source: "call me before the next frame", returning a cancel. */
export type FrameSchedule = (cb: (now: number) => void) => () => any

export interface RenderContextOptions {
  /**
   * How to schedule a frame. The host supplies this: `requestAnimationFrame` on
   * the web, the LVGL timer on the device.
   */
  schedule?: FrameSchedule
}

// ─── Render context ────────────────────────────────────────────────────────

/**
 * Owns the roots and decides when to draw.
 *
 * An interface plus a factory rather than a `class`: FireflyTS has no classes,
 * and the object literal is the same shape a caller sees. `RenderContext.for`
 * is a free function for the same reason — a static method is a class feature.
 */
export interface RenderContext {
  addRoot(node: CanvasNode): any
  removeRoot(node: CanvasNode): any
  markDirty(): any
  requestRedraw(): any
  draw(): any
}

/**
 * The one context this build has.
 *
 * A module-level array of contexts would be a heap array outside a function,
 * which the AOT subset does not allow. A device has one screen and one canvas,
 * so a single slot is not a simplification — it is the actual shape.
 */
let theCtx: Context2D | undefined = undefined
let theRc: RenderContext | undefined = undefined

function findContext(ctx: Context2D): RenderContext | undefined {
  if (theCtx !== undefined && theCtx === ctx) return theRc
  return undefined
}

export function hasRenderContext(ctx: Context2D): boolean {
  return findContext(ctx) !== undefined
}

export function getRenderContext(ctx: Context2D): RenderContext {
  const rc = findContext(ctx)
  // No `throw`: the AOT subset has no exceptions, and `new Error(...)` compiles
  // to a dynamic call with more arguments than the ABI carries. A missing
  // context is a host bug, and the host is this package — the caller checks.
  if (rc === undefined) return createRenderContext(ctx, undefined)
  return rc
}

export function createRenderContext(
  ctx: Context2D,
  options: RenderContextOptions | undefined
): RenderContext {
  const roots: CanvasNode[] = []
  let cancel: (() => any) | null = null
  const schedule: FrameSchedule =
    options !== undefined && options.schedule !== undefined ? options.schedule : noSchedule

  // The methods below never mention `rc`. A literal whose methods reference the
  // literal itself is boxed into a heap cell by FireflyTS, and `theRc = rc` then
  // stores the *cell* — every later `theRc.requestRedraw` reads the cell header
  // instead of the method. Calling a sibling through a captured local closure is
  // the supported shape: the cell is dereferenced on each call.
  const markDirty = (): any => {
    if (cancel !== null) return
    cancel = schedule(onNextFrame)
  }
  const draw = (): any => {
    for (let i = 0; i < roots.length; i++) roots[i].draw(ctx)
  }

  const rc: RenderContext = {
    addRoot(node: CanvasNode) {
      roots.push(node)
      markDirty()
    },
    removeRoot(node: CanvasNode) {
      const i = roots.indexOf(node)
      if (i >= 0) roots.splice(i, 1)
      markDirty()
    },
    markDirty() {
      markDirty()
    },
    requestRedraw() {
      if (cancel !== null) {
        cancel()
        cancel = null
      }
      draw()
    },
    draw() {
      draw()
    }
  }

  theCtx = ctx
  theRc = rc
  return rc
}

/** A frame source that never fires: a static scene needs no frames. */
function noSchedule(_cb: (now: number) => void): () => any {
  return noop
}

function noop(): any {}

/**
 * The context whose scheduled frame is pending.
 *
 * A module-level slot and a fixed callback, not a closure: the host holds the
 * callback in a C static, which the collector cannot see, so a fresh closure
 * per frame would be both garbage and still referenced.
 */
function onNextFrame(_now: number): any {
  const rc = theRc
  if (rc === undefined) return
  rc.requestRedraw()
}

// ─── Nodes ─────────────────────────────────────────────────────────────────

/**
 * The node being built, and the root of the scene.
 *
 * Module-level slots, not locals: a literal whose own methods reference it is
 * boxed into a heap cell by FireflyTS, and the cell — not the object — is what
 * ends up in `parent.children`. `children[i].draw` then reads the cell header
 * and jumps into it. A slot is static storage, read directly, so the object
 * stays the object.
 *
 * One canvas per device, so one slot each is the actual shape.
 */
let buildingNode: CanvasNode | undefined = undefined
let sceneRootNode: CanvasNode | undefined = undefined

/**
 * Create a node under `parent`.
 *
 * The root has no drawing of its own: its `draw` is the recursion. A child
 * decides where its subtree renders by calling `drawChildren` inside its own
 * `save`/`restore`.
 */
export function createNode(parent: CanvasNode, opts: CanvasNodeOptions): CanvasNode {
  const children: CanvasNode[] = []
  buildingNode = {
    ctx: parent.ctx,
    parent: parent,
    children: children,
    draw(c: Context2D) {
      opts.draw(c, () => {
        for (let i = 0; i < children.length; i++) children[i].draw(c)
      })
    },
    remove() {
      const self = buildingNode
      if (self === undefined) return
      const i = parent.children.indexOf(self)
      if (i >= 0) parent.children.splice(i, 1)
    }
  }
  const node: CanvasNode = buildingNode
  parent.children.push(node)
  return node
}

/**
 * Create the scene root for a context.
 *
 * The returned node is a plain container: it draws its children and nothing
 * else. `requestRedraw` is attached so the host can force a synchronous frame
 * after changing the surface size.
 */
export function createRoot(
  ctx: Context2D,
  options?: RenderContextOptions
): CanvasNode {
  const rc = createRenderContext(ctx, options)
  sceneRootNode = {
    ctx: ctx,
    parent: null,
    children: [],
    draw(c: Context2D) {
      const self = sceneRootNode
      if (self === undefined) return
      for (let i = 0; i < self.children.length; i++) self.children[i].draw(c)
    },
    remove() {
      const self = sceneRootNode
      if (self === undefined) return
      rc.removeRoot(self)
    }
  }
  const root: CanvasNode = sceneRootNode
  rc.addRoot(root)
  return root
}
