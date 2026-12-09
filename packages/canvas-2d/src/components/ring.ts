import type { Component2D } from '../node'
import type { PropValue } from '../types'
import {
  unref,
  type CommonDrawProps,
  type LineStyleProps,
  type TransformProps,
  withDrawProps,
  collectDrawPropsDependencies,
  pointerHandlersFrom,
} from '../utils'
import { createNode, type CanvasNode, type Context2D } from '../node'

export interface RingProps
  extends
    Partial<CommonDrawProps>,
    Partial<LineStyleProps>,
    Partial<TransformProps> {
  x: PropValue<number>
  y: PropValue<number>
  innerRadius: PropValue<number>
  outerRadius: PropValue<number>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
}

/**
 * ring 组件 - 绘制圆环
 * 使用内外两个圆形成空心圆环
 */
export const ring: Component2D<RingProps> = (
  props: RingProps
) => {
  return (node: CanvasNode) => {
    const n = createNode(node, {
    bounds: () => {
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const outerRadius = unref<number>(props.outerRadius)
      const lineWidth = props.lineWidth ? (unref<number>(props.lineWidth)) : 1
      const halfLine = lineWidth / 2
      return {
        x: x - outerRadius - halfLine,
        y: y - outerRadius - halfLine,
        width: outerRadius * 2 + lineWidth,
        height: outerRadius * 2 + lineWidth
      }
    },

    draw: (ctx: Context2D) => {
      withDrawProps(
        ctx,
        props,
        () => {
          const x = unref<number>(props.x)
          const y = unref<number>(props.y)
          const innerRadius = unref<number>(props.innerRadius)
          const outerRadius = unref<number>(props.outerRadius)
          const fill = props.fill ? (unref<string>(props.fill)) : undefined
          const stroke = props.stroke
            ? (unref<string>(props.stroke))
            : undefined
          const lineWidth = props.lineWidth
            ? (unref<number>(props.lineWidth))
            : 1

          ctx.beginPath()
          ctx.arc(x, y, outerRadius, 0, Math.PI * 2, false)
          ctx.arc(x, y, innerRadius, 0, Math.PI * 2, true)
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
        },
        {
          transformCenter: {
            x: unref<number>(props.x),
            y: unref<number>(props.y)
          }
        }
      )
    },

    on: pointerHandlersFrom(props),

    deps: () => [
      unref(props.x),
      unref(props.y),
      unref(props.innerRadius),
      unref(props.outerRadius),
      props.fill ? unref(props.fill) : undefined,
      props.stroke ? unref(props.stroke) : undefined,
      props.lineWidth ? unref(props.lineWidth) : undefined,
      ...collectDrawPropsDependencies(props)
    ]
    })
    return () => n.remove()
  }
}
