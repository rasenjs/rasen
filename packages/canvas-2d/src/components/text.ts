import type { Component2D } from '../node'
import type { PropValue } from '../types'
import { unref, pointerHandlersFrom, type CommonDrawProps } from '../utils'
import { createNode, type CanvasNode, type Context2D } from '../node'

/**
 * text 组件属性
 */
export interface TextProps extends Partial<CommonDrawProps> {
  text: PropValue<string>
  x: PropValue<number>
  y: PropValue<number>
  fill?: PropValue<string>
  font?: PropValue<string>
  /**
   * Pixels. Shorthand for the size part of `font`.
   *
   * A browser canvas has only the `font` string, so this looks redundant — but
   * every caller writes `fontSize={24}` and nothing read it, which left each
   * label at the 16px default. On the device that is not cosmetic: `font_for`
   * has exactly two faces, and a 24px score rendered at 16 is a size the author
   * never chose. Ignoring a declared prop is worse than not declaring it.
   */
  fontSize?: PropValue<number>
  textAlign?: PropValue<CanvasTextAlign>
  textBaseline?: PropValue<CanvasTextBaseline>
  letterSpacing?: PropValue<number>
  textDecoration?: PropValue<'underline'>
}


/**
 * text 组件 - 绘制文本
 */
export const text: Component2D<TextProps> = (
  props
) => {
  return (node: CanvasNode) => {
    /**
     * The resolved `font` string.
     *
     * `font` wins when given — it carries the family too — and `fontSize`
     * otherwise builds the `"<px>px sans-serif"` the canvas API expects.
     *
     * Declared here, inside the mount closure, for two reasons. A module-level
     * `fontOf(props)` would receive a `PropValue`-bearing props object, which
     * has no static layout — the device reads fields by fixed offsets, so the
     * callee read its argument at offsets holding something else and the frame
     * faulted. And it caches the string: a template literal builds a new string
     * per call, and `draw` runs every frame, so an unchanging `fontSize` was
     * allocating a fresh copy of `"24px sans-serif"` at 60 Hz.
     */
    let cachedFont: string | undefined = undefined
    const resolvedFont = (): string => {
      if (cachedFont !== undefined) return cachedFont
      const font = props.font ? unref<string>(props.font) : undefined
      if (font !== undefined) return (cachedFont = font)
      const size = props.fontSize ? unref<number>(props.fontSize) : undefined
      return (cachedFont = size !== undefined ? `${size}px sans-serif` : '16px sans-serif')
    }

    const n = createNode(node, {
    bounds: (ctx: Context2D) => {
      const textContent = unref<string>(props.text)
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const font = resolvedFont()
      const textAlign = props.textAlign ? unref<CanvasTextAlign>(props.textAlign) : 'start'
      const textBaseline = props.textBaseline
        ? unref<CanvasTextBaseline>(props.textBaseline)
        : 'alphabetic'
      const letterSpacing = props.letterSpacing ? unref<number>(props.letterSpacing) : 0

      ctx.font = font
      // 注意：不要设置 textAlign 和 textBaseline，因为我们只是用来测量
      
      let textWidth = 0
      
      // 如果有字间距，需要逐字符计算宽度（和 draw 保持一致）
      if (letterSpacing > 0) {
        const chars = textContent.split('')
        for (const char of chars) {
          textWidth += ctx.measureText(char).width + letterSpacing
        }
        textWidth -= letterSpacing // 最后一个字符不需要额外间距
      } else {
        textWidth = ctx.measureText(textContent).width
      }

      // 根据 textAlign 计算文本起始 x 坐标
      let textX = x
      if (textAlign === 'center') {
        textX = x - textWidth / 2
      } else if (textAlign === 'right' || textAlign === 'end') {
        textX = x - textWidth
      }
      // left/start 的情况，textX 就是 x

      const fontSize = parseFloat(font)
      let textY = y
      const textHeight = fontSize * 1.2

      if (textBaseline === 'middle') {
        textY = y - textHeight / 2
      } else if (textBaseline === 'top' || textBaseline === 'hanging') {
        // y 已经是顶部
      } else if (textBaseline === 'bottom' || textBaseline === 'ideographic') {
        textY = y - textHeight
      } else {
        textY = y - fontSize
      }

      const padding = 2
      return {
        x: textX - padding,
        y: textY - padding,
        width: textWidth + padding * 2,
        height: textHeight + padding * 2
      }
    },

    draw: (ctx: Context2D) => {
      const textContent = unref<string>(props.text)
      const x = unref<number>(props.x)
      const y = unref<number>(props.y)
      const fill = props.fill ? unref<string>(props.fill) : '#000000'
      const font = resolvedFont()
      const textAlign = props.textAlign ? unref<CanvasTextAlign>(props.textAlign) : 'start'
      const textBaseline = props.textBaseline
        ? unref<CanvasTextBaseline>(props.textBaseline)
        : 'alphabetic'
      const letterSpacing = props.letterSpacing ? unref<number>(props.letterSpacing) : 0
      const textDecoration = props.textDecoration
        ? unref<'underline'>(props.textDecoration)
        : undefined
      const opacity = props.opacity !== undefined
        ? (unref<number>(props.opacity))
        : 1

      // A text at zero opacity is invisible, and bailing out here is what keeps
      // a hidden overlay hidden. Relying on the alpha reaching the rasteriser is
      // not enough: `globalAlpha` is a plain field on the context object, and the
      // device context's `save`/`restore` only cover its C-side state — so a
      // scene that hides an overlay with `opacity={() => 0}` had both overlays'
      // words drawn on top of each other.
      if (opacity <= 0) return

      // text 不像 rect/image 那样走 withDrawProps 的 save/restore ——
      // 若在这里改 globalAlpha 而不恢复，本次绘制后 ctx 的 alpha 被永久污染，
      // 之后所有未显式传 opacity 的节点（如静态层）都会以污染后的 alpha 绘制。
      const prevAlpha = ctx.globalAlpha
      ctx.globalAlpha = prevAlpha * opacity

      ctx.fillStyle = fill
      ctx.font = font
      ctx.textAlign = textAlign
      ctx.textBaseline = textBaseline

      if (letterSpacing > 0) {
        // 逐字符绘制以支持字间距
        // 注意：逐字符绘制时需要使用 'left' 对齐，因为我们手动计算了起始位置
        ctx.textAlign = 'left'
        
        let currentX = x
        const chars = textContent.split('')

        // 调整起始位置（考虑textAlign）
        if (
          textAlign === 'center' ||
          textAlign === 'right' ||
          textAlign === 'end'
        ) {
          let totalWidth = 0
          for (const char of chars) {
            totalWidth += ctx.measureText(char).width + letterSpacing
          }
          totalWidth -= letterSpacing // 最后一个字符不需要额外间距

          if (textAlign === 'center') {
            currentX = x - totalWidth / 2
          } else {
            currentX = x - totalWidth
          }
        }

        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], currentX, y)
          const charWidth = ctx.measureText(chars[i]).width
          currentX += charWidth + letterSpacing
        }

        // 绘制下划线
        if (textDecoration === 'underline') {
          const totalWidth =
            currentX -
            (textAlign === 'center' ||
            textAlign === 'right' ||
            textAlign === 'end'
              ? (x - currentX + x) / 2
              : x)
          const fontSize = parseFloat(font)
          const underlineY = y + fontSize * 0.1
          const startX =
            textAlign === 'center'
              ? x - totalWidth / 2
              : textAlign === 'right' || textAlign === 'end'
                ? x - totalWidth
                : x

          ctx.save()
          ctx.strokeStyle = fill
          ctx.lineWidth = Math.max(1, fontSize * 0.05)
          ctx.beginPath()
          ctx.moveTo(startX, underlineY)
          ctx.lineTo(startX + totalWidth - letterSpacing, underlineY)
          ctx.stroke()
          ctx.restore()
        }
      } else {
        ctx.fillText(textContent, x, y)

        // 绘制下划线
        if (textDecoration === 'underline') {
          const metrics = ctx.measureText(textContent)
          const textWidth = metrics.width
          const fontSize = parseFloat(font)
          const underlineY = y + fontSize * 0.1

          let startX = x
          if (textAlign === 'center') {
            startX = x - textWidth / 2
          } else if (textAlign === 'right' || textAlign === 'end') {
            startX = x - textWidth
          }

          ctx.save()
          ctx.strokeStyle = fill
          ctx.lineWidth = Math.max(1, fontSize * 0.05)
          ctx.beginPath()
          ctx.moveTo(startX, underlineY)
          ctx.lineTo(startX + textWidth, underlineY)
          ctx.stroke()
          ctx.restore()
        }
      }

      ctx.globalAlpha = prevAlpha
    },

    on: pointerHandlersFrom(props),

    deps: () => [
      unref<string>(props.text),
      unref<number>(props.x),
      unref<number>(props.y),
      props.fill ? unref<string>(props.fill) : undefined,
      props.font ? unref<string>(props.font) : undefined,
      props.fontSize ? unref<number>(props.fontSize) : undefined,
      props.textAlign ? unref<CanvasTextAlign>(props.textAlign) : undefined,
      props.textBaseline ? unref<CanvasTextBaseline>(props.textBaseline) : undefined,
      props.letterSpacing ? unref<number>(props.letterSpacing) : undefined,
      props.textDecoration ? unref<'underline'>(props.textDecoration) : undefined,
      props.opacity ? unref<number>(props.opacity) : undefined
    ]
    })
    return () => n.remove()
  }
}
