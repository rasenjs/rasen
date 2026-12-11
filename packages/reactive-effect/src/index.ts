/**
 * Effect (effect-ts) adapter
 * Adapts Effect's `Atom` / `AtomRegistry` reactivity system to Rasen.
 *
 * The atom itself IS the ref. Effect's `Atom` is already a fine-grained,
 * pull-based reactive node, and `AtomRegistry` is the store that reads, writes
 * and notifies — so the adapter is mostly a translation layer:
 *
 *   Rasen `subscribe`  →  a derived atom + `registry.subscribe`
 *   Rasen `ref`        →  a writable atom + a `.value` accessor
 *   Rasen `unref`      →  `registry.get` (or the build's `get` while tracking)
 *
 * Atoms created by `ref()` / `computed()` carry a `.value` accessor so they read
 * like Vue refs, but the native Effect API (`registry.get` / `registry.set`,
 * `get(atom)` inside a read function) keeps working unchanged.
 */

import { Atom, AtomRef, AtomRegistry } from 'effect/reactivity'
import {
  getReactiveRuntime,
  setReactiveRuntime,
  type ReactiveRuntime,
  type Ref,
} from '@rasenjs/core'

/**
 * The writable ref `ref()` hands out: an Effect `Atom` plus a `.value`
 * accessor (read = `registry.get`, write = `registry.set`).
 */
export type EffectRef<T> = Ref<T> & { value: T }

/**
 * The read-only ref `computed()` hands out: an Effect `Atom` plus a read-only
 * `.value` accessor.
 */
export type EffectComputed<T> = Ref<T> & { readonly value: T }

/**
 * Anything this runtime accepts as a ref: an Effect `Atom` (what the augmented
 * `Ref<T>` is) or an `AtomRef`, which is a separate flavor of reactive cell.
 */
export type EffectRefLike<T> = Ref<T> | AtomRef.ReadonlyRef<T>

/**
 * A Rasen runtime backed by an Effect `AtomRegistry`.
 *
 * Extends the core contract with `computed`, which is not part of
 * `ReactiveRuntime` (business code is expected to use the chosen library's own
 * derived-state API — here `Atom.readable` / `Atom.map`), and widens the
 * ref-taking members to also accept `AtomRef`.
 */
export interface EffectReactiveRuntime extends ReactiveRuntime {
  ref<T>(value: T): EffectRef<T>
  computed<T>(getter: () => T): EffectComputed<T>
  unref<T>(value: T | EffectRefLike<T>): T
  setValue<T>(ref: EffectRefLike<T>, value: T): void
}

// ─── AtomRef interop ───
//
// `AtomRef` is Effect's registry-free state cell: it has `.value` and
// `.subscribe`, but it is NOT an `Atom` (`Atom.isAtom` is false), so it cannot
// be read by a registry directly. A derived atom bridges it: the bridge
// subscribes to the ref for the lifetime of its node and pushes each change
// into the node with `setSelf`, which makes the ref a first-class dependency of
// everything that reads the bridge.
//
// Bridges are cached per ref so repeated `unref` / `subscribe` calls share one
// node instead of leaking a subscription each.

const bridges = new WeakMap<object, Atom.Atom<unknown>>()

/** Is this an `AtomRef` (mutable or read-only)? */
function isAtomRef(value: unknown): value is AtomRef.ReadonlyRef<unknown> {
  return value !== null && typeof value === 'object' && AtomRef.TypeId in value
}

/** The atom that mirrors an `AtomRef` inside a registry. */
function bridgeOf<T>(source: AtomRef.ReadonlyRef<T>): Atom.Atom<T> {
  let bridge = bridges.get(source)
  if (bridge === undefined) {
    bridge = Atom.readable(get => {
      get.addFinalizer(source.subscribe(value => get.setSelf(value)))
      return source.value
    })
    bridges.set(source, bridge)
  }
  return bridge as Atom.Atom<T>
}

/** Runtimes created by this package — how `activeRuntime` recognises its own. */
const ownedRuntimes = new WeakSet<object>()

/**
 * Creates an Effect reactive runtime.
 *
 * Each runtime owns one `AtomRegistry`; atoms are registry-agnostic, so a
 * single runtime per application is all that is needed.
 */
export function createReactiveRuntime(): EffectReactiveRuntime {
  const registry = AtomRegistry.make()

  // The `get` of the atom build currently running, when that build is one of
  // ours (a `computed` read or a `subscribe` getter). Reads go through it so
  // they register as dependencies; outside a build they go straight to the
  // registry, which reads without tracking.
  let tracking: Atom.AtomContext | null = null

  const read = <T>(atom: Atom.Atom<T>): T =>
    tracking === null ? registry.get(atom) : tracking(atom)

  /** Runs `fn` with `get` as the tracking context, restoring the previous one. */
  const track = <T>(fn: () => T, get: Atom.AtomContext): T => {
    const prev = tracking
    tracking = get
    try {
      return fn()
    } finally {
      tracking = prev
    }
  }

  // Currently-active effect scope (set by `effectScope().run`). Subscriptions
  // created while a scope is active register their stop function into it, so
  // stopping the scope releases every effect created inside in one call.
  let activeScope: { addCleanup(cleanup: () => void): void } | null = null

  const runtime: EffectReactiveRuntime = {
    /**
     * The renderer's subscription primitive (contract: ReactiveRuntime.subscribe).
     *
     * A subscription is itself a derived atom: the getter runs inside the atom's
     * read, so every atom it touches becomes a dependency and the registry owns
     * invalidation and notification. A first evaluation that collected no
     * dependencies (a purely static read) releases the node immediately — static
     * bindings cost zero subscriptions. Equal values are gated by the registry
     * through `atom.equals` (Object.is by default).
     */
    subscribe<T>(
      getter: () => T,
      callback: (value: T, oldValue: T) => void
    ): () => void {
      const effect = Atom.readable(get => track(getter, get))

      // Seed the baseline before listening: the registry never replays the
      // current value on subscribe, so the first callback is a real change.
      let prev: T = registry.get(effect)

      const stop = registry.subscribe(effect, value => {
        if (Object.is(value, prev)) return
        const oldValue = prev
        prev = value
        callback(value, oldValue)
      })

      // Static source: the first build collected no dependency, so nothing can
      // ever invalidate it — release the node and install nothing.
      if (registry.ensureNode(effect).parents.size === 0) {
        stop()
        return () => {}
      }

      if (activeScope !== null) activeScope.addCleanup(stop)
      return stop
    },

    effectScope(): {
      run<T>(fn: () => T): T | undefined
      stop(): void
    } {
      const cleanups: Array<() => void> = []
      let isActive = true

      const scope = {
        addCleanup(cleanup: () => void): void {
          if (isActive) cleanups.push(cleanup)
        },
        run<T>(fn: () => T): T | undefined {
          if (!isActive) return undefined
          const prev = activeScope
          activeScope = scope
          try {
            return fn()
          } finally {
            activeScope = prev
          }
        },
        stop(): void {
          if (!isActive) return
          isActive = false
          for (const cleanup of cleanups) cleanup()
          cleanups.length = 0
        },
      }

      return scope
    },

    ref<T>(value: T): EffectRef<T> {
      // The read function closes over `current` rather than returning the
      // initial value: a registry may drop an unobserved node and rebuild it
      // later, and a constant read would resurrect the initial value.
      let current = value
      const atom = Atom.writable<T, T>(
        () => current,
        (ctx, next) => {
          current = next
          ctx.setSelf(next)
        }
      )

      Object.defineProperty(atom, 'value', {
        configurable: true,
        enumerable: false,
        get: () => read(atom),
        set: (next: T) => registry.set(atom, next),
      })

      return atom as unknown as EffectRef<T>
    },

    computed<T>(getter: () => T): EffectComputed<T> {
      const atom = Atom.readable(get => track(getter, get))

      Object.defineProperty(atom, 'value', {
        configurable: true,
        enumerable: false,
        get: () => read(atom),
      })

      return atom as unknown as EffectComputed<T>
    },

    unref<T>(value: T | EffectRefLike<T>): T {
      // Vue semantics: unwrap a ref, leave everything else (including getters)
      // untouched — core's `toValue` handles the getter case.
      if (Atom.isAtom(value)) return read(value as Atom.Atom<T>)
      if (isAtomRef(value)) {
        return read(bridgeOf(value as AtomRef.ReadonlyRef<T>))
      }
      return value as T
    },

    setValue<T>(ref: EffectRefLike<T>, value: T): void {
      if (Atom.isAtom(ref)) {
        if (Atom.isWritable(ref)) registry.set(ref as Atom.Writable<T, T>, value)
        return
      }
      if (isAtomRef(ref)) {
        ;(ref as AtomRef.AtomRef<T>).set(value)
      }
    },

    isRef(value: unknown): boolean {
      return Atom.isAtom(value) || isAtomRef(value)
    },
  }

  ownedRuntimes.add(runtime)
  return runtime
}

// Create singleton runtime (lazily initialized)
let runtime: EffectReactiveRuntime | undefined

function getRuntime(): EffectReactiveRuntime {
  if (runtime === undefined) runtime = createReactiveRuntime()
  return runtime
}

/**
 * The runtime the convenience exports operate on.
 *
 * A ref and the components that subscribe to it have to share a registry, or a
 * write never reaches the component. So when the application installed one of
 * ours (`setReactiveRuntime(createReactiveRuntime())`), that is the one used;
 * otherwise the singleton is — and `useReactiveRuntime()` installs exactly that
 * singleton, so the two agree in the common case.
 */
function activeRuntime(): EffectReactiveRuntime {
  const installed = getReactiveRuntime()
  return ownedRuntimes.has(installed as EffectReactiveRuntime)
    ? (installed as EffectReactiveRuntime)
    : getRuntime()
}

/**
 * Convenience function that creates and sets the Effect reactive runtime.
 *
 * @example
 * ```ts
 * import { useReactiveRuntime } from '@rasenjs/reactive-effect'
 *
 * useReactiveRuntime()
 * ```
 */
export function useReactiveRuntime(): void {
  setReactiveRuntime(getRuntime())
}

/**
 * Convenient ref function — a writable Effect atom with a `.value` accessor.
 *
 * @example
 * ```ts
 * const count = ref(0)
 * count.value++          // registry.set
 * count.value            // registry.get
 * ```
 */
export function ref<T>(value: T): EffectRef<T> {
  return activeRuntime().ref(value)
}

/**
 * Convenient computed function — a derived Effect atom with a read-only
 * `.value` accessor.
 *
 * @example
 * ```ts
 * const count = ref(0)
 * const doubled = computed(() => count.value * 2)
 * doubled.value          // 0
 * ```
 */
export function computed<T>(getter: () => T): EffectComputed<T> {
  return activeRuntime().computed(getter)
}

/**
 * Convenient unref function — reads an atom (or `AtomRef`) through the active
 * runtime, and returns anything else as-is.
 */
export function unref<T>(value: T | EffectRefLike<T>): T {
  return activeRuntime().unref(value)
}

/**
 * Convenient setValue function — writes an atom (or `AtomRef`) through the
 * active runtime.
 */
export function setValue<T>(ref: EffectRefLike<T>, value: T): void {
  activeRuntime().setValue(ref, value)
}

/**
 * Convenient isRef function — true for Effect atoms and `AtomRef`s.
 */
export function isRef(value: unknown): boolean {
  return activeRuntime().isRef(value)
}

/**
 * Bridges an `AtomRef` into an `Atom` so it can be used where Rasen expects a
 * ref (props, child positions, `subscribe` getters).
 *
 * `AtomRef` is not an `Atom`, so it is accepted at runtime but not by the
 * augmented `Ref<T>` type. The bridge is cached: the same `AtomRef` always
 * yields the same atom.
 *
 * @example
 * ```ts
 * const name = AtomRef.make('Ada')
 * div({}, fromAtomRef(name))
 * ```
 */
export function fromAtomRef<T>(source: AtomRef.ReadonlyRef<T>): Ref<T> {
  return bridgeOf(source) as unknown as Ref<T>
}

/**
 * Module augmentation: turns core's placeholder `Ref<T>` into a real Effect
 * `Atom<T>`.
 *
 * Once this package is imported, core's `Ref<T>` *is* `effect/reactivity`'s
 * `Atom<T>`, so `Atom.make(0)`, `ref(0)` and `computed(...)` all drop straight
 * into props and child positions — exactly the `Ref<T>` components expect.
 */
declare module '@rasenjs/core' {
  interface Ref<T> extends Atom.Atom<T> {}
}
