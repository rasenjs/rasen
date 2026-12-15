/**
 * The static-content path rests on one question: "can this prop ever change?".
 * `isReactiveValue` is the answer, so its semantics are the contract — a ref or
 * a getter (the compiler turns every non-literal JSX attribute into a getter)
 * is reactive; a literal, a plain object or a typed array is not.
 */

import { describe, expect, it } from 'vitest'
import { ref } from '@rasenjs/reactive-signals'
import { useReactiveRuntime } from '@rasenjs/reactive-signals'
import { isReactiveValue } from '../utils'

useReactiveRuntime()

describe('isReactiveValue', () => {
  it('treats a ref as reactive', () => {
    expect(isReactiveValue(ref(1))).toBe(true)
  })

  it('treats a getter as reactive — the form the compiler emits', () => {
    expect(isReactiveValue(() => 1)).toBe(true)
  })

  it('treats literals and data as static', () => {
    expect(isReactiveValue(0)).toBe(false)
    expect(isReactiveValue(1.83)).toBe(false)
    expect(isReactiveValue('#fff')).toBe(false)
    expect(isReactiveValue(true)).toBe(false)
    expect(isReactiveValue(undefined)).toBe(false)
    expect(isReactiveValue(null)).toBe(false)
  })

  it('treats geometry and colour arrays as data, not as reactivity', () => {
    expect(isReactiveValue({ vertices: new Float32Array(3) })).toBe(false)
    expect(isReactiveValue(new Float32Array(9))).toBe(false)
  })
})
