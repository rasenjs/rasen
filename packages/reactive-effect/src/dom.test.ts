/**
 * End-to-end check: the adapter drives the real DOM renderer.
 *
 * The conformance suite proves the runtime contract in isolation; this file
 * proves the thing the contract exists for — an Effect atom in a prop or a
 * child position updates the element when the atom changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { button, div, each, mount, when } from '@rasenjs/dom'
import { getReactiveRuntime } from '@rasenjs/core'
import { Atom } from 'effect/reactivity'
import { computed, ref, useReactiveRuntime } from '../src/index'

let container: HTMLElement

beforeEach(() => {
  useReactiveRuntime()
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  container.remove()
})

describe('with @rasenjs/dom', () => {
  it('renders a ref as a reactive text child', () => {
    const count = ref(0)
    const unmount = mount(div({}, count), container)

    expect(container.textContent).toBe('0')
    count.value = 5
    expect(container.textContent).toBe('5')
    unmount?.()
  })

  it('renders a computed as a reactive text child', () => {
    const count = ref(1)
    const doubled = computed(() => count.value * 2)
    const unmount = mount(div({}, doubled), container)

    expect(container.textContent).toBe('2')
    count.value = 4
    expect(container.textContent).toBe('8')
    unmount?.()
  })

  it('binds a ref to an attribute', () => {
    const id = ref('id-1')
    const unmount = mount(div({ id }), container)

    expect(container.querySelector('#id-1')).not.toBeNull()
    id.value = 'id-2'
    expect(container.querySelector('#id-2')).not.toBeNull()
    unmount?.()
  })

  it('accepts a plain Effect atom written through the runtime', () => {
    // An atom built with Effect's own API — not through this adapter — is a
    // ref too, because the augmentation makes `Ref<T>` an `Atom<T>`.
    const label = Atom.make('before')
    const unmount = mount(div({}, label), container)

    expect(container.textContent).toBe('before')
    getReactiveRuntime().setValue(label, 'after')
    expect(container.textContent).toBe('after')
    unmount?.()
  })

  it('updates an event handler target', () => {
    const count = ref(0)
    const unmount = mount(
      button({ onClick: () => (count.value += 1) }, count),
      container
    )

    const el = container.querySelector('button')!
    el.click()
    el.click()
    expect(container.textContent).toBe('2')
    unmount?.()
  })
})

describe('structural components', () => {
  it('re-renders a list when the atom changes', () => {
    const items = ref([{ id: 1, label: 'a' }, { id: 2, label: 'b' }])
    const unmount = mount(
      div({}, each(items, (item: { id: number; label: string }) => div({}, item.label))),
      container
    )

    expect(container.textContent).toBe('ab')
    items.value = [...items.value, { id: 3, label: 'c' }]
    expect(container.textContent).toBe('abc')
    unmount?.()
  })

  it('toggles a when() branch', () => {
    const visible = ref(false)
    const unmount = mount(
      div({}, when({ condition: visible, then: () => div({}, 'shown') })),
      container
    )

    expect(container.textContent).toBe('')
    visible.value = true
    expect(container.textContent).toBe('shown')
    unmount?.()
  })
})
