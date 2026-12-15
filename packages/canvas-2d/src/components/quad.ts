import type { Component2D } from '../node'
import type { PropValue } from '../types'
import {
  unref,
  type CommonDrawProps,
  type LineStyleProps,
  type TransformProps,
  beginDrawProps,
  hasDrawEffects,
  endDrawProps,
  collectDrawPropsDependencies,
  pointerHandlersFrom,
} from '../utils'
import { createNode, type CanvasNode, type Context2D } from '../node'

/**
 * quad 组件属性 - 四点任意四边形
 */
export interface QuadProps
  extends CommonDrawProps, LineStyleProps, TransformProps {
  x0: PropValue<number>
  y0: PropValue<number>
  x1: PropValue<number>
  y1: PropValue<number>
  x2: PropValue<number>
  y2: PropValue<number>
  x3: PropValue<number>
  y3: PropValue<number>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
}

/**
 * quad 组件 - 绘制任意四边形
 *
 * 一个梯形就是四个点，而两个点各自独立取值的写法让它可以落在任何渲染目标上：
 *
 * - 浏览器里它走 `beginPath`/`lineTo`/`fill`。
 * - ESP32 的 AOT 后端把每个坐标当一个 `i32` 传下去，四个点就是八个标量参数。
 *
 * 这一点不是风格问题。`polygon` 的 `points` 是数组，而数组在 FireflyTS 里需要
 * 一个闭包工厂才能活在堆上，属性传递时还可能退化成字典（`each` 曾经这样崩过）。
 * 标量属性没有这个风险，所以透视几何情愿多写八个名字。
 */
export const quad: Component2D<QuadProps> = (props: QuadProps) => {
  // Fixed for the life of the node: a prop is in the literal or it is not.
  const effects = hasDrawEffects(props)
  return (node: CanvasNode) => {
    const n = createNode(node, {
      bounds: () => {
        const x0 = unref<number>(props.x0)
        const y0 = unref<number>(props.y0)
        const x1 = unref<number>(props.x1)
        const y1 = unref<number>(props.y1)
        const x2 = unref<number>(props.x2)
        const y2 = unref<number>(props.y2)
        const x3 = unref<number>(props.x3)
        const y3 = unref<number>(props.y3)
        const lineWidth = props.stroke ? unref<number>(props.lineWidth) || 1 : 0
        const half = lineWidth / 2

        const minX = Math.min(x0, x1, x2, x3)
        const maxX = Math.max(x0, x1, x2, x3)
        const minY = Math.min(y0, y1, y2, y3)
        const maxY = Math.max(y0, y1, y2, y3)

        return {
          x: minX - half,
          y: minY - half,
          width: maxX - minX + lineWidth,
          height: maxY - minY + lineWidth,
        }
      },

      draw: (ctx: Context2D) => {
        const x0 = unref<number>(props.x0)
        const y0 = unref<number>(props.y0)
        const x1 = unref<number>(props.x1)
        const y1 = unref<number>(props.y1)
        const x2 = unref<number>(props.x2)
        const y2 = unref<number>(props.y2)
        const x3 = unref<number>(props.x3)
        const y3 = unref<number>(props.y3)
        const fill = props.fill ? unref<string>(props.fill) : undefined
        const stroke = props.stroke ? unref<string>(props.stroke) : undefined
        const lineWidth = props.lineWidth ? unref<number>(props.lineWidth) : 1

        const cx = (x0 + x1 + x2 + x3) / 4
        const cy = (y0 + y1 + y2 + y3) / 4

        const drawToken = beginDrawProps(ctx, props, cx, cy, effects)

        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.lineTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.lineTo(x3, y3)
        ctx.closePath()

        if (fill) {
          ctx.fillStyle = fill
          ctx.fill()
        }

        if (stroke) {
          ctx.strokeStyle = stroke
          ctx.lineWidth = lineWidth
          ctx.stroke()
        }

        endDrawProps(ctx, drawToken)
      },

      hit: (px: number, py: number) => {
        // Two triangles, the same split the rasteriser would make. A convex quad
        // is the only case anything draws.
        const x0 = unref<number>(props.x0)
        const y0 = unref<number>(props.y0)
        const x1 = unref<number>(props.x1)
        const y1 = unref<number>(props.y1)
        const x2 = unref<number>(props.x2)
        const y2 = unref<number>(props.y2)
        const x3 = unref<number>(props.x3)
        const y3 = unref<number>(props.y3)
        return (
          pointInTriangle(px, py, x0, y0, x1, y1, x2, y2) ||
          pointInTriangle(px, py, x0, y0, x2, y2, x3, y3)
        )
      },

      on: pointerHandlersFrom(props),

      deps: () => [
        unref(props.x0),
        unref(props.y0),
        unref(props.x1),
        unref(props.y1),
        unref(props.x2),
        unref(props.y2),
        unref(props.x3),
        unref(props.y3),
        props.fill ? unref(props.fill) : undefined,
        props.stroke ? unref(props.stroke) : undefined,
        props.lineWidth ? unref(props.lineWidth) : undefined,
        ...collectDrawPropsDependencies(props),
      ],
    })
    return () => n.remove()
  }
}

/** Whether `(px, py)` falls inside the triangle `abc`. */
function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}
