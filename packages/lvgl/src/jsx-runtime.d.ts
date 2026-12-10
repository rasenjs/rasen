/**
 * JSX runtime entry for @rasenjs/lvgl — TYPES ONLY (a hand-written `.d.ts`).
 *
 * Rasen compiles JSX away: the AOT backend lowers every node to a factory call
 * at build time (`packages/lvgl/src/aot/jsx.ts`), and the runtime backend
 * consumes the same factory calls. No `jsx()` call exists in a working build,
 * so this entry carries no runtime at all. It only has to resolve for
 * tsconfig's `jsxImportSource` type checking and carry the LVGL host's
 * `IntrinsicElements`.
 *
 * Use as `jsxImportSource` in tsconfig.json:
 *
 * ```json
 * { "jsxImportSource": "@rasenjs/lvgl" }
 * ```
 *
 * The tag set is the same list `LVGL_TAGS` exports as data for
 * `unplugin-auto-import`, so the editor and the compiler agree on what a tag
 * is by construction.
 */
import type {
  JSXElement,
  JSXElementChildrenAttribute,
  JSXIntrinsicAttributes,
  Mountable,
  PropValue,
} from '@rasenjs/core'
import type { CanvasIntrinsicElements, CanvasNode } from '@rasenjs/canvas-2d'
import type {
  ArcProps,
  BarProps,
  ButtonProps,
  CheckboxProps,
  DivProps,
  DropdownProps,
  ImageProps,
  LabelProps,
  LvglHost,
  RollerProps,
  SliderProps,
  SpinnerProps,
  SwitchProps,
  TextAreaProps,
  TextProps,
} from './index'

export declare function jsx(
  type: unknown,
  props: Record<string, unknown> | null,
  key?: string
): JSXElement

export declare function jsxs(
  type: unknown,
  props: Record<string, unknown> | null,
  key?: string
): JSXElement

export declare function jsxDEV(
  type: unknown,
  props: Record<string, unknown> | null,
  key?: string
): JSXElement

/** The host's Fragment — `<>…</>` lowers to an array of its children. */
export declare const Fragment: (props: { children?: unknown }) => JSXElement

/**
 * A widget's props, with `children` widened to what JSX can actually write.
 *
 * `LabelProps.children` is `PropValue<string | number>` — a text run. In JSX a
 * text run is written as children, so the type has to accept the same shapes
 * the lowering produces: a string, a number, a signal, or a getter.
 *
 * The array arm is not optional. TypeScript passes **two or more** children as
 * an array, so `<label>Count: {n.value}</label>` arrives as
 * `['Count: ', n.value]` — a text run with a hole, which is exactly what the
 * lowering turns into a template literal. Without the array arm that form is a
 * type error while the single-child form is not, which is a confusing way to
 * learn about JSX's calling convention.
 */
type TextChildren =
  | PropValue<string | number>
  | Array<PropValue<string | number>>

/** A container's children: elements, or an array of them. */
type ElementChildren = Mountable<LvglHost> | Mountable<LvglHost>[]

/** A canvas scene's children: components, or an array of them. */
type SceneChildren = Mountable<CanvasNode> | Mountable<CanvasNode>[]

/**
 * The `<canvas>` tag: a nested scene, not a widget.
 *
 * Everything under it is drawn by `@rasenjs/canvas-2d`, so the children are
 * scene components rather than mountables — and the compiler passes the
 * subtree through instead of lowering it to widgets.
 */
type CanvasTagProps = {
  width: number
  height: number
  /** Runs once per frame, before the scene is drawn. */
  onFrame?: (ctx: unknown) => unknown
  /** Runs on a key press while the canvas holds focus. */
  onKey?: (key: number) => unknown
  children?: SceneChildren
}

/**
 * Tags whose widget and scene meanings share a name.
 *
 * JSX has one entry per tag, and which meaning applies is decided by whether
 * the tag sits inside a `<canvas>` — something the type system cannot express.
 * Those three accept both shapes instead of picking one and rejecting the
 * other's valid usage.
 */
type SharedTags = 'arc' | 'image' | 'text'

type LvglIntrinsicElements = {
  div: Omit<DivProps, 'children'> & { children?: ElementChildren }
  label: Omit<LabelProps, 'children'> & { children?: TextChildren }
  canvas: CanvasTagProps
  text:
    | (Omit<TextProps, 'children'> & { children?: TextChildren })
    | CanvasIntrinsicElements['text']
  button: Omit<ButtonProps, 'children'> & { children?: ElementChildren }
  image: ImageProps | CanvasIntrinsicElements['image']
  slider: SliderProps
  /** `switch` is a reserved word, so the tag is spelled `lvSwitch`. */
  lvSwitch: SwitchProps
  checkbox: CheckboxProps
  textarea: TextAreaProps
  arc: ArcProps | CanvasIntrinsicElements['arc']
  bar: BarProps
  spinner: SpinnerProps
  dropdown: DropdownProps
  roller: RollerProps
}

export namespace JSX {
  /**
   * Both hosts' tags, in one namespace.
   *
   * The canvas scene tags are `@rasenjs/canvas-2d`'s: they are declared there
   * so every host that renders a canvas agrees on them, and merged here minus
   * the three that a widget already answers to.
   */
  export interface IntrinsicElements
    extends LvglIntrinsicElements,
      Omit<CanvasIntrinsicElements, SharedTags> {}
  export type Element = JSXElement
  export interface ElementChildrenAttribute extends JSXElementChildrenAttribute {}
  export interface IntrinsicAttributes extends JSXIntrinsicAttributes {}
}
