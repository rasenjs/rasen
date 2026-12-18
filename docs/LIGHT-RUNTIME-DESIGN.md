# Light-Runtime Design — pushing static hoisting to every host

> Status: **Proposal** (not yet implemented). Supersedes the scope of
> [COMPILE-DESIGN.md](./COMPILE-DESIGN.md), which stays valid as the DOM
> backend's reference detail.
>
> Goal: turn Rasen into a *light-runtime* framework. Everything that can be
> decided at build time is decided at build time; what ships is a small set of
> primitives per host.

## 1. Three dimensions, one problem

| # | Dimension | Question it answers at build time |
|---|---|---|
| ① | Reactivity deduction | "Which reactive library does this app use, and what do its reads/writes become in *our* runtime?" |
| ② | Standard-syntax substitution | "Is this `.map()` / `&&` / `?:` a structural node (list / branch), not a value?" |
| ③ | Host hoisting | "What part of this tree is static, and how does *this* host acquire a node and write a value onto it?" |

All three exist in embryonic form. None of them is a system, because each is
wired to exactly one consumer and the wiring is hard-coded:

- ① has a contract and a library-agnostic pass, but **one** adapter and **one**
  consumer (the LVGL AOT lowering). The bundler pipeline never runs it.
- ② is **off by default**, deliberately narrow, and — decisively — its output
  *disables* ③: the hoisting pass bails out on any element-producing child
  expression, so `each` / `when` always run on the un-hoisted factory path.
- ③ is complete for the DOM and hard-codes the DOM into the compiler
  (HTML strings, `childNodes` indices, `on[A-Z]`, a duplicated
  property/attribute table). Every other host wrote its own lowering instead
  (LVGL) or has none (RN, canvas-2d, lynx, gfx, html).

## 2. Inventory — what exists today

### ① Reactivity deduction

| Piece | Where | State |
|---|---|---|
| Contract `EraseAdapter` (`read` / `write` / `declare` → `toRead` / `toWrite` / `toDeclare`) | `packages/core/src/erase.ts` | Solid. Host supplies the rewrite; the library supplies recognition. |
| Library-agnostic pass (`erase`, `collectCellDeps`, `collectCellWrites`, `inlineHelpers`, `normaliseExpression`, `templateFormat`, `staticString`) | `packages/compiler/src/erase.ts` | Solid. AST → AST, output is ordinary TS. |
| Adapters | `packages/reactive-signals/src/erase.ts` | **Only one library.** Two flavours: DOM (≈ identity) and LVGL (`get` / `set` / `signal`). |
| Adapters for vue / alien-signals / nanostores / effect | — | **Missing.** Those packages only ship a `ReactiveRuntime` adapter, not an `EraseAdapter`. |
| Import erasure | — | **Missing.** `erase()` rewrites reads/writes/declarations but leaves `import { ref } from 'vue'` in place, so the dependency stays in the bundle. |
| Pipeline integration | `packages/compiler/src/unplugin.ts` | **Missing.** The bundler pipeline is structural → hoisting → attribute getters → JSX elimination → HMR. Erasure is not in it. |

### ② Standard-syntax substitution

`packages/compiler/src/structural.ts` rewrites, in child position only:

```
{rows.map((r) => <Row item={r} />)}  → each({ of: () => rows, children: (r) => … })
{open && <Panel />}                  → when({ condition: () => open, then: () => … })
{ready ? <Stage /> : <Spinner />}    → when({ condition, then, else })
```

Known limits (all deliberate, all documented in the file header):

- Opt-in (`structural: false` by default), because the output calls
  `each` / `when`, which only a Rasen host has.
- Narrow shapes: expression-bodied arrow returning exactly one JSX node; `&&`
  with a non-JSX left side; a ternary whose arms are both JSX or whose alternate
  is nullish.
- `each` tracks instances through a `WeakMap` keyed on the item
  (`T extends object`), so a list of primitives cannot be rewritten at all.
- **No composition with ③.** `containsJsxOrArray` in
  `packages/compiler/src/core.ts` returns `null` (whole-subtree fallback) for
  any child expression that produces elements or arrays — which is exactly what
  this pass produces.

### ③ Host hoisting

| Host | State |
|---|---|
| DOM | Complete: frontend `packages/compiler/src/core.ts` (1269 lines, DOM-specific), runtime `packages/dom/src/template.ts` + `bindings.ts`. Hydration and SSR share the template walk. |
| LVGL | Own pipeline: `packages/lvgl/src/aot/jsx.ts` (JSX → factory calls) + `lower.ts` (factory calls → LVGL calls). Does **not** reuse the hoisting pass; re-implements text runs, attribute handling and tag knowledge. |
| React Native | `packages/react-native/src/babel/index.ts` runs JSX elimination + HMR only. No hoisting. |
| canvas-2d / gfx / lynx / html / gpui | No hoisting. |

DOM-specific knowledge currently living **inside** the compiler:

- the tag set `DEFAULT_INTRINSIC_TAGS` (mirrors `core/html-tags`, kept in sync
  by a test),
- `TAG_SPECIFIC_PROPERTIES` / `COMMON_DOM_PROPERTIES` / `isDOMProperty`
  (duplicates the table in `packages/dom/src/bindings.ts`),
- `on[A-Z]` → lowercase event name,
- HTML-string accumulation + `child(parent, index)` navigation,
- `escapeHtml` / `escapeAttr` / `__RASEN_SSR__` string branch.

## 3. Core judgment

The three dimensions are three facets of **one host-agnostic IR**:

```
JSX source
  │
  ├─ ② structural rewrite      (must run first: needs raw JSX children)
  ├─ ① reactivity erasure      (yields the cell set + per-binding dependency sets)
  └─ ③ static/dynamic analysis
        │
        ▼
   IR:  Element · Text · Bind · Slot · Each · When · Component
        │
        ▼
   HostTarget backends
        ├─ dom      → template() + child() + bind*          (reference backend)
        ├─ lvgl     → lv_*_create + rasen_bind_*            (AOT)
        ├─ rn       → Fabric node ops
        └─ canvas   → node tree + draw props
```

Two consequences:

1. **The IR is the deliverable, not the DOM compiler.** Until the IR exists,
   every new host costs a second lowering pass, and ① and ② cannot be shared.
2. **Order is a correctness constraint, not a preference.** ② must see raw JSX;
   ③ must see the author's raw attribute expressions (wrapping them in getters
   first produces `() => () => expr`); ① must see the expressions ③ classified.

## 4. The IR

Host-agnostic, serializable, and *lossless enough* that a backend can always
fall back.

```ts
interface IRModule {
  components: IRComponent[]
  /** Reactive cells declared in the module, after ①. */
  cells: CellDecl[]
}

interface IRComponent {
  name: string
  /** Root node, or null when the component falls back entirely. */
  root: IRNode | null
}

type IRNode = IRElement | IRText | IRSlot | IREach | IRWhen | IRComponentRef

interface IRElement {
  kind: 'element'
  tag: string
  /** Attributes whose value is fixed at build time. */
  staticAttrs: Record<string, string | true>
  /** Dynamic bindings, in source order. */
  binds: IRBind[]
  children: IRNode[]
  /**
   * Navigation path from the component root, as child indices.
   * A backend that cannot address nodes by path must lower this to
   * whatever it uses (create-and-append, descriptor, …) — the path is an
   * optimisation hint, not a semantic requirement.
   */
  path: number[]
}

type IRBind =
  | { kind: 'text';    path: number[]; parts: IRTextPart[] }        // text run
  | { kind: 'class';   path: number[]; expr: Expr; toggle?: string }
  | { kind: 'style';   path: number[]; expr: Expr }
  | { kind: 'prop';    path: number[]; name: string; expr: Expr }
  | { kind: 'attr';    path: number[]; name: string; expr: Expr }
  | { kind: 'event';   path: number[]; name: string; handler: Expr }
  | { kind: 'ref';     path: number[]; target: Expr }

interface IRTextPart { static?: string; expr?: Expr }

interface IRSlot      { kind: 'slot';  path: number[]; component: IRComponentRef }
interface IREach      { kind: 'each';  path: number[]; of: Expr; item: string; index?: string; body: IRNode }
interface IRWhen      { kind: 'when';  path: number[]; condition: Expr; then: IRNode; else?: IRNode }
interface IRComponentRef { kind: 'component'; name: string; props: Record<string, Expr> }
```

`Expr` is the Babel expression node **after** ① — it is already ordinary
TypeScript. Backends print it; they never re-recognise reactive reads.

Two rules keep the IR honest:

- **Fallback is per node, not per component.** A node a backend cannot lower
  becomes an `IRComponentRef` to the host's own factory, so mixed trees work
  and one unsupported attribute never costs a whole subtree.
- **Static/dynamic is a fact, not a heuristic.** An expression is static when
  ① reports an empty dependency set *and* it is a literal. The backend decides
  what to do with that (bake, or emit a one-shot write).

## 5. `HostTarget`

Everything a backend must answer. Deliberately small: anything a host cannot
answer is optional, and the IR falls back for it.

```ts
interface HostTarget {
  readonly name: string

  /** Tags this host owns as intrinsic elements (data, like DOM_TAGS today). */
  intrinsicTags: ReadonlySet<string>

  /** How a static structure is expressed: HTML string, descriptor, call… */
  structure: {
    /** Emit the module-level static skeleton for a hoisted subtree. */
    declare(name: string, tree: IRElement): Statement[]
    /** Per-instance acquisition of the root, given the host node. */
    acquire(name: string): Expr
    /** Address a node by its baked path — omit when the host cannot. */
    navigate?(parent: Expr, index: number): Expr
  }

  /** How a dynamic value is written. One entry per IRBind kind. */
  bind: {
    text?(node: Expr, run: IRTextPart[]): Statement[]
    class?(node: Expr, expr: Expr, toggle?: string): Statement[]
    style?(node: Expr, expr: Expr): Statement[]
    prop?(node: Expr, name: string, expr: Expr): Statement[]
    attr?(node: Expr, name: string, expr: Expr): Statement[]
    event?(node: Expr, name: string, handler: Expr): Statement[]
  }

  /** Attribute classification: property vs attribute, event names. */
  classify(tag: string, name: string): 'prop' | 'attr' | 'event' | 'unknown'

  /** Mounting a child component / structural node inside a hoisted tree. */
  slot(node: Expr, child: Expr): Statement[]

  /** Optional server-side serialisation of the same IR (html / SSR). */
  ssr?(tree: IRNode): Expr

  /** Import source for emitted primitives. */
  runtimeSource: string
}
```

The DOM target is the reference implementation and must reproduce today's
output byte-for-byte (see P0 acceptance).

## 6. Dimension ① — reactivity deduction

### 6.1 Target

`@rasenjs/core`'s built-in runtime stops being a fallback and becomes **the**
runtime. Reactive libraries become *compile-time only*: they supply an
`EraseAdapter`, the compiler rewrites the app to the built-in API, and the
library import is removed.

### 6.2 Work

1. **Adapters for every shipped library** — `reactive-vue`,
   `reactive-alien-signals`, `reactive-nanostores`, `reactive-effect`,
   `reactive-signals`. Each package gains `src/erase.ts` exporting an
   `EraseAdapter` for the built-in target (plus, where it exists, the LVGL
   flavour). The recognition half is per-library; the rewrite half targets the
   built-in runtime, so `toRead` / `toWrite` / `toDeclare` are shared.
2. **Import erasure** — after `erase()`, drop specifiers that no longer have a
   reference, and drop the declaration when it empties. Report what was removed
   so a build log can show it.
3. **Built-in runtime hardening** — the current implementation cannot carry a
   framework:
   - `depMap` is a global `Map<object, Map<key, Set<fn>>>`; **every** `stop()`
     and every unsubscribe walks the *entire* map (`depMap.forEach`) — cost is
     O(all dependencies in the app), not O(this effect).
   - `subscribe` evaluates its getter **twice** on setup (once untracked to seed
     the baseline, once tracked) and then scans the whole map to decide whether
     anything was collected.
   - `computed` eagerly runs a tracking effect at creation.
   Replace with signal → subscriber lists (each node knows its own
   subscribers), a single tracked evaluation, and synchronous flush with an
   explicit batch boundary. Target: `subscribe` setup = one getter call, stop =
   O(own deps).
4. **Pipeline integration** — erasure runs after structural rewrite and before
   hoisting, so the hoisting pass sees already-erased expressions and can ask
   "does this read any cell?" instead of pattern-matching.

### 6.3 Boundaries (must not be crossed silently)

Erasure is a **syntactic** pass. It is correct only for shapes the adapter can
see. Everything else keeps its library and gets a diagnostic — never a guess:

- `reactive()` deep proxies, `watch` / `watchEffect` with arbitrary callbacks,
  `toRefs`, stores.
- A ref stored in an object/array field and read through a variable.
- A ref crossing a module boundary as a plain export.
- A ref passed to a function the pass cannot inline.

The app keeps working in these cases (the adapter library stays in the bundle);
the build log says which constructs were not deducted.

### 6.4 API shape

Keep the existing callable-ref model — `ref(v)`, read `count()`, write
`count(5)`, `computed(fn)` — because the DOM runtime, `bindings.ts`,
`renderText` and every host already understand it. Add what a framework needs
and the current implementation lacks: `untrack`, `batch`, a public `watch`,
and a per-cell `dispose`.

## 7. Dimension ② — standard-syntax substitution

### 7.1 Make it the default for Rasen hosts

`structural` stays `false` for non-Rasen projects (a React app compiling through
this plugin must not get `each` calls). It becomes `true` when the plugin is
given a `HostTarget` — i.e. "this is a Rasen build" is now an explicit,
declarative fact rather than a per-project flag.

### 7.2 Make structural nodes first-class in the IR

Today `each` / `when` are ordinary components, so hoisting bails on them. They
become `IREach` / `IRWhen`, and the hoisting pass compiles a template *around*
them: the structural node occupies one slot position with an anchor, the body
is hoisted as its own template, and the host's `each` / `when` runtime places
instances.

That is the change that makes ② and ③ compose instead of compete.

### 7.3 Widen the shapes, in order of value

| Shape | Today | Target |
|---|---|---|
| `list.map(item => <X/>)` | rewritten | rewritten |
| `list.map((item, i) => <X/>)` | rewritten (index passed through) | rewritten |
| `list.map(item => { …; return <X/> })` | not rewritten | rewrite when the block is straight-line `const`s + one `return` (same rule as `inlineHelpers`) |
| `cond && <X/>` / `cond ? <A/> : <B/>` | rewritten | rewritten |
| `cond ? <A/> : null` | rewritten (no `else`) | rewritten |
| `list.filter(f).map(g)` | not rewritten | diagnostic, not a rewrite |
| `.map` in an attribute | not rewritten | never |
| primitives list (`[1,2,3].map`) | **impossible** (`T extends object`) | support via an explicit key function / index identity in `each` |

### 7.4 `each` needs a primitive-friendly identity

The `WeakMap`-by-object design is what makes `each` cheap for object lists and
impossible for primitive lists. Add a keying mode: `each({ of, key?, children })`
where `key` defaults to the item for objects and to the index for primitives.
Reordering still moves existing instances; only the identity source changes.

## 8. Dimension ③ — host hoisting

### 8.1 Split the compiler

`packages/compiler/src/core.ts` becomes:

```
buildIR(ast, options) → IRModule          // host-agnostic; owns ①②③ analysis
emit(target, IRModule) → statements       // per-backend; DOM first
```

The DOM target reproduces today's output exactly. Everything DOM-specific
listed in §2 moves behind `HostTarget`.

### 8.2 Shared classification

`isDOMProperty` / `getDOMAttrName` / `isEventProp` / `getEventName` currently
exist in `packages/dom/src/bindings.ts` **and** in the compiler. One of them
must go: the compiler cannot import the DOM runtime, so the table moves to
`@rasenjs/core` as data and both consumers read it. Same for the tag list —
`core/html-tags` is already canonical; the compiler's copy exists only because
it has no dependency on core, which a data-only module removes.

### 8.3 Backends, in order

| Order | Backend | Why |
|---|---|---|
| 1 | DOM | Reference; behaviour must not change. |
| 2 | React Native | Has a babel entry already; node tree with explicit ops — a good second shape. |
| 3 | LVGL | Converge the existing lowering onto the shared IR (see §8.4); proves the IR serves a target with no JS runtime. |
| 4 | canvas-2d / gfx | Node tree + draw props; the most different binding model — the real stress test. |
| 5 | html (SSR) | Already shares the string walk with DOM; becomes `ssr` on the DOM target. |

### 8.4 AOT targets: lowered TypeScript **is** the contract

An AOT backend is two steps, and Rasen owns only the first:

```
app.tsx ──rasen──▶ app.lowered.ts (+ runtime.ts) ──TS→X compiler──▶ firmware
```

Rasen's output is **low-level TypeScript against a TypeScript runtime module**,
never target-language code. The target language is whatever the second step
compiles TypeScript to — FireflyTS today, another TS→X compiler tomorrow, and
the app does not change. That is the same boundary
[LVGL-SINGLE-ARTIFACT.md](./LVGL-SINGLE-ARTIFACT.md) already draws ("Rasen
never writes C for these"), stated as a contract instead of an observation.

This makes the LVGL backend's deliverable different from the DOM's. The DOM
target must reproduce a runtime call shape; an AOT target must produce a
**portable low-level TS program**.

#### The low-level TS profile

The emitted program stays inside a subset any TS→X compiler can take:

- No JSX, no array-method normalisation (`flat` / `filter`) — an AOT build
  already resolves every child's shape, and a bare-metal target has no array
  runtime. `eliminateJsx`'s `staticChildren` option exists for exactly this.
- No classes, prototypes, `Proxy`, `Symbol`, `WeakMap`, computed property
  access, `in` on a closure, or `typeof` dispatch on unions.
- Closures are allowed, but only as values handed to the runtime, never as
  values the runtime inspects.
- FFI is `declare function` only. No inline assembly, no `extern "C"` syntax,
  no target-specific keywords.
- Numbers carry device width through annotations (`i8` / `u16` / `bool`),
  declared ambiently in `device-types.d.ts` so plain `tsc` still type-checks
  the file.

A test lints the lowered output against this profile; a construct outside it is
a bug in the lowering, not a limitation to document.

#### Where target knowledge must live

Everything target-specific belongs in **one TypeScript module** the lowering
imports, not in the lowering's emission:

| Concern | Today (in `lower.ts`) | Belongs in |
|---|---|---|
| Widget creation | `CREATE_FN` emits `lv_obj_create` directly | the runtime module: `create('label', parent)` → `lv_label_create` |
| FFI declarations | `EXTERN_SIGNATURES` injects `declare function lv_…` | a per-target `.d.ts`, imported by the runtime module |
| Binding API | already `runtime.ts` ✅ | `runtime.ts` |
| Style tables | `emitStyleTablesC` writes C | see below |

With creation behind `create(tag, parent)`, the lowering's output names no
target symbol at all — it names the runtime's API. Swapping the second-step
compiler, or the target, touches one module.

#### The one artifact that is not TypeScript

A `const lv_style_t` is a compile-time initialiser in LVGL's data model, so
the hoisted style table cannot be expressed in TypeScript. It is the single
exception, and it should stay isolated and replaceable:

- one module owns it (`aot/style.ts`),
- it is emitted as a **post-processing step**, from the same neutral records the
  TS side uses, so a target that expresses const data in Rust or Zig emits that
  instead,
- the TS side only ever sees `applyStyleId(w, id)` — it never knows the table's
  language.

#### Toolchain quirks are target flags, not lowering logic

The lowering currently bakes in FireflyTS workarounds:

- module-level `let` for every widget handle (FireflyTS boxes a function-local
  into a closure cell whose stack slot collides with the next call's arguments),
- `__rasen_root_N` assignments to reach `ff$gcRoots` (the collector cannot see
  the C static slot holding a closure),
- positional instead of object arguments for `<canvas>` (dictionary-track
  offset mismatch).

These are correct, and they are **not portable**: another TS→X compiler has
different GC rooting and different boxing. They belong in the target
descriptor as capability/quirk flags (`boxLocals`, `gcRoots`, `positionalProps`)
that the emitter reads, so a second toolchain declares its own instead of
inheriting FireflyTS's.

#### Acceptance for an AOT backend

1. The lowered module type-checks with plain `tsc` against the runtime's
   `.d.ts`.
2. The lowered module **runs under Node** against a mock FFI implementation of
   the runtime's externs, producing the same widget tree the device build would
   — this is the cheapest proof that no toolchain-specific behaviour leaked
   into the output.
3. The profile lint passes.
4. Swapping the mock FFI for the real C shim changes nothing above the runtime
   module.

## 9. Unified pipeline

```
per module, per build:
  1. structural rewrite        (②)  raw JSX required
  2. reactivity erasure        (①)  raw expressions required
  3. IR build                  (③)  static/dynamic + paths
  4. emit(target)                   backend codegen
  5. JSX elimination                whatever the backend left as factory calls
  6. HMR injection            (dev)
```

Steps 1–3 are host-agnostic and shared by every build. Step 4 is the only
per-host step. The current ordering constraint that broke before
(getter-wrapping before hoisting → double getters) is preserved by
construction, and should be locked by a pipeline test per backend.

## 10. Phases

| Phase | Scope | Acceptance |
|---|---|---|
| **P0** | Extract IR + `HostTarget`; DOM target reproduces current output | `dom` / `compiler` / `html` suites green; **generated-code snapshot tests** for the existing fixtures unchanged |
| **P1** | Built-in runtime hardening; adapters for all shipped reactive packages; import erasure; erasure in the pipeline | An example app drops its reactivity dependency and behaves identically; bundle shrinks; js-framework-benchmark numbers do not regress |
| **P2** | Structural rewrite on by default for Rasen hosts; `each` / `when` as IR nodes inside hoisted templates; primitive-friendly `each` | benchmark list + conditional cases run on the hoisted path |
| **P3** | Second backend (RN) + LVGL converged onto the shared IR and the §8.4 contract | one JSX fixture compiles for DOM / RN / LVGL; the LVGL lowered module type-checks and runs under Node against a mock FFI |
| **P4** | Cross-host conformance suite (fixed fixtures × per-backend assertions), profile lint for AOT output, runtime size budget per host | every host passes the same fixtures; budget enforced in CI |

P0 is the gate: ① and ② both need an IR to plug into, and P0 is the only phase
that must not change behaviour.

## 11. Risks

| Risk | Mitigation |
|---|---|
| P0 regresses hydration / SSR (the `__RASEN_SSR__` branch, claim-and-adopt, path addressing) | Snapshot the generated code for every existing fixture **before** refactoring; treat any diff as a failure. |
| Built-in runtime swap changes update semantics (batching, glitch-freedom) | Differential test: run the same fixture against built-in and vue/signals runtimes, assert identical DOM mutation sequences. |
| Import erasure breaks a module that still needs the library (non-syntactic reactivity) | Erasure is all-or-nothing **per module**: if any construct in the module is not deducted, the module keeps its import and reports it. |
| Structural rewrite changes semantics for an author who relied on `.map()` rebuilding everything | `each` reuses instances by identity — that is the point, but it is observable (state inside a row survives a reorder). Document it; keep `structural: false` available. |
| A backend that cannot address nodes by path loses the hoisting win | `navigate` is optional: the backend still gets static structure and exact bindings, just create-and-append acquisition. |
| An AOT lowering bakes in second-step-compiler quirks, so swapping that compiler silently breaks the device build | Quirk handling is a target descriptor flag, never emission logic; the lowered module must type-check and run under Node against a mock FFI (§8.4). |

## 12. Open questions

1. Does the IR stay as Babel nodes, or become a serializable plain-data form
   (so a non-Babel toolchain — oxc, SWC, the LVGL AOT build — can consume it)?
   A plain-data IR costs a printer per backend; Babel nodes cost portability.
2. One `HostTarget` per build, or per subtree? (`<canvas>` inside an LVGL tree
   already means "a different host" — the IR may need a host switch node.)
3. Where do the reactive adapters live: in each `@rasenjs/reactive-*` package
   (as today for signals) or in the compiler with the library only declaring
   its recognition rules?
4. Should erasure also cover `reactive()` objects, or is "refs only" the
   permanent boundary?
5. For AOT targets, is the second step always "a TS→X compiler" — or should the
   IR be able to emit a second artifact for targets whose toolchain does not
   accept TypeScript at all?
