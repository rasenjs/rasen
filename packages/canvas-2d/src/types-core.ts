/**
 * Types shared by the scene tree and the render context.
 *
 * These used to live in `node.ts`, which forced `render-context.ts` to import
 * from `node.ts` while `node.ts` imported the `RenderContext` class back from
 * `render-context.ts` — a cycle every bundler has to special-case and a
 * compile-time linker cannot resolve at all. The types have no runtime
 * surface, so they belong in a leaf module both sides can import.
 */

/**
 * domlike 画布表面 —— 替代 HTMLCanvasElement 的最小造型
 */
export interface CanvasSurface {
  readonly width: number
  readonly height: number
}

/**
 * 复用 DOM 的 2D 绘制上下文，仅把 canvas 成员覆写为自实现的表面造型
 * （原生 canvas: HTMLCanvasElement 收窄为 width/height 视图）。
 *
 * Written as an interface extending the DOM type rather than
 * `Omit<..., 'canvas'> & { canvas: ... }`: the intersection form is
 * equivalent to TypeScript but erases to nothing a consumer can read, so a
 * tool that only sees the declaration cannot tell the type has a `canvas`
 * member at all.
 */
export interface Context2D {
  readonly canvas: CanvasSurface


  // State
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  resetTransform(): void
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void
  translate(x: number, y: number): void
  scale(x: number, y: number): void
  rotate(angle: number): void

  // Style
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  globalAlpha: number
  globalCompositeOperation: GlobalCompositeOperation
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline

  // Paths
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void
  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void
  rect(x: number, y: number, w: number, h: number): void
  clip(): void

  // Drawing
  fill(): void
  stroke(): void
  fillRect(x: number, y: number, w: number, h: number): void
  strokeRect(x: number, y: number, w: number, h: number): void
  clearRect(x: number, y: number, w: number, h: number): void
  fillText(text: string, x: number, y: number, maxWidth?: number): void
  strokeText(text: string, x: number, y: number, maxWidth?: number): void
  measureText(text: string): TextMetrics
  // One signature rather than the DOM's three overloads: the AOT subset has no
  // overload resolution, and a single optional-tail signature accepts every
  // call the overloads do.
  drawImage(
    /**
     * An image, or a **host handle** for one.
     *
     * A browser passes an `Image`/`Canvas`; a device with no decoder passes the
     * number its build generated for a sprite sheet, and the host blits it.
     *
     * Typed `any` rather than `CanvasImageSource | number`: the AOT subset has
     * no union types, and it resolved the union to the object side, so a
     * numeric handle was rejected as "needs a ref, got an i32".
     */
    image: any,
    dx: number,
    dy: number,
    dw?: number,
    dh?: number,
    sx?: number,
    sy?: number,
    sw?: number,
    sh?: number
  ): void
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData
  putImageData(imageData: ImageData, dx: number, dy: number): void

  // Remaining members the DOM type carries; kept so a real
  // CanvasRenderingContext2D is assignable without a cast.
  lineDashOffset: number
  miterLimit: number
  shadowBlur: number
  shadowColor: string
  shadowOffsetX: number
  shadowOffsetY: number
  direction: CanvasDirection
  filter: string
  imageSmoothingEnabled: boolean
  imageSmoothingQuality: ImageSmoothingQuality
  letterSpacing: string
  wordSpacing: string
  fontKerning: CanvasFontKerning
  fontStretch: CanvasFontStretch
  fontVariantCaps: CanvasFontVariantCaps
  textRendering: CanvasTextRendering
  getLineDash(): number[]
  setLineDash(segments: number[]): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient
  createConicGradient(startAngle: number, x: number, y: number): CanvasGradient
  createPattern(image: CanvasImageSource, repetition: string | null): CanvasPattern | null
  isPointInPath(x: number, y: number): boolean
  isPointInStroke(x: number, y: number): boolean
  drawFocusIfNeeded(element: Element): void
  roundRect(x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | (number | DOMPointInit)[]): void
  reset(): void
  getTransform(): DOMMatrix
}

/** 轴对齐包围盒（世界坐标，未变换）。 */
export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}
