import type { PropValue } from '../types'
import type { Context2D } from '../node'
import { unref } from './ref'

/**
 * 颜色色标
 */
export interface ColorStop {
  offset: number
  color: string
}

/**
 * 线性渐变选项
 */
export interface LinearGradientOptions {
  type: 'linear'
  x0: PropValue<number>
  y0: PropValue<number>
  x1: PropValue<number>
  y1: PropValue<number>
  colorStops: PropValue<ColorStop[]>
}

/**
 * 径向渐变选项
 */
export interface RadialGradientOptions {
  type: 'radial'
  x0: PropValue<number>
  y0: PropValue<number>
  r0: PropValue<number>
  x1: PropValue<number>
  y1: PropValue<number>
  r1: PropValue<number>
  colorStops: PropValue<ColorStop[]>
}

/**
 * 渐变选项联合类型
 */
export type GradientOptions = LinearGradientOptions | RadialGradientOptions

/**
 * 创建线性渐变
 *
 * @param ctx Canvas 上下文
 * @param options 线性渐变选项
 * @returns CanvasGradient 对象
 */
export function createLinearGradient(
  ctx: Context2D,
  options: LinearGradientOptions
): CanvasGradient {
  const x0 = unref<number>(options.x0)
  const y0 = unref<number>(options.y0)
  const x1 = unref<number>(options.x1)
  const y1 = unref<number>(options.y1)

  const gradient = ctx.createLinearGradient(x0, y0, x1, y1)

  const colorStops = unref<ColorStop[]>(options.colorStops)
  colorStops.forEach((stop) => {
    gradient.addColorStop(stop.offset, stop.color)
  })

  return gradient
}

/**
 * 创建径向渐变
 *
 * @param ctx Canvas 上下文
 * @param options 径向渐变选项
 * @returns CanvasGradient 对象
 */
export function createRadialGradient(
  ctx: Context2D,
  options: RadialGradientOptions
): CanvasGradient {
  const x0 = unref<number>(options.x0)
  const y0 = unref<number>(options.y0)
  const r0 = unref<number>(options.r0)
  const x1 = unref<number>(options.x1)
  const y1 = unref<number>(options.y1)
  const r1 = unref<number>(options.r1)

  const gradient = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1)

  const colorStops = unref<ColorStop[]>(options.colorStops)
  colorStops.forEach((stop) => {
    gradient.addColorStop(stop.offset, stop.color)
  })

  return gradient
}

/**
 * 创建渐变（自动选择线性或径向）
 *
 * @param ctx Canvas 上下文
 * @param options 渐变选项
 * @returns CanvasGradient 对象
 */
export function createGradient(
  ctx: Context2D,
  options: GradientOptions
): CanvasGradient {
  if (options.type === 'linear') {
    return createLinearGradient(ctx, options)
  } else {
    return createRadialGradient(ctx, options)
  }
}

/**
 * 图案重复模式
 */
export type PatternRepeat = 'repeat' | 'repeat-x' | 'repeat-y' | 'no-repeat'

/**
 * 图案选项
 */
export interface PatternOptions {
  image: PropValue<CanvasImageSource>
  repeat?: PropValue<PatternRepeat>
}

/**
 * 创建图案填充
 *
 * @param ctx Canvas 上下文
 * @param options 图案选项
 * @returns CanvasPattern 对象或 null
 */
export function createPattern(
  ctx: Context2D,
  options: PatternOptions
): CanvasPattern | null {
  const image = unref<CanvasImageSource>(options.image)
  const repeat =
    options.repeat !== undefined
      ? (unref<PatternRepeat>(options.repeat))
      : 'repeat'

  return ctx.createPattern(image, repeat)
}
