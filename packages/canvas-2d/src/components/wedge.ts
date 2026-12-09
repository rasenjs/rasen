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

/**
 * wedge 组件属性
 */
export interface WedgeProps
  extends CommonDrawProps, LineStyleProps, TransformProps {
  x: PropValue<number>
  y: PropValue<number>
  radius: PropValue<number>
  angle: PropValue<number> // 角度（度数）
  rotation?: PropValue<number> // 旋转角度（弧度）
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
}

/**
 * wedge 组件 - 绘制楔形（扇形）
 * 类似于 arc，但从中心点开始绘制完整的扇形
 */
export const wedge: Component2D<WedgeProps> = (
  props: WedgeProps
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
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const radius = unref<number>(props.radius)
      const angleDegrees = unref<number>(props.angle)
      const fill = props.fill ? (unref<string>(props.fill)) : undefined
      const stroke = props.stroke ? (unref<string>(props.stroke)) : undefined
      const lineWidth = props.lineWidth ? (unref<number>(props.lineWidth)) : 1

      // 将角度从度数转换为弧度
      const angleRadians = (angleDegrees * Math.PI) / 180

      withDrawProps(
        ctx,
        props,
        () => {
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.arc(x, y, radius, 0, angleRadians, false)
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
          transformCenter: { x, y }
        }
      )
    },

    on: pointerHandlersFrom(props),

    deps: () => [
      unref(props.x),
      unref(props.y),
      unref(props.radius),
      unref(props.angle),
      props.fill ? unref(props.fill) : undefined,
      props.stroke ? unref(props.stroke) : undefined,
      props.lineWidth ? unref(props.lineWidth) : undefined,
      ...collectDrawPropsDependencies(props)
    ]
    })
    return () => n.remove()
  }
}
