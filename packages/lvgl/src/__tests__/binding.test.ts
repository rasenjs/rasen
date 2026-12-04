import { describe, it, expect, beforeEach } from 'vitest'
import { setReactiveRuntime } from '@rasenjs/core'
import { createReactiveRuntime, ref } from '@rasenjs/reactive-signals'
import {
  div,
  label,
  bar,
  button,
  run,
  type ElementDescriptor,
  type LvglHost
} from '../index'

/** A host that records every update, so a test can assert what was written. */
function recordingHost() {
  const elements: ElementDescriptor[] = []
  const updates: { prop: string; value: unknown }[] = []
  const handlers: Record<string, () => void> = {}
  const host: LvglHost & { getElements(): ElementDescriptor[] } = {
    appendChild(element) {
      elements.push(element)
    },
    update(_element, prop, value) {
      updates.push({ prop, value })
    },
    on(event, handler) {
      handlers[event] = handler
      return () => delete handlers[event]
    },
    getElements() {
      return elements
    }
  }
  return { host, elements, updates, handlers }
}

/** The signals runtime batches flushes on a microtask; let it run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  setReactiveRuntime(createReactiveRuntime())
})

describe('binding model', () => {
  it('mounts the tree exactly once', () => {
    let bodyRuns = 0
    const App = () => {
      bodyRuns++
      const count = ref(0)
      return div({ children: [label({ children: count })] })
    }
    run(App, recordingHost().host)
    expect(bodyRuns).toBe(1)
  })

  it('writes a static prop once and never subscribes', () => {
    const App = () => div({ class: 'p-4' })
    const { host, updates } = recordingHost()
    run(App, host)
    expect(updates).toEqual([{ prop: 'class', value: 'p-4' }])
  })

  it('updates a label in place when its signal changes', async () => {
    const count = ref(0)
    const App = () => div({ children: [label({ children: count })] })
    const { host, updates } = recordingHost()
    run(App, host)

    const before = updates.length
    count.value = 7
    await flush()
    expect(updates.slice(before)).toEqual([{ prop: 'text', value: '7' }])
  })

  it('updates a getter-derived label in place', async () => {
    const count = ref(1)
    const App = () =>
      div({ children: [label({ children: () => `Count: ${count.value}` })] })
    const { host, updates } = recordingHost()
    run(App, host)

    const before = updates.length
    count.value = 2
    await flush()
    expect(updates.slice(before)).toEqual([{ prop: 'text', value: 'Count: 2' }])
  })

  it('does not re-run the component body on change', async () => {
    let bodyRuns = 0
    const count = ref(0)
    const App = () => {
      bodyRuns++
      return div({ children: [label({ children: count })] })
    }
    run(App)
    count.value = 5
    await flush()
    expect(bodyRuns).toBe(1)
  })

  it('binds a bar value to a signal', async () => {
    const level = ref(10)
    const App = () => div({ children: [bar({ value: level, min: 0, max: 100 })] })
    const { host, updates } = recordingHost()
    run(App, host)

    const before = updates.length
    level.value = 42
    await flush()
    expect(updates.slice(before)).toEqual([{ prop: 'value', value: 42 }])
  })

  it('registers a click handler that mutates the signal', async () => {
    const count = ref(0)
    const App = () =>
      div({
        children: [
          button({ onClick: () => count.value++ }),
          label({ children: count })
        ]
      })
    const { host, handlers, updates } = recordingHost()
    run(App, host)

    const before = updates.length
    handlers.click()
    await flush()
    expect(count.value).toBe(1)
    expect(updates.slice(before)).toEqual([{ prop: 'text', value: '1' }])
  })

  it('stops updating after unmount', async () => {
    const count = ref(0)
    const App = () => div({ children: [label({ children: count })] })
    const { host, updates } = recordingHost()
    run(App, host)

    const before = updates.length
    // A second run() unmounts the first tree; its bindings must go quiet.
    run(() => div({}), recordingHost().host)
    count.value = 99
    await flush()
    expect(updates.slice(before)).toEqual([])
  })
})
