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

export interface ArcProps
  extends
    Partial<CommonDrawProps>,
    Partial<LineStyleProps>,
    Partial<TransformProps> {
  x: PropValue<number>
  y: PropValue<number>
  radius: PropValue<number>
  startAngle: PropValue<number>
  endAngle: PropValue<number>
  anticlockwise?: PropValue<boolean>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
}

/**
 * arc 组件 - 绘制圆弧段
 * 与 circle 不同，arc 只绘制圆弧部分，不会自动闭合路径
 */
export const arc: Component2D<ArcProps> = (
  props: ArcProps
) => {
  return (node: CanvasNode) => {
    const n = createNode(node, {
    bounds: () => {
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const radius = unref<number>(props.radius)
      const lineWidth = props.lineWidth ? (unref<number>(props.lineWidth)) : 1
      const halfLine = lineWidth / 2
      return {
        x: x - radius - halfLine,
        y: y - radius - halfLine,
        width: radius * 2 + lineWidth,
        height: radius * 2 + lineWidth
      }
    },

    draw: (ctx: Context2D) => {
      withDrawProps(
        ctx,
        props,
        () => {
          const x = unref<number>(props.x)
          const y = unref<number>(props.y)
          const radius = unref<number>(props.radius)
          const startAngle = unref<number>(props.startAngle)
          const endAngle = unref<number>(props.endAngle)
          const anticlockwise = props.anticlockwise
            ? (unref<boolean>(props.anticlockwise))
            : false
          const fill = props.fill ? (unref<string>(props.fill)) : undefined
          const stroke = props.stroke
            ? (unref<string>(props.stroke))
            : undefined
          const lineWidth = props.lineWidth
            ? (unref<number>(props.lineWidth))
            : 1

          ctx.beginPath()
          ctx.arc(x, y, radius, startAngle, endAngle, anticlockwise)

          if (fill) {
            ctx.lineTo(x, y)
            ctx.closePath()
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
      unref(props.radius),
      unref(props.startAngle),
      unref(props.endAngle),
      props.anticlockwise ? unref(props.anticlockwise) : undefined,
      props.fill ? unref(props.fill) : undefined,
      props.stroke ? unref(props.stroke) : undefined,
      props.lineWidth ? unref(props.lineWidth) : undefined,
      ...collectDrawPropsDependencies(props)
    ]
    })
    return () => n.remove()
  }
}
