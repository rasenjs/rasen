import type { PropValue } from '../types'
import type { Context2D } from '../node'
import { unref } from './ref'
import type { CanvasEventHandlers, CanvasEventHandler } from '../events'

/**
 * 通用绘图属性
 */
export interface CommonDrawProps {
  // 阴影属性
  shadowColor?: PropValue<string>
  shadowBlur?: PropValue<number>
  shadowOffsetX?: PropValue<number>
  shadowOffsetY?: PropValue<number>
  // 透明度
  opacity?: PropValue<number>
  // 合成模式
  globalCompositeOperation?: PropValue<string>
  // 指针事件处理器（委托分发，不参与响应式依赖收集）
  onClick?: CanvasEventHandler
  onPointerDown?: CanvasEventHandler
  onPointerUp?: CanvasEventHandler
  onPointerMove?: CanvasEventHandler
}

/**
 * Extract the pointer handlers declared on props into the node-level `on`
 * record. Returns undefined when no handler is present so event listeners
 * stay detached for purely visual scenes.
 */
export function pointerHandlersFrom(
  props: Partial<CommonDrawProps>
): CanvasEventHandlers | undefined {
  if (
    !props.onClick &&
    !props.onPointerDown &&
    !props.onPointerUp &&
    !props.onPointerMove
  ) {
    return undefined
  }
  const on: CanvasEventHandlers = {}
  if (props.onClick) on.click = props.onClick
  if (props.onPointerDown) on.pointerdown = props.onPointerDown
  if (props.onPointerUp) on.pointerup = props.onPointerUp
  if (props.onPointerMove) on.pointermove = props.onPointerMove
  return on
}

/**
 * 线条样式属性
 */
export interface LineStyleProps {
  // 虚线
  lineDash?: PropValue<number[]>
  lineDashOffset?: PropValue<number>
  // 线帽样式
  lineCap?: PropValue<CanvasLineCap>
  // 线连接样式
  lineJoin?: PropValue<CanvasLineJoin>
  miterLimit?: PropValue<number>
}

/**
 * 变换属性
 */
export interface TransformProps {
  // 旋转（弧度）
  rotation?: PropValue<number>
  // 缩放
  scaleX?: PropValue<number>
  scaleY?: PropValue<number>
  // 倾斜（弧度）
  skewX?: PropValue<number>
  skewY?: PropValue<number>
  // 平移（在旋转/缩放之前应用）
  translateX?: PropValue<number>
  translateY?: PropValue<number>
  // 变换原点偏移（相对于形状中心）
  offsetX?: PropValue<number>
  offsetY?: PropValue<number>
}

/**
 * 应用通用绘图属性到 Canvas 上下文
 *
 * @param ctx Canvas 上下文
 * @param props 属性对象
 * @returns 是否应用了任何属性（需要 save/restore）
 */
export function applyCommonDrawProps(
  ctx: Context2D,
  props: CommonDrawProps
): boolean {
  let applied = false

  // 应用阴影
  if (props.shadowColor !== undefined) {
    ctx.shadowColor = unref<string>(props.shadowColor)
    ctx.shadowBlur =
      props.shadowBlur !== undefined ? (unref<number>(props.shadowBlur)) : 0
    ctx.shadowOffsetX =
      props.shadowOffsetX !== undefined
        ? (unref<number>(props.shadowOffsetX))
        : 0
    ctx.shadowOffsetY =
      props.shadowOffsetY !== undefined
        ? (unref<number>(props.shadowOffsetY))
        : 0
    applied = true
  }

  // 应用透明度
  if (props.opacity !== undefined) {
    ctx.globalAlpha = unref<number>(props.opacity)
    applied = true
  }

  // 应用合成模式
  if (props.globalCompositeOperation !== undefined) {
    ctx.globalCompositeOperation = unref(
      props.globalCompositeOperation
    ) as GlobalCompositeOperation
    applied = true
  }

  return applied
}

/**
 * 应用线条样式属性到 Canvas 上下文
 *
 * @param ctx Canvas 上下文
 * @param props 属性对象
 * @returns 是否应用了任何属性（需要 save/restore）
 */
export function applyLineStyleProps(
  ctx: Context2D,
  props: LineStyleProps
): boolean {
  let applied = false

  // 应用虚线
  if (props.lineDash !== undefined) {
    ctx.setLineDash(unref<number[]>(props.lineDash))
    applied = true
  }

  if (props.lineDashOffset !== undefined) {
    ctx.lineDashOffset = unref<number>(props.lineDashOffset)
    applied = true
  }

  // 应用线帽样式
  if (props.lineCap !== undefined) {
    ctx.lineCap = unref<CanvasLineCap>(props.lineCap)
    applied = true
  }

  // 应用线连接样式
  if (props.lineJoin !== undefined) {
    ctx.lineJoin = unref<CanvasLineJoin>(props.lineJoin)
    applied = true
  }

  if (props.miterLimit !== undefined) {
    ctx.miterLimit = unref<number>(props.miterLimit)
    applied = true
  }

  return applied
}

/**
 * 应用变换属性到 Canvas 上下文
 *
 * @param ctx Canvas 上下文
 * @param props 属性对象
 * @param centerX 变换中心点 X（用于旋转和缩放）
 * @param centerY 变换中心点 Y（用于旋转和缩放）
 * @returns 是否应用了任何变换（需要 save/restore）
 */
export function applyTransformProps(
  ctx: Context2D,
  props: TransformProps,
  centerX = 0,
  centerY = 0
): boolean {
  // A shape with no transform at all is the common case — a pipe, the ground,
  // every background rect — and it must cost nothing.
  //
  // The offset was read unconditionally, before this test existed: two `unref`
  // calls per node per band whether or not anything used them. `unref` is not
  // free (it probes the value's tag), and on a 20-shape scene drawn three times
  // a frame that showed up as a third of the frame. Nothing below the test can
  // run until a transform property is present, so the test comes first and the
  // offsets are read inside it, where they are actually needed.
  const hasTranslate = props.translateX !== undefined || props.translateY !== undefined
  const hasRotateOrScale = props.rotation !== undefined || props.scaleX !== undefined
    || props.scaleY !== undefined || props.skewX !== undefined || props.skewY !== undefined
  if (!hasTranslate && !hasRotateOrScale) return false

  let applied = false

  // 计算实际变换中心点（考虑offset）
  const offsetX =
    props.offsetX !== undefined ? (unref<number>(props.offsetX)) : 0
  const offsetY =
    props.offsetY !== undefined ? (unref<number>(props.offsetY)) : 0
  const actualCenterX = centerX + offsetX
  const actualCenterY = centerY + offsetY

  // 应用平移
  if (hasTranslate) {
    const tx =
      props.translateX !== undefined ? (unref<number>(props.translateX)) : 0
    const ty =
      props.translateY !== undefined ? (unref<number>(props.translateY)) : 0
    ctx.translate(tx, ty)
    applied = true
  }

  // 应用旋转、缩放和倾斜（需要先移动到中心点）
  if (hasRotateOrScale) {
    ctx.translate(actualCenterX, actualCenterY)

    // 应用缩放
    if (props.scaleX !== undefined || props.scaleY !== undefined) {
      const sx =
        props.scaleX !== undefined ? (unref<number>(props.scaleX)) : 1
      const sy =
        props.scaleY !== undefined ? (unref<number>(props.scaleY)) : 1
      ctx.scale(sx, sy)
    }

    // 应用倾斜
    if (props.skewX !== undefined || props.skewY !== undefined) {
      const skx = props.skewX !== undefined ? (unref<number>(props.skewX)) : 0
      const sky = props.skewY !== undefined ? (unref<number>(props.skewY)) : 0
      // 使用 transform 实现倾斜: transform(1, tan(sky), tan(skx), 1, 0, 0)
      ctx.transform(1, Math.tan(sky), Math.tan(skx), 1, 0, 0)
    }

    // 应用旋转
    if (props.rotation !== undefined) {
      ctx.rotate(unref<number>(props.rotation))
    }

    ctx.translate(-actualCenterX, -actualCenterY)
    applied = true
  }

  return applied
}

/**
 * Apply every draw prop and open the save/restore scope the shape draws in.
 *
 * Pair with `endDrawProps`. Prefer this pair over `withDrawProps` for leaf
 * shapes: the callback form needs a closure per draw, and a closure is not
 * free.
 *
 * On an ahead-of-time compiled target each variable a closure captures is
 * boxed into its own heap cell when the closure is created, and the closure
 * itself is another allocation. A shape that captures nine locals therefore
 * allocates ten objects *per draw* — and this host redraws the scene once per
 * horizontal band, so a six-shape scene paid ~180 allocations a frame. That
 * measured as 57 ms of the 86 ms frame: two thirds of the frame was the
 * closure, not the drawing. A `begin`/`end` pair captures nothing.
 *
 * The callback form stays for `group`, which draws its subtree inside the
 * scope and so genuinely needs a callee.
 *
 * @param ctx Canvas 上下文
 * @param props 包含所有属性的对象
 * @param transformCenterX 变换中心点 X（调用方已知时传入，避免分配对象）
 * @param transformCenterY 变换中心点 Y
 * @returns 是否已 save —— 原样回传给 `endDrawProps`
 */
/**
 * Whether a shape carries any of the props `beginDrawProps` has to act on.
 *
 * Worth a function because the answer is **fixed for the life of the node**:
 * a prop is either in the JSX literal or it is not. Recomputing it inside
 * `beginDrawProps` meant thirteen `props.X` reads on every visit, and a node is
 * visited once per band — three times a frame here. Every one of those reads is
 * a dictionary lookup on the device, and the thirteen together measured as a
 * large part of the per-node cost. Components call this once, when they are
 * created, and hand the result down.
 */
// Not generic: FireflyTS instantiates a generic per call site and mis-read the
// result as a ref, which then failed the `boolean` parameter check.
export function hasDrawEffects(
  props: CommonDrawProps & LineStyleProps & TransformProps
): boolean {
  return (
    props.shadowColor !== undefined ||
    props.opacity !== undefined ||
    props.globalCompositeOperation !== undefined ||
    props.lineDash !== undefined ||
    props.lineDashOffset !== undefined ||
    props.lineCap !== undefined ||
    props.lineJoin !== undefined ||
    props.miterLimit !== undefined ||
    props.rotation !== undefined ||
    props.scaleX !== undefined ||
    props.scaleY !== undefined ||
    props.skewX !== undefined ||
    props.skewY !== undefined ||
    props.offsetX !== undefined ||
    props.offsetY !== undefined ||
    props.translateX !== undefined ||
    props.translateY !== undefined
  )
}

export function beginDrawProps<
  T extends CommonDrawProps & LineStyleProps & TransformProps
>(
  ctx: Context2D,
  props: T,
  transformCenterX?: number,
  transformCenterY?: number,
  /**
   * `hasDrawEffects(props)`, when the caller already knows it. A shape with no
   * effects skips the scope entirely: there is nothing to save, and the three
   * `apply*` calls below are all no-ops without those props.
   */
  effects?: boolean
): number {
  const needsSave = effects === undefined ? hasDrawEffects(props) : effects
  if (!needsSave) return -1

  const prevAlpha = ctx.globalAlpha
  ctx.save()

  // 应用变换（必须在其他属性之前）
  applyTransformProps(ctx, props, transformCenterX, transformCenterY)
  applyCommonDrawProps(ctx, props)
  applyLineStyleProps(ctx, props)

  // Return the ambient alpha, not just "did we save".
  //
  // `save`/`restore` are supposed to undo `applyCommonDrawProps`'s
  // `globalAlpha` write, and on a browser canvas they do. The device context
  // only pushes its C-side state, though: `globalAlpha` is a plain field on the
  // JS object, so a shape at `opacity: 0` left it at 0 and every later shape —
  // starting with the next frame's background — drew invisibly. Handing the
  // previous value back and restoring it here makes the scope hold on any
  // backend, whatever `save`/`restore` happen to cover.
  //
  // `-1` means "nothing was saved": alpha is never negative, so it is free as a
  // sentinel and keeps the pair's one return slot.
  return prevAlpha
}

/** Close the scope `beginDrawProps` opened. */
export function endDrawProps(ctx: Context2D, token: number): void {
  if (token < 0) return
  // Restore the alpha *before* `restore`: on a backend whose `restore` also
  // covers it this is a no-op, and on one that does not it is the only fix.
  ctx.globalAlpha = token
  ctx.restore()
}

/**
 * 使用绘图属性包装绘制函数
 * 自动处理 save/restore
 *
 * Kept for `group`, whose subtree has to be drawn between the props being
 * applied and the scope closing. Leaf shapes should call `beginDrawProps` and
 * `endDrawProps` directly — see there for why the closure costs so much.
 *
 * @param ctx Canvas 上下文
 * @param props 包含所有属性的对象
 * @param drawFn 实际绘制函数
 * @param transformCenterX 变换中心点 X
 * @param transformCenterY 变换中心点 Y
 */
export function withDrawProps<
  T extends CommonDrawProps & LineStyleProps & TransformProps
>(
  ctx: Context2D,
  props: T,
  drawFn: () => void,
  transformCenterX?: number,
  transformCenterY?: number
): void {
  const token = beginDrawProps(ctx, props, transformCenterX, transformCenterY)
  drawFn()
  endDrawProps(ctx, token)
}

/**
 * 收集所有绘图属性的依赖项（用于响应式监听）
 */
export function collectDrawPropsDependencies<
  T extends CommonDrawProps & LineStyleProps & TransformProps
>(props: T): unknown[] {
  return [
    props.shadowColor !== undefined ? unref<unknown>(props.shadowColor) : undefined,
    props.shadowBlur !== undefined ? unref<unknown>(props.shadowBlur) : undefined,
    props.shadowOffsetX !== undefined ? unref<unknown>(props.shadowOffsetX) : undefined,
    props.shadowOffsetY !== undefined ? unref<unknown>(props.shadowOffsetY) : undefined,
    props.opacity !== undefined ? unref<unknown>(props.opacity) : undefined,
    props.globalCompositeOperation !== undefined
      ? unref<unknown>(props.globalCompositeOperation)
      : undefined,
    props.lineDash !== undefined ? unref<unknown>(props.lineDash) : undefined,
    props.lineDashOffset !== undefined
      ? unref<unknown>(props.lineDashOffset)
      : undefined,
    props.lineCap !== undefined ? unref<unknown>(props.lineCap) : undefined,
    props.lineJoin !== undefined ? unref<unknown>(props.lineJoin) : undefined,
    props.miterLimit !== undefined ? unref<unknown>(props.miterLimit) : undefined,
    props.rotation !== undefined ? unref<unknown>(props.rotation) : undefined,
    props.scaleX !== undefined ? unref<unknown>(props.scaleX) : undefined,
    props.scaleY !== undefined ? unref<unknown>(props.scaleY) : undefined,
    props.skewX !== undefined ? unref<unknown>(props.skewX) : undefined,
    props.skewY !== undefined ? unref<unknown>(props.skewY) : undefined,
    props.translateX !== undefined ? unref<unknown>(props.translateX) : undefined,
    props.translateY !== undefined ? unref<unknown>(props.translateY) : undefined,
    props.offsetX !== undefined ? unref<unknown>(props.offsetX) : undefined,
    props.offsetY !== undefined ? unref<unknown>(props.offsetY) : undefined
  ]
}
