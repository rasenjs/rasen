import type { PropValue, Mountable } from '@rasenjs/core'
import { getReactiveRuntime, rafSchedule, setImageAdapter, toValue } from '@rasenjs/core'
import type {
  CanvasNode,
  RenderContextOptions as Canvas2DRenderOptions
} from '@rasenjs/canvas-2d'
import type { GfxNode, GlContext, GpuCanvasContext, CameraConfig } from '@rasenjs/gfx'
import { createRoot as createCanvas2DRoot, canvasBoundedHostHooks, requestRedraw as requestCanvas2DRedraw } from '@rasenjs/canvas-2d'
import { createRoot as createGlRoot, createRootNode, getRenderContext, gfxHostHooks, WebGPURenderer, type WebGPURendererOptions, type WebGLRenderer as RenderContextType } from '@rasenjs/gfx'
import { domImageAdapter } from '../image-adapter'

/**
 * contextType → 渲染器节点与配置的类型映射。
 *
 * 仅类型层引用（运行时直接调用各渲染器包导出的 createRoot），
 * 用户写 `contextType: 'webgl'` 即自动获得 `Mountable<GfxNode>` 的
 * children 约束与强类型的 renderOptions —— 无字符串口袋、无 cast。
 */
interface HostTypes {
  '2d': { node: CanvasNode; rc: Canvas2DRenderOptions }
  webgl: { node: GfxNode; rc: import('@rasenjs/gfx').RenderContextOptions }
  webgl2: { node: GfxNode; rc: import('@rasenjs/gfx').RenderContextOptions }
  webgpu: { node: GfxNode; rc: import('@rasenjs/gfx').WebGPURendererOptions }
}

export interface CanvasProps<T extends keyof HostTypes = '2d'> {
  width: PropValue<number>
  height: PropValue<number>
  /** Element id — lets a stylesheet or host script address the canvas. */
  id?: PropValue<string>
  /** 渲染上下文类型；缺省 '2d'。决定 children 与 renderOptions 的类型 */
  contextType?: T
  /** WebGL 上下文属性（preserveDrawingBuffer 等）；'2d' 不接受 */
  contextOptions?: T extends '2d' ? never : WebGLContextAttributes
  /**
   * WebGPU only: the device, created by the caller via
   * `navigator.gpu.requestAdapter().requestDevice()`.
   *
   * Mounting is synchronous while requestDevice is async, so the device cannot
   * be created inside the bridge — the caller must have it ready before this
   * canvas mounts (await it in a ref, then render the canvas conditionally).
   */
  webgpuDevice?: T extends 'webgpu' ? GPUDevice : never
  /** 渲染器配置（clearColor/continuousRender 等），强类型，直通 createRoot */
  renderOptions?: HostTypes[T]['rc']
  /**
   * Camera configuration (WebGL family only — the 2D renderer has no
   * renderer-level camera; pan/zoom there is a `group` in the scene tree).
   * Accepts any PropValue form (plain object, reactive ref, or getter).
   *
   * - 3D perspective: `{ x, y, z, target, fov, ... }`
   * - 3D orthographic: `{ x, y, z, target }` (no fov)
   *
   * Merged into `renderOptions.camera` (top-level prop wins) and pushed
   * into the WebGL RenderContext reactively.
   */
  camera?: T extends '2d' ? never : PropValue<CameraConfig>
  dpr?: number
  className?: PropValue<string>
  style?: PropValue<Record<string, string | number>>
  children: Array<Mountable<HostTypes[T]['node']>>
}

/**
 * canvas - Canvas 元素组件
 *
 * 创建 `<canvas>` 元素并桥接到指定渲染上下文。子组件挂载在渲染器包
 * `createRoot` 物化的真实渲染根下 —— node 就是 node，没有中间造型。
 *
 * @example
 * ```typescript
 * import { canvas } from '@rasenjs/dom'
 * import { rect } from '@rasenjs/canvas-2d'
 * import { mesh } from '@rasenjs/gfx'
 *
 * // 2D（缺省）
 * canvas({ width: 400, height: 400, children: [rect({ ... })] })
 *
 * // WebGL —— children 自动收窄为 Mountable<GfxNode>[]
 * canvas({
 *   width: 800,
 *   height: 600,
 *   contextType: 'webgl',
 *   renderOptions: { clearColor: '#87CEEB', continuousRender: true },
 *   children: [mesh({ ... })]
 * })
 * ```
 */
export function canvas<T extends keyof HostTypes = '2d'>(
  props: CanvasProps<T>
): Mountable<HTMLElement> {
  // Assets-based components (Spine, textures) load images through the
  // @rasenjs/assets adapter slot. Registering inside the component's code
  // path — not at module load — keeps the adapter, and with it
  // @rasenjs/assets, tree-shaken out of apps that never render a `<canvas>`.
  setImageAdapter(domImageAdapter)
  return (domHost: HTMLElement) => {
    // 创建 canvas 元素
    const canvasEl = document.createElement('canvas')
    if (props.id !== undefined) {
      const id = toValue(props.id)
      if (id) canvasEl.id = id
    }

    // 设置尺寸（逻辑像素）
    const width = toValue(props.width)
    const height = toValue(props.height)

    // 获取 DPR
    // Cap the device pixel ratio at 2 (matches the original renderer): a 3x
    // display would otherwise quadruple the fragment work for no visible gain.
    const dpr =
      props.dpr ??
      (typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1)

    // 物理像素 = 逻辑像素 × DPR
    canvasEl.width = width * dpr
    canvasEl.height = height * dpr

    // CSS 样式使用逻辑像素
    canvasEl.style.width = `${width}px`
    canvasEl.style.height = `${height}px`

    // 设置样式
    //
    // The compiler normalises `className` to `class` on every JSX element, so
    // a `<canvas className="x">` arrives as `props.class`. Reading only
    // `className` silently dropped the class — which is how the scene canvas
    // ended up with no class at all. Accept both.
    const classProp = (props as { class?: PropValue<string> }).class ?? props.className
    if (classProp) {
      const className = toValue(classProp)
      if (className) canvasEl.className = className
    }

    if (props.style) {
      const style = toValue(props.style)
      if (style) {
        Object.entries(style).forEach(([key, value]) => {
          canvasEl.style.setProperty(key, String(value))
        })
      }
    }

    // A lost WebGL context is not the end of the canvas: the browser restores it
    // only if the event is handled. Without this the layer stays dead for the
    // rest of the session -- the scene simply stops drawing (models freeze, which
    // reads as "the animations broke") after the GPU drops the context, which a
    // large map bake can provoke.
    const contextType = (toValue(props.contextType) ?? '2d') as T
    if (contextType === 'webgl' || contextType === 'webgl2') {
      canvasEl.addEventListener('webglcontextlost', (event) => {
        event.preventDefault()
        console.warn('rasen: WebGL context lost; waiting for the browser to restore it')
      })
      canvasEl.addEventListener('webglcontextrestored', () => {
        console.warn('rasen: WebGL context restored')
      })
    }

    // 挂载到 DOM
    domHost.appendChild(canvasEl)

    // 获取渲染上下文（原生获取内联；不对外暴露 getter）
    // WebGPU: the device must be provided by the caller (requestDevice is async,
    // mounting is sync). The webgpu canvas context itself is acquired inline.
    // `toValue`, not a raw read: the compiler hands JSX attribute values over as
    // getters, so `webgpuDevice={props.device}` arrives as a function. Reading
    // it directly passed a thunk to `context.configure`, which rejected it as
    // "not a GPUDevice".
    const webgpuDevice =
      contextType === 'webgpu'
        ? (toValue((props as { webgpuDevice?: GPUDevice | (() => GPUDevice) }).webgpuDevice) as
            | GPUDevice
            | undefined)
        : undefined
    let ctx: unknown
    if (contextType === 'webgpu') {
      if (!webgpuDevice) {
        throw new Error(
          'contextType "webgpu" requires the `webgpuDevice` prop: create it first with\n' +
            '  await navigator.gpu.requestAdapter().requestDevice()\n' +
            '(requestDevice is async and this mount is sync, so it cannot happen here.)'
        )
      }
      ctx = canvasEl.getContext('webgpu')
    } else if (contextType === '2d') {
      ctx = canvasEl.getContext('2d')
    } else {
      // WebGL2-first policy: 'webgl' means "the GL family" — prefer a WebGL2
      // context and fall back to WebGL1 only when WebGL2 is unavailable
      // (WebGL1 is frozen: no new features). 'webgl2' stays explicit and
      // never downgrades.
      const attrs = props.contextOptions as WebGLContextAttributes | undefined
      ctx = contextType === 'webgl'
        ? (canvasEl.getContext('webgl2', attrs) ?? canvasEl.getContext('webgl', attrs))
        : canvasEl.getContext(contextType, attrs)
    }

    if (!ctx) {
      throw new Error(`Failed to get canvas context: ${String(contextType)}`)
    }

    // 对 2D context 应用 DPR 缩放
    if (contextType === '2d') {
      ;(ctx as CanvasRenderingContext2D).scale(dpr, dpr)
    }

    // React to size changes: keep drawingBuffer + logical size in sync so the
    // visible area grows with the window instead of stretching.
    const runtime = getReactiveRuntime()

    // 具象化真实渲染根：由对应渲染器包的官方入口完成。
    // 此后子组件挂在这棵真实的场景树下 —— node 就是 node。
    // 帧调度注入：宿主提供帧源（渲染器不再触达全局 BOM）。
    const schedule = rafSchedule()
    const glOptions = {
      logicalWidth: width,
      logicalHeight: height,
      schedule,
      ...(props.renderOptions ?? {}),
      // camera prop merges into renderOptions.camera (top-level prop wins)
      // Resolve reactive ref to plain object before passing to RenderContext
      camera:
        toValue(props.camera) ??
        (props.renderOptions as import('@rasenjs/gfx').RenderContextOptions | undefined)?.camera,
    }
    const root =
      contextType === 'webgpu'
        ? createRootNode(
            new WebGPURenderer(ctx as GpuCanvasContext, webgpuDevice as GPUDevice, {
              // Every scene option the GL path honours is forwarded — fog,
              // lighting and colorSpace are renderer-independent, and a host
              // that sets them expects them to apply on whichever backend runs.
              ...(toValue(props.renderOptions) as WebGPURendererOptions | undefined),
              schedule,
              // Logical size for camera math — the drawing buffer is dpr× larger.
              logicalWidth: width,
              logicalHeight: height,
              camera: toValue(props.camera) as { x?: number; y?: number; zoom?: number } | undefined,
            }),
            ctx
          )
        : contextType === '2d'
        ? createCanvas2DRoot(ctx as Parameters<typeof createCanvas2DRoot>[0], {
            schedule,
            // The backing store above is `cssSize * dpr`, and every 2D component
            // draws in CSS pixels. Without telling the renderer the ratio it
            // draws CSS coordinates into a dpr-scaled buffer, so the whole scene
            // lands at 1/dpr size in the top-left corner — on a Retina screen
            // that is every sprite and every tile at half scale, which reads as
            // the world being offset from the character's collision.
            resolution: dpr,
            ...toValue(props.renderOptions ?? {}),
          })
        : createGlRoot(ctx as GlContext, glOptions)
    // A 2D root is a plain scene node: the redraw request goes through the
    // RenderContext that owns the surface, not through a method copied onto the
    // node. gfx roots carry `requestRedraw` themselves.
    const requestRedraw =
      contextType === '2d'
        ? () => requestCanvas2DRedraw(ctx as Parameters<typeof requestCanvas2DRedraw>[0])
        : (root as GfxNode & { requestRedraw(): void }).requestRedraw.bind(root)

    // WebGL: capture the RenderContext once for reactive camera updates.
    // WebGPU: the root itself takes the BatchTarget/camera/resize role, so it is
    // used in place of the RenderContext for everything below. `getRenderContext`
    // is GL-only (it looks up a registry keyed by a WebGL context) and would
    // return undefined here.
    const glRc =
      contextType === '2d'
        ? null
        : contextType === 'webgpu'
          ? (root as { renderer: unknown }).renderer as unknown as RenderContextType
          : getRenderContext(ctx as GlContext)

    // 指针事件绑定（两个渲染器都有纯 dispatchPointer 入口）：DOM 适配器的
    // 职责——监听原生事件、换算画布本地坐标，再喂给渲染器的纯入口。
    // 渲染器自身不认识 addEventListener / PointerEvent。webgl 侧只有
    // click/pointerdown 消费者，多余事件类型无 handler 时自然忽略。
    const unbindPointer = bindCanvasPointerEvents(
      canvasEl,
      contextType === '2d'
        ? (root as unknown as Parameters<typeof bindCanvasPointerEvents>[1])
        : (glRc as unknown as Parameters<typeof bindCanvasPointerEvents>[1]),
    )

    const stopSizeWatch = runtime.subscribe(
      () => [toValue(props.width), toValue(props.height), dpr] as const,
      ([w, h]) => {
        canvasEl.width = w * dpr
        canvasEl.height = h * dpr
        canvasEl.style.width = `${w}px`
        canvasEl.style.height = `${h}px`
        if (contextType === '2d') {
          // canvas.width reset clears the transform — re-apply DPR scale.
          ;(ctx as CanvasRenderingContext2D).setTransform(dpr, 0, 0, dpr, 0, 0)
        } else if (contextType === 'webgpu') {
          // WebGPU ties its drawing buffer to the canvas size explicitly.
          ;((root as { renderer: unknown }).renderer as unknown as WebGPURenderer).resize(w, h)
        } else {
          // The WebGL projection aspect derives from the logical size, which
          // was captured at mount (before the first ResizeObserver callback —
          // usually a placeholder). Keep it in sync with the resized viewport,
          // otherwise the scene is drawn stretched after a resize.
          ;(glRc as RenderContextType).setLogicalSize(w, h)
        }
        // Drawing buffer was cleared by the resize — ask the renderer to
        // repaint (direct call; replaces the old 'rasen:resize' event).
        requestRedraw()
      },
    )

    // 子树换到了另一个宿主，必须显式传入**那个宿主自己**的钩子。传 undefined
    // 是不行的：com 会把省略的 hooks 从当前挂载回填，子树于是静默继承外层
    // DOM 那套，第一个 each 就会对一个场景节点调 insertBefore。
    const childUnmounts =
      contextType === '2d'
        ? (props.children as Array<Mountable<CanvasNode>>).map((child) =>
            child(root as unknown as CanvasNode, canvasBoundedHostHooks)
          )
        : (props.children as Array<Mountable<GfxNode>>).map((child) =>
            child(root as unknown as GfxNode, gfxHostHooks)
          )

    // Watch for camera prop changes and push them into the WebGL
    // RenderContext / the WebGPU renderer. The getter re-evaluates the
    // camera ref; a new config object each change defeats Object.is
    // equality → the camera recomputes its projection matrices.
    let stopCameraWatch: (() => void) | null = null
    if (glRc && contextType !== '2d') {
      const gpuRenderer = contextType === 'webgpu'
        ? ((root as { renderer: unknown }).renderer as unknown as { setCamera(cam: unknown): void } | null)
        : null
      stopCameraWatch = runtime.subscribe(
        () => toValue(props.camera),
        (cam) => {
          if (!cam) return
          if (gpuRenderer) gpuRenderer.setCamera(cam)
          else (glRc as RenderContextType).setCamera(cam as CameraConfig)
        },
      )
    }

    // 返回 unmount 函数
    return () => {
      stopCameraWatch?.()
      stopSizeWatch()
      unbindPointer?.()
      childUnmounts.forEach((unmount) => unmount?.())
      root.remove()
      canvasEl.remove()
    }
  }
}

/**
 * Bind delegated pointer listeners on the canvas element and feed the
 * renderer's pure dispatchPointer entry. Lives here (not in the renderer)
 * because addEventListener / coordinate translation are DOM knowledge.
 */
function bindCanvasPointerEvents(
  canvasEl: HTMLCanvasElement,
  root: { dispatchPointer(type: string, x: number, y: number): void; needsPointerEvents?: boolean },
): () => void {
  const toLocal = (e: PointerEvent & { offsetX?: number; offsetY?: number }): { x: number; y: number } | null => {
    if (typeof e.offsetX === 'number' && typeof e.offsetY === 'number') {
      return { x: e.offsetX, y: e.offsetY }
    }
    if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
      const r = canvasEl.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    return null
  }

  const types = ['click', 'pointerdown', 'pointerup', 'pointermove'] as const
  const handlers = types.map((type) => {
    const fn = (native: Event) => {
      const pt = toLocal(native as PointerEvent)
      if (pt && typeof root.dispatchPointer === 'function') {
        root.dispatchPointer(type, pt.x, pt.y)
      }
    }
    canvasEl.addEventListener(type, fn)
    return { type, fn }
  })
  return () => {
    for (const { type, fn } of handlers) {
      canvasEl.removeEventListener(type, fn)
    }
  }
}
