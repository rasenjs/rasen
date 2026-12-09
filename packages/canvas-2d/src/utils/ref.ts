import type { PropValue, Ref } from '@rasenjs/core'
import { getReactiveRuntime } from '@rasenjs/core'

/**
 * 解包 Ref 或 Getter
 *
 * Deep unwrap: the JSX compiler emits attribute getters (`() => expr`) and
 * `expr` may ITSELF be a ref/computed, so keep unwrapping refs and getters
 * until a plain value settles.
 *
 * The getter test runs first on purpose. `isRef` is
 * `typeof value === 'function' && REF_MARKER in value`, so it claims a closure
 * too — and on the AOT target that `in` is a dictionary key walk over a
 * non-dictionary, which faults. A getter is by far the common case here (every
 * animatable prop is one), so it is settled before `isRef` is consulted.
 *
 * The declared type is explicit at the call site (`unref<number>(props.x)`),
 * not inferred from the argument: a `PropValue<T>` field resolves to `T`, so
 * inference would only ever recover `T` for the primitive cases and `any` for
 * the rest.
 */
export function unref<T>(value: PropValue<T> | undefined): T {
  let v: unknown = value
  const rt = getReactiveRuntime()
  for (let depth = 0; depth < 5; depth++) {
    if (typeof v === 'function') {
      v = (v as () => unknown)()
    } else if (v !== null && typeof v === 'object' && rt.isRef(v)) {
      v = rt.unref(v as Ref<unknown>)
    } else {
      break
    }
  }
  return v as T
}
