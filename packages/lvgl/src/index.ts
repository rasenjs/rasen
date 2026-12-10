/**
 * @rasenjs/lvgl - LVGL bindings for Rasen
 *
 * Follows Rasen's three-phase function pattern:
 * Setup Phase -> Mount Phase -> Unmount Phase
 *
 * Use Tailwind-style class strings to build embedded UIs with LVGL.
 *
 * Note: This package is reactive-runtime agnostic.
 * Users choose their own reactivity (e.g., @rasenjs/reactive-signals).
 */

import {
  getReactiveRuntime,
  toValue,
  type PropValue,
  type Mountable
} from '@rasenjs/core'

// ============ LVGL Host Type ============

/**
 * LVGL Host - the native display/screen that elements mount to
 */
export interface LvglHost {
  /** Append a child element descriptor */
  appendChild(element: ElementDescriptor): void
  /**
   * Write one property of an already-mounted element.
   *
   * This is the only update primitive. A binding calls it when its source
   * changes; nothing else is touched, so there is no diff and no re-render.
   */
  update(element: ElementDescriptor, prop: string, value: unknown): void
  /** Register event handler */
  on(event: string, handler: () => void): () => void
}

/**
 * Element type mapping to LVGL objects
 */
export type ElementType =
  | 'obj' // lv_obj - base container
  | 'label' // lv_label - text label
  | 'btn' // lv_btn - button
  | 'img' // lv_img - image
  | 'slider' // lv_slider - slider
  | 'switch' // lv_switch - toggle switch
  | 'checkbox' // lv_checkbox - checkbox
  | 'textarea' // lv_textarea - text input
  | 'arc' // lv_arc - arc/gauge
  | 'bar' // lv_bar - progress bar
  | 'spinner' // lv_spinner - loading spinner
  | 'roller' // lv_roller - roller picker
  | 'dropdown' // lv_dropdown - dropdown
  | 'table' // lv_table - table
  | 'chart' // lv_chart - chart

/**
 * Element descriptor passed to the native runtime
 */
export interface ElementDescriptor {
  type: ElementType
  class: string
  text?: string
  src?: string // For images
  value?: number // For sliders, arcs, bars
  min?: number
  max?: number
  options?: string[] // For dropdowns, rollers
  children?: ElementDescriptor[]
  handlers?: Record<string, () => void>
}

// ============ Component Props ============

export interface DivProps {
  class?: PropValue<string>
  onClick?: () => void
  onLongPress?: () => void
  /**
   * Show this element only while the condition holds.
   *
   * The AOT lowering turns the one shape it can hoist — `cell.value === k` —
   * into a `bindHidden` on the widget, so a paged UI builds every page once and
   * hides the inactive ones instead of rebuilding the tree on a switch.
   */
  show?: PropValue<boolean>
  children?: Mountable<LvglHost>[]
}

export interface LabelProps {
  class?: PropValue<string>
  children: PropValue<string | number>
}

export interface TextProps {
  class?: PropValue<string>
  children: PropValue<string | number>
}

export interface ButtonProps {
  class?: PropValue<string>
  onClick?: () => void
  onLongPress?: () => void
  children?: Mountable<LvglHost>[]
}

export interface ImageProps {
  class?: PropValue<string>
  src: PropValue<string>
  onClick?: () => void
}

export interface SliderProps {
  class?: PropValue<string>
  value?: PropValue<number>
  min?: number
  max?: number
  onChange?: (value: number) => void
}

export interface SwitchProps {
  class?: PropValue<string>
  checked?: PropValue<boolean>
  onChange?: (checked: boolean) => void
}

export interface CheckboxProps {
  class?: PropValue<string>
  checked?: PropValue<boolean>
  label?: PropValue<string>
  onChange?: (checked: boolean) => void
}

export interface TextAreaProps {
  class?: PropValue<string>
  value?: PropValue<string>
  placeholder?: PropValue<string>
  onChange?: (value: string) => void
}

export interface ArcProps {
  class?: PropValue<string>
  value?: PropValue<number>
  min?: number
  max?: number
  startAngle?: number
  endAngle?: number
  onChange?: (value: number) => void
}

export interface BarProps {
  class?: PropValue<string>
  value?: PropValue<number>
  min?: number
  max?: number
}

export interface SpinnerProps {
  class?: PropValue<string>
  speed?: number
  arcLength?: number
}

export interface DropdownProps {
  class?: PropValue<string>
  options: PropValue<string[]>
  selected?: PropValue<number>
  onChange?: (index: number) => void
}

export interface RollerProps {
  class?: PropValue<string>
  options: PropValue<string[]>
  selected?: PropValue<number>
  onChange?: (index: number) => void
}

// ============ Binding ============

/**
 * Bind one property of a mounted element to a reactive source.
 *
 * This is the whole update model. A Rasen component is a *binding* tree, not a
 * render function: the element is created once, and each reactive prop gets a
 * subscription that writes that one property when its source changes. Nothing
 * is diffed, nothing is rebuilt, and the component body never runs again.
 *
 * `PropValue` covers all three source shapes, so the same call handles them:
 *
 * ```ts
 * label({ children: 'static' })        // plain value  → one write, no subscription
 * label({ children: count })           // ref/signal    → subscribed
 * label({ children: () => `${n}` })    // getter        → subscribed
 * ```
 *
 * The runtime's `subscribe` contract makes the static case free: a source that
 * collects no dependencies yields a no-op stop, and an unchanged value never
 * fires the callback. So there is no need to classify the source up front.
 */
function bindProp<T>(
  host: LvglHost,
  descriptor: ElementDescriptor,
  prop: string,
  source: PropValue<T>,
  transform?: (value: T) => unknown
): () => void {
  const read = (): T => toValue(source)
  const apply = (value: T): void => {
    host.update(descriptor, prop, transform ? transform(value) : value)
  }

  // Seed the first frame. `subscribe` deliberately does not fire on setup, so
  // without this the element would stay at its constructor default until the
  // first change.
  apply(read())

  return getReactiveRuntime().subscribe(read, apply)
}

/** Bind a prop only when the author supplied it. */
function bindOptional<T>(
  host: LvglHost,
  descriptor: ElementDescriptor,
  prop: string,
  source: PropValue<T> | undefined,
  transform?: (value: T) => unknown
): (() => void) | undefined {
  if (source === undefined) return undefined
  return bindProp(host, descriptor, prop, source, transform)
}

/** Collect the stop functions a mount produced. */
function runStops(stops: ((() => void) | undefined)[]): () => void {
  return () => {
    for (const stop of stops) stop?.()
  }
}

/**
 * Create a child host that appends into the parent descriptor.
 *
 * `update` is forwarded to the root host: a child element's native object is
 * owned by the root, so the child host is only a placement channel.
 */
function createChildHost(
  parentDescriptor: ElementDescriptor,
  root: LvglHost
): LvglHost {
  return {
    appendChild(element: ElementDescriptor) {
      parentDescriptor.children!.push(element)
    },
    update(element: ElementDescriptor, prop: string, value: unknown) {
      root.update(element, prop, value)
    },
    on(event: string, handler: () => void) {
      return root.on(event, handler)
    }
  }
}

/** Mount a list of children into `descriptor`, returning their stops. */
function mountChildren(
  children: Mountable<LvglHost>[] | undefined,
  descriptor: ElementDescriptor,
  host: LvglHost
): (() => void)[] {
  if (!children) return []
  const childHost = createChildHost(descriptor, host)
  const stops: (() => void)[] = []
  for (const child of children) {
    const stop = child(childHost, undefined)
    if (stop) stops.push(stop)
  }
  return stops
}

/** Register the event handlers a descriptor carries. */
function bindHandlers(
  host: LvglHost,
  descriptor: ElementDescriptor,
  handlers: Record<string, (() => void) | undefined>
): (() => void)[] {
  const stops: (() => void)[] = []
  for (const [event, handler] of Object.entries(handlers)) {
    if (!handler) continue
    descriptor.handlers![event] = handler
    stops.push(host.on(event, handler))
  }
  return stops
}

// ============ Components (Three-Phase Pattern) ============

/**
 * div - Container component (lv_obj)
 *
 * Setup creates nothing; mount creates the descriptor once and binds its
 * reactive props. The body runs exactly once per instance.
 */
export const div: (props: DivProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'obj',
      class: '',
      children: [],
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      ...bindHandlers(host, descriptor, {
        click: props.onClick,
        long_press: props.onLongPress
      })
    ]

    host.appendChild(descriptor)
    stops.push(...mountChildren(props.children, descriptor, host))

    return runStops(stops)
  }
}

/**
 * label - Label component (lv_label)
 *
 * `children` is bound to `text`, so `children: count` and
 * `children: () => \`${count.value}\`` both update in place.
 */
export const label: (props: LabelProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'label',
      class: '',
      text: ''
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindProp(host, descriptor, 'text', props.children, (v) => String(v))
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** text - Text component (alias for label) */
export const text: (props: TextProps) => Mountable<LvglHost> = (props) => {
  return label(props as LabelProps)
}

/** button - Button component (lv_btn) */
export const button: (props: ButtonProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'btn',
      class: '',
      children: [],
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      ...bindHandlers(host, descriptor, {
        click: props.onClick,
        long_press: props.onLongPress
      })
    ]

    host.appendChild(descriptor)
    stops.push(...mountChildren(props.children, descriptor, host))

    return runStops(stops)
  }
}

/** image - Image component (lv_img) */
export const image: (props: ImageProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'img',
      class: '',
      src: '',
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindProp(host, descriptor, 'src', props.src),
      ...bindHandlers(host, descriptor, { click: props.onClick })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/**
 * slider - Slider component (lv_slider)
 *
 * `value` is bound to the widget, and `onChange` reports the widget's own value
 * back to the author. The handler reads the widget rather than the prop: the
 * prop is the *source*, and during a drag the widget is ahead of it.
 */
export const slider: (props: SliderProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'slider',
      class: '',
      value: 0,
      min: props.min ?? 0,
      max: props.max ?? 100,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'value', props.value),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0))
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** switch - Toggle switch component (lv_switch) */
export const lvSwitch: (props: SwitchProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'switch',
      class: '',
      value: 0,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'value', props.checked, (v) => (v ? 1 : 0)),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0) !== 0)
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** checkbox - Checkbox component (lv_checkbox) */
export const checkbox: (props: CheckboxProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'checkbox',
      class: '',
      text: '',
      value: 0,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'text', props.label, (v) => String(v)),
      bindOptional(host, descriptor, 'value', props.checked, (v) => (v ? 1 : 0)),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0) !== 0)
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** textarea - Text input component (lv_textarea) */
export const textarea: (props: TextAreaProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'textarea',
      class: '',
      text: '',
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'text', props.value, (v) => String(v)),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(String(descriptor.text ?? ''))
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** arc - Arc/gauge component (lv_arc) */
export const arc: (props: ArcProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'arc',
      class: '',
      value: 0,
      min: props.min ?? 0,
      max: props.max ?? 100,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'value', props.value),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0))
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** bar - Progress bar component (lv_bar) */
export const bar: (props: BarProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'bar',
      class: '',
      value: 0,
      min: props.min ?? 0,
      max: props.max ?? 100
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindOptional(host, descriptor, 'value', props.value)
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** spinner - Loading spinner component (lv_spinner) */
export const spinner: (props: SpinnerProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'spinner',
      class: ''
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class)
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** dropdown - Dropdown component (lv_dropdown) */
export const dropdown: (props: DropdownProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'dropdown',
      class: '',
      options: [],
      value: 0,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindProp(host, descriptor, 'options', props.options),
      bindOptional(host, descriptor, 'value', props.selected),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0))
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

/** roller - Roller picker component (lv_roller) */
export const roller: (props: RollerProps) => Mountable<LvglHost> = (props) => {
  return (host: LvglHost) => {
    const descriptor: ElementDescriptor = {
      type: 'roller',
      class: '',
      options: [],
      value: 0,
      handlers: {}
    }

    const stops: ((() => void) | undefined)[] = [
      bindOptional(host, descriptor, 'class', props.class),
      bindProp(host, descriptor, 'options', props.options),
      bindOptional(host, descriptor, 'value', props.selected),
      ...bindHandlers(host, descriptor, {
        change: props.onChange
          ? () => props.onChange!(Number(descriptor.value ?? 0))
          : undefined
      })
    ]

    host.appendChild(descriptor)

    return runStops(stops)
  }
}

// ============ Tag names as data ============

/**
 * Every lowercase tag the LVGL host owns — pure data, for an app's
 * `unplugin-auto-import` bindings.
 *
 * This is the same contract `DOM_TAGS` from `@rasenjs/dom` provides: the host
 * ships its names, and *how* they bind is auto-import's own declarative
 * `imports` map. The AOT compiler resolves tags by name, so listing them here
 * is what lets a `.tsx` entry point use `<div>` / `<label>` with no import
 * statement — and what makes the same source compile for both hosts.
 *
 * ```ts
 * AutoImport({
 *   include: [/\.tsx$/],
 *   imports: [{ '@rasenjs/lvgl': [...LVGL_TAGS] }],
 * })
 * ```
 *
 * `switch` is a reserved word, so the tag is spelled `lvSwitch` — the same
 * alias the factory uses.
 */
export const LVGL_TAGS: readonly string[] = [
  'div',
  'label',
  'text',
  'button',
  'image',
  'slider',
  'lvSwitch',
  'checkbox',
  'textarea',
  'arc',
  'bar',
  'spinner',
  'dropdown',
  'roller',
  'Fragment',
]

// ============ App Runner ============

export type LvglApp = Mountable<LvglHost>

/**
 * The host the native side supplies.
 *
 * `update` is the whole native bridge: it writes one property of one
 * already-created LVGL object. The AOT runtime implements the same contract in
 * C, so the component layer is identical on both paths.
 */
export interface LvglRootHost extends LvglHost {
  /** Descriptors appended at the root, in order. */
  getElements(): ElementDescriptor[]
}

/** Root descriptor of the mounted tree, for the native host to consume. */
let __rootElement: ElementDescriptor | null = null
let __unmountFn: (() => void) | null = null

/**
 * Create the default host.
 *
 * Used when the caller does not supply one — a test, or a host that only wants
 * the descriptor tree. `update` is a no-op here because there is no native
 * object to write to; a real host overrides it.
 */
function createHost(): LvglRootHost {
  const elements: ElementDescriptor[] = []
  return {
    appendChild(element: ElementDescriptor) {
      elements.push(element)
    },
    update(_element: ElementDescriptor, _prop: string, _value: unknown) {
      // No native object behind this host.
    },
    on(_event: string, _handler: () => void) {
      return () => {}
    },
    getElements() {
      return elements
    }
  }
}

/**
 * run - Mount a LVGL application.
 *
 * Mounts once. There is no re-render: every reactive prop is a subscription
 * that writes its own property, so the component body never runs again. This is
 * the difference between a binding tree and a render function — a second call
 * to the body would rebuild the tree and throw away the native objects.
 *
 * `host` is optional. Supply one to receive `update` calls (the native bridge);
 * omit it to get the descriptor tree only.
 */
export function run(App: () => LvglApp, host?: LvglRootHost): void {
  if (__unmountFn) {
    __unmountFn()
    __unmountFn = null
  }

  const rootHost = host ?? createHost()
  const stop = App()(rootHost, undefined)
  __unmountFn = stop ?? null

  const elements = rootHost.getElements()
  __rootElement = elements[0] ?? null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as unknown as Record<string, unknown>).__rootElement = __rootElement
}

/**
 * __rerender - kept for the native host's ABI, but no longer re-renders.
 *
 * The native loop used to call this on every event, which unmounted and
 * rebuilt the whole tree. Bindings make that unnecessary: the tree is already
 * up to date by the time the event returns. Returning the existing root keeps
 * the native side working without reintroducing the rebuild.
 */
export function __rerender(): ElementDescriptor | null {
  return __rootElement
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(globalThis as unknown as Record<string, unknown>).__rerender = __rerender
