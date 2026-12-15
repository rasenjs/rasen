/**
 * Rasen DOM - DOM 渲染适配器
 */

export * from './components'
// `canvas` stays OUT of the barrel: a direct, named re-export is what lets a
// bundler drop the whole GL chain when an app never imports it, while
// `export *` would reach canvas.ts and its @rasenjs/gfx imports. Emitted
// `<canvas>` code references this binding by name — the app's auto-import
// config supplies `canvas` from this root (docs/COMPILE-DESIGN.md).
export { canvas, type CanvasProps } from './components/canvas'
// The browser image decoder for the `@rasenjs/core` image-adapter slot.
// `<canvas>` registers it lazily on first render; apps that load assets
// (GLB textures, Spine atlases) before mounting can register it up front.
export { domImageAdapter } from './image-adapter'
// The host's tag names as pure data — the binding half of JSX (the compiler
// emits bare calls; an app's auto-import `imports` map binds them, see
// www/guide/advanced/jsx).
export { DOM_TAGS } from './tags'
export { watchProp } from './utils'
export { hostHooks, type HostHooks } from './host-hooks'
export { MARKERS, isMarkerMatch, MARKER_DEBUG_MAP } from './marker-constants'
export {
  bindLookControls,
  setupKeyboard,
  type LookControlRefs,
  type BoundLookControls,
  type BindLookControlsOptions,
} from './input'

import type { Mountable, HostHooks } from '@rasenjs/core'
import { mount as coreMount } from '@rasenjs/core'
import { hostHooks } from './host-hooks'
import {
  createHydrationContext,
  setHydrationContext,
  getHydrationContext,
  isHydrating
} from './hydration-context'

// 导出 hydration 相关
export { getHydrationContext, isHydrating }

// 编译模板共享层（绑定 / 委托 / 槽位挂载）
export { configureEventDelegation } from './bindings'
export { mountSlot, collectHtml } from './template'

// 事件修饰器
export {
  // 底层函数
  modifier,
  // 链式入口
  mod,
  prevent,
  stop,
  capture,
  once,
  self,
  // 按键修饰器入口
  key,
  enter,
  esc,
  tab,
  space,
  del,
  up,
  down,
  left,
  right,
  // 事件委托
  delegated,
  // 插件导出（供自定义扩展）
  preventPlugin,
  stopPlugin,
  capturePlugin,
  oncePlugin,
  selfPlugin,
  eventPlugins,
  keyPlugins,
  enterPlugin,
  escPlugin,
  tabPlugin,
  spacePlugin,
  deletePlugin,
  upPlugin,
  downPlugin,
  leftPlugin,
  rightPlugin,
  // 类型
  type ModifierOptions,
  type ModifiedHandler,
  type EventModifierPlugin
} from './utils/index'

/**
 * 挂载组件到 DOM 元素
 *
 * 内部自动提供 DOM 宿主上下文（hostHooks），用户无需传 ctx。
 * 结构性组件（each/when/match）通过 com 托管的上下文自动获得 DOM 操作能力。
 *
 * @param mountable - Mountable 函数
 * @param container - 目标容器元素
 * @returns unmount 函数
 */
export function mount<T extends Element>(
  mountable: Mountable<T>,
  // The mountable's node type is its own; any element is a valid container, so
  // the two type arguments must not be unified (that rejected a mountable typed
  // `Mountable<HTMLElement>` mounted into a `HTMLDivElement` variable).
  container: Element
): (() => void) | undefined {
  // DOM hooks 显式传入——hooks 即上下文，无全局栈。
  // The cast is the flip side of not unifying T with the container: core's
  // mount() is generic over one node type, and Unmount carries `node?: Node`,
  // so the two spellings are invariant even though the runtime never cares.
  return coreMount(
    mountable as unknown as Mountable<Element>,
    container,
    hostHooks as unknown as HostHooks<Element>
  )
}

/**
 * 水合组件到已有 DOM 元素
 *
 * 复用服务端渲染的 HTML，而非重新创建 DOM
 *
 * @example
 * // 服务端已渲染: <div id="app"><button>Count: 0</button></div>
 * hydrate(App(), document.getElementById('app'))
 */
export function hydrate(
  component: Mountable<HTMLElement>,
  container: HTMLElement | null
) {
  if (!container) {
    throw new Error('Container element is null')
  }
  if (isHydrating()) {
    throw new Error(
      '[Rasen Hydration] hydrate() called while already hydrating. ' +
        'The hydration cursor is a module-level singleton; concurrent or ' +
        'nested hydration is not supported.'
    )
  }

  // 创建 hydration 上下文
  const ctx = createHydrationContext(container)
  setHydrationContext(ctx)

  try {
    // 执行组件（会复用已有 DOM）
    const unmount = mount(component, container)

    // 检查是否有未消费的节点并清理它们
    if (ctx.currentNode) {
      console.warn(
        '[Rasen Hydration] Extra nodes found in container after hydration, removing them'
      )
      // 移除所有剩余未被claim的节点
      let node: Node | null = ctx.currentNode
      while (node) {
        const next: Node | null = node.nextSibling
        node.parentNode?.removeChild(node)
        node = next
      }
      ctx.currentNode = null
    }

    return unmount
  } finally {
    // 清理上下文
    setHydrationContext(null)
  }
}
