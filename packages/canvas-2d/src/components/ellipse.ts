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

export interface EllipseProps
  extends
    Partial<CommonDrawProps>,
    Partial<LineStyleProps>,
    Partial<TransformProps> {
  x: PropValue<number>
  y: PropValue<number>
  radiusX: PropValue<number>
  radiusY: PropValue<number>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
  startAngle?: PropValue<number>
  endAngle?: PropValue<number>
  anticlockwise?: PropValue<boolean>
}

/**
 * ellipse 组件 - 绘制椭圆
 */
export const ellipse: Component2D<EllipseProps> = (props: EllipseProps) => {
  return (node: CanvasNode) => {
    const n = createNode(node, {
    bounds: () => {
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const radiusX = unref<number>(props.radiusX)
      const radiusY = unref<number>(props.radiusY)
      const lineWidth = props.lineWidth ? (unref<number>(props.lineWidth)) : 1
      const halfLine = lineWidth / 2
      return {
        x: x - radiusX - halfLine,
        y: y - radiusY - halfLine,
        width: radiusX * 2 + lineWidth,
        height: radiusY * 2 + lineWidth
      }
    },

    draw: (ctx: Context2D) => {
      withDrawProps(
        ctx,
        props,
        () => {
          const x = unref<number>(props.x)
          const y = unref<number>(props.y)
          const radiusX = unref<number>(props.radiusX)
          const radiusY = unref<number>(props.radiusY)
          const fill = props.fill ? (unref<string>(props.fill)) : undefined
          const stroke = props.stroke
            ? (unref<string>(props.stroke))
            : undefined
          const lineWidth = props.lineWidth
            ? (unref<number>(props.lineWidth))
            : 1
          const startAngle = props.startAngle
            ? (unref<number>(props.startAngle))
            : 0
          const endAngle = props.endAngle
            ? (unref<number>(props.endAngle))
            : Math.PI * 2
          const anticlockwise = props.anticlockwise
            ? (unref<boolean>(props.anticlockwise))
            : false

          ctx.beginPath()
          ctx.ellipse(
            x,
            y,
            radiusX,
            radiusY,
            0,
            startAngle,
            endAngle,
            anticlockwise
          )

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
      unref(props.radiusX),
      unref(props.radiusY),
      props.fill ? unref(props.fill) : undefined,
      props.stroke ? unref(props.stroke) : undefined,
      props.lineWidth ? unref(props.lineWidth) : undefined,
      props.startAngle ? unref(props.startAngle) : undefined,
      props.endAngle ? unref(props.endAngle) : undefined,
      props.anticlockwise ? unref(props.anticlockwise) : undefined,
      ...collectDrawPropsDependencies(props)
    ]
    })
    return () => n.remove()
  }
}
