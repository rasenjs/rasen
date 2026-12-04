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

type LvglIntrinsicElements = {
  div: Omit<DivProps, 'children'> & { children?: ElementChildren }
  label: Omit<LabelProps, 'children'> & { children?: TextChildren }
  text: Omit<TextProps, 'children'> & { children?: TextChildren }
  button: Omit<ButtonProps, 'children'> & { children?: ElementChildren }
  image: ImageProps
  slider: SliderProps
  /** `switch` is a reserved word, so the tag is spelled `lvSwitch`. */
  lvSwitch: SwitchProps
  checkbox: CheckboxProps
  textarea: TextAreaProps
  arc: ArcProps
  bar: BarProps
  spinner: SpinnerProps
  dropdown: DropdownProps
  roller: RollerProps
}

export namespace JSX {
  export interface IntrinsicElements extends LvglIntrinsicElements {}
  export type Element = JSXElement
  export interface ElementChildrenAttribute extends JSXElementChildrenAttribute {}
  export interface IntrinsicAttributes extends JSXIntrinsicAttributes {}
}
