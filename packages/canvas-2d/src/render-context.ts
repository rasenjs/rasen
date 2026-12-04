/**
 * 渲染上下文 —— 持有渲染根节点，统一调度重绘
 *
 * v1 简化：任何标脏都触发全画布重绘（清屏 + 前序遍历渲染根的子树）。
 * per-node/区域脏区优化留作后续迭代（节点已携带 bounds 钩子位）。
 */

import { rafSchedule } from '@rasenjs/core'
import type { CanvasNode } from './node'
import type { CanvasEventHandler, CanvasEventHandlers, CanvasPointerEventType } from './events'
import type { Context2D } from './types-core'

// Re-exported so existing `import { Bounds } from './render-context'` keeps working.
export type { Bounds } from './types-core'

export interface RenderContextOptions {
  /**
   * 绘制调度注入（domlike 环境适配点）。返回值即取消函数——
   * 调度与取消一体。缺省：环境有 requestAnimationFrame 用之；
   * 测试/SSR 环境退化为 queueMicrotask。
   */
  schedule?: (cb: () => void) => () => void
  /**
   * Device pixel ratio of the backing store (default 1). When >1, every
   * frame starts from a scaled base transform so drawing code keeps using
   * CSS pixel coordinates while rasterizing at device resolution. The HOST
   * owns sizing the backing store: canvas.width = cssWidth * resolution.
   */
  resolution?: number
  /**
   * Coordinate convention: top-left origin, Y-down, CSS pixel units — the
   * scene tree is the single source of truth for transforms. Pan/zoom is a
   * `group` component; the renderer only maps surface units (see `resolution`).
   * There is deliberately NO camera concept here: a renderer-level transform
   * channel outside the tree splits the transform authority and forces every
   * consumer (draw, hit-test, special components) to reinvent it.
   */
}

const contextMap = new WeakMap<Context2D, RenderContext>()

/**
 * The handler for one event type.
 *
 * A chain rather than `handlers?.[type]`: the handler bag is a fixed-shape
 * interface, so a dynamic key would have to go through the dictionary path and
 * lose the static layout the rest of the tree relies on. Naming the fields also
 * makes the supported set visible at the dispatch site.
 */
function pickHandler(
  handlers: CanvasEventHandlers | undefined,
  type: CanvasPointerEventType
): CanvasEventHandler | undefined {
  if (!handlers) return undefined
  if (type === 'click') return handlers.click
  if (type === 'pointerdown') return handlers.pointerdown
  if (type === 'pointerup') return handlers.pointerup
  if (type === 'pointermove') return handlers.pointermove
  return undefined
}

/**
 * The context already attached to `ctx`.
 *
 * A module-level function rather than a `static` method: it reads a
 * module-level map, so it never needed the class as a namespace, and a static
 * factory that looks up a private map is the kind of indirection that makes a
 * class look stateful when it is not.
 */
export function renderContextFor(ctx: Context2D): RenderContext {
  const rc = contextMap.get(ctx)
  if (!rc) throw new Error('[Rasen Canvas] RenderContext not initialized')
  return rc
}

export function hasRenderContext(ctx: Context2D): boolean {
  return contextMap.has(ctx)
}

export function getRenderContext(ctx: Context2D): RenderContext {
  const rc = contextMap.get(ctx)
  if (!rc) throw new Error('[Rasen Canvas] RenderContext not initialized')
  return rc
}

/**
 * Canvas 2D Render Context
 */
export class RenderContext {
  private roots: CanvasNode[] = []
  /** 已调度但未执行的绘制取消函数（null = 无待执行绘制） */
  private cancelScheduled: (() => void) | null = null
  private readonly resolution: number
  /** 解析后的帧调度器（构造期确定，不依赖全局探测时序） */
  private readonly scheduleFrame: (cb: () => void) => () => void

  constructor(
    private ctx: Context2D,
    options: RenderContextOptions = {}
  ) {
    this.resolution = options.resolution ?? 1
    // 帧源：注入优先，否则用 core 的默认（rAF，无 rAF 时 setTimeout 兜底）
    this.scheduleFrame = options.schedule ?? rafSchedule()
    contextMap.set(ctx, this)
  }

  /** 已初始化时取实例（node.ts 工厂使用） */
  /** 顶层组件挂载时注册为渲染根 */
  addRoot(node: CanvasNode): void {
    this.roots.push(node)
    this.markDirty()
  }

  removeRoot(node: CanvasNode): void {
    const i = this.roots.indexOf(node)
    if (i >= 0) this.roots.splice(i, 1)
    this.markDirty()
  }

  /** 场景中实际挂载的组件节点数（不含 createRoot 的裸根容器） */
  get nodeCount(): number {
    let n = 0
    const walk = (node: CanvasNode): void => {
      for (const c of node.children) {
        n++
        walk(c)
      }
    }
    for (const r of this.roots) walk(r)
    return n
  }

  /** 标脏：v1 一律全画布重绘 */
  markDirty(): void {
    this.scheduleDraw()
  }

  /**
   * Signal that the scene now contains nodes with pointer handlers.
   * The host adapter polls this (or subscribes via its own bookkeeping) to
   * decide when to bind native listeners; the renderer stays event-free.
   */
  markNeedsPointerBinding(): void {
    this.needsPointerBinding = true
  }

  /** Whether any mounted node declared pointer handlers (host adapter reads). */
  get needsPointerEvents(): boolean {
    return this.needsPointerBinding
  }

  private needsPointerBinding = false

  /**
   * 宿主显式请求重绘 —— **同步执行**（如 dom `<canvas>` 改了绘图缓冲尺寸后调用：
   * 尺寸变了就得立刻按新尺寸画一帧，否则会看到一帧拉伸 / 空白）。
   *
   * 与 `markDirty()` 的区别是「何时」：`markDirty` 只排一次绘制（稍后的帧回调里画），
   * 本方法是现在就画 —— 因此先取消已排的那次，避免同一帧画两遍。
   * 这条语义与 gfx 后端的 `Renderer.requestRedraw()` 一致：两个后端同名 API 曾经
   * 一个是同步、一个是延迟，宿主按 resize 调用却表现不同，是个真实的坑。
   */
  requestRedraw(): void {
    this.cancelScheduled?.()
    this.draw()
  }

  private scheduleDraw() {
    if (this.cancelScheduled !== null) return

    const cancel = this.scheduleFrame(() => {
      this.cancelScheduled = null
      this.draw()
    })
    // Wrap: external cancel must also reset the pending state, otherwise
    // subsequent markDirty calls would be dead-locked.
    this.cancelScheduled = () => {
      cancel()
      this.cancelScheduled = null
    }
  }

  /** 清屏 + 前序遍历渲染根 */
  draw() {
    const canvas = this.ctx.canvas
    const res = this.resolution
    // Base device-pixel transform; all drawing keeps CSS-pixel coordinates.
    // Per-shape/group transforms compose relatively (save/translate/restore),
    // so this base survives them.
    if (res !== 1) {
      this.ctx.setTransform(res, 0, 0, res, 0, 0)
    }
    this.ctx.clearRect(0, 0, canvas.width / res, canvas.height / res)

    // Coordinate convention: components draw in canvas CSS pixel space
    // (top-left origin, Y-down). Pan/zoom lives in the scene tree (`group`),
    // NOT here — the renderer owns only the device-resolution base transform.
    for (const root of this.roots) {
      root.draw(this.ctx)
    }
  }

  /**
   * Topmost node whose shape contains the point (canvas CSS coordinates),
   * or null.
   *
   * Traversal is reverse draw order so the visually topmost shape wins.
   * Nodes with an exact `hit` closure use it; everything else falls back to
   * its bounds AABB. v1 contract: geometric tests assume untransformed
   * scenes — group/per-shape transforms are not inverted (component bounds
   * are already computed in world coordinates).
   */
  hitTest(x: number, y: number): CanvasNode | null {
    // Coordinates are canvas CSS pixels — the same space components record
    // bounds in. Pan/zoom lives in the scene tree (group), never here: the
    // tree is the single transform authority, so no extra mapping applies.
    for (let i = this.roots.length - 1; i >= 0; i--) {
      const found = this.hitTestNode(this.roots[i], x, y)
      if (found) return found
    }
    return null
  }

  private hitTestNode(node: CanvasNode, x: number, y: number): CanvasNode | null {
    // Children paint after their parent → walk them topmost-first.
    for (let i = node.children.length - 1; i >= 0; i--) {
      const found = this.hitTestNode(node.children[i], x, y)
      if (found) return found
    }

    // Exact test is authoritative AND cheapest when present — computing
    // bounds first (full effect bounds incl. trig) would cost more than the
    // arithmetic hit itself, so only fall back to the AABB when no hit
    // closure exists.
    if (node.hit) return node.hit(x, y) ? node : null

    const bounds = node.bounds?.() ?? null
    if (!bounds) return null
    if (
      x < bounds.x ||
      x > bounds.x + bounds.width ||
      y < bounds.y ||
      y > bounds.y + bounds.height
    ) {
      return null
    }
    return node
  }

  /**
   * Hit-test the point and bubble the event from the target up the ancestor
   * chain, firing the first handler found for this type.
   *
   * PUBLIC entry for host adapters: the adapter owns native event listeners
   * and coordinate translation, then calls this with canvas-local CSS
   * coordinates. The renderer never sees native event objects.
   */
  dispatchPointer(type: CanvasPointerEventType, x: number, y: number): void {
    const target = this.hitTest(x, y)
    if (!target) return
    let node: CanvasNode | null = target
    while (node) {
      const handler = pickHandler(node.on, type)
      if (handler) {
        handler({ x, y, node: target, nativeEvent: undefined })
        return
      }
      node = node.parent
    }
  }

  /**
   * Manually trigger full redraw (bypasses watch system)
   */
  flushSync() {
    if (this.cancelScheduled !== null) {
      this.cancelScheduled()
      this.cancelScheduled = null
    }
    this.draw()
  }

  /**
   * Cleanup
   */
  destroy() {
    if (this.cancelScheduled !== null) {
      this.cancelScheduled()
      this.cancelScheduled = null
    }
    this.roots = []
    contextMap.delete(this.ctx)
  }
}
