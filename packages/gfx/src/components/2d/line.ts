/**
 * Line component (2D/3D unified)
 */

import type { Component3D } from '../../node'
import type { MaybeRef, CommonDrawProps, Transform2DProps, Bounds } from '../../types'
import { unref, parseColor } from '../../utils'
import type { GfxNode } from '../../node'
import { composeLocal2D } from '../../transform-stack'
import { element } from '../element'

/**
 * Generate line vertices (as thick rectangle)
 * Now supports z coordinate for 3D
 */
function createLineGeometry(
  x1: number,
  y1: number,
  z: number,
  x2: number,
  y2: number,
  thickness: number
): Float32Array {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.sqrt(dx * dx + dy * dy)
  if (len === 0) return new Float32Array(0)
  const nx = -dy / len * thickness / 2
  const ny = dx / len * thickness / 2
  
  return new Float32Array([
    x1 + nx, y1 + ny, z,
    x2 + nx, y2 + ny, z,
    x1 - nx, y1 - ny, z,
    x2 + nx, y2 + ny, z,
    x2 - nx, y2 - ny, z,
    x1 - nx, y1 - ny, z
  ])
}

export interface LineProps extends CommonDrawProps, Transform2DProps {
  x1: MaybeRef<number>
  y1: MaybeRef<number>
  z?: MaybeRef<number>
  x2: MaybeRef<number>
  y2: MaybeRef<number>
  z2?: MaybeRef<number>
  stroke?: MaybeRef<string>
  lineWidth?: MaybeRef<number>
}

/**
 * Line component
 */
export const line: Component3D<LineProps> = (props: LineProps) => {
  let cachedGeometry: Float32Array | null = null
  let cachedX1: number | null = null
  let cachedY1: number | null = null
  let cachedX2: number | null = null
  let cachedY2: number | null = null
  let cachedLineWidth: number | null = null
  
  return element({
    getBounds: (): Bounds => {
      const x1 = unref(props.x1)
      const y1 = unref(props.y1)
      const x2 = unref(props.x2)
      const y2 = unref(props.y2)
      const lineWidth = unref(props.lineWidth) || 1
      const halfLineWidth = lineWidth / 2

      const minX = Math.min(x1, x2) - halfLineWidth
      const minY = Math.min(y1, y2) - halfLineWidth
      const maxX = Math.max(x1, x2) + halfLineWidth
      const maxY = Math.max(y1, y2) + halfLineWidth

      return {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY
      }
    },

    draw: (node: GfxNode) => {
      const x1 = unref(props.x1)
      const y1 = unref(props.y1)
      const z = unref(props.z) ?? 0
      const x2 = unref(props.x2)
      const y2 = unref(props.y2)
      const stroke = unref(props.stroke)
      const lineWidth = unref(props.lineWidth) || 1
      const visible = unref(props.visible) ?? true
      const opacity = unref(props.opacity) ?? 1

      const rotation = unref(props.rotation) ?? 0
      const scaleX = unref(props.scaleX) ?? 1
      const scaleY = unref(props.scaleY) ?? 1

      if (!visible || opacity <= 0 || !stroke) return

      if (!cachedGeometry || 
          cachedX1 !== x1 ||
          cachedY1 !== y1 ||
          cachedX2 !== x2 ||
          cachedY2 !== y2 ||
          cachedLineWidth !== lineWidth) {
        cachedGeometry = createLineGeometry(0, 0, 0, x2 - x1, y2 - y1, lineWidth)
        cachedX1 = x1
        cachedY1 = y1
        cachedX2 = x2
        cachedY2 = y2
        cachedLineWidth = lineWidth
      }
      
      const color = parseColor(stroke)
      
      const transform = node.getCurrentTransform()
      
      const finalOpacity = opacity * transform.opacity
      color.a *= finalOpacity
      
      const world = composeLocal2D(transform, x1, y1, z, rotation, scaleX, scaleY)
      node.addShape(`line-${lineWidth}`, cachedGeometry, color, world)
    },

    deps: () => [
      unref(props.x1),
      unref(props.y1),
      unref(props.z),
      unref(props.x2),
      unref(props.y2),
      unref(props.stroke),
      unref(props.lineWidth),
      unref(props.visible),
      unref(props.opacity),
      unref(props.rotation),
      unref(props.scaleX),
      unref(props.scaleY)
    ]
  })
}
