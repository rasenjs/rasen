/**
 * Large-list behavior: the js-framework-benchmark shape.
 *
 * 1000 rows each watch one `selected` atom, and the list itself is an atom.
 * Two things have to hold for this to stay usable:
 *
 *  - a write to `selected` reaches every row (one atom, 1000 subscribers);
 *  - rows created during a list diff join `selected`'s subscriber set. The
 *    diff runs inside the atom's propagation pass, so a subscription created
 *    there must be registered rather than lost — the failure mode that made
 *    the alien-signals adapter defer delivery to a microtask.
 */
import { describe, expect, it } from 'vitest'
import { div, each, mount } from '@rasenjs/dom'
import { ref, useReactiveRuntime } from '@rasenjs/reactive-effect'

describe('stress', () => {
  it('1000 rows watching one selected atom', () => {
    useReactiveRuntime()
    const container = document.createElement('div')
    document.body.appendChild(container)

    const selected = ref(-1)
    const rows = ref(Array.from({ length: 1000 }, (_, i) => ({ id: i })))

    const unmount = mount(
      div({}, each(rows, (row: { id: number }) =>
        div({ class: () => (selected.value === row.id ? 'selected' : '') }, String(row.id))
      )),
      container
    )

    expect(container.querySelectorAll('.selected').length).toBe(0)
    selected.value = 500
    expect(container.querySelectorAll('.selected').length).toBe(1)
    selected.value = 501
    expect(container.querySelectorAll('.selected').length).toBe(1)
    expect(container.querySelector('.selected')!.textContent).toBe('501')

    // Rows created during a list diff must join `selected`'s subscriber set:
    // the diff runs inside the atom's propagation pass, so a subscription
    // created there has to be registered, not lost.
    rows.value = [...rows.value, { id: 1000 }]
    selected.value = 1000
    expect(container.querySelectorAll('.selected').length).toBe(1)
    expect(container.querySelector('.selected')!.textContent).toBe('1000')

    // Swap rows
    rows.value = rows.value.slice().reverse()
    expect(container.querySelectorAll('.selected').length).toBe(1)
    expect(container.querySelector('.selected')!.textContent).toBe('1000')

    unmount?.()
    container.remove()
  })
})
