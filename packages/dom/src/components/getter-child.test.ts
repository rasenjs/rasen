/**
 * A getter child must stay reactive.
 *
 * `{() => String(score.value)}` is the natural way to write a live counter, but
 * the host used to call it once, write the result as a static text node and
 * never look again — a score that renders 0 forever. A function child that
 * returns text is a getter, not a component, so it has to go through the same
 * `bindText` subscription a ref child does.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { useReactiveRuntime } from '@rasenjs/reactive-vue'
import { ref } from '@vue/reactivity'
import { span } from './index'

beforeEach(() => {
  useReactiveRuntime()
})

describe('getter children', () => {
  it('re-evaluates when the ref it reads changes', async () => {
    const score = ref(0)
    const host = document.createElement('div')

    span({ children: [() => String(score.value)] })(host)
    await new Promise((r) => setTimeout(r, 10))
    expect(host.textContent).toBe('0')

    score.value = 7
    await new Promise((r) => setTimeout(r, 10))
    expect(host.textContent).toBe('7')
  })

  it('still treats a component child as a component', () => {
    const host = document.createElement('div')
    let mounted = false

    span({
      children: [
        () => {
          mounted = true
          return () => {}
        },
      ],
    })(host)

    expect(mounted).toBe(true)
    expect(host.textContent).toBe('')
  })
})
