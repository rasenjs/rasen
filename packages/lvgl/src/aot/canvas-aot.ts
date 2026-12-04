/**
 * @file canvas-aot.ts
 * @brief The `@rasenjs/canvas-2d` component set, in the AOT subset.
 *
 * `@rasenjs/canvas-2d` is written for a full JavaScript runtime: it uses
 * `export *` barrels, a reactive runtime for dependency tracking, and a
 * `Proxy`-based host adapter. FireflyTS compiles a strict subset — no
 * `export *`, no `Proxy`, no `void` — so the package cannot be compiled for the
 * device as it stands.
 *
 * What *is* portable is the drawing contract: every component is a function
 * that takes props and calls `CanvasRenderingContext2D` methods. That is the
 * whole of `rect`, `circle` and `text`. So this file is those three components
 * written against the same contract, with the parts the device cannot run
 * removed:
 *
 *   - **No `unref`.** A prop is a plain number or string. The AOT lowering
 *     already resolved every signal to a value before the component is called.
 *   - **No `deps`.** There is no reactive runtime to subscribe to. The game
 *     redraws by rebuilding the scene, which is what a 60 Hz loop does anyway.
 *   - **No `bounds`/`hit`.** There is no pointer input on this board.
 *
 * The result is the same drawing code the browser runs, so a component that
 * looks right in `examples/canvas-2d` looks right here.
 */

import { createNode } from './canvas-2d'
import { CanvasNode } from './canvas-2d'
import { DeviceContext2D } from './canvas'

/** A component: props in, a mountable that draws into a scene node. */
/**
 * A mounted component.
 *
 * An object, not a function: FireflyTS types a function *application* as `any`,
 * and an array element has to be `ref`. A node is an object, so returning one
 * keeps the element type correct at the call site.
 */
export interface Mounted {
  node: CanvasNode
}

/** A component: props in, a mountable out. */
export type Component2D<P> = (props: P) => (parent: CanvasNode) => Mounted

/** A rectangle. */
export interface RectProps {
  x: number
  y: number
  width: number
  height: number
  fill?: string
  stroke?: string
  lineWidth?: number
  cornerRadius?: number
}

/**
 * A rectangle, optionally with rounded corners.
 *
 * The rounded form uses `arcTo`, which is the same call the browser component
 * makes — the device context implements it for the right-angle case a rounded
 * rectangle needs.
 */
export const rect: Component2D<RectProps> = (props: RectProps) => {
  return (parent: CanvasNode): Mounted => {
    const node = createNode(parent, {
      draw: (ctx: DeviceContext2D) => {
        const r = props.cornerRadius
        if (r !== undefined && r > 0) {
          roundedRectPath(ctx, props.x, props.y, props.width, props.height, r)
          if (props.fill !== undefined) {
            ctx.fillStyle = props.fill
            ctx.fill()
          }
          if (props.stroke !== undefined) {
            ctx.strokeStyle = props.stroke
            ctx.lineWidth = props.lineWidth !== undefined ? props.lineWidth : 1
            ctx.stroke()
          }
        } else {
          if (props.fill !== undefined) {
            ctx.fillStyle = props.fill
            ctx.fillRect(props.x, props.y, props.width, props.height)
          }
          if (props.stroke !== undefined) {
            ctx.strokeStyle = props.stroke
            ctx.lineWidth = props.lineWidth !== undefined ? props.lineWidth : 1
            ctx.strokeRect(props.x, props.y, props.width, props.height)
          }
        }
      }
    })
    return { node: node }
  }
}

/** A circle. */
export interface CircleProps {
  x: number
  y: number
  radius: number
  fill?: string
  stroke?: string
  lineWidth?: number
}

export const circle: Component2D<CircleProps> = (props: CircleProps) => {
  return (parent: CanvasNode): Mounted => {
    const node = createNode(parent, {
      draw: (ctx: DeviceContext2D) => {
        ctx.beginPath()
        ctx.arc(props.x, props.y, props.radius, 6283)
        if (props.fill !== undefined) {
          ctx.fillStyle = props.fill
          ctx.fill()
        }
        if (props.stroke !== undefined) {
          ctx.strokeStyle = props.stroke
          ctx.lineWidth = props.lineWidth !== undefined ? props.lineWidth : 1
          ctx.stroke()
        }
      }
    })
    return { node: node }
  }
}

/** A text run. */
export interface TextProps {
  text: string
  x: number
  y: number
  fill?: string
  font?: string
  textAlign?: string
  textBaseline?: string
}

export const text: Component2D<TextProps> = (props: TextProps) => {
  return (parent: CanvasNode): Mounted => {
    const node = createNode(parent, {
      draw: (ctx: DeviceContext2D) => {
        ctx.font = props.font !== undefined ? props.font : '16px sans-serif'
        ctx.textAlign = (props.textAlign !== undefined ? props.textAlign : 'left') as CanvasTextAlign
        ctx.textBaseline = (props.textBaseline !== undefined ? props.textBaseline : 'top') as CanvasTextBaseline
        ctx.fillStyle = props.fill !== undefined ? props.fill : '#ffffff'
        ctx.fillText(props.text, props.x, props.y)
      }
    })
    return { node: node }
  }
}

/** The rounded-rectangle path, matching `@rasenjs/canvas-2d`'s `rect`. */
function roundedRectPath(
  ctx: DeviceContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): any {
  const maxR = Math.min(width, height) / 2
  const r = Math.min(Math.max(0, radius), maxR)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.arcTo(x + width, y, x + width, y + r, r)
  ctx.lineTo(x + width, y + height - r)
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r)
  ctx.lineTo(x + r, y + height)
  ctx.arcTo(x, y + height, x, y + height - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()
}
