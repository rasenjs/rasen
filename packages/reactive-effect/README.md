# @rasenjs/reactive-effect

Effect (`effect-ts`) reactivity adapter for the Rasen reactive rendering framework.

## Installation

```bash
npm install @rasenjs/reactive-effect @rasenjs/core effect
```

## Overview

`@rasenjs/reactive-effect` adapts [Effect](https://effect.website)'s
`Atom` / `AtomRegistry` reactivity system for use with Rasen.

Effect's `Atom` is already a fine-grained, pull-based reactive node, and
`AtomRegistry` is the store that reads, writes and notifies. The adapter is
therefore mostly a translation layer — the atom itself **is** the ref:

| Rasen | Effect |
| ----- | ------ |
| `subscribe(getter, cb)` | a derived atom + `registry.subscribe` |
| `ref(value)` | a writable atom with a `.value` accessor |
| `unref(atom)` | `registry.get(atom)` |
| `setValue(atom, v)` | `registry.set(atom, v)` |
| `isRef(v)` | `Atom.isAtom(v)` (plus `AtomRef`) |

Because the ref is the atom, the native Effect API keeps working on the same
value: `registry.get`, `registry.set`, `Atom.map`, `get(atom)` inside a read
function, and so on.

## Quick Start

```typescript
import { computed, ref, useReactiveRuntime } from '@rasenjs/reactive-effect'

// Setup runtime (do this once at app startup)
useReactiveRuntime()

// A ref is a writable Effect atom with a `.value` accessor
const count = ref(0)
const doubled = computed(() => count.value * 2)

count.value = 5
doubled.value // 10
```

## API

### `createReactiveRuntime()`

Creates a Rasen-compatible reactive runtime backed by a new `AtomRegistry`.

```typescript
import { createReactiveRuntime } from '@rasenjs/reactive-effect'
import { setReactiveRuntime } from '@rasenjs/core'

const runtime = createReactiveRuntime()
setReactiveRuntime(runtime)
```

### `useReactiveRuntime()`

Convenience function that creates and sets the Effect reactive runtime.

```typescript
import { useReactiveRuntime } from '@rasenjs/reactive-effect'

useReactiveRuntime()
```

### `ref(value)`

Creates a writable atom with a `.value` accessor, so it reads like a Vue ref
while remaining a real Effect atom.

```typescript
import { ref } from '@rasenjs/reactive-effect'

const count = ref(0)

count.value // 0
count.value = 5
count.value // 5
```

### `computed(getter)`

Creates a derived atom with a read-only `.value` accessor. Dependencies are
tracked automatically; the value is cached until one of them changes.

```typescript
import { computed, ref } from '@rasenjs/reactive-effect'

const count = ref(1)
const doubled = computed(() => count.value * 2)

doubled.value // 2
count.value = 4
doubled.value // 8
```

### `unref(value)` / `setValue(ref, value)` / `isRef(value)`

The runtime primitives, exposed as standalone functions. `unref` reads an atom
(or an `AtomRef`) and returns anything else unchanged; `setValue` writes a
writable atom; `isRef` is true for atoms and `AtomRef`s.

```typescript
import { isRef, ref, setValue, unref } from '@rasenjs/reactive-effect'

const count = ref(0)

isRef(count) // true
unref(count) // 0
setValue(count, 3)
unref(count) // 3
```

### `fromAtomRef(atomRef)`

`AtomRef` is Effect's registry-free state cell. It has `.value` and
`.subscribe`, but it is **not** an `Atom`, so it cannot be read by a registry
directly. `fromAtomRef` bridges it into an atom (cached per `AtomRef`), which
makes it usable in props and child positions.

```typescript
import { AtomRef } from 'effect/reactivity'
import { fromAtomRef } from '@rasenjs/reactive-effect'

const name = AtomRef.make('Ada')
const nameRef = fromAtomRef(name)

name.set('Grace')
// nameRef now reads 'Grace'
```

## Using Effect Atoms

Once the runtime is set, import Effect's reactivity APIs directly. Atoms built
with `Atom.make`, `Atom.readable`, `Atom.writable`, `Atom.map` and friends are
all refs as far as Rasen is concerned.

```typescript
import { Atom, AtomRegistry } from 'effect/reactivity'

const registry = AtomRegistry.make()

// Writable state
const count = Atom.make(0)

// Derived state — `get` tracks the dependency
const doubled = Atom.readable((get) => get(count) * 2)

registry.set(count, 5)
registry.get(doubled) // 10

// Subscribe to changes
const stop = registry.subscribe(doubled, (value) => {
  console.log('Doubled:', value)
})

stop()
```

## With Rasen Components

```typescript
import { Atom } from 'effect/reactivity'
import { div, button, mount } from '@rasenjs/dom'
import { computed, ref, useReactiveRuntime } from '@rasenjs/reactive-effect'

useReactiveRuntime()

const count = ref(0)
const doubled = computed(() => count.value * 2)

const Counter = () => div(
  {},
  // a ref or a computed in a child position becomes a reactive text node
  div({}, doubled),
  button({ onClick: () => (count.value += 1) }, 'Increment')
)

mount(Counter(), document.body)
```

Atoms created with Effect's own API work the same way — the module
augmentation makes core's `Ref<T>` an `Atom<T>`:

```typescript
import { Atom } from 'effect/reactivity'
import { div, mount } from '@rasenjs/dom'
import { useReactiveRuntime } from '@rasenjs/reactive-effect'

useReactiveRuntime()

const label = Atom.make('before')

mount(div({}, label), document.body)
```

## Runtime Interface

The Effect runtime implements the Rasen `ReactiveRuntime` interface, plus a
`computed` helper:

```typescript
interface ReactiveRuntime {
  subscribe: (getter, callback) => () => void
  effectScope: () => { run, stop }
  ref: (value) => Ref
  unref: (value) => unwrappedValue
  setValue: (ref, value) => void
  isRef: (value) => boolean
}
```

`subscribe` is implemented as a derived atom: the getter runs inside the atom's
read function, so every atom it reads becomes a dependency and the registry
handles invalidation and notification. A getter that reads no atom collects no
dependency — the node is released immediately and the callback never fires
(the framework's static-binding contract). Equal values are skipped by the
registry's `atom.equals` gate (default `Object.is`).

## Why Effect?

- **Fine-grained** — atoms are pull-based nodes; only what actually changed is
  recomputed and notified
- **Composable** — `Atom.map`, `Atom.family`, `Atom.writable` and the rest of
  the atom toolkit work on the same values Rasen renders
- **Async-aware** — `AsyncResult` atoms carry loading/failure state, so a
  component can render all three without extra plumbing
- **One ecosystem** — the same `Effect` runtime that powers services, schemas
  and streams

## Limitations

- `AtomRef` is not an `Atom`, so it is accepted at runtime but not by the
  augmented `Ref<T>` type — wrap it with `fromAtomRef` to use it in props and
  child positions
- Each runtime owns one `AtomRegistry`; atoms are registry-agnostic, so a single
  runtime per application is all that is needed

## Learn More

- [Effect documentation](https://effect.website)
- [Rasen Core Documentation](https://github.com/rasenjs/rasen/tree/main/packages/core/README.md)

## License

MIT
