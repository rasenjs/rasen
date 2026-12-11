/**
 * N Hooks — 宿主能力集
 *
 * hooks 即上下文：由父级显式传递给 Mountable 的第二参数，
 * 无全局栈、无隐式注入。
 */

/**
 * 文本节点句柄
 *
 * createText 返回。node 供通用 insert/detach 使用；
 * update 承载文本独有的内容变更能力（标记等惰性节点无此需求，故不需要句柄）。
 */
export interface TextHandle<Node = unknown> {
  node: Node
  update: (v: string) => void
}

/**
 * 宿主操作钩子（统一造型）
 *
 * 结构性组件（each/when/match/fragment）需要宿主提供节点操作能力。
 * 所有成员可选：缺失时组件自动降级为"顺序追加"模式（无标记、无移动）。
 *
 * 三条造型原则：
 *  1. create* 只创建，一律返回游离节点——定位统一交给 insert
 *  2. insert 是唯一的定位原语（null = 追加），也用于移动已有节点
 *  3. 句柄只为携带节点特有能力（文本的 update），不重复通用操作
 *
 * 方法首参统一命名 parent——语义是「插入位置的父节点」，类型沿用 Node
 * （宿主与节点在同一类型空间：对 DOM 而言都是 Node，容器只是恰好有子节点的那个）。
 *
 * 序列契约（算法级硬约束）：
 *  标记与内容节点必须处于同一可遍历兄弟序列（nextSibling 游走路径是
 *  标记→内容→…→标记）。无法在内容序列中安插占位物的宿主
 *  （如每个子项都是真实原生控件的场景）不应提供 nextSibling，
 *  引擎会自动降级为顺序追加模式。
 *
 * 不同宿主实现不同：
 *  - DOM：Comment 标记 + insertBefore
 *  - HTML(SSR)：字符串标记 + chunk 拼接
 *  - React Native：Fabric 节点操作
 *  - WebGL/Canvas-2D：传空对象 {} 即可（全降级）
 */
export interface HostHooks<Node = unknown> {
  /**
   * 创建一个定位标记（DOM: Comment 节点；SSR: 字符串标记）。
   * 只创建不挂载——位置由随后的 insert 决定。
   * 水合模式下实现内部负责 claim 并校验已有节点。
   * `kind` 是标记内容字符串（如 'w'、'e'、'i'），宿主可自行映射。
   */
  createMarker?: (parent: Node, kind: string) => Node
  /**
   * 创建一个游离文本节点，返回句柄。
   * fragment 的文本子节点使用；canvas 等无文本概念可实现为空操作句柄。
   */
  createText?: (parent: Node, content: string) => TextHandle<Node>
  /**
   * 在 ref 之前插入节点（ref 为 null 表示追加到末尾）。也可用于移动已有节点。
   *
   * **容器归属规则（实现必须遵守）：**
   *  - `ref === null`：追加，容器就是 `parent`；
   *  - `ref !== null`：容器是 **`ref` 当前所在的节点**（DOM: `ref.parentNode`），
   *    不是 `parent`。
   *
   * 为什么 `ref` 权威：`parent` 是宿主引用，可能已失效；`ref` 是具体节点，
   * 它的位置永远是真的。而“把 node 放到 ref 紧邻之前”这个意图**只在 ref 现在
   * 所属的列表里可实现**。
   *
   * `parent` 为什么会失效——这是 `batch` 的既定行为（见下）：分支先建在
   * 暂存容器里，由 flush 搬进真实父节点，**搬完之后暂存容器成为游离空壳**；
   * 而在其中挂载过的结构性组件（when/each/match/fragment）已在闭包里缓存了
   * 它。因此组件之后每一次 `insert` 都会传入一个失效的 `parent`。
   *
   * 只要实现按上面的规则取值，在**两种状态下都正确**：目标仍在暂存容器里时
   * `ref.parentNode` 就是那个容器（写入仍被合并），已被 flush 时它已是真实父
   * 节点。而用 `parent` 取值只能对上第一种。
   *
   * 宿主引用不会失效的实现（如 canvas-2d/gfx 的 boundedHost 视图总是挂在真实
   * 父节点上）天然满足本规则，无需特别处理。
   */
  insert?: (parent: Node, node: Node, ref: Node | null) => void
  /** 将节点从树上摘除 */
  detach?: (node: Node) => void
  /** 下一个兄弟节点（供标记区间遍历使用） */
  nextSibling?: (node: Node) => Node | null
  /**
   * 有界宿主：返回 host 的视图，使子树的所有"追加"都落在 marker 之前。
   * 用于 when/match 分支和 each 列表项的定位挂载。
   * 视图必须**长期有效**（子树会缓存它），因此不能是会被搬空/游离的临时容器。
   * 提供它的宿主通常就不需要 `batch`（DOM 正是如此：用 batch 暂存，不提供本项；
   * canvas-2d/gfx 相反：不提供 batch，用本项做有界挂载）。
   */
  boundedHost?: (parent: Node, marker: Node) => Node
  /**
   * 批量插入优化提示。返回一个**暂存宿主**，在其上完成的挂载由 flush 一次性落位。
   * 缺省时引擎退化为逐个 insert。
   *
   * ⚠️ `parent` 只保证在 batch 打开期间有效：flush 把内容搬进真实父节点后，
   * 它就变成游离空壳。挂载在其上的子树会在闭包里缓存它，所以后续定位**必须**
   * 走 `insert` 的容器归属规则（见 `insert`），不能依赖这个 `parent`。
   * 这正是各宿主二选一的原因（见 `boundedHost`）。
   */
  batch?: (
    parent: Node
  ) => {
    parent: Node
    flush: (parent: Node, ref: Node | null) => void
  }
  /**
   * 区间批量摘除：一次性摘除 (start, end) 开区间内的所有节点（不含两端）。
   * DOM 实现优先走整段快速路径（区域覆盖宿主全部内容时等价于
   * textContent='' 的原生清空），否则退化为 Range.extractContents；
   * 缺省时引擎退化为 nextSibling 遍历 + 逐个 detach。
   * 用于 each 清空等批量卸载热路径——千行级清空时逐节点 removeChild
   * 的常数因子占主导。
   */
  extractRange?: (parent: Node, start: Node, end: Node) => void
  /**
   * 进入 "结构丢弃" 窗口：返回退出函数。
   *
   * 宿主在整段摘除后仍要逐实例跑 teardown（组件自清理）。此时区域内节点已
   * 不在树上，没有派发路径——DOM 宿主的 `removeEventListener` 因此是纯浪费
   * （千行 clear 实测 2000 次原生调用，占该 phase 的全部 DOM 操作）。
   * 引擎在整段摘除 + 逐实例 teardown 期间包住 `enterDiscard()`，宿主可让
   * 期间的事件移除变为 no-op。缺省（不提供）时行为不变。
   */
  enterDiscard?: () => () => void
}

// HostContext 概念已移除：hooks 即上下文，由父级显式传递给
// Mountable 的第二参数。未来扩展能力直接加入 HostHooks。
