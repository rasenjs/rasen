import { describe, expect, it, vi } from 'vitest'
import { runReactiveRuntimeTests } from '@rasenjs/core/test-utils'
import { getReactiveRuntime, setReactiveRuntime, toValue } from '@rasenjs/core'
import { Atom, AtomRef } from 'effect/reactivity'
import {
  computed,
  createReactiveRuntime,
  fromAtomRef,
  isRef,
  ref,
  setValue,
  unref,
  useReactiveRuntime,
} from '../src/index'

runReactiveRuntimeTests('Effect Runtime', createReactiveRuntime)

describe('atom refs', () => {
  it('exposes the atom itself as the ref, with a .value accessor', () => {
    const count = ref(0)
    expect(Atom.isAtom(count)).toBe(true)
    expect(isRef(count)).toBe(true)
    expect(count.value).toBe(0)

    count.value = 5
    expect(count.value).toBe(5)
    expect(unref(count)).toBe(5)
  })

  it('keeps the native Effect API working on the same atom', () => {
    const runtime = createReactiveRuntime()
    const count = runtime.ref(0)

    // The ref IS an atom: registry.set / registry.get are the same write/read.
    setValue(count, 3)
    expect(unref(count)).toBe(3)
    expect(Atom.isWritable(count)).toBe(true)
  })

  it('does not treat plain values as refs', () => {
    expect(isRef(0)).toBe(false)
    expect(isRef('hello')).toBe(false)
    expect(isRef(null)).toBe(false)
    expect(isRef(undefined)).toBe(false)
    expect(isRef({})).toBe(false)
    expect(isRef(() => 1)).toBe(false)
  })
})

describe('computed', () => {
  it('derives from refs and updates when they change', () => {
    const count = ref(1)
    const doubled = computed(() => count.value * 2)

    expect(doubled.value).toBe(2)
    count.value = 5
    expect(doubled.value).toBe(10)
  })

  it('is read-only', () => {
    const doubled = computed(() => 1)
    expect(Object.getOwnPropertyDescriptor(doubled, 'value')?.set).toBeUndefined()
  })

  it('notifies subscribers of the derived value', async () => {
    const runtime = createReactiveRuntime()
    const count = runtime.ref(1)
    const doubled = runtime.computed(() => runtime.unref(count) * 2)
    const callback = vi.fn()

    runtime.subscribe(() => runtime.unref(doubled), callback)
    runtime.setValue(count, 4)

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith(8, 2)
  })
})

describe('AtomRef interop', () => {
  it('reads and writes an AtomRef through the runtime', () => {
    const runtime = createReactiveRuntime()
    const name = AtomRef.make('Ada')

    expect(runtime.isRef(name)).toBe(true)
    expect(runtime.unref(name)).toBe('Ada')

    runtime.setValue(name, 'Grace')
    expect(runtime.unref(name)).toBe('Grace')
  })

  it('subscribes to an AtomRef', () => {
    const runtime = createReactiveRuntime()
    const name = AtomRef.make('Ada')
    const callback = vi.fn()

    runtime.subscribe(() => runtime.unref(name), callback)
    name.set('Grace')

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith('Grace', 'Ada')
  })

  it('bridges an AtomRef into a ref usable in props and child positions', () => {
    const name = AtomRef.make('Ada')
    const bridged = fromAtomRef(name)

    expect(Atom.isAtom(bridged)).toBe(true)
    expect(unref(bridged)).toBe('Ada')

    name.set('Grace')
    expect(unref(bridged)).toBe('Grace')
  })
})

describe('useReactiveRuntime', () => {
  it('installs the runtime core consumes', () => {
    useReactiveRuntime()

    const runtime = getReactiveRuntime()
    const count = ref(0)

    // The installed runtime must recognise the refs this package hands out,
    // or a component's bindings would never see their changes.
    expect(runtime.isRef(count)).toBe(true)
    expect(runtime.unref(count)).toBe(0)
    expect(toValue(count)).toBe(0)
  })

  it('shares one registry between the installed runtime and the exports', () => {
    const runtime = createReactiveRuntime()
    setReactiveRuntime(runtime)

    // A ref made through the convenience export has to live in the same
    // registry as the one the renderer subscribes through, or writes are lost.
    const count = ref(0)
    const seen: number[] = []
    const stop = runtime.subscribe(
      () => unref(count),
      value => seen.push(value),
    )

    setValue(count, 1)
    stop()

    expect(seen).toEqual([1])
  })

  it('ignores a runtime it did not create', () => {
    const foreign = { ...createReactiveRuntime(), computed: undefined }
    setReactiveRuntime(foreign as never)

    // Falling back to the singleton keeps the exports self-consistent instead
    // of handing out refs the foreign runtime cannot read.
    const count = ref(0)
    expect(isRef(count)).toBe(true)
    expect(unref(count)).toBe(0)
  })
})
