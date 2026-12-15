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

export interface CircleProps
  extends
    Partial<CommonDrawProps>,
    Partial<LineStyleProps>,
    Partial<TransformProps> {
  x: PropValue<number>
  y: PropValue<number>
  radius: PropValue<number>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
  startAngle?: PropValue<number>
  endAngle?: PropValue<number>
  anticlockwise?: PropValue<boolean>
}

/**
 * circle 组件 - 绘制圆形
 */
export const circle: Component2D<CircleProps> = (
  props: CircleProps
) => {
  // Fixed for the life of the node: a prop is in the literal or it is not.
  const effects = hasDrawEffects(props)
  // setup 周期：基于 element 组件构建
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
      const drawToken = beginDrawProps(ctx, props, unref<number>(props.x), unref<number>(props.y), effects)
        const x = unref<number>(props.x)
        const y = unref<number>(props.y)
        const radius = unref<number>(props.radius)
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
        ctx.arc(x, y, radius, startAngle, endAngle, anticlockwise)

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
      const cx = unref<number>(props.x)
      const cy = unref<number>(props.y)
      const r = unref<number>(props.radius)
      const dx = px - cx
      const dy = py - cy
      return dx * dx + dy * dy <= r * r
    },

    on: pointerHandlersFrom(props),

    deps: () => [
      unref(props.x),
      unref(props.y),
      unref(props.radius),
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
