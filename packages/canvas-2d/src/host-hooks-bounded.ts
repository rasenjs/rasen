/**
 * @file host-hooks-bounded.ts
 * @brief `boundedHost` — 让子树的追加落在 `ref` 之前。
 *
 * 与 `host-hooks.ts` 分开放，是因为它用 `Proxy`：浏览器里安全（这里是普通
 * 对象，不存在 DOM 那些 `Illegal invocation`），但裸机编译器把 `Proxy` 列为
 * 永久不支持，一个 `new Proxy` 就能让整个模块在设备上编译失败。拆出来之后，
 * 设备只导入 `canvasHostHooks`，浏览器导入 `canvasBoundedHostHooks`。
 */

import type { CanvasNode } from './node'
import { canvasHostHooks } from './host-hooks'

/**
 * 有界宿主：返回 `parent` 的视图，使子树的**追加都落在 `ref` 之前**。
 *
 * 组件挂载时只做一件事——`createNode` 里的 `parent.children.push(node)`，
 * 所以重定向 `push` 就够了。其余数组操作（`indexOf` / `splice`）必须继续作用
 * 在**真实**数组上：行节点的 `remove()` 正是用它们把自己摘下来的。
 *
 * 用 Proxy 是安全的：这里的宿主是普通对象，不存在 DOM 那些方法的
 * `Illegal invocation` 问题；每个列表行创建时只建一次，不在热循环里。
 */
function boundedHost(parent: CanvasNode, ref: CanvasNode): CanvasNode {
  const real = parent.children
  const childrenView = new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'push') {
        return (node: CanvasNode) => {
          const at = target.indexOf(ref)
          target.splice(at < 0 ? target.length : at, 0, node)
          return target.length
        }
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    }
  }) as readonly CanvasNode[] as CanvasNode[]

  return new Proxy(parent, {
    get(target, prop, receiver) {
      if (prop === 'children') return childrenView
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

/**
 * canvas-2d 场景树的宿主能力集，附带 `boundedHost`。
 *
 * 浏览器与模拟器用这一份；裸机用 `canvasHostHooks`（无 `Proxy`）。
 */
export const canvasBoundedHostHooks = {
  ...canvasHostHooks,
  boundedHost
}
