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

export interface StarProps
  extends
    Partial<CommonDrawProps>,
    Partial<LineStyleProps>,
    Partial<TransformProps> {
  x: PropValue<number>
  y: PropValue<number>
  numPoints: PropValue<number>
  innerRadius: PropValue<number>
  outerRadius: PropValue<number>
  fill?: PropValue<string>
  stroke?: PropValue<string>
  lineWidth?: PropValue<number>
}

/**
 * star 组件 - 绘制星形
 * 根据角数、内外半径生成星形路径
 */
export const star: Component2D<StarProps> = (
  props: StarProps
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
          const numPoints = unref<number>(props.numPoints)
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

          const step = Math.PI / numPoints
          let angle = -Math.PI / 2

          ctx.moveTo(
            x + outerRadius * Math.cos(angle),
            y + outerRadius * Math.sin(angle)
          )

          for (let i = 0; i < numPoints * 2; i++) {
            angle += step
            const radius = i % 2 === 0 ? innerRadius : outerRadius
            ctx.lineTo(
              x + radius * Math.cos(angle),
              y + radius * Math.sin(angle)
            )
          }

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
      unref(props.numPoints),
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
