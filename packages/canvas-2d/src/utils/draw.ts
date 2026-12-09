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
  let applied = false

  // 计算实际变换中心点（考虑offset）
  const offsetX =
    props.offsetX !== undefined ? (unref<number>(props.offsetX)) : 0
  const offsetY =
    props.offsetY !== undefined ? (unref<number>(props.offsetY)) : 0
  const actualCenterX = centerX + offsetX
  const actualCenterY = centerY + offsetY

  // 应用平移
  if (props.translateX !== undefined || props.translateY !== undefined) {
    const tx =
      props.translateX !== undefined ? (unref<number>(props.translateX)) : 0
    const ty =
      props.translateY !== undefined ? (unref<number>(props.translateY)) : 0
    ctx.translate(tx, ty)
    applied = true
  }

  // 应用旋转、缩放和倾斜（需要先移动到中心点）
  if (
    props.rotation !== undefined ||
    props.scaleX !== undefined ||
    props.scaleY !== undefined ||
    props.skewX !== undefined ||
    props.skewY !== undefined
  ) {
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
 * 使用绘图属性包装绘制函数
 * 自动处理 save/restore
 *
 * @param ctx Canvas 上下文
 * @param props 包含所有属性的对象
 * @param drawFn 实际绘制函数
 * @param options 额外选项
 */
export function withDrawProps<
  T extends CommonDrawProps & LineStyleProps & TransformProps
>(
  ctx: Context2D,
  props: T,
  drawFn: () => void,
  options?: {
    transformCenter?: { x: number; y: number }
  }
) {
  // 检查是否需要 save/restore
  const needsSave =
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
    props.translateX !== undefined ||
    props.translateY !== undefined

  if (needsSave) {
    ctx.save()
  }

  // 应用变换（必须在其他属性之前）
  if (options?.transformCenter) {
    applyTransformProps(
      ctx,
      props,
      options.transformCenter.x,
      options.transformCenter.y
    )
  } else {
    applyTransformProps(ctx, props)
  }

  // 应用通用属性
  applyCommonDrawProps(ctx, props)

  // 应用线条样式
  applyLineStyleProps(ctx, props)

  // 执行绘制
  drawFn()

  if (needsSave) {
    ctx.restore()
  }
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
