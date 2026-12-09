import type { PropValue, Ref } from '../types'
import { getReactiveRuntime, hasReactiveRuntime } from '@rasenjs/core'

/**
 * 解包 Ref 或 Getter
 *
 * Deep unwrap: the JSX compiler emits attribute getters (`() => expr`) and
 * `expr` may ITSELF be a ref/computed, so keep unwrapping refs and getters
 * until a plain value settles.
 *
 * The getter test runs first. A getter is a closure, which is the common case
 * for an animated prop, and `typeof v === 'function'` settles it in one
 * comparison — the value never reaches the ref probe.
 *
 * The ref probe is gated on whether a host installed a runtime. `isRef` is
 * `typeof value === 'function' && REF_MARKER in value`, and `in` compiles to a
 * dictionary key walk: handed a closure it reads the header as a key array and
 * faults before the first frame. The device installs no runtime — a declared
 * scene is a static tree the host redraws on its own timer — so the probe is
 * skipped there and the guard costs one boolean.
 *
 * `hasReactiveRuntime` rather than a null check on the runtime: asking
 * `getReactiveRuntime()` creates the builtin implementation, so the field is
 * non-null the moment anything queries it.
 *
 * The declared type is explicit at the call site (`unref<number>(props.x)`), not
 * inferred from the argument: a `PropValue<T>` field resolves to `T`, so
 * inference would only recover `T` for the primitive cases.
 */
export function unref<T>(value: PropValue<T> | undefined): T {
  let v: unknown = value
  for (let depth = 0; depth < 5; depth++) {
    if (typeof v === 'function') {
      v = (v as () => unknown)()
    } else if (v !== null && typeof v === 'object' && hasReactiveRuntime()) {
      v = getReactiveRuntime().unref(v as Ref<unknown>)
    } else {
      break
    }
  }
  return v as T
}
