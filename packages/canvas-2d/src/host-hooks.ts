/**
 * Canvas-2d 宿主钩子 —— 场景树对 `HostHooks` 的实现。
 *
 * 结构性组件（`each` / `when` / `match` / `fragment`）靠宿主能力给子节点定位：
 * 占位的标记、相对兄弟的插入、兄弟遍历。场景树三样都有（`children` 就是有序
 * 数组），所以它应当**提供**这些能力，而不是缺席降级成"只能顺序追加"。
 *
 * 缺席的代价不只是少一项优化：`com` 会把省略的 hooks 参数从当前挂载回填，
 * 于是"没有钩子"会静默变成"继承**外层**宿主的钩子"——canvas 子树里第一个
 * `each` 就会拿到 DOM 那套，对一个场景节点调 `insertBefore`。
 *
 * ⚠️ 刻意不提供 `batch`：batch 协议用 `firstChild`/`lastChild` 读行边界，并把
 * 行挂进一个**暂存宿主**再 flush 进真实父节点；而 `createNode` / `remove` 在
 * 闭包里捕获了挂载时的宿主，flush 过的行仍会从暂存宿主上摘除自己。缺省
 * `batch` 时引擎走标记路径，那条路径从不跨宿主移动节点。
 */

import type { HostHooks, TextHandle } from '@rasenjs/core'
import { renderContextFor } from './render-context'
import { createNode, type CanvasNode } from './node'

/** 结构变化即标脏：场景树是数组，改数组不会自己触发重绘。 */
function markDirty(node: CanvasNode): void {
  renderContextFor(node.ctx).markDirty()
}

/**
 * 标记是一个**真实的场景节点**，只是不画任何东西。
 *
 * 它必须是节点且必须留在 `children` 里：位置就是它的全部职责，而渲染器的
 * 前序遍历会对每个子节点调 `draw()`。`kind`（'w' / 'e' / 'i'）只对把标记内容
 * 编码进节点本身的宿主（DOM 注释）有意义，场景节点以引用区分，故忽略。
 */
function createMarker(parent: CanvasNode, _kind: string): CanvasNode {
  // `_kind` is unused: a scene node is identified by reference, not by a marker
  // payload. It used to be read (`kind.length`) purely to keep the parameter
  // "used" for the linter — which turned a wrong argument into a fault inside
  // `len()` instead of a harmless no-op.
  // Draws nothing, but stays transparent to the traversal: a marker is a
  // position, not a boundary — whatever ended up under it must still render.
  return createNode(parent, { draw: (_ctx, drawChildren) => drawChildren() })
}

/**
 * 在 `ref` 之前插入 `node`（`ref` 为 null 表示追加到末尾）；也用于移动已有节点。
 *
 * 契约关键：**必须紧贴 `ref` 之前**——引擎连续对同一个 `ref` 插入多个节点，
 * 靠"后插者紧贴 ref"把区间按原顺序排好；先取下标再 splice 也保证移动同一个
 * 父节点内的节点不会错位。
 */
function insert(
  parent: CanvasNode,
  node: CanvasNode,
  ref: CanvasNode | null
): void {
  // `CanvasNode.children` is declared `readonly`, and the bare-metal backend
  // resolves an array method through the declared element type — a `readonly`
  // receiver falls off that track and every call becomes a dynamic lookup. A
  // cast to the mutable array keeps the calls statically typed; the field is a
  // plain `CanvasNode[]` at runtime, `readonly` is the API's promise, not the
  // storage's type.
  const kids = parent.children as CanvasNode[]
  const from = kids.indexOf(node)
  if (from >= 0) kids.splice(from, 1)
  // 目标下标必须在摘除**之后**再算，否则同父移动会偏一位。
  const at = ref ? kids.indexOf(ref) : -1
  if (at < 0) {
    kids.push(node)
  } else {
    // 中间插入。裸机后端只接受 `splice` 的**删除**形态（插入形态只在动态轨
    // 有），所以把尾巴整段摘出来再补回，而不是就地 splice(at, 0, node)。
    const tail = kids.slice(at)
    kids.splice(at)
    kids.push(node)
    for (let i = 0; i < tail.length; i++) kids.push(tail[i])
  }
  markDirty(parent)
}

/** 摘除：走节点自己的 remove，它会停订阅、摘下自己并标脏。 */
function detach(node: CanvasNode): void {
  node.remove()
}

function nextSibling(node: CanvasNode): CanvasNode | null {
  const parent = node.parent
  if (!parent) return null
  const kids = parent.children as CanvasNode[]
  const i = kids.indexOf(node)
  return i < 0 ? null : (kids[i + 1] ?? null)
}

/**
 * 场景树没有文本节点——文本由 `text` 组件绘制。这里给出**空操作句柄**：
 * `fragment` 的契约（一个可插入的 node + 一个 update）被满足，但不凭空
 * 发明一个不可见的文本原语。
 */
function createText(
  parent: CanvasNode,
  content: string
): TextHandle<CanvasNode> {
  // The scene tree has no text nodes; `content` is part of the contract only.
  content.length
  const node = createNode(parent, { draw: (_ctx, drawChildren) => drawChildren() })
  return { node, update: () => {} }
}

/**
 * canvas-2d 场景树的宿主能力集。
 *
 * `batch`、`extractRange` 与 `boundedHost` 刻意缺席（见文件头注释）：
 * `batch` 会跨宿主移动节点，`extractRange` 是 DOM 逐节点 removeChild 常数因子
 * 的优化，`boundedHost` 用 `Proxy`——那在裸机编译器上是永久不支持的语法。
 * 三者都不影响正确性：缺 `boundedHost` 时引擎走 direct-append，只有**重排**
 * 的落位会退化（增删仍在正确位置），而设备上的场景本来就是整帧重绘。
 * 需要 `boundedHost` 的宿主（浏览器）用 `host-hooks-bounded.ts` 的
 * `canvasBoundedHostHooks`。
 */
export const canvasHostHooks: HostHooks<CanvasNode> = {
  // Inline wrappers, not the shorthand `{ createMarker, … }`. A bare function
  // name in a value position becomes a top-level-function thunk, and on the
  // bare-metal backend that thunk is reached through the closure ABI — which
  // supplies an `env` slot the callee's arity does not account for, so the
  // arguments land one place off. A wrapper is an ordinary closure and takes
  // the well-trodden path on every backend.
  createMarker: (parent, kind) => createMarker(parent, kind),
  createText: (parent, content) => createText(parent, content),
  insert: (parent, node, ref) => insert(parent, node, ref),
  detach: (node) => detach(node),
  nextSibling: (node) => nextSibling(node)
}
