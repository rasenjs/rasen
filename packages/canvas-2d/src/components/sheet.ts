import type { Component2D } from '../node'
import type { PropValue } from '../types'
import { unref, type CommonDrawProps } from '../utils'
import { createNode, type CanvasNode, type Context2D } from '../node'

/**
 * sheet 组件属性 - 一张精灵图的一帧
 *
 * `CommonDrawProps` is extended even though a sprite uses none of it: the props
 * object is built from the declared shape, and a shape without those fields
 * produced a struct that the runtime then read as a dictionary.
 */
export interface SheetProps extends CommonDrawProps {
  /** Index into the host's asset table. */
  asset: PropValue<number>
  x: PropValue<number>
  y: PropValue<number>
  width: PropValue<number>
  height: PropValue<number>
}

/**
 * sheet 组件 - 把一张精灵图的一帧画到画布上
 *
 * The device counterpart of `<image>`: there is no image decoder on the target,
 * so an "image" is an index into a table the build generated, and the frame is
 * part of that index (the converter emits one asset per frame). Five scalars,
 * which also makes it the cheapest node in a scene.
 *
 * Not interactive: `on` is present but empty, because `createNode` reads every
 * optional field of its options object and an absent field is a dictionary
 * lookup on an object that is not a dictionary.
 */
export const sheet: Component2D<SheetProps> = (props: SheetProps) => {
  return (node: CanvasNode) => {
    const n = createNode(node, {
      bounds: () => {
        const x = unref<number>(props.x)
        const y = unref<number>(props.y)
        const width = unref<number>(props.width)
        const height = unref<number>(props.height)
        return { x, y, width, height }
      },

      draw: (ctx: Context2D) => {
        const asset = unref<number>(props.asset)
        const x = unref<number>(props.x)
        const y = unref<number>(props.y)
        const width = unref<number>(props.width)
        const height = unref<number>(props.height)
        if (width <= 0 || height <= 0) return
        // Through `drawImage`, not through a host handle.
        //
        // The handle is a device concept and the shared `Context2D` does not
        // carry it — reading it here returned undefined and the sprite silently
        // never drew. `drawImage` is a required member of the interface, and on
        // a host with no decoder the five-argument form is exactly "blit this
        // asset here", which is what a sprite needs.
        ctx.drawImage(asset, x, y, width, height)
      },

      hit: (px: number, py: number) => {
        const x = unref<number>(props.x)
        const y = unref<number>(props.y)
        const width = unref<number>(props.width)
        const height = unref<number>(props.height)
        return px >= x && px <= x + width && py >= y && py <= y + height
      },

      on: undefined,

      deps: () => [
        unref(props.asset),
        unref(props.x),
        unref(props.y),
        unref(props.width),
        unref(props.height),
      ],
    })
    return () => n.remove()
  }
}
